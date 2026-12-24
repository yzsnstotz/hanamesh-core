import test from 'node:test';
import assert from 'node:assert/strict';
import {blockedBuilds,settledNativeInstall} from '../src/market-facts.js';
import {createMarketService,initialState} from '../src/service.js';
import {createMarketHandler} from '../src/routes.js';
import {marketMessages} from '../src/client-locale.js';
import {unknownCatalogDetailSignals} from './fixtures/catalog-u2.mjs';
import {all,expand,find,installable,market,page,text} from './fixtures/market-page.mjs';

const SCRIPT='protobufjs@7.6.6',COMMIT='a'.repeat(40),GIT=`fixture-git@git+https://github.com/maker/fixture-git.git#${COMMIT}`;
const ignored=(...names)=>`[ERR_PNPM_IGNORED_BUILDS] Ignored build scripts: ${names.join(', ')}\n\nRun "pnpm approve-builds"`;
const refusedGit=key=>`[ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED] The git-hosted package needs to execute build scripts\nallowBuilds:\n  ${key}: true\n`;
const blocked=(output,...pendingBuilds)=>({changed:false,application:'failed',stage:'install',error:{code:'operation-error'},packageResult:{exitCode:1,kind:'build-blocked',output},pendingBuilds});
const applied={changed:true,application:'applied',stage:'enable',version:'1.0.0'};

/** The Host half behind its real route, over a scripted DSH plugin manager. */
async function host(t,{answers,git=false,enabled=true}){
 const name=git?'fixture-git':'fixture-npm',target=git?{source:'github',repo:'maker/fixture-git',ref:COMMIT,path:null,packageName:name,allowBuild:[]}:{source:'npm',name,version:'1.0.0',allowBuild:[]};
 const item={hanaId:'11111111-2222-4333-8444-555555555555',displayName:'Fixture',categories:[],signals:unknownCatalogDetailSignals,oneClickInstall:{allowed:true},installMethods:[{channel:'dsh',target}]};
 let state=initialState(),installed=false;const installs=[];
 const manager={listVersionExemptions:()=>({exemptions:{},warnings:[]}),inspect:async()=>({status:'accepted',registry:'https://registry.example/'}),
  listBundles:async()=>installed?[{name,version:'1.0.0',installed:true,enabled,availability:'profile'}]:[],
  installBundle:async(spec,options)=>{installs.push([spec,options.approvedBuilds]);const answer=await answers.shift();installed=answer.changed;return answer;}};
 const service=createMarketService({domain:{global:{get:async()=>state,set:async next=>{state=next;}}},manager:()=>manager,anchor:new URL('../package.json',import.meta.url),
  fetchImpl:async url=>Response.json(new URL(url).pathname.startsWith('/v1/indexer/')?item:{name,version:'1.0.0',dsh:{bundle:{patch:'./patch.yml'}}})});
 await service.init();t.after(()=>service.close());
 const handler=createMarketHandler({service});
 const post=async(path,body)=>{const response=await handler(new Request('http://127.0.0.1/api/hanamesh/market/'+path,{method:'POST',headers:{'content-type':'application/json','x-hanamesh-client':'market-v1'},body:JSON.stringify(body)}));return [response.status,await response.json()];};
 const start=async()=>(await post('confirm',{reviewId:(await post('prepare',{itemId:item.hanaId}))[1].reviewId,install:'host'}));
 return {post,start,installs,service};
}

