import {seedWebsiteGrant} from './fixtures/agent-website.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, readFile, readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createPublicKey, createHash, verify} from 'node:crypto';
import {existsSync} from 'node:fs';

test('portable agent entry exists without loading DSH', async () => {
  assert.ok(existsSync(new URL('../lib/agent.js', import.meta.url)), 'portable agent entry must be built');
});
test('agent defaults off, shares the existing device, uses website consent for signing, never exports keys', async t => {
  const root = await mkdtemp(join(tmpdir(), 'hm-core-agent-')); t.after(() => rm(root,{recursive:true,force:true}));
  const {agentCall} = await import('../lib/agent.js');
  const config = {sharedHome:root,serverOrigin:'http://127.0.0.1:1',websiteOrigin:'http://127.0.0.1:2'};
  const {fileSharedDeviceStore} = await import('../lib/shared-device.js');
  const {createDevice} = await import('../lib/device.js');
  await fileSharedDeviceStore(root).claim(createDevice());
  const before = await agentCall(config,{operation:'state'});
  assert.equal(before.consent.state,'withheld');
  await assert.rejects(agentCall(config,{operation:'sign',bytes:'aGVsbG8='}), /CONSENT_WITHHELD/);
  await seedWebsiteGrant(root,config);
  const state = await agentCall(config,{operation:'state'});
  assert.equal(state.deviceId,before.deviceId);
  const {signature} = await agentCall(config,{operation:'sign',bytes:Buffer.from('hello').toString('base64')});
  const publicKey = createPublicKey({format:'der',type:'spki',key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),Buffer.from(state.publicKey,'base64url')])});
  assert.ok(verify(null,Buffer.from('hello'),publicKey,Buffer.from(signature,'base64url')));
  assert.equal((await import('../lib/shared-device.js')).fileSharedDeviceStore(root).location, join(root,'identity/device.json'));
  assert.equal(JSON.parse(await readFile(join(root,'identity/device.json'),'utf8')).deviceId,state.deviceId);
  assert.doesNotMatch(JSON.stringify(state),/privateKey|Pkcs8/);
  await agentCall(config,{operation:'consent',state:'withheld'});
  await assert.rejects(agentCall(config,{operation:'signRequest',method:'POST',path:'/v2/usage/events',body:'[]'}),/CONSENT_WITHHELD/);
});
test('status is read-only on a fresh install and request signatures cover exact bytes with a new nonce',async t=>{
 const root=await mkdtemp(join(tmpdir(),'hm-core-agent-readonly-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const {agentCall}=await import('../lib/agent.js');const config={sharedHome:root,serverOrigin:'http://127.0.0.1:1',websiteOrigin:'http://127.0.0.1:2'};
 assert.equal((await agentCall(config,{operation:'state'})).deviceId,null);assert.deepEqual(await readdir(root),[]);
 await seedWebsiteGrant(root,config);
 const a=await agentCall(config,{operation:'signRequest',method:'POST',path:'/v2/usage/events?q=ignored',body:'[]'});
 const b=await agentCall(config,{operation:'signRequest',method:'POST',path:'/v2/usage/events',body:'[]'});
 assert.notEqual(a['x-hm-nonce'],b['x-hm-nonce']);
 const state=await agentCall(config,{operation:'state'});
 const key=createPublicKey({format:'der',type:'spki',key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),Buffer.from(state.publicKey,'base64url')])});
 const canonical=`POST|/v2/usage/events|${a['x-hm-timestamp']}|${a['x-hm-nonce']}|${createHash('sha256').update('[]').digest('hex')}`;
 assert.ok(verify(null,Buffer.from(canonical),key,Buffer.from(a['x-hm-signature'],'base64url')));
});
test('website grant has a stable UUID, retained on withdraw; a model cannot opt back in',async t=>{
 const root=await mkdtemp(join(tmpdir(),'hm-core-agent-generation-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const {agentCall}=await import('../lib/agent.js'),config={sharedHome:root,serverOrigin:'http://127.0.0.1:1',websiteOrigin:'http://127.0.0.1:2'};
 await seedWebsiteGrant(root,config);const a=await agentCall(config,{operation:'state'});assert.match(a.consent.consentId,/^[a-f0-9-]{36}$/);
 await assert.rejects(agentCall(config,{operation:'consent',state:'granted'}),/CORE_AGENT_WEB_CONSENT_REQUIRED/);
 assert.equal((await agentCall(config,{operation:'consent',state:'withheld'})).consent.consentId,a.consent.consentId);
 await assert.rejects(agentCall(config,{operation:'consent',state:'granted'}),/CORE_AGENT_WEB_CONSENT_REQUIRED/);
});
test('agent opt-out signs only its fixed generation DELETE and requires a matching committed barrier',async t=>{
 const root=await mkdtemp(join(tmpdir(),'hm-core-agent-barrier-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const {createServer}=await import('node:http');let answer='committed',seen;
 const server=createServer((req,res)=>{seen={path:req.url,method:req.method,device:req.headers['x-hm-device-id']};res.setHeader('content-type','application/json');res.end(JSON.stringify({deletedEvents:1,consentId:req.url.split('/').at(-1),state:'withdrawn',barrier:answer}));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const {agentCall}=await import('../lib/agent.js'),config={sharedHome:root,serverOrigin:`http://127.0.0.1:${server.address().port}`,websiteOrigin:'http://127.0.0.1:2'};
 await seedWebsiteGrant(root,config);const grant=await agentCall(config,{operation:'state'});await agentCall(config,{operation:'sign',bytes:'aGk='});const state=await agentCall(config,{operation:'state'});
 await agentCall(config,{operation:'consent',state:'withheld'});const result=await agentCall(config,{operation:'withdraw'});
 assert.equal(result.barrier,'committed');assert.equal(result.consentId,grant.consent.consentId);assert.equal(seen.path,`/v2/usage/me/devices/${state.deviceId}/consents/${grant.consent.consentId}`);assert.equal(seen.method,'DELETE');
 answer='pending-host-commit';await assert.rejects(agentCall(config,{operation:'withdraw'}),/CORE_WITHDRAWAL_UNCONFIRMED/);
});
test('an existing DSH shared device can opt out before agent ever opted in, without allowing model opt-in',async t=>{
 const root=await mkdtemp(join(tmpdir(),'hm-core-agent-existing-dsh-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const {agentCall}=await import('../lib/agent.js'),{fileSharedDeviceStore}=await import('../lib/shared-device.js'),{createDevice}=await import('../lib/device.js');await fileSharedDeviceStore(root).claim(createDevice());
 const config={sharedHome:root,serverOrigin:null,websiteOrigin:null};const before=await agentCall(config,{operation:'state'});assert.equal(before.consent.state,'withheld');assert.equal(before.consent.consentId,null);
 const stopped=await agentCall(config,{operation:'consent',state:'withheld'});assert.match(stopped.consent.consentId,/^[a-f0-9-]{36}$/,'explicit withdrawal needs a tombstone generation even before first opt-in');
 await assert.rejects(agentCall(config,{operation:'consent',state:'granted'}),/CORE_AGENT_WEB_CONSENT_REQUIRED/);assert.equal((await agentCall(config,{operation:'state'})).deviceId,before.deviceId);
});

test('portable binding also blocks a public website paired with a loopback backend before network',async t=>{
 const root=await mkdtemp(join(tmpdir(),'hm-core-agent-website-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const {agentCall}=await import('../lib/agent.js');const config={sharedHome:root,serverOrigin:'http://127.0.0.1:1',websiteOrigin:'https://market.fixture.invalid'};
 await seedWebsiteGrant(root,config);
 await assert.rejects(agentCall(config,{operation:'bindLink'}),/CORE_WEBSITE_CONFIGURATION_REQUIRED/);
});

test('local unlink requires the closed generation and erases only the confirmed shared identity', async t => {
  const root=await mkdtemp(join(tmpdir(),'hm-core-agent-forget-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const {agentCall}=await import('../lib/agent.js');
  const {fileSharedDeviceStore}=await import('../lib/shared-device.js');
  const {createDevice}=await import('../lib/device.js');
  const config={sharedHome:root,serverOrigin:'http://127.0.0.1:1',websiteOrigin:'http://127.0.0.1:2'};
  const store=fileSharedDeviceStore(root);
  const device=await store.claim(createDevice());
  await seedWebsiteGrant(root,config);
  const {consent}=await agentCall(config,{operation:'state'});
  const input={operation:'forgetDevice',deviceId:device.deviceId,consentId:consent.consentId};
  await assert.rejects(agentCall(config,input),/CORE_DEVICE_FORGET_NOT_ALLOWED/);
  assert.equal((await store.read()).deviceId,device.deviceId);
  await agentCall(config,{operation:'consent',state:'withheld'});
  await assert.rejects(agentCall(config,{...input,deviceId:createDevice().deviceId}),/CORE_DEVICE_CHANGED/);
  assert.equal((await store.read()).deviceId,device.deviceId);
  assert.deepEqual(await agentCall(config,input),{deviceId:device.deviceId,forgotten:true});
  assert.equal(await store.read(),null);
  assert.deepEqual(await readdir(join(root,'agent')),['consent.json']);
  await assert.rejects(store.claim(device),/CORE_DEVICE_RETIRED/);
  const replacement=await store.claim(createDevice());
  assert.deepEqual(await agentCall(config,input),{deviceId:device.deviceId,forgotten:true});
  assert.equal((await store.read()).deviceId,replacement.deviceId);
  await assert.rejects(agentCall(config,{operation:'sign',bytes:'aGk='}),/CONSENT_WITHHELD/);
});

test('a device retired by DSH cannot lend its website grant to a new shared device',async t=>{
 const sharedHome=await mkdtemp(join(tmpdir(),'hm-peer-rebind-'));t.after(()=>rm(sharedHome,{recursive:true,force:true}));
 const {agentCall}=await import('../lib/agent.js');
 const {fileSharedDeviceStore}=await import('../lib/shared-device.js');
 const {createDevice}=await import('../lib/device.js');
 const config={sharedHome,serverOrigin:'http://127.0.0.1:1',websiteOrigin:'http://127.0.0.1:2'};
 const store=fileSharedDeviceStore(sharedHome),old=await store.claim(createDevice());
 await seedWebsiteGrant(sharedHome,config);
 await store.forget(old.deviceId);
 const fresh=await store.claim(createDevice());
 const state=await agentCall(config,{operation:'state'});
 assert.equal(state.retiredDeviceId,old.deviceId);
 assert.equal(state.consent.state,'withheld');
 await assert.rejects(agentCall(config,{operation:'sign',bytes:'aGk='}),/CORE_DEVICE_RETIRED/);
 const {consent}=await agentCall(config,{operation:'consent',state:'withheld'});
 await agentCall(config,{operation:'forgetDevice',deviceId:old.deviceId,consentId:consent.consentId});
 await agentCall(config,{operation:'restartOnboarding',consentId:consent.consentId});
 assert.equal((await store.read()).deviceId,fresh.deviceId);
 assert.equal((await agentCall(config,{operation:'state'})).consent.consentId,null);
});
