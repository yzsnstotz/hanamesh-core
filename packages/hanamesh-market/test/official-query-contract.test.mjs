import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createCatalogClient} from '../src/catalog.js';
import {createMarketHandler} from '../src/routes.js';
import {createMarketService,initialState} from '../src/service.js';
import {catalogPage} from '../tests/fixtures/catalog-u2.mjs';

// Provider-owned examples: catalogPath at the recorded website commit. The gate
// executes that exact provider function against these examples before this test.
const contract=JSON.parse(await readFile(new URL('../tests/fixtures/catalog-official-contract.json',import.meta.url)));
const example=name=>contract.cases.find(row=>row.name===name);
const page=query=>catalogPage([],{
 pageNumber:query.after?2:Number(query.page??1),total:101,nextCursor:query.after?null:'fixture_cursor',
 facets:{
  categories:[{id:'tools',count:101}],channels:[{id:'dsh',count:101}],
  sources:['hanamesh-official','awesome','github','npm'].map(id=>({id,name:id==='hanamesh-official'?'官方':id,count:101})),
 },
});
function sameRequest(actual,name,{fromUi=false}={}){
 const expected=new URL(example(name).catalogPath,'https://catalog.example').searchParams;
 const category=expected.get('category');
 expected.delete('category');if(category)expected.append('categories',category);
 expected.set('searchMode','keyword');expected.set('sort','relevance');
 if(fromUi){
  expected.delete('page');
  if(name==='official-more')expected.set('after','fixture_cursor');
 }
 actual=new URL(actual);
 assert.equal(actual.origin,'https://catalog.example');
 assert.equal(actual.pathname,'/hm/v1/host/catalog/query');
 assert.deepEqual([...actual.searchParams].sort(),[...expected].sort(),`Unified catalog selectors: ${name}`);
}
async function fixture(t){
 const outbound=[];
 const client=createCatalogClient({websiteOrigin:'https://catalog.example',serverOrigin:'https://host.example',fetchImpl:async url=>{
  const parsed=new URL(url);outbound.push(parsed.href);return Response.json(page(Object.fromEntries(parsed.searchParams)));
 }});
 const manager={listBundles:async()=>[]};
 const service=createMarketService({config:{websiteOrigin:'https://catalog.example',serverOrigin:'https://host.example'},
  domain:{global:{get:async()=>initialState()}},manager:()=>manager,
  anchor:new URL('../package.json',import.meta.url),fetchImpl:async url=>{
   const parsed=new URL(url);outbound.push(parsed.href);return Response.json(page(Object.fromEntries(parsed.searchParams)));
  }});
 await service.init();
 const server=createServer(createMarketHandler({service,connection:{requestRejection:()=>undefined}}));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await service.close();await new Promise(resolve=>server.close(resolve));});
 return{client,outbound,base:'http://127.0.0.1:'+server.address().port};
}
function find(node,predicate){
 if(Array.isArray(node)){for(const child of node){const result=find(child,predicate);if(result)return result;}}
 else if(node&&typeof node==='object'){if(predicate(node))return node;return find(node.children,predicate);}
}
test('catalog official booleans match provider examples without changing literal source-ID semantics',async t=>{
 const f=await fixture(t);
 for(const name of ['official','official-filtered','official-more','official-false','source-id','all']){
  const{limit,...query}=example(name).query;await f.client.list(query);sameRequest(f.outbound.at(-1),name);
 }
});
test('local catalog GET decodes explicit official booleans and preserves source IDs',async t=>{
 const f=await fixture(t);
 for(const name of ['official','official-false','source-id']){
  const{limit,...query}=example(name).query;
  const response=await fetch(f.base+'/hanamesh/market/catalog?'+new URLSearchParams(query));
  assert.equal(response.status,200,name);sameRequest(f.outbound.at(-1),name);
 }
});
test('malformed catalog official values are rejected before any outgoing request',async t=>{
 const f=await fixture(t);
 for(const official of ['true','false',0,1,null,[],{}])await assert.rejects(f.client.list({official}),{code:'INVALID_QUERY'});
 for(const value of ['', '1','0','yes','TRUE'])assert.equal((await fetch(f.base+'/hanamesh/market/catalog?official='+value)).status,400);
 assert.equal((await fetch(f.base+'/hanamesh/market/catalog?official=true&official=false')).status,400);
 assert.equal(f.outbound.length,0);
});