test('only names this run reported are asked about; an undecided name of an earlier cancelled install or another failure is not',()=>{
 assert.deepEqual(blockedBuilds(blocked(ignored(SCRIPT),'esbuild',SCRIPT)),[SCRIPT]);
 assert.deepEqual(blockedBuilds(blocked(refusedGit(GIT),'esbuild',GIT)),[GIT]);
 assert.deepEqual(blockedBuilds(blocked('Ignored build scripts in an unknown wording','esbuild')),[],'an older undecided name is never offered for this install');
 assert.deepEqual(blockedBuilds(blocked(ignored('es\u202ebuild',SCRIPT),'es\u202ebuild',SCRIPT)),[SCRIPT]);
 assert.deepEqual(blockedBuilds({...blocked('','esbuild'),packageResult:{kind:'network',output:ignored('esbuild')+'ECONNRESET'}}),[]);
 assert.deepEqual(blockedBuilds({error:{diagnostic:ignored(SCRIPT)},pendingBuilds:['esbuild',SCRIPT]}),[SCRIPT],'the failure text alone names it too');
});

test('a dependency script: the first install changes nothing, the reported names go back unchanged, the bundle is read back',async t=>{
 const h=await host(t,{answers:[blocked(ignored(SCRIPT),SCRIPT),applied]});
 const [status,asked]=await h.start();
 assert.equal(status,200);assert.equal(asked.action,'approveBuilds');assert.deepEqual(asked.builds,[SCRIPT]);
 const [,done]=await h.post('confirm',{reviewId:asked.reviewId,install:'host',approvedBuilds:asked.builds});
 assert.equal(done.action,'installedOnHost');
 assert.deepEqual(h.installs,[['fixture-npm@1.0.0',undefined],['fixture-npm@1.0.0',[SCRIPT]]]);
 assert.equal((await h.post('confirm',{reviewId:asked.reviewId,install:'host',approvedBuilds:asked.builds}))[1].error.code,'CONFIRMATION_STALE','one use');
});

test('a GitHub package that builds itself keeps its commit-bound name, and names found later are asked about again',async t=>{
 const h=await host(t,{git:true,answers:[blocked(refusedGit(GIT),GIT),blocked(ignored('node-pty@1.1.0'),'node-pty@1.1.0'),applied]});
 const [,first]=await h.start();assert.deepEqual(first.builds,[GIT]);
 const [,second]=await h.post('confirm',{reviewId:first.reviewId,install:'host',approvedBuilds:first.builds});
 assert.equal(second.action,'approveBuilds');assert.deepEqual(second.builds,['node-pty@1.1.0']);
 assert.equal((await h.post('confirm',{reviewId:second.reviewId,install:'host',approvedBuilds:second.builds}))[1].action,'installedOnHost');
 assert.deepEqual(h.installs.map(row=>row[1]),[undefined,[GIT],['node-pty@1.1.0']]);
});

test('names the user was not shown, a cancelled approval and an unasked approval never reach DSH',async t=>{
 for(const approvedBuilds of [[SCRIPT,'other'],['other'],undefined]){
  const h=await host(t,{answers:[blocked(ignored(SCRIPT),SCRIPT)]}),[,asked]=await h.start();
  assert.equal((await h.post('confirm',{reviewId:asked.reviewId,install:'host',approvedBuilds}))[1].error.code,'BUILD_APPROVAL_CHANGED');assert.equal(h.installs.length,1);
 }
 const h=await host(t,{answers:[blocked(ignored(SCRIPT),SCRIPT)]}),[,asked]=await h.start();
 await h.post('cancel',{reviewId:asked.reviewId});
 assert.equal((await h.post('confirm',{reviewId:asked.reviewId,install:'host',approvedBuilds:asked.builds}))[1].error.code,'CONFIRMATION_STALE');
 const fresh=(await h.post('prepare',{itemId:'11111111-2222-4333-8444-555555555555'}))[1].reviewId;
 assert.equal((await h.post('confirm',{reviewId:fresh,install:'host',approvedBuilds:[SCRIPT]}))[1].error.code,'BUILD_APPROVAL_CHANGED');
 const again=await host(t,{answers:[blocked(ignored(SCRIPT),SCRIPT)]}),[,seen]=await again.start();
 assert.equal((await again.post('confirm',{reviewId:seen.reviewId,approvedBuilds:seen.builds}))[1].error.code,'BUILD_APPROVAL_CHANGED','an approval only continues the Host install that asked');
 for(const approvedBuilds of [[],'x',[''],[1]])assert.equal((await h.post('confirm',{reviewId:fresh,install:'host',approvedBuilds}))[0],400);
 assert.equal(h.installs.length,1);
});

