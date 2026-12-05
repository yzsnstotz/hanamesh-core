import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, createPublicKey, verify} from 'node:crypto';
import {SessionController} from '../lib/controller.js';
import {createRouteHandler, ROUTES} from '../lib/routes.js';
import {INITIAL_CORE_SNAPSHOT} from '../lib/contracts.js';
import {grantedSnapshot, memoryStore} from './fixtures/core-store.mjs';
import {unboundZero, boundZero} from './fixtures/points-contract-examples.mjs';

const carrier = 'http://127.0.0.1:41001';
const postHeaders = {origin: carrier, host: '127.0.0.1:41001', 'sec-fetch-site': 'same-origin', 'content-type': 'application/json'};

const POINTS_BODY = {
  bindingStatus: 'UNBOUND',
  totalPoints: 31.25,
  hanas: [
    {hanaId: 'b1f0c4a2-0000-4000-8000-000000000001', points: 26.25, pending: 0, breakdown: {install: 5, open: 0, use: 20, claimBonus: 0, creatorMirror: 1.25, launchInitiator: 0}},
    {hanaId: 'b1f0c4a2-0000-4000-8000-000000000002', points: 0, pending: 5, breakdown: {install: 0, open: 0, use: 0, claimBonus: 0, creatorMirror: 0, launchInitiator: 0}},
  ],
};

/** A controller whose device is already registered, consent granted, and whose upstream answers the two signed reads. */
async function ready(options = {}) {
  const {points = POINTS_BODY, pointsStatus = 200, bound = false, initial = INITIAL_CORE_SNAPSHOT, contributions = true, profiles = {}, events = [], relationDurability = 'committed', authorFollowing, ledgerPages} = options;
  const memory = memoryStore(grantedSnapshot(initial));
  const calls = [];
  const fetcher = async (url, init) => {
    const path = new URL(String(url)).pathname;
    calls.push({path, url: String(url), headers: new Headers(init?.headers),method:init?.method??'GET',body:init?.body});
    if (path === '/v1/identity/devices/challenge') return Response.json({nonce: 'n', expiresAt: '2030-01-01T00:00:00.000Z'});
    if (path === '/v1/identity/devices') {
      const raw = Buffer.from(JSON.parse(init.body).publicKey, 'base64url');
      return Response.json({deviceId: createHash('sha256').update(raw).digest('base64url'), principalId: 'p'}, {status: 201});
    }
    if (path === '/v1/usage/me/contributions') {
      if (!contributions) return new Response('nope', {status: 503});
      return Response.json({bound, byHana: []});
    }
    if (path === '/v1/custody/me/points') {
      if (pointsStatus !== 200) return new Response('nope', {status: pointsStatus});
      return Response.json(points === POINTS_BODY && bound ? {...points, bindingStatus: 'BOUND'} : points);
    }
    if(path==='/v1/registry/me/saved'||path==='/v1/registry/me/following'){
      if(init?.method==='POST')return Response.json({durability:relationDurability,...JSON.parse(init.body)});
      const cursor=new URL(String(url)).searchParams.get('cursor');
      return Response.json({source:'registry',pagination:'live-keyset',items:cursor?[{hanaId:'00000000-0000-4000-8000-000000000019',revision:'2',recordedAt:'2026-12-04T00:00:00Z'}]:[],
        nextCursor:cursor?null:'next-test-page'});
    }
    if(path==='/v1/custody/me/ledger'&&ledgerPages){
      const after=new URL(String(url)).searchParams.get('after');
      return Response.json({items:ledgerPages[after??'first']??[]});
    }
    if(path==='/v1/registry/hanas/00000000-0000-4000-8000-000000000019/author-state')
      return Response.json({schema:'hanamesh-registry-author-state-v1',hanaId:'00000000-0000-4000-8000-000000000019',
        viewer:{status:'authenticated',isAuthor:false},following:authorFollowing??{status:'known',following:false,authorPrincipalId:'00000000-0000-4000-8000-000000000042',revision:null,recordedAt:null}});
    if(path==='/v1/identity/me')
      return Response.json({principal:{principalId:'device-recovery'},...(bound?{account:{principalId:'account-fixture',displayName:'Account fixture'}}:{})});
    if(path==='/v1/host/release-claims'){
      const cursor=new URL(String(url)).searchParams.get('cursor');
      return Response.json(cursor===null?{items:[],nextCursor:'next-release-page'}:{items:[{
        protocol:'release-quote-v2',chainId:56,deploymentId:'fixture-deployment',
        release:'0x0000000000000000000000000000000000000001',hanaId:'fixture-hana',requestId:'fixture-release',
        token:'0x0000000000000000000000000000000000000002',total:'300',
      }],nextCursor:null});
    }
    if(path.startsWith('/v1/host/release-claims/targets/'))
      return Response.json({vested:'200',claimed:'100',claimable:'100',chain:{policy:{'release.linearDays':30}}});
    if(path==='/v1/custody/me/intents')
      return Response.json({items:[],nextAfter:'next-intent-page'});
    if(path==='/v1/identity/me/agents/revoke')return Response.json({agent:{agentId:'fixture-agent',status:'revoked'},authorization:'private'});
    if(path==='/v1/identity/me/login-methods')return Response.json({methods:['github'],emailVerified:true});
    if (path.startsWith('/v1/registry/hanas/')) {
      const hanaId = path.slice('/v1/registry/hanas/'.length);
      return profiles[hanaId] ? Response.json({hanaId, displayName: profiles[hanaId]}) : new Response('not found', {status: 404});
    }
    if (path.startsWith('/v1/usage/me/devices/') && path.endsWith('/events')) {
      const params = new URL(String(url)).searchParams;
      return Response.json({items: events, nextAfter: params.has('after') ? null : 'opaque-cursor', window: {from: params.get('from'), to: params.get('to')}});
    }
    return new Response('unexpected', {status: 404});
  };
  const controller = await SessionController.create({serverOrigin: 'https://server.example', websiteOrigin: 'https://web.example'}, memory.store, {fetcher});
  await controller.register(); // consent is granted in the initial snapshot (0.3.4: registration waits for consent)
  await controller.refreshContributions();
  return {controller, memory, calls, handle: createRouteHandler(controller)};
}

