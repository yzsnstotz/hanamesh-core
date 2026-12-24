import test from 'node:test';
import assert from 'node:assert/strict';
import {createMarketService,initialState} from '../src/service.js';
import {bundleIsCard,namedBundle,packageInstallTarget} from '../src/library/github-target.js';
import {marketMessages,marketFactLabels} from '../src/client-locale.js';
import {unknownCatalogDetailSignals} from '../tests/fixtures/catalog-u2.mjs';
const ref='a'.repeat(40),id=n=>`11111111-2222-4333-8444-55555555555${n}`;
const git=(repo,path=null,packageName='shared')=>({source:'github',repo,ref,path,packageName,allowBuild:[]});
const npm={source:'npm',name:'shared',version:'1.0.0',allowBuild:[]};
const card=(n,target,extra={})=>({hanaId:id(n),displayName:'Card '+n,publisher:{name:'Author'},summary:{zh:'简介'},categories:[],channels:['dsh'],sourceLinks:[],
  githubRepo:target.repo??null,repoSubdirectory:target.path??null,npmPackageName:null,signals:unknownCatalogDetailSignals,oneClickInstall:{allowed:true,reason:null},installMethods:[{channel:'dsh',target}],...extra});
const cards=[card(1,git('a/one')),card(2,git('b/two')),card(3,git('a/mono','one')),card(4,git('a/mono','two')),card(5,npm,{githubRepo:'a/one'}),card(6,git('c/caps',null,'Shared'))];
const installed=source=>[{name:'shared',version:'1.0.0',installed:true,availability:'profile',...(source?{source}:{})}];
async function market(t){
  let state=initialState(),rows=[],moved={};const lookups=[];
  const manager={listBundles:async()=>rows,listVersionExemptions:()=>({exemptions:{},warnings:[]})};
  const service=createMarketService({domain:{global:{get:async()=>state,set:async next=>{state=next;}}},manager:()=>manager,anchor:new URL('../package.json',import.meta.url),fetchImpl:async url=>{
    const {hostname,pathname}=new URL(url);
    if(hostname==='raw.githubusercontent.com')return Response.json({name:pathname.startsWith('/c/')?'Shared':'shared',version:'1.0.0',dsh:{bundle:{patch:'./patch.yml'}},engines:{dsh:'>=0.2.0 <0.4.0'}});
    if(hostname==='api.github.com'){lookups.push(pathname);const name=moved[pathname.slice('/repos/'.length)];return name?Response.json({full_name:name}):new Response('{}',{status:404});}
    return Response.json(cards.find(row=>pathname.includes(row.hanaId)));
  }});
  await service.init();t.after(()=>service.close());
  return {service,lookups,setRows:next=>{rows=next;},setMoved:next=>{moved=next;}};
}
test('every card installs its own repository and folder, whatever its name',async t=>{
  const {service}=await market(t);
  for(const [n,spec] of [[1,'github:a/one#'+ref],[2,'github:b/two#'+ref],[3,'github:a/mono#'+ref+'&path:one'],[4,'github:a/mono#'+ref+'&path:two'],[6,'github:c/caps#'+ref]]){
    const review=await service.prepare({itemId:id(n)});assert.equal(review.action,'install');assert.equal(review.install.spec,spec);
  }
});
test('an installed plugin marks only its own card; a same-name card says why it cannot be added',async t=>{
  const {service,setRows}=await market(t);
  for(const [source,own] of [['github:A/One#'+ref,1],['github:a/mono#'+ref+'&path:/two',4],['github:b/two',2]]){
    setRows(installed(source));
    for(const n of [1,2,3,4]){
      const status=(await service.detail(id(n))).nativeInstallation.status;
      assert.equal(status,n===own?'installed':'name-conflict',source+' card '+n);
      if(n===own)assert.equal((await service.prepare({itemId:id(n)})).action,'openPackage');
      else await assert.rejects(service.prepare({itemId:id(n)}),{code:'DSH_NAME_CONFLICT',status:409});
    }
  }
  setRows(installed());assert.equal((await service.detail(id(2))).nativeInstallation.status,'installed','a host without sources keeps the name rule');
});
test('a renamed repository is named as such; without proof from GitHub it stays another plugin',async t=>{
  const {service,setRows,setMoved,lookups}=await market(t);
  const refused=(n,code)=>assert.rejects(service.prepare({itemId:id(n)}),{code,status:409});
  setMoved({'old/one':'A/One','old/mono':'a/mono','x/else':'x/else'});
  setRows(installed('github:old/one'));await refused(1,'DSH_REPOSITORY_RENAMED');await refused(2,'DSH_NAME_CONFLICT');
  setRows(installed('github:old/mono#path:one'));await refused(3,'DSH_REPOSITORY_RENAMED');
  const asked=lookups.length;await refused(4,'DSH_NAME_CONFLICT');assert.equal(lookups.length,asked,'another folder is another plugin');
  setRows(installed('github:x/else'));await refused(1,'DSH_NAME_CONFLICT');
  setRows(installed('github:gone/repo'));await refused(1,'DSH_NAME_CONFLICT');
  assert.match(marketFactLabels.zh.repositoryRenamed,/^仓库改名了，请从新地址重装/);assert.match(marketFactLabels.en.repositoryRenamed,/renamed.*new address/);
});
test('another plugin taking the name after review stops the install instead of replacing it',async t=>{
  const {service,setRows}=await market(t);const review=await service.prepare({itemId:id(1)});
  setRows(installed('github:b/two'));
  await assert.rejects(service.confirm({reviewId:review.reviewId,install:'host'}),{code:'DSH_NAME_CONFLICT'});
});
test('npm, local and other sources are told apart; case-only twins clash only where file names ignore case',()=>{
  const row=source=>installed(source)[0],own=cards[4],other=cards[1];
  assert.equal(bundleIsCard(row('shared@^1.0.0'),own,npm),true);
  assert.equal(bundleIsCard(row('github:a/one'),own,npm),true);assert.equal(bundleIsCard(row('github:b/two'),own,npm),false);
  assert.equal(bundleIsCard(row('shared@^1.0.0'),other,git('b/two')),false);
  assert.equal(bundleIsCard(row('shared@^1.0.0'),{...other,npmPackageName:'shared'},git('b/two')),true);
  for(const source of ['file:/home/me/shared','shared@file:/home/me/x','https://example.test/x.tgz'])assert.equal(bundleIsCard(row(source),own,npm),false,source);
  assert.equal(namedBundle(installed(),'Shared','darwin')?.name,'shared');assert.equal(namedBundle(installed(),'Shared','linux'),undefined);
  assert.equal(packageInstallTarget(git('c/caps',null,'Shared')).packageName,'Shared');
  assert.throws(()=>packageInstallTarget({...npm,name:'Shared'}));
  for(const [language,messages] of Object.entries(marketMessages))assert.ok(messages.nameConflict?.length>40,language);
});
