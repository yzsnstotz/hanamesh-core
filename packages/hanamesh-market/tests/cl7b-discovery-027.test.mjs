import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {loadClient} from './fixtures/client-loader.mjs';
import {discoveryFixture} from './fixtures/discovery-031.mjs';
const fixture=async name=>JSON.parse(await readFile(new URL('./fixtures/discovery-027/'+name+'.json',import.meta.url),'utf8'));
const text=n=>n==null?'':Array.isArray(n)?n.map(text).join(' '):typeof n==='object'?text(n.children):String(n);
function find(n,p){if(!n)return;if(Array.isArray(n)){for(const child of n){const found=find(child,p);if(found)return found;}}else if(typeof n==='object'){if(p(n))return n;return find(n.children,p);}}
const client=()=>loadClient();
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};

test('AD27-07/09: cursor listing keeps all provider metadata and ordering, returns opaque next and resets after on a new query',async()=>{
 const m=await client(),page=await discoveryFixture('list'),calls=[],cursor='opaque +/%?日本語=';
 page.next=cursor;page.items=[page.items[1],page.items[0]];
 const second={...page,next:null,items:[{...page.items[0],hanaId:'last'}]};
 const store=m.createNativeMarketListing({pagination:'cursor',readPage:async(query)=>{calls.push(query);return calls.length===2?second:page;},listBundles:async()=>[]});
 await store.load({domain:'office',after:'stale'});
 assert.equal(store.snapshot().status,'ready');
 for(const key of ['next','total','capped','projection','window','domains','subdivisions','phase'])assert.deepEqual(store.snapshot()[key],page[key],key);
 assert.deepEqual(store.snapshot().items,page.items);assert.equal(store.snapshot().hasMore,true);
 assert.equal('after' in calls[0],false);assert.equal('page' in calls[0],false);
 await store.more();assert.equal(calls[1].after,cursor);assert.equal(store.snapshot().hasMore,false);
 assert.deepEqual(store.snapshot().items.map(row=>row.hanaId),[...page.items.map(row=>row.hanaId),'last']);
 await store.load({domain:'code',after:cursor});assert.equal('after' in calls[2],false);assert.deepEqual(store.snapshot().items,page.items);store.dispose();
});

test('AD27-08/10/11: failed next retains coherent snapshot; explicit retry and stale response never trigger refresh or local reassessment',async()=>{
 const m=await client(),page=await fixture('list'),pending=deferred(),calls=[];page.next='next';
 const store=m.createNativeMarketListing({pagination:'cursor',listBundles:async()=>[],readPage:async(query,options)=>{calls.push({query,signal:options.signal});if(calls.length===2)throw Error('UPSTREAM_UNAVAILABLE');if(calls.length===4)return pending.promise;return page;}});
 await store.load({domain:'office'});const before=store.snapshot();await store.more();
 assert.equal(store.snapshot().status,'error');for(const key of ['items','projection','next','total','capped','window','domains','answered'])assert.deepEqual(store.snapshot()[key],before[key],key);
 assert.equal(calls.length,2);await store.retry();assert.equal(calls.length,3);assert.equal(calls[2].query.after,'next');
 const old=store.load({domain:'code'});await Promise.resolve();const current=store.load({domain:'office'});await current;
 pending.resolve({...page,projection:{...page.projection,watermark:'stale'},items:[]});await old;
 assert.equal(calls[3].signal.aborted,true);assert.deepEqual(store.snapshot().projection,page.projection);assert.equal(store.snapshot().items[0].score.assessedAt,page.items[0].score.assessedAt);assert.equal(calls.length,5);store.dispose();
});