test('an approved install DSH reports as done but did not enable is a failure',async t=>{
 const h=await host(t,{enabled:false,answers:[blocked(ignored(SCRIPT),SCRIPT),applied]}),[,asked]=await h.start();
 const [status,body]=await h.post('confirm',{reviewId:asked.reviewId,install:'host',approvedBuilds:asked.builds});
 assert.equal(status,409);assert.equal(body.error.code,'DSH_BUNDLE_NOT_ENABLED');
 // DSH's own answer for a plugin it added but could not start (seen with a plugin built for an older DSH).
 const crashed={changed:true,application:'failed',stage:'enable',error:{code:'operation-error'}};
 const c=await host(t,{answers:[blocked(ignored(SCRIPT),SCRIPT),crashed]}),[,again]=await c.start();
 assert.equal((await c.post('confirm',{reviewId:again.reviewId,install:'host',approvedBuilds:again.builds}))[1].error.code,'DSH_BUNDLE_NOT_ENABLED');
 assert.equal(settledNativeInstall({ok:true,value:crashed},()=>false).code,'DSH_BUNDLE_NOT_ENABLED');
});

test('Market unloads while its own install runs: DSH reloads Market when the new plugin changes a package Market loads',async t=>{
 const answer=Promise.withResolvers(),h=await host(t,{answers:[answer.promise]}),pending=h.start();
 while(!h.installs.length)await new Promise(resolve=>setImmediate(resolve));
 const closed=await Promise.race([h.service.close().then(()=>true),new Promise(resolve=>setTimeout(resolve,500,false))]);
 answer.resolve(applied);assert.equal(closed,true,'DSH answers the install only after Market has closed');assert.equal((await pending)[1].action,'installedOnHost');
});

const open=async h=>{await h.render();find(expand(h.m.NativeMarketCard(h.cards()[0].props)),n=>n.props?.className==='dm-install mk-ctl').props.onClick();
 await find(await h.render(),n=>n.type===h.m.NativeMarketConfirmation).props.onConfirm();return h.render();};
const dialog=h=>find(h.tree(),n=>n.type===h.m.BuildApproval);
const press=async(h,label)=>{const d=expand(dialog(h)),footer=find(d,n=>n.props?.footer).props.footer;await find(footer,n=>n.type==='button'&&text(n)===label).props.onClick();return h.render();};

test('the HanaMesh page asks with the exact names, sends them back only after Allow, and asks again for new ones',async t=>{
 let status='not-installed';const replies=[{action:'approveBuilds',reviewId:'r2',builds:[GIT]},{action:'approveBuilds',reviewId:'r3',builds:['node-pty@1.1.0']},{action:'installedOnHost',installed:{packageName:'plugin-1',version:'1.0.1',restartRequired:false}}];
 const h=await market(t,{tab:'hanamesh.tab',catalog:()=>page([installable(1,{nativeInstallation:{status}})]),confirm:()=>{const reply=replies.shift();if(reply.installed)status='installed';return reply;}});
 await open(h);
 const shown=text(expand(dialog(h)));
 assert(shown.includes(GIT));for(const key of ['buildsDanger','buildsRisk','buildsRemember'])assert(shown.includes(marketMessages.zh[key]));assert(shown.includes(marketMessages.zh.buildsLead.replace('{name}','x')));
 await press(h,'允许并安装');
 const again=text(expand(dialog(h)));assert(again.includes('node-pty@1.1.0'));assert(!again.includes(GIT));assert(again.includes(marketMessages.zh.buildsMore.replace('{name}','x')));
 await press(h,'允许并安装');assert.equal(dialog(h),undefined);
 assert.deepEqual(h.calls.filter(c=>c.path==='confirm').map(c=>c.body),[{reviewId:'r1',install:'host'},{reviewId:'r2',install:'host',approvedBuilds:[GIT]},{reviewId:'r3',install:'host',approvedBuilds:['node-pty@1.1.0']}]);
 assert.match(text(expand(h.m.NativeMarketCard(h.cards()[0].props))),/✓ 已安装/);
});

