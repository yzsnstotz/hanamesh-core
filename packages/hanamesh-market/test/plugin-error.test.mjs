import test from 'node:test';
import assert from 'node:assert/strict';
import {createMarketService,initialState} from '../src/service.js';
import {createMarketHandler} from '../src/routes.js';
import {failureCause,hostTooOld,lowestVersion,installFailure} from '../src/market-facts.js';
import {marketFactLabels} from '../src/client-locale.js';
import {unknownCatalogDetailSignals} from '../tests/fixtures/catalog-u2.mjs';

const ref='a'.repeat(40),id='11111111-2222-4333-8444-555555555551',target={source:'github',repo:'a/one',ref,path:null,packageName:'shared',allowBuild:[]};
const card={hanaId:id,displayName:'Card',publisher:{name:'Author'},summary:{zh:'简介'},categories:[],channels:['dsh'],sourceLinks:[],githubRepo:'a/one',repoSubdirectory:null,npmPackageName:null,signals:unknownCatalogDetailSignals,oneClickInstall:{allowed:true,reason:null},installMethods:[{channel:'dsh',target}]};
async function market(t,{usage}={}){
 let state=initialState();const reports=[],hosts=[],f={manifest:{name:'shared',version:'1.0.0',dsh:{bundle:{patch:'./patch.yml'}},engines:{dsh:'>=0.2.0 <0.4.0'}},rows:[],down:false,card,install:async()=>({changed:true,stage:'install',application:'applied',version:'1.0.0'})};
 const manager={listBundles:async()=>f.rows,listVersionExemptions:()=>({exemptions:{},warnings:[]}),installBundle:(...input)=>f.install(...input)};
 const service=createMarketService({domain:{global:{get:async()=>state,set:async next=>{state=next;}}},manager:()=>manager,anchor:new URL('../package.json',import.meta.url),
  usage:()=>usage===undefined?{reportPluginError:async input=>{reports.push(input);return true;}}:usage,
  fetchImpl:async(url,init)=>{const {hostname}=new URL(url);hosts.push((init?.method??'GET')+' '+hostname);if(f.down)throw new TypeError('fetch failed');if(hostname==='raw.githubusercontent.com')return Response.json(f.manifest);return f.card?Response.json(f.card):Response.json({error:{code:'CATALOG_NOT_FOUND'}},{status:404});}});
 await service.init();t.after(()=>service.close());
 const handler=createMarketHandler({service});
 const post=async(path,body)=>{const response=await handler(new Request('http://127.0.0.1/api/hanamesh/market/'+path,{method:'POST',headers:{'content-type':'application/json','x-hanamesh-client':'market-v1'},body:JSON.stringify(body)}));return {status:response.status,...await response.json()};};
 return Object.assign(f,{service,reports,hosts,post});
}
test('a plugin this DSH is too old for says which version it needs, and reports only the code',async t=>{
 const f=await market(t);f.manifest.engines.dsh='>=99.0.0';
 const reply=await f.post('prepare',{itemId:id});
 assert.equal(reply.error.code,'DSH_INCOMPATIBLE');assert.equal(reply.error.host.required,'>=99.0.0');assert.match(reply.error.host.running,/^\d+\.\d+/);assert.equal(reply.error.host.tooOld,true);
 assert.deepEqual(f.reports,[{errorCode:'HOST_TOO_OLD',stage:'install',hanaId:id}]);
 f.manifest.engines.dsh='<0.1.0';assert.equal((await f.post('prepare',{itemId:id})).error.host.tooOld,false,'updating DSH would not help');
 assert.equal(f.reports[1].errorCode,'UNKNOWN');
 for(const text of [marketFactLabels.zh.causes,marketFactLabels.en.causes])for(const key of ['hostOld','hostOther'])for(const part of ['{required}','{running}'])assert.ok(text[key].includes(part));
 for(const text of [marketFactLabels.zh.causes,marketFactLabels.en.causes])assert.ok(text.hostOld.includes('{lowest}'));
});
test('each failed step hands Usage one listed code; a stale page or changed choice hands nothing',async t=>{
 const f=await market(t);const last=()=>f.reports.splice(0);
 f.rows=[{name:'shared',version:'1.0.0',installed:true,availability:'profile',source:'github:b/two'}];await f.post('prepare',{itemId:id});assert.deepEqual(last(),[{errorCode:'NAME_CONFLICT',stage:'install',hanaId:id}]);f.rows=[];
 f.down=true;await f.post('prepare',{itemId:id});assert.equal(last()[0].errorCode,'NETWORK');f.down=false;
 f.manifest.name='other';await f.post('prepare',{itemId:id});assert.equal(last()[0].errorCode,'SOURCE_MISMATCH');f.manifest.name='shared';
 f.card=null;await f.post('prepare',{itemId:id});assert.equal(last()[0].errorCode,'UNKNOWN');f.card=card;
 await f.post('confirm',{reviewId:'gone'});assert.deepEqual(last(),[]);
 const review=await f.post('prepare',{itemId:id});
 f.install=async()=>({changed:false,stage:'install',application:'failed',packageResult:{kind:'permission',output:'EACCES /Users/someone/x'},error:{code:'install-failed',message:'/Users/someone/x'}});
 await f.post('confirm',{reviewId:review.reviewId,install:'host'});assert.deepEqual(last(),[{errorCode:'PERMISSION',stage:'install',hanaId:id}]);
 f.install=async()=>({changed:true,stage:'enable',application:'failed',error:{code:'operation-error'}});
 await f.post('confirm',{reviewId:(await f.post('prepare',{itemId:id})).reviewId,install:'host'});assert.deepEqual(last(),[{errorCode:'UNKNOWN',stage:'load',hanaId:id}],'installed but not started');
});
test('an install the page ran itself is reported once, for the plugin the Host reviewed',async t=>{
 const f=await market(t),failure=(reviewId,extra={})=>f.post('install-failure',{reviewId,errorCode:'NETWORK',stage:'install',...extra});
 const review=await f.post('prepare',{itemId:id});assert.equal((await failure(review.reviewId)).noted,false,'not confirmed yet');
 await f.post('confirm',{reviewId:review.reviewId});
 assert.equal((await failure(review.reviewId,{hanaId:'22222222-2222-4333-8444-555555555551'})).status,400);assert.deepEqual(f.reports,[]);
 assert.equal((await failure(review.reviewId)).noted,true);assert.equal((await failure(review.reviewId)).noted,false);
 const second=await f.post('prepare',{itemId:id});await f.post('confirm',{reviewId:second.reviewId});await failure(second.reviewId,{errorCode:'UNKNOWN',stage:'load'});
 assert.deepEqual(f.reports,[{hanaId:id,stage:'install',errorCode:'NETWORK'},{hanaId:id,stage:'load',errorCode:'UNKNOWN'}]);
 assert.deepEqual([...new Set(f.hosts)].sort(),['GET api.hanamesh.com','GET raw.githubusercontent.com'],'Market itself sends no report');
});
test('a missing, older or failing Usage never changes an install',async t=>{
 for(const usage of [null,{},{reportPluginError(){throw Error('x');}},{reportPluginError:async()=>{throw Error('x');}}]){
  const f=await market(t,{usage});f.manifest.name='other';assert.equal((await f.post('prepare',{itemId:id})).error.code,'PACKAGE_IDENTITY_CHANGED');
 }
});
test('failures are named only when recognized',()=>{
 for(const [error,cause,errorCode] of [[{code:'WHAT_IS_THIS'},'unknown','UNKNOWN'],[{},'unknown','UNKNOWN'],[{code:'NOT_INSTALLABLE'},'unlisted','UNKNOWN'],[{kind:'permission'},'permission','PERMISSION'],[{kind:'timeout'},'network','NETWORK'],
  [{code:'DSH_REGISTRY_UNAVAILABLE',status:503},'unknown','UNKNOWN'],[{code:'DSH_REPOSITORY_RENAMED'},'name','NAME_CONFLICT'],[{code:'CATALOG_CHANGED'},'changed',null],[{code:'INVALID_ORIGIN'},'address',null],[{code:'INVALID_REGISTRY'},'address',null],[{code:'INVALID_QUERY'},'query',null],[{code:'DSH_INCOMPATIBLE'},'unknown','UNKNOWN']])
  assert.deepEqual(failureCause(error),{cause,errorCode},JSON.stringify(error));
 const outcome=installFailure({error:{code:'incompatible-version',incompatible:[{runtimeVersion:'0.3.1',requirements:{'engines.dsh':'>=0.4.0'}}]}},()=>false);
 assert.deepEqual(outcome.host,{required:'>=0.4.0',running:'0.3.1',tooOld:true});assert.equal(failureCause(outcome).errorCode,'HOST_TOO_OLD');
 for(const [running,range,old] of [['0.3.1','>=0.4.0',true],['0.3.1','>=0.2.0 <0.3.0 || >=0.4.0',false],['0.7.0','^0.5.0',false],['0.4.0-rc.1','>=0.4.0',true],['0.3.1','*',false],['0.3.1',undefined,false]])assert.equal(hostTooOld(running,range),old,running+' '+range);
 for(const key of ['source','unlisted','permission','network','changed','address','query','unknown'])assert.ok(marketFactLabels.zh.causes[key]&&marketFactLabels.en.causes[key],key);
 for(const text of [marketFactLabels.zh.causes,marketFactLabels.en.causes])assert.match(text.unknown,/\{code\}/);
});

