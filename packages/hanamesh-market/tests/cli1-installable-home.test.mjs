import test from 'node:test';
import assert from 'node:assert/strict';
import {createCatalogClient} from '../src/catalog.js';
import {loadClient,settle} from './fixtures/client-loader.mjs';
import {catalogPage} from './fixtures/catalog-u2.mjs';
function find(n,p){if(Array.isArray(n)){for(const c of n){const v=find(c,p);if(v)return v;}}else if(n&&typeof n==='object'){if(p(n))return n;return find(n.children,p);}}
function hooks(){const v=[],effects=[],cleanups=[],setups=[];let cursor=0;return {React:{Fragment:Symbol.for('fragment'),createElement:(type,props,...children)=>({type,props:props??{},children}),useState(value){const i=cursor++;if(!(i in v))v[i]=typeof value==='function'?value():value;return [v[i],next=>v[i]=typeof next==='function'?next(v[i]):next];},useRef(value){const i=cursor++;return v[i]??(v[i]={current:value});},useEffect(fn,deps){const i=cursor++,old=v[i];if(!old||!deps||deps.some((x,n)=>!Object.is(x,old[n]))){v[i]=deps;setups[i]=fn;effects.push(()=>{cleanups[i]?.();cleanups[i]=fn();});}}},render(Component){cursor=0;const tree=Component({});while(effects.length)effects.shift()();return tree;},replay(){for(const fn of cleanups)fn?.();setups.forEach((fn,i)=>{if(fn)cleanups[i]=fn();});},close(){for(const fn of cleanups)fn?.();}};}
const text=n=>n==null?'':Array.isArray(n)?n.map(text).join(' '):typeof n==='object'?text(n.children):String(n);
const installable=(hanaId,extra={})=>({hanaId,displayName:hanaId,oneClickInstall:{allowed:true},installMethods:[{channel:'dsh',target:{source:'npm',name:hanaId,version:'1.0.0'}}],nativeInstallation:{status:'not-installed'},...extra});
const copyOnly=(hanaId,extra={})=>({hanaId,displayName:hanaId,oneClickInstall:{allowed:false,reason:'agent-channel-only'},installMethods:[{channel:'claude',command:'claude plugin install '+hanaId}],nativeInstallation:{status:'not-installed'},...extra});
const scored=total=>({score:{status:'scored',displayTotal:total,displayDecimals:1,displayScale:10}});

async function page(t,{featured,catalog,answer}){
 const ui=hooks(),calls=[];
 const scope={fetch:async(url,init)=>{const u=new URL(url,'http://127.0.0.1');calls.push({path:u.pathname,params:u.searchParams,body:init.body&&JSON.parse(init.body)});let value;const own=answer?.(u.pathname);if(own)return own;
  if(u.pathname.endsWith('/settings'))value={settings:{websiteOrigin:'https://site.example',serverOrigin:'https://api.example'}};
  else if(u.pathname.endsWith('/suite'))value={status:'unknown'};
  else if(u.pathname.endsWith('/discovery/domains'))value={domains:Object.keys(featured).map(id=>({id,name:{byLocale:{zh:id}},count:1,subdivisions:[]}))};
  else if(u.pathname.endsWith('/discovery/featured'))value={items:featured[u.searchParams.get('domain')]};
  else if(u.pathname.endsWith('/discovery/stage-config'))value={phase:'early',showPlatformData:false};
  else if(u.pathname.endsWith('/catalog'))value=catalog(u.searchParams);
  else if(u.pathname.endsWith('/search'))value={items:[installable('semantic-ok'),copyOnly('semantic-copy')],page:1,totalPages:1,nextCursor:null,paginationReset:false,nativeBundles:[]};
  else assert.fail('unexpected read '+u.pathname);return Response.json(value);
 }};
 const m=await loadClient({React:ui.React,scope}),Frame=()=>{},Discovery=()=>{},Results=()=>{},Card=props=>props,Page=m.createMarketPage({Frame,Discovery,Results,Card});t.after(()=>ui.close());
 let tree=ui.render(Page);const render=async()=>{for(let n=0;n<10;n++){await settle();tree=ui.render(Page);}return find(tree,n=>n.type===Frame);};
 return {calls,render,tree:()=>tree,Discovery,Results,Card};
}
test('CLI1 catalog client forwards installable and the latest sort to the website catalog query; semantic search keeps relevance',async()=>{
 const urls=[],client=createCatalogClient({websiteOrigin:'https://site.example',serverOrigin:'https://api.example',fetchImpl:async url=>{urls.push(new URL(url));return Response.json(catalogPage([],{pageNumber:1,total:0}));}});
 await client.list({sort:'latest',installable:true,page:1});
 assert.equal(urls[0].searchParams.get('sort'),'latest');assert.equal(urls[0].searchParams.get('installable'),'true');
 await client.search({query:'notes',installable:true});assert.equal(urls[1].searchParams.get('sort'),'relevance');assert.equal(urls[1].searchParams.get('installable'),'true');
 await assert.rejects(client.list({sort:'nope'}),/INVALID_QUERY/);await assert.rejects(client.search({query:'x',sort:'latest'}),/INVALID_QUERY/);
 // api-contracts 0.34.0 `direction`: forwarded as given, absent by default; unknown values and search reads refuse it.
 await client.list({sort:'stars',direction:'asc',page:1});assert.equal(urls.at(-1).searchParams.get('direction'),'asc');assert.equal(urls.at(-1).searchParams.get('sort'),'stars');
 assert.equal(urls[0].searchParams.has('direction'),false);
 await assert.rejects(client.list({direction:'up'}),/INVALID_QUERY/);await assert.rejects(client.search({query:'x',direction:'asc'}),/INVALID_QUERY/);
});