test('a build failure that names no package is an ordinary failure',async t=>{
 const h=await host(t,{answers:[blocked('unknown wording','esbuild')]}),[status,body]=await h.start();
 assert.equal(status,409);assert.equal(body.error.kind,'build-blocked');assert.equal(h.installs.length,1);
 for(const lang of Object.keys(marketMessages)){
  const h=await market(t,{lang,tab:'hanamesh.tab',catalog:()=>page([installable(1)]),confirm:()=>new Response(JSON.stringify({error:{code:'operation-error',kind:'build-blocked'}}),{status:409})});
  await open(h);assert.equal(dialog(h),undefined);assert(text(expand(h.m.NativeMarketCard(h.cards()[0].props))).includes(marketMessages[lang].buildsUnnamed),lang);
 }
});

test('closing the box is Cancel, and pressing Allow twice installs once',async t=>{
 const ask=()=>({action:'approveBuilds',reviewId:'r2',builds:[SCRIPT]}),confirms=h=>h.calls.filter(c=>c.path==='confirm').length;
 const closed=await market(t,{tab:'hanamesh.tab',catalog:()=>page([installable(1)]),confirm:ask});
 await open(closed);find(expand(dialog(closed)),n=>n.props?.onClose).props.onClose();await closed.render();
 assert.equal(dialog(closed),undefined);assert.equal(confirms(closed),1);assert.equal(closed.calls.filter(c=>c.path==='cancel').length,1);
 const late=Promise.withResolvers(),replies=[ask(),late.promise],twice=await market(t,{tab:'hanamesh.tab',catalog:()=>page([installable(1)]),confirm:()=>replies.shift()});
 await open(twice);const allow=dialog(twice).props.onAllow,runs=[allow(),allow()];
 late.resolve(Response.json({action:'installedOnHost',installed:{restartRequired:false}}));await Promise.all(runs);assert.equal(confirms(twice),2);
});

test('Cancel sends no approval and leaves the plugin installable; not enabled is said in every language',async t=>{
 const h=await market(t,{tab:'hanamesh.tab',catalog:()=>page([installable(1)]),confirm:()=>({action:'approveBuilds',reviewId:'r2',builds:[SCRIPT]})});
 await open(h);await press(h,'取消');
 assert.equal(dialog(h),undefined);assert.equal(h.calls.filter(c=>c.path==='confirm').length,1);assert.deepEqual(h.calls.filter(c=>c.path==='cancel').map(c=>c.body),[{reviewId:'r2'}]);
 const card=expand(h.m.NativeMarketCard(h.cards()[0].props));assert.equal(find(card,n=>n.props?.className==='dm-install mk-ctl').props.disabled,false);assert.doesNotMatch(text(card),/无法安装|已安装/);
 for(const lang of Object.keys(marketMessages)){
  const replies=[{action:'approveBuilds',reviewId:'r2',builds:[SCRIPT]},new Response(JSON.stringify({error:{code:'DSH_BUNDLE_NOT_ENABLED'}}),{status:409})];
  const h=await market(t,{lang,tab:'hanamesh.tab',catalog:()=>page([installable(1)]),confirm:()=>replies.shift()});
  await open(h);const shown=text(expand(dialog(h)));for(const key of ['buildsDanger','buildsRisk','buildsRemember'])assert(shown.includes(marketMessages[lang][key]),lang);
  await press(h,marketMessages[lang].buildsAllow);
  assert(text(expand(h.m.NativeMarketCard(h.cards()[0].props))).includes(marketMessages[lang].notEnabled),lang);
  const card=text(expand(h.m.NativeMarketCard(h.cards()[0].props)));assert(card.includes(marketMessages[lang].notEnabledTitle),lang);assert.doesNotMatch(card,/无法安装|安装失败|Can’t install|installation failed/);
 }
});

