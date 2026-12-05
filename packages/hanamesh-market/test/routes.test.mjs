import test from'node:test';import assert from'node:assert/strict';import{createServer}from'node:http';import{createMarketHandler}from'../src/routes.js';
test('Market routes admit only DSH-authenticated callers and explicit JSON writes, excluding application iframes',async t=>{const calls=[],service={list:async input=>{calls.push(input);return{items:[],page:1,totalPages:0};},prepare:async input=>{calls.push(input);return{};}};const server=createServer(createMarketHandler({service,connection:{requestRejection:req=>req.headers.authorization==='Bearer fixture'?undefined:{status:401}}}));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));const base='http://127.0.0.1:'+server.address().port,headers={authorization:'Bearer fixture'};assert.equal((await fetch(base+'/hanamesh/market/catalog')).status,403);assert.equal((await fetch(base+'/hanamesh/market/catalog',{headers:{...headers,'sec-fetch-dest':'iframe'}})).status,403);assert.equal(calls.length,0);assert.equal((await fetch(base+'/hanamesh/market/catalog',{headers})).status,200);assert.deepEqual(calls,[{}]);assert.equal((await fetch(base+'/hanamesh/market/catalog?page=1&page=2',{headers})).status,400);const post={method:'POST',headers:{...headers,'content-type':'application/json'},body:'{}'};assert.equal((await fetch(base+'/hanamesh/market/prepare',post)).status,403);assert.equal(calls.length,1);assert.equal((await fetch(base+'/hanamesh/market/prepare',{...post,headers:{...post.headers,'x-hanamesh-client':'market-v1'}})).status,200);assert.equal(calls.length,2);assert.equal((await fetch(base+'/hanamesh/market/prepare?extra=x',{...post,headers:{...post.headers,'x-hanamesh-client':'market-v1'}})).status,403);assert.equal(calls.length,2);});

test('Market registers its client suite read without the retired website bridge',async()=>{
 const {apply}=await import('../src/index.js');
 const {initialState}=await import('../src/service.js');
 const paths=[],cleanups=[];
 const ctx={
  effect(run){cleanups.push(run());},
  inject(){return{dispose(){}};},
  storageDomain:{async open(){return{global:{get:initialState},close(){}};}},
  connection:{requestRejection(){}},
  webServer:{register({path}){paths.push(path);return()=>{};}},
  provide(){return()=>{};},
 };
 try{
  await apply(ctx);
  assert.ok(paths.includes('/hanamesh/market/suite'));
  assert.equal(new Set(paths).size,paths.length);
  assert.deepEqual(paths.filter(path=>!path.startsWith('/hanamesh/market/')||path.includes('handoff')),[]);
 }finally{for(const cleanup of cleanups.reverse())await cleanup();}
});

test('confirm, claim status, popularity and market-history keep the native authorization, CSRF and input gates',async t=>{
 const calls=[];
 const service={
  confirm(input){calls.push(input);return {action:'installedOnHost'};},
  claimStatus(id){calls.push(['claim',id]);return {claimable:true};},
  popularity(ids){calls.push(['popularity',ids]);return {items:[]};},
  marketHistory(ids){calls.push(['market',ids]);return {items:[]};},
 };
 const server=createServer(createMarketHandler({service,connection:{requestRejection:req=>
  req.headers.authorization==='Bearer fixture'?undefined:{status:401}}}));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port+'/hanamesh/market/';
 const auth={authorization:'Bearer fixture'};
 const write=(path,input,headers={...auth,'x-hanamesh-client':'market-v1'})=>fetch(base+path,{
  method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify(input),
 });
 const claim='claim-status?itemId=fixture';
 assert.equal((await fetch(base+claim)).status,403);
 assert.equal((await fetch(base+claim,{headers:{...auth,'sec-fetch-dest':'iframe'}})).status,403);
 assert.equal((await fetch(base+claim+'&itemId=other',{headers:auth})).status,400);
 assert.equal((await fetch(base+claim+'&origin=https://wrong.example',{headers:auth})).status,400);
 assert.equal((await write('claim-status',{itemId:'fixture'})).status,405);
 const claimResult=await fetch(base+claim,{headers:auth});
 assert.equal(claimResult.status,200);
 assert.equal((await claimResult.json()).claimable,true);
 assert.equal((await fetch(base+'popularity?hanaIds=a')).status,403);
 assert.equal((await fetch(base+'market-history?hanaIds=a',{headers:auth})).status,200);
 assert.equal((await fetch(base+'market-history?hanaIds=a&x=1',{headers:auth})).status,400);
 assert.equal((await write('confirm',{reviewId:'review',install:'host'},auth)).status,403,'CSRF header required');
 assert.equal((await write('confirm',{reviewId:'review',install:'other'})).status,400);
 assert.equal((await write('confirm',{reviewId:'review',extra:true})).status,400);
 assert.equal((await write('confirm',{reviewId:'review'})).status,200);
 assert.equal((await write('confirm',{reviewId:'review',install:'host'})).status,200);
 assert.deepEqual(calls,[['claim','fixture'],['market',['a']],{reviewId:'review'},{reviewId:'review',install:'host'}]);
});

test('failed Host confirmation returns the DSH failure kind and code without package logs', async t => {
 const {installOnHost}=await import('../src/service.js');
 const review={target:{source:'npm',name:'fixture',version:'1.0.0'},install:{spec:'fixture@1.0.0',version:'1.0.0'}};
 const manager={result:{},async installBundle(){return this.result;}};
 const service={confirm:()=>installOnHost(manager,review)};
 const server=createServer(createMarketHandler({service,connection:{requestRejection(){}}}));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const url='http://127.0.0.1:'+server.address().port+'/hanamesh/market/confirm';
 const request={method:'POST',headers:{'content-type':'application/json','x-hanamesh-client':'market-v1'},body:'{"reviewId":"fixture","install":"host"}'};
 const failure={changed:false,application:'failed',stage:'install',error:{code:'DSH_PLUGIN_FAILED'}};
 manager.result={...failure,packageResult:{kind:'network',output:'private process output'}};
 const known=await fetch(url,request);
 assert.equal(known.status,409);
 assert.deepEqual((await known.json()).error,{code:'DSH_PLUGIN_FAILED',kind:'network'});
 manager.result={...failure,packageResult:{kind:'unlisted'}};
 const future=await fetch(url,request);
 assert.deepEqual((await future.json()).error,{code:'DSH_PLUGIN_FAILED',kind:'unlisted'});
 manager.result={...failure,packageResult:{kind:{output:'private process output'}}};
 const malformed=await fetch(url,request);
 assert.deepEqual((await malformed.json()).error,{code:'DSH_PLUGIN_FAILED'});
});
