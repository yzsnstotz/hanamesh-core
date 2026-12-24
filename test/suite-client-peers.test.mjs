import {runOnPage} from './fixtures/page.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const hold=(store,p,signal)=>{const lease=store.open(p,signal);return lease.ok?lease.closed.then(()=>({ok:false})):Promise.resolve(lease)};
const backend=await import('../lib/suite/client-peers.js').catch(()=>({}));
const payload=(reactVersion='18.3.1')=>({protocol:2,pageId:'page0000000000001',activationId:'active0000000001',generation:1,reactVersion});
const open=()=>{assert.equal(typeof backend.ClientPeerLeases,'function','lifecycle-owned renderer facts must be available');return new backend.ClientPeerLeases(true);};
test('renderer facts require an active invocation and abort withdraws exactly its lease',async()=>{const store=open();assert.equal(store.snapshot().reason,'CORE_SUITE_CLIENT_PEER_NOT_CONNECTED');const a=new AbortController(),b=new AbortController();const initial=store.snapshot().contextId;const pa=hold(store,payload(),a.signal);assert.equal(store.snapshot().reactVersion,'18.3.1');const active=store.snapshot().contextId;assert.notEqual(active,initial);const pb=hold(store,payload(),b.signal);a.abort();await pa;assert.equal(store.snapshot().status,'known');assert.notEqual(store.snapshot().contextId,active);b.abort();await pb;assert.equal(store.snapshot().status,'unknown');store.close();});
test('conflicting pages are unknown; withdrawing conflict restores current observation',async()=>{const store=open(),a=new AbortController(),b=new AbortController();const pa=hold(store,payload(),a.signal),pb=hold(store,payload('19.0.0'),b.signal);assert.equal(store.snapshot().reason,'CORE_SUITE_CLIENT_PEER_CONFLICT');b.abort();await pb;assert.equal(store.snapshot().reactVersion,'18.3.1');store.close();await pa;assert.equal(store.snapshot().reason,'CORE_SUITE_CLIENT_PEER_DISPOSED');});
test('already-aborted, malformed and post-disposal calls never publish a fact',async()=>{const store=open(),a=new AbortController();a.abort();assert.equal((await hold(store,payload(),a.signal)).ok,false);for(const p of [{...payload(),protocol:0},{...payload(),protocol:3},{...payload(),protocol:'2'},{...payload(),generation:0},{...payload(),reactVersion:'not-semver'},{...payload(),extra:true},{...payload(),pageId:'x'.repeat(200)},null])assert.equal((await hold(store,p,new AbortController().signal)).ok,false);assert.equal(store.snapshot().status,'unknown');store.close();assert.equal((await hold(store,payload(),new AbortController().signal)).ok,false);assert.equal(new backend.ClientPeerLeases(false).snapshot().reason,'CORE_SUITE_CLIENT_PEER_CAPABILITY_UNAVAILABLE');});
const tick=()=>new Promise(r=>setImmediate(r));
async function clientFixture(random=globalThis.crypto){
 let client,generation={id:1,host:{home:'DO_NOT_REPORT_HOME'}},listener;
 const events=new EventTarget(),calls=[],aborts=[];
 const connection={generation:{getSnapshot:()=>generation,subscribe:fn=>{listener=fn;return()=>{listener=undefined;};}}};
 const doFetch=(path,init)=>{const payload=JSON.parse(init.body),signal=init.signal;calls.push({path,payload,signal,credentials:init.credentials});return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>{aborts.push(payload.activationId);reject(new DOMException('aborted','AbortError'));},{once:true}));};
 runOnPage(await readFile('lib/client.js','utf8'),{window:{__ModuleLoader__:{load:s=>client=s.factory(()=>({version:'18.3.1'}))}},crypto:random,AbortController,console});
 assert.equal(typeof client.startClientPeerLease,'function','normal external React client must own the generation lease');
 return {start:()=>client.startClientPeerLease(connection,events,doFetch),calls,aborts,events,change(value){generation=value;listener?.();},client};
}
test('normal browser bundle observes actual external React and owns disconnect/reconnect/disposal',async()=>{const f=await clientFixture(),stop=f.start();assert.equal(f.calls.length,1);assert.equal(f.calls[0].payload.reactVersion,'18.3.1');assert.doesNotMatch(JSON.stringify(f.calls[0].payload),/DO_NOT_REPORT_HOME/);f.change({id:1});assert.equal(f.calls.length,1);f.change(undefined);assert.equal(f.calls[0].signal.aborted,true);f.change({id:2});assert.equal(f.calls.length,2);assert.notEqual(f.calls[0].payload.activationId,f.calls[1].payload.activationId);stop();await tick();assert.equal(f.calls[1].signal.aborted,true);f.change({id:3});assert.equal(f.calls.length,2);});
test('BFCache pageshow establishes a new lease at the same generation and missing old capability is harmless',async()=>{const f=await clientFixture(),stop=f.start();f.events.dispatchEvent(new Event('pagehide'));assert.equal(f.calls[0].signal.aborted,true);f.events.dispatchEvent(new Event('pageshow'));assert.equal(f.calls.length,2);assert.equal(f.calls[1].payload.generation,1);assert.notEqual(f.calls[0].payload.activationId,f.calls[1].payload.activationId);f.events.dispatchEvent(new Event('pageshow'));assert.equal(f.calls.length,2);stop();assert.doesNotThrow(()=>f.client.startClientPeerLease({},f.events)());});

test('a LAN page without randomUUID still establishes a lease', async()=>{
 const f=await clientFixture({getRandomValues:bytes=>crypto.getRandomValues(bytes)});
 const stop=f.start();try{
 const {pageId,activationId}=f.calls[0].payload;
 for(const value of [pageId,activationId])assert.match(value,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
 assert.notEqual(pageId,activationId);
 }finally{stop();}
});