test('an outcome that arrives after DSH reloaded Market is shown on the next Market page until it is closed',async t=>{
 const store=new Map(),events=new EventTarget(),tabScope={Event,sessionStorage:{getItem:key=>store.get(key)??null,setItem:(key,value)=>store.set(key,value),removeItem:key=>store.delete(key)},
  ...Object.fromEntries(['addEventListener','removeEventListener','dispatchEvent'].map(name=>[name,events[name].bind(events)]))};
 const lastOf=h=>{const found=find(h.tree(),n=>n.type?.name==='LastInstall');return found&&expand(found);},failed=code=>new Response(JSON.stringify({error:{code}}),{status:409});
 const zh=marketMessages.zh,line=zh.lastInstall.replace('{name}','x');
 for(const [answer,wanted,late] of [[failed('DSH_BUNDLE_NOT_ENABLED'),zh.notEnabled],[failed('operation-error'),'插件安装失败',true],
  [{action:'approveBuilds',reviewId:'r2',builds:[SCRIPT]},zh.buildsWaiting],[{action:'installedOnHost',installed:{restartRequired:false}},zh.installed,true]]){
  const reply=Promise.withResolvers(),options={tab:'hanamesh.tab',tabScope,catalog:()=>page([installable(1)])},old=await market(t,{...options,confirm:()=>reply.promise});
  await old.render();find(expand(old.m.NativeMarketCard(old.cards()[0].props)),n=>n.props?.className==='dm-install mk-ctl').props.onClick();
  const confirmed=find(await old.render(),n=>n.type===old.m.NativeMarketConfirmation).props.onConfirm();
  await new Promise(resolve=>setImmediate(resolve));old.ui.unmount();
  let next;if(late){next=await market(t,options);await next.render();assert.equal(lastOf(next),undefined);} // the page is open again before the answer
  reply.resolve(answer instanceof Response?answer:Response.json(answer));await confirmed;next??=await market(t,options);await next.render();
  const shown=text(lastOf(next));assert(shown.includes(line)&&shown.includes(wanted),shown);
  assert.equal(old.calls.filter(c=>c.path==='cancel').length,answer.builds?1:0);
  find(lastOf(next),n=>n.type==='button').props.onClick();await next.render();assert.equal(lastOf(next),undefined);assert.equal(store.size,0);
 }
});

test('the Plugins tab asks the same way on the DSH remote and reads the bundle back',async t=>{
 for(const enabled of [true,false]){
  const answers=[blocked(ignored(SCRIPT),SCRIPT),applied];
  const h=await market(t,{catalog:()=>page([installable(1)]),bundles:()=>[{name:'plugin-1',installed:true,enabled}],nativeInstall:async()=>({ok:true,value:answers.shift()}),
   confirm:()=>({action:'install',target:{source:'npm',name:'plugin-1',version:'1.0.1'},install:{spec:'plugin-1@1.0.1',version:'1.0.1'},compatibility:{compatible:true}})});
  await open(h);assert(text(expand(dialog(h))).includes(SCRIPT));await press(h,'允许并安装');
  assert.deepEqual(h.nativeCalls.map(([spec,options])=>[spec,options.approvedBuilds]),[['plugin-1@1.0.1',undefined],['plugin-1@1.0.1',[SCRIPT]]]);
  const card=text(expand(h.m.NativeMarketCard(h.cards()[0].props)));
  if(enabled)assert.doesNotMatch(card,/无法安装/);else assert(card.includes(marketMessages.zh.notEnabled));
 }
});