test('a plugin this DSH is too old for says so on its own card, where the person clicked, with the version to update to',async t=>{
 const host={required:'>=9.0.0',running:'0.3.1',tooOld:true};let reply=()=>Response.json({error:{code:'DSH_INCOMPATIBLE',host}},{status:409});
 const h=await page(t,{featured:{},catalog:()=>({items:[installable('needs-new'),installable('other')],page:1,totalPages:1,total:2,capped:false,facets:{all:2,domains:[],sources:[],channels:[],categories:[],subdivisions:[]},nextCursor:null,paginationReset:false,nativeBundles:[]}),
  answer:path=>path.endsWith('/prepare')?reply():/popularity|market-|list-fields/.test(path)?Response.json({items:[]}):null});
 await h.render();const card=id=>{const {items,render}=find(h.tree(),n=>typeof n.props?.render==='function').props;return render(items.find(item=>item.hanaId===id)).props;};
 const click=async()=>{find(card('needs-new').install,n=>n.type==='button').props.onClick();await h.render();};
 await click();
 assert.deepEqual(card('needs-new').attempt,{state:'failed',kind:'unknown',code:'DSH_INCOMPATIBLE',host});assert.equal(card('other').attempt,undefined);
 assert.equal(find(h.tree(),n=>n.props?.error)?.props.error??null,null,'not a second time at the top of the page');
 reply=()=>Response.json({error:{code:'UPSTREAM_UNAVAILABLE'}},{status:502});card('needs-new').onRetry();await h.render();
 assert.ok(find(h.tree(),n=>n.props?.error),'a failed read stays a page message');
});