test('GET /api/hanamesh/core/points returns the signed custody read with 分 totals and a per-Hana breakdown', async () => {
  const {handle, calls} = await ready();
  const response = await handle(new Request(`${carrier}${ROUTES.points}`));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.status, 'ready');
  assert.equal(body.reason, null);
  assert.equal(body.bindingStatus,'UNBOUND','Custody status is the ledger scope');
  assert.equal(body.totalPoints, 31.25);
  assert.equal(body.pendingTotal, 5);
  assert.equal(body.hanas.length, 2);
  assert.deepEqual(Object.keys(body.hanas[0].breakdown).sort(), ['claimBonus', 'creatorMirror', 'install', 'launchInitiator', 'open', 'use']);
  assert.equal(body.hanas[0].breakdown.creatorMirror, 1.25);
  assert.equal(body.bound, false);
  const signed = calls.find(call => call.path === '/v1/custody/me/points');
  assert.ok(signed, 'the host, not the client bundle, signs the custody read');
  for (const header of ['x-hm-device-id', 'x-hm-timestamp', 'x-hm-nonce', 'x-hm-signature']) assert.ok(signed.headers.get(header), header);
  assert.equal((await handle(new Request(`${carrier}${ROUTES.points}`, {method: 'POST', headers: postHeaders, body: '{}'}))).status, 405);
});

test('custody ledger binding status stays distinct from the Usage session and preserves four subtotals', async () => {
  for (const points of [unboundZero, boundZero]) for (const bound of [true, false]) {
    const {handle} = await ready({points, bound});
    const body = await (await handle(new Request(`${carrier}${ROUTES.points}`))).json();
    assert.equal(body.status, 'ready');
    assert.equal(body.bindingStatus,points.bindingStatus);
    assert.deepEqual(body.subtotals,points.subtotals);
    assert.equal(body.bound, bound, `custody ${points.bindingStatus} must not override Usage bound=${bound}`);
    assert.equal(body.totalPoints, 0);
    assert.equal(body.pendingTotal, 0);
  }
});

test('points report bound as unknown (null) when Usage contributions omit or fail it', async () => {
  const {handle} = await ready({contributions: false});
  const body = await (await handle(new Request(`${carrier}${ROUTES.points}`))).json();
  assert.equal(body.status, 'ready');
  assert.equal(body.bound, null);
  assert.equal(body.bindingStatus,'UNBOUND');
});

test('missing or invalid C-POINTS bindingStatus is unavailable rather than inferred from pending points', async () => {
  for (const bindingStatus of [undefined, null, 'UNKNOWN', false]) {
    const {controller} = await ready({points: {...POINTS_BODY, bindingStatus}});
    assert.equal((await controller.refreshPoints()).status, 'unavailable');
  }
});

