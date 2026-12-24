import test from 'node:test';
import assert from 'node:assert/strict';
import {createMarketService,initialState} from '../src/service.js';
import {installedCard,namedBundle,packageInstallTarget} from '../src/library/github-target.js';
import {marketMessages,marketFactLabels} from '../src/client-locale.js';
import {unknownCatalogDetailSignals} from '../tests/fixtures/catalog-u2.mjs';
const ref='a'.repeat(40),id=n=>`11111111-2222-4333-8444-55555555555${n}`;
const git=(repo,path=null,packageName='shared')=>({source:'github',repo,ref,path,packageName,allowBuild:[]});
const npm={source:'npm',name:'shared',version:'1.0.0',allowBuild:[]};
const card=(n,target,extra={})=>({hanaId:id(n),displayName:'Card '+n,publisher:{name:'Author'},summary:{zh:'简介'},categories:[],channels:['dsh'],sourceLinks:[],
  githubRepo:target.repo??null,repoSubdirectory:target.path??null,npmPackageName:null,signals:unknownCatalogDetailSignals,oneClickInstall:{allowed:true,reason:null},installMethods:[{channel:'dsh',target}],...extra});
const cards=[card(1,git('a/one')),card(2,git('b/two')),card(3,git('a/mono','one')),card(4,git('a/mono','two')),card(5,npm,{githubRepo:'a/one'}),card(6,git('c/caps',null,'Shared'))];
const installed=source=>[{name:'shared',version:'1.0.0',installed:true,availability:'profile',...(source?{source}:{})}];
async function market(t,owners=null){
  let state=initialState(),rows=[],moved={};const lookups=[],tables=[];
  const manager={listBundles:async()=>rows,listVersionExemptions:()=>({exemptions:{},warnings:[]})};
  const service=createMarketService({domain:{global:{get:async()=>state,set:async next=>{state=next;}}},manager:()=>manager,anchor:new URL('../package.json',import.meta.url),fetchImpl:async url=>{
    const {hostname,pathname}=new URL(url);
    if(hostname==='raw.githubusercontent.com')return Response.json({name:pathname.startsWith('/c/')?'Shared':'shared',version:'1.0.0',dsh:{bundle:{patch:'./patch.yml'}},engines:{dsh:'>=0.2.0 <0.4.0'}});
    if(pathname==='/v1/indexer/dsh-catalog'){tables.push(pathname);return owners?Response.json({schemaVersion:1,plugins:owners}):new Response('{}',{status:503});}
    if(hostname==='api.github.com'){lookups.push(pathname);const name=moved[pathname.slice('/repos/'.length)];return name?Response.json({full_name:name}):new Response('{}',{status:404});}
    return Response.json(cards.find(row=>pathname.includes(row.hanaId)));
  }});
  await service.init();t.after(()=>service.close());
  return {service,lookups,tables,setRows:next=>{rows=next;},setMoved:next=>{moved=next;}};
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
});
test('a bundle DSH gives no source for is nobody\'s: the card says so instead of claiming it',async t=>{
  const {service,setRows}=await market(t);setRows(installed());
  for(const n of [1,2,3,5]){
    assert.equal((await service.detail(id(n))).nativeInstallation.status,'source-unknown','card '+n);
    await assert.rejects(service.prepare({itemId:id(n)}),{code:'DSH_SOURCE_UNKNOWN',status:409});
  }
  assert.match(marketFactLabels.zh.sourceUnknown,/认不出/);assert.match(marketFactLabels.en.sourceUnknown,/cannot tell/);
});
test('an npm install belongs to the one card the server names as the package owner',async t=>{
  const row=(n,npmOwner)=>({hanaId:id(n),packageName:'shared',githubRepo:null,repoSubdirectory:null,npmOwner});
  const {service,setRows,tables}=await market(t,[row(2,false),row(5,true),row(1,false)]);
  setRows(installed('github:a/one'));await service.detail(id(1));assert.equal(tables.length,0,'a repository answers for itself');
  setRows(installed('shared@^1.0.0'));
  for(const [n,status] of [[5,'installed'],[1,'name-conflict'],[2,'name-conflict'],[4,'name-conflict']])
    assert.equal((await service.detail(id(n))).nativeInstallation.status,status,'card '+n);
  await assert.rejects(service.prepare({itemId:id(2)}),{code:'DSH_NAME_CONFLICT'});assert.equal(tables.length,1,'read once');
  const nobody=await market(t,[row(2,false),row(5,false)]);nobody.setRows(installed('shared@1.0.0'));
  assert.equal((await nobody.service.detail(id(5))).nativeInstallation.status,'source-unknown','a table that names no owner proves nothing');
  const offline=await market(t);offline.setRows(installed('shared@1.0.0'));
  assert.equal((await offline.service.detail(id(5))).nativeInstallation.status,'source-unknown');
  await assert.rejects(offline.service.prepare({itemId:id(2)}),{code:'DSH_SOURCE_UNKNOWN'});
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
  const row=source=>installed(source)[0],own=cards[4],other={...cards[1],npmPackageName:'shared'},owners=new Map([['shared',own.hanaId]]);
  const matched={...own,installMethods:[{channel:'dsh',kind:'npm',target:npm,npmOwnership:{status:'matched',repository:'a/one'}}]};
  for(const source of ['shared@^1.0.0','shared']){
    assert.equal(installedCard(row(source),own,npm,owners),'own');assert.equal(installedCard(row(source),other,git('b/two'),owners),'other');
    for(const table of [null,new Map()]){assert.equal(installedCard(row(source),matched,npm,table),'own');assert.equal(installedCard(row(source),other,git('b/two'),table),'unknown');}
  }
  assert.equal(installedCard({...row(),availability:'installation',installed:false},own,npm,owners),'own','DSH ships it under its npm name');
  assert.equal(installedCard({...row(),update:'registry'},own,npm,owners),'own');assert.equal(installedCard(row(),own,npm,owners),'unknown');
  assert.equal(installedCard(row('github:a/one'),own,npm),'own');assert.equal(installedCard(row('github:b/two'),own,npm),'other');
  assert.equal(installedCard(row('github:a/one'),{...own,githubRepo:null},npm),'unknown');
  for(const source of ['file:/home/me/shared','shared@file:/home/me/x','https://example.test/x.tgz'])assert.equal(installedCard(row(source),own,npm,owners),'other',source);
  assert.equal(namedBundle(installed(),'Shared','darwin')?.name,'shared');assert.equal(namedBundle(installed(),'Shared','linux'),undefined);
  assert.equal(packageInstallTarget(git('c/caps',null,'Shared')).packageName,'Shared');
  assert.throws(()=>packageInstallTarget({...npm,name:'Shared'}));
  for(const [language,messages] of Object.entries(marketMessages))assert.ok(messages.nameConflict?.length>40,language);
});