test('a card whose install is switched off by the DSH version says why in words, not only in a tooltip',async()=>{
 const React={Fragment:'fragment',createElement:(type,props,...children)=>typeof type==='function'?type({...props,children}):{type,props:props??{},children},useState:value=>[typeof value==='function'?value():value,()=>{}],useRef:current=>({current}),useEffect(){}};
 const m=await loadClient({React}),show=(hostCompatibility,attempt,extra)=>text(find(m.NativeMarketCard({item:installable('needs-new',{hostCompatibility,...extra}),install:null,link:null,attempt}),n=>n.props?.['data-host-note']));
 assert.equal(show({status:'incompatible',requirement:'>=9.0.0',runtimeVersion:'0.3.1'}),'DSH 版本太旧。你现在是 0.3.1，至少要升级到 9.0.0（插件要求 >=9.0.0）。升级 DSH 后再回来安装。');
 assert.equal(show({status:'incompatible',requirement:'<0.2.0',runtimeVersion:'0.3.1'}),'DSH 版本对不上。这个插件需要 DSH <0.2.0，你现在是 0.3.1。请等插件出适合的版本。');
 assert.equal(show({status:'incompatible',requirement:'^0.4.0 || ^0.5.0 ∩ >=0.5.0',runtimeVersion:'0.3.1'}),'DSH 版本太旧。你现在是 0.3.1，至少要升级到 0.5.0（插件要求 ^0.4.0 || ^0.5.0 ∩ >=0.5.0）。升级 DSH 后再回来安装。');
 assert.equal(show({status:'incompatible',requirement:'>0.4.0',runtimeVersion:'0.3.1'}),'DSH 版本太旧。你现在是 0.3.1，插件要求 >0.4.0。升级 DSH 后再回来安装。');
 assert.equal(show({status:'incompatible',requirement:'>=9.0.0',runtimeVersion:'0.3.1'},undefined,{nativeInstallation:{status:'installed'}}),'','already installed');
 const long=Array.from({length:14},(_,n)=>'0.2.'+n).join(' || '),shortened=show({status:'incompatible',requirement:long,runtimeVersion:'0.3.1'});
 assert.ok(shortened.includes(long.slice(0,50))&&shortened.includes('…')&&!shortened.includes(long));
 assert.equal(show({status:'compatible',requirement:'>=0.1.0',runtimeVersion:'0.3.1'}),'');assert.equal(show({status:'incompatible',requirement:null,runtimeVersion:'0.3.1'}),'');
 assert.equal(show({status:'incompatible',requirement:'>=9.0.0',runtimeVersion:'0.3.1'},{state:'failed',code:'DSH_INCOMPATIBLE'}),'','said once');
});

test('another plugin with the same name, a renamed repository and an unknown source are said on the card that was clicked',async t=>{
 const refused=code=>Response.json({error:{code}},{status:409});let reply;
 const h=await page(t,{featured:{},catalog:()=>({items:[installable('needs-new'),installable('other')],page:1,totalPages:1,total:2,capped:false,facets:{all:2,domains:[],sources:[],channels:[],categories:[],subdivisions:[]},nextCursor:null,paginationReset:false,nativeBundles:[]}),
  answer:path=>path.endsWith('/prepare')?reply():/popularity|market-|list-fields/.test(path)?Response.json({items:[]}):null});
 await h.render();const card=id=>{const {items,render}=find(h.tree(),n=>typeof n.props?.render==='function').props;return render(items.find(item=>item.hanaId===id)).props;};
 const top=()=>find(h.tree(),n=>n.props?.error)?.props.error??null;
 const React={Fragment:'fragment',createElement:(type,props,...children)=>typeof type==='function'?type({...props,children}):{type,props:props??{},children},useState:value=>[typeof value==='function'?value():value,()=>{}],useRef:current=>({current}),useEffect(){}};
 const drawn=await loadClient({React}),said=attempt=>text(drawn.NativeMarketCard({item:installable('needs-new'),install:null,link:null,attempt}));
 for(const [code,words] of [['DSH_NAME_CONFLICT','你已经装了另一个同名插件'],['DSH_REPOSITORY_RENAMED','仓库改名了'],['DSH_SOURCE_UNKNOWN','认不出它是不是这一款']]){
  reply=()=>refused(code);const first=card('needs-new');
  if(first.attempt)first.onRetry();else find(first.install,n=>n.type==='button').props.onClick();
  await h.render();
  assert.deepEqual(card('needs-new').attempt,{state:'failed',kind:'unknown',code},code);assert.equal(card('other').attempt,undefined);
  assert.equal(top(),null,'not a second time at the top of the page');assert.ok(said(card('needs-new').attempt).includes(words),code);
 }
 // The other plugin was removed: the review opens and the card no longer says it is in the way.
 reply=()=>Response.json({reviewId:'r1',action:'openPackage',item:installable('needs-new'),target:{source:'npm',name:'needs-new'}});card('needs-new').onRetry();await h.render();
 assert.equal(card('needs-new').attempt,undefined);assert.ok(find(card('needs-new').install,n=>n.type==='button'),'Install is back');
});