test('points use public registry names where available and retain an honest ID fallback', async () => {
  const hanaId = POINTS_BODY.hanas[0].hanaId;
  const {handle, calls} = await ready({profiles: {[hanaId]: 'HanaMesh Vibe Trading'}});
  const body = await (await handle(new Request(`${carrier}${ROUTES.points}`))).json();
  assert.equal(body.hanas[0].displayName, 'HanaMesh Vibe Trading');
  assert.equal(body.hanas[1].displayName, null);
  assert.equal(calls.filter(call => call.path === `/v1/registry/hanas/${hanaId}`).length, 1);
});

test('activity returns only this device signed raw events in an honest 90-day ascending page, without sensitive fields', async () => {
  const at = '2026-09-30T04:00:00.000Z';
  const event = {hanaRef: '@hanamesh/app-vibe-trading', action: 'use', occurredAt: at, eventId: 'event-secret', nonce: 'nonce-secret', signature: 'signature-secret', principalId: 'principal-secret', receipt: {providerId: 'openai', model: 'gpt-5.5', count: 1}};
  const {handle, calls, controller} = await ready({events: [event]});
  const first = await handle(new Request(`${carrier}/api/hanamesh/core/activity`));
  assert.equal(first.status, 200);
  const body = await first.json();
  assert.equal(body.status, 'ready');
  assert.deepEqual(body.items, [{hanaRef: event.hanaRef, action: 'use', occurredAt: at}]);
  assert.equal(body.nextAfter, 'opaque-cursor');
  assert.ok(Date.parse(body.window.to) - Date.parse(body.window.from) <= 90 * 86400000);
  assert.doesNotMatch(JSON.stringify(body), /event-secret|nonce-secret|signature-secret|principal-secret|gpt-5\.5/);
  const signed = calls.find(call => call.path.endsWith('/events'));
  assert.ok(signed);
  assert.equal(new URL(signed.url).searchParams.get('limit'), '200');
  for (const header of ['x-hm-device-id', 'x-hm-timestamp', 'x-hm-nonce', 'x-hm-signature']) assert.ok(signed.headers.get(header), header);
  assert.ok(signed.path.includes(controller.service.getDeviceId()));
  const publicKey = createPublicKey({key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(controller.service.getPublicKey(), 'base64url')]), format: 'der', type: 'spki'});
  const signedMessage = `GET|${signed.path}|${signed.headers.get('x-hm-timestamp')}|${signed.headers.get('x-hm-nonce')}|${createHash('sha256').update('').digest('hex')}`;
  const signature = Buffer.from(signed.headers.get('x-hm-signature'), 'base64url');
  assert.equal(verify(null, Buffer.from(signedMessage), publicKey, signature), true, 'canonical signature uses pathname without query');
  assert.equal(verify(null, Buffer.from(signedMessage.replace(signed.path, new URL(signed.url).pathname + new URL(signed.url).search)), publicKey, signature), false);
  const nextUrl = new URL(`${carrier}/api/hanamesh/core/activity`);
  for (const key of ['from', 'to']) nextUrl.searchParams.set(key, body.window[key]);
  nextUrl.searchParams.set('after', body.nextAfter);
  const next = await (await handle(new Request(nextUrl))).json();
  assert.equal(next.status, 'ready');
  assert.equal(next.nextAfter, null);
  assert.equal(calls.filter(call => call.path.endsWith('/events')).length, 2);
});

test('activity rejects arbitrary queries, does not read while consent is withheld, and fails closed on malformed upstream events', async () => {
  const {handle, controller, calls} = await ready();
  assert.equal((await handle(new Request(`${carrier}/api/hanamesh/core/activity?deviceId=another`))).status, 400);
  await controller.setConsent('withheld');
  const withheld = await (await handle(new Request(`${carrier}/api/hanamesh/core/activity`))).json();
  assert.equal(withheld.status, 'unavailable');
  assert.equal(withheld.reason, 'CONSENT_WITHHELD');
  assert.equal(calls.filter(call => call.path.endsWith('/events')).length, 0);
  const broken = await ready({events: [{hanaRef: 'x', action: 'random', occurredAt: 'no-date'}]});
  const result = await (await broken.handle(new Request(`${carrier}/api/hanamesh/core/activity`))).json();
  assert.equal(result.status, 'unavailable');
  assert.deepEqual(result.items, []);
});

