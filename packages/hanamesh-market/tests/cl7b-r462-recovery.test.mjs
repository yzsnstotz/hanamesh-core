import test from 'node:test';
import assert from 'node:assert/strict';
import {createMarketDiscoveryState,createNativeMarketListing} from '../src/client-state.js';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const text=n=>n==null?'':Array.isArray(n)?n.map(text).join(' '):typeof n==='object'?text(n.children):String(n);
function find(n,p){if(Array.isArray(n)){for(const c of n){const v=find(c,p);if(v)return v;}}else if(n&&typeof n==='object'){if(p(n))return n;return find(n.children,p);}}
test('R462-F01 all failed accepted batches recover, partial recovery retains the error and retries only remaining IDs',async t=>{
 const ids=Array.from({length:250},(_,i)=>id(i+1)),requests=[];let mode='offline',catalogReads=0;
 const listing=createNativeMarketListing({readPage:async({page})=>{catalogReads++;return{items:ids.slice((page-1)*50,page*50).map(hanaId=>({hanaId,displayName:hanaId})),page,totalPages:5,nativeBundles:[],facets:{sources:[{id:'original',count:250}]}};}});
 const d=createMarketDiscoveryState({read:async(kind,{hanaIds})=>{assert.equal(kind,'fields');requests.push([...hanaIds]);if(mode==='offline'||mode==='partial'&&hanaIds.includes(id(201)))throw Error('FIELDS_OFFLINE');return{items:hanaIds.map(hanaId=>({hanaId,score:{displayTotal:8.6}}))};}});t.after(()=>{listing.dispose();d.dispose();});
 await listing.load({q:'original'});await d.fields(listing.snapshot().acceptedBatch.map(row=>row.hanaId));for(let page=2;page<=5;page++){await listing.more();await d.fields(listing.snapshot().acceptedBatch.map(row=>row.hanaId));}
 const legacy=structuredClone(listing.snapshot());assert.match(d.snapshot().errors.fields,/FIELDS_OFFLINE/);assert.equal(Object.keys(d.snapshot().fields).length,0);
 mode='partial';await d.retry('fields');assert.equal(Object.keys(d.snapshot().fields).length,200);assert.match(d.snapshot().errors.fields,/FIELDS_OFFLINE/,'unrecovered IDs must retain explicit retry');
 const before=requests.length;mode='online';await d.retry('fields');assert.deepEqual(requests.slice(before),[ids.slice(200)]);assert.deepEqual(Object.keys(d.snapshot().fields),ids);assert.equal(d.snapshot().errors.fields,undefined);
 assert(requests.every(ids=>ids.length<=200));assert.deepEqual(requests.slice(0,2),[ids.slice(0,50),ids.slice(50,100)]);assert.equal(catalogReads,5,'discovery retry must not replay old catalog/search');assert.deepEqual(listing.snapshot(),legacy,'members/order/page/facets/native facts remain unchanged');
});