test('the version to update to is the lowest one any alternative allows',()=>{
 for(const [range,lowest] of [['>=9.0.0','9.0.0'],['^1.2.0 || ^2.0.0','1.2.0'],['^2.0.0 || >=1.2.0 <1.5.0','1.2.0'],['>=0.4.0-rc.1','0.4.0-rc.1'],['>=1.0.0 >=1.1.0','1.1.0'],['1.4','1.4'],['>=0.4.0+b1','0.4.0'],['>1.0.0',null],['*',null]])assert.equal(lowestVersion(range),lowest,range);
});

test('several requirements hold together: one too new for this DSH is enough, and the highest one is what to update to',()=>{
 const long=Array.from({length:60},(_,n)=>'^0.1.'+n).join(' || ')+' || ^0.4.0';assert.ok(long.length>500);
 for(const [running,range,old,lowest] of [['0.3.1','^0.4.0 || ^0.5.0 ∩ >=0.5.0',true,'0.5.0'],['0.3.1','^0.2.0 || ^0.3.0 ∩ >=0.4.0',true,'0.4.0'],['0.3.1','>=0.2.0 ∩ ^0.3.0',false,'0.3.0'],['0.3.1','* ∩ >=0.4.0',true,'0.4.0'],['0.3.1','<0.9.0 ∩ >=0.4.0',true,'0.4.0'],['0.3.1','>0.4.0 ∩ >=0.4.0',true,null],
  ['0.3.1',Array.from({length:40},(_,n)=>'>=0.4.'+n).join(' ∩ '),true,'0.4.39']]){assert.equal(hostTooOld(running,range),old,range);assert.equal(lowestVersion(range),lowest,range);}
 const outcome=installFailure({error:{code:'incompatible-version',incompatible:[{runtimeVersion:'0.3.1',requirements:{'engines.dsh':'>=0.4.0',peer:'>=0.5.0'}}]}},()=>false);
 assert.equal(outcome.host.tooOld,true);assert.equal(lowestVersion(outcome.host.required),'0.5.0');
 const mixed=installFailure({error:{code:'incompatible-version',incompatible:[{runtimeVersion:'0.3.1',requirements:{'engines.dsh':'^0.3.0',peer:'>=0.5.0'}}]}},()=>false);
 assert.equal(mixed.host.tooOld,true);assert.equal(lowestVersion(mixed.host.required),'0.5.0');
});