test('points empty states are readable: no consent, no registration, no server, upstream failure', async () => {
  const offline = await SessionController.create({serverOrigin: null, websiteOrigin: null}, memoryStore(INITIAL_CORE_SNAPSHOT).store);
  assert.deepEqual(await offline.refreshPoints(), {status: 'unavailable', reason: 'NOT_CONNECTED', totalPoints: 0, pendingTotal: 0, hanas: []});

  const {controller} = await ready();
  await controller.setConsent('withheld');
  assert.equal((await controller.refreshPoints()).reason, 'CONSENT_WITHHELD');

  const unregistered = await SessionController.create({serverOrigin: 'https://server.example', websiteOrigin: null}, memoryStore(INITIAL_CORE_SNAPSHOT).store, {fetcher: async () => new Response('no', {status: 503})});
  await unregistered.setConsent('granted');
  assert.equal((await unregistered.refreshPoints()).reason, 'NOT_REGISTERED');

  const broken = await ready({pointsStatus: 503});
  assert.equal((await broken.controller.refreshPoints()).reason, 'CORE_UPSTREAM_HTTP_ERROR');

  const malformed = await ready({points: {bindingStatus: 'UNBOUND', totalPoints: 1, hanas: [{hanaId: 'x', points: 'lots', pending: 0, breakdown: {}}]}});
  assert.equal((await malformed.controller.refreshPoints()).reason, 'CORE_UPSTREAM_RESPONSE_INVALID');
});

test('the retired points prompt route is absent and points have no display marker', async () => {
  const {handle, memory} = await ready();
  const before = memory.read();
  const response = await handle(new Request(`${carrier}/api/hanamesh/core/points/prompt-shown`, {method: 'POST', headers: postHeaders}));
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), {error: {code: 'CORE_NOT_FOUND'}});
  const points = await (await handle(new Request(`${carrier}${ROUTES.points}`))).json();
  assert.equal(points.pendingTotal, 5);
  assert.equal(Object.hasOwn(points, 'prompt'), false);
  assert.deepEqual(memory.read(), before);
});

test('points keep a real zero for absent breakdown keys', async () => {
  const {handle} = await ready({points: {bindingStatus: 'UNBOUND', totalPoints: 5, hanas: [{hanaId: 'a', points: 5, pending: 0, breakdown: {install: 5}}]}});
  const body = await (await handle(new Request(`${carrier}${ROUTES.points}`))).json();
  assert.equal(body.pendingTotal, 0);
  assert.equal(body.hanas[0].breakdown.use, 0);
});

test('the points route is guarded like every other core route and leaks no secrets', async () => {
  const {handle} = await ready();
  assert.equal((await handle(new Request(`${carrier}${ROUTES.points}?hanaId=x`))).status, 404);
  const wrongOrigin = await handle(new Request(`${carrier}${ROUTES.consentPromptShown}`, {method: 'POST', headers: {...postHeaders, origin: 'https://evil.example'}}));
  assert.equal(wrongOrigin.status, 403);
  const body = JSON.stringify(await (await handle(new Request(`${carrier}${ROUTES.points}`))).json());
  assert.doesNotMatch(body, /private.?key|authorization|token/i);
});

test('Core account actions use the same carrier admission, signed write and local binding guard',async()=>{
  const path=`${carrier}${ROUTES.accountView}`;
  const input=JSON.stringify({action:'revokeAgent',id:'fixture-agent'});
  const request=(headers=postHeaders)=>new Request(path,{method:'POST',headers,body:input});
  const unbound=await ready();
  assert.equal((await unbound.handle(request())).status,409);
  assert.equal(unbound.calls.some(call=>call.path.endsWith('/agents/revoke')),false);
  const bound=await ready({bound:true});
  assert.equal((await bound.handle(request({...postHeaders,origin:'https://other.example'}))).status,403);
  assert.equal(bound.calls.some(call=>call.path.endsWith('/agents/revoke')),false);
  const response=await bound.handle(request());
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual(await response.json(),{agent:{agentId:'fixture-agent',status:'revoked'}});
  const writes=bound.calls.filter(call=>call.path==='/v1/identity/me/agents/revoke');
  assert.equal(writes.length,1);
  assert.equal(writes[0].method,'POST');
  assert.equal(writes[0].body,'{"agentId":"fixture-agent"}');
  assert.equal(writes[0].headers.get('origin'),null);
  assert.equal(writes[0].headers.get('content-type'),'application/json');
  verifyAccountRequest(writes[0],bound.controller.service.getPublicKey());
  const account=await bound.handle(new Request(path+'?section=account'));
  assert.deepEqual(await account.json(),{account:{principalId:'account-fixture',displayName:'Account fixture'}});
  const reads=await bound.handle(new Request(path+'?section=methods'));
  assert.deepEqual(await reads.json(),{methods:['github'],emailVerified:true});
});

test('G18 checks the aligned server, walks an empty page with a cursor and admits only exact committed writes',async()=>{
  const {handle,calls,controller}=await ready({bound:true});
  const hanaId='00000000-0000-4000-8000-000000000019';
  const authorPrincipalId='00000000-0000-4000-8000-000000000042';
  const path=`${carrier}${ROUTES.accountView}`;
  const read=await handle(new Request(path+'?section=pluginRelations&cursor='+hanaId));
  assert.deepEqual(await read.json(),{saved:true,canSave:true,author:{authorPrincipalId,following:false}});
  const write=body=>handle(new Request(path,{method:'POST',headers:postHeaders,body:JSON.stringify(body)}));
  const input={action:'setSaved',id:hanaId,enabled:false,serverOrigin:'https://server.example'};
  assert.equal((await write({...input,serverOrigin:'https://other.example'})).status,409);
  assert.equal(calls.filter(call=>call.path==='/v1/registry/me/saved'&&call.method==='POST').length,0);
  assert.deepEqual(await (await write(input)).json(),{durability:'committed',hanaId,saved:false});
  assert.deepEqual(await (await write({action:'setFollowing',id:authorPrincipalId,enabled:true})).json(),
    {durability:'committed',authorPrincipalId,following:true});
  const saved=calls.filter(call=>call.path==='/v1/registry/me/saved');
  assert.equal(saved.length,3);
  assert.equal(new URL(saved[1].url).searchParams.get('cursor'),'next-test-page');
  assert.equal(saved[2].body,JSON.stringify({hanaId,saved:false}));
  const requests=calls.filter(call=>call.path.startsWith('/v1/registry/'));
  assert.equal(new Set(requests.map(call=>call.headers.get('x-hm-nonce'))).size,requests.length);
  for(const call of requests)verifyAccountRequest(call,controller.service.getPublicKey());
  const pending=await ready({bound:true,relationDurability:'pending-host-commit'});
  const uncommitted=await pending.handle(new Request(path,{method:'POST',headers:postHeaders,body:JSON.stringify(input)}));
  assert.equal(uncommitted.status,502);
  assert.equal((await uncommitted.json()).error.code,'CORE_UPSTREAM_RESPONSE_INVALID');
});

test('per-plugin ledger retains its filter and order and uses the last full-page row as after',async()=>{
  const hanaId='00000000-0000-4000-8000-000000000019';
  const row=i=>({id:'ledger-'+i,hanaId,direction:'credit',asset:'pts:fixture',amount:'1000'});
  const first=Array.from({length:50},(_,i)=>row(60-i)),last=[row(10)];
  const {controller,calls,handle}=await ready({bound:true,ledgerPages:{first,'ledger-11':last}});
  const path=`${carrier}${ROUTES.accountView}`;
  const read=query=>handle(new Request(path+'?'+new URLSearchParams(query)));
  const request={section:'pluginLedger',hanaId};
  const received=await read(request);
  assert.equal(received.status,200);
  assert.deepEqual(await received.json(),{items:first,nextCursor:'ledger-11'});
  assert.deepEqual(await (await read({...request,cursor:'ledger-11'})).json(),{items:last,nextCursor:null});
  assert.equal((await read({section:'ledger',hanaId})).status,400);
  assert.equal((await read({section:'pluginLedger',cursor:hanaId})).status,400);
  const signed=calls.filter(call=>call.path==='/v1/custody/me/ledger');
  assert.equal(signed.length,2);
  assert.deepEqual(signed.map(call=>Object.fromEntries(new URL(call.url).searchParams)),[
    {hanaId,direction:'desc',limit:'50'}, {hanaId,direction:'desc',limit:'50',after:'ledger-11'},
  ]);
  assert.notEqual(signed[0].headers.get('x-hm-nonce'),signed[1].headers.get('x-hm-nonce'));
  for(const call of signed)verifyAccountRequest(call,controller.service.getPublicKey());
});

test('G18 projects known following and keeps unavailable separate from unfollowed',async()=>{
  const hanaId='00000000-0000-4000-8000-000000000019';
  const authorPrincipalId='00000000-0000-4000-8000-000000000042';
  for(const authorFollowing of [
    {status:'known',following:true,authorPrincipalId,revision:'2',recordedAt:'2026-12-04T00:00:00Z'},
    {status:'unavailable',following:null,code:'AUTHOR_UNCLAIMED'},
    {status:'unavailable',following:null,code:'AUTH_REQUIRED'},
  ]){
    const {handle}=await ready({bound:true,authorFollowing});
    const result=await handle(new Request(`${carrier}${ROUTES.accountView}?section=pluginRelations&cursor=${hanaId}`));
    assert.equal(result.status,200);
    assert.deepEqual(await result.json(),{saved:true,canSave:true,author:authorFollowing.status==='known'?{authorPrincipalId,following:true}:null});
  }
});

test('signed account pages retain an empty release page cursor and sign the concrete detail pathname',async()=>{
  const {controller,calls,handle}=await ready({bound:true});
  const path=`${carrier}${ROUTES.accountView}`;
  const read=async query=>{
    const reply=await handle(new Request(path+'?'+query));
    assert.equal(reply.status,200);
    return reply.json();
  };
  assert.deepEqual(await read('section=claimDetails'),{items:[],nextCursor:'next-release-page'});
  const next=await read('section=claimDetails&cursor=next-release-page');
  assert.equal(next.nextCursor,null);
  assert.equal(next.items[0].detail.claimable,'100');
  assert.deepEqual(await read('section=intents&cursor=original-intent-page'),{items:[],nextCursor:'next-intent-page'});
  const requests=calls.filter(call=>call.path.startsWith('/v1/host/release-claims')||call.path==='/v1/custody/me/intents');
  assert.equal(requests.length,4);
  assert.equal(new URL(requests[1].url).searchParams.get('cursor'),'next-release-page');
  assert.equal(requests[2].path,'/v1/host/release-claims/targets/release-quote-v2/56/fixture-deployment/0x0000000000000000000000000000000000000001/hanas/fixture-hana/requests/fixture-release');
  assert.equal(new URL(requests[3].url).searchParams.get('after'),'original-intent-page');
  assert.equal(new Set(requests.map(call=>call.headers.get('x-hm-nonce'))).size,requests.length);
  for(const call of requests)verifyAccountRequest(call,controller.service.getPublicKey());
});

function verifyAccountRequest({headers,method,path,body},publicKey) {
  assert.equal(headers.get('origin'),null);
  assert(headers.get('x-hm-device-id'));
  const nonce=headers.get('x-hm-nonce'),timestamp=headers.get('x-hm-timestamp'),signature=headers.get('x-hm-signature');
  assert(nonce&&timestamp&&signature);
  const hash=createHash('sha256').update(body??'').digest('hex');
  const spki=Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),Buffer.from(publicKey,'base64url')]);
  const key=createPublicKey({key:spki,format:'der',type:'spki'});
  assert(verify(null,Buffer.from([method,path,timestamp,nonce,hash].join('|')),key,Buffer.from(signature,'base64url')));
}

test('recent points scans the signed descending ledger until it finds six credits or reaches the end',async t=>{
  const entry=(id,asset,direction='credit',amount='1000')=>({id,asset,direction,amount});
  const first=Array.from({length:50},(_,i)=>entry('token-'+i,'token:fixture'));
  const credits=Array.from({length:7},(_,i)=>entry('credit-'+i,'pts:fixture'));
  for(const count of [2,7]){
    const {controller,calls,handle}=await ready({bound:true,ledgerPages:{first,'token-49':[
      entry('debit','pts:fixture','debit'),entry('zero','pts:fixture','credit','0'),...credits.slice(0,count),
    ]}});
    t.after(()=>controller.dispose());
    const reply=await handle(new Request(`${carrier}${ROUTES.accountView}?section=recent`));
    assert.equal(reply.status,200);
    assert.deepEqual(await reply.json(),{items:credits.slice(0,Math.min(6,count))});
    const requests=calls.filter(call=>call.path==='/v1/custody/me/ledger');
    assert.deepEqual(requests.map(call=>new URL(call.url).search),['?direction=desc&limit=50','?direction=desc&limit=50&after=token-49']);
    for(const call of requests)verifyAccountRequest(call,controller.service.getPublicKey());
  }
});
