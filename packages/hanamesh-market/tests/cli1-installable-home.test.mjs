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

async function page(t,{featured,catalog}){
 const ui=hooks(),calls=[];
 const scope={fetch:async(url,init)=>{const u=new URL(url,'http://127.0.0.1');calls.push({path:u.pathname,params:u.searchParams,body:init.body&&JSON.parse(init.body)});let value;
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
 return {calls,render,Discovery,Results,Card};
}
const section=(frame,kind)=>find(frame.props.body,n=>n.props?.['data-hanamesh-market-home']===kind);
const ids=(node,Card)=>{const out=[];const walk=n=>{if(Array.isArray(n))n.forEach(walk);else if(n&&typeof n==='object'){if(n.type===Card)out.push(n.props.item.hanaId);walk(n.children);}};walk(node);return out;};

test('CLI1 starter picks, featured and recently updated show only one-click installable entries; no recommendation placeholder remains',async t=>{
 const featured={office:[copyOnly('o-copy',scored(9.9)),installable('o-ok',scored(6.1)),installable('o-two',scored(9.0))],code:[installable('c-ok',scored(8.0))],design:[copyOnly('d-copy')],data:[installable('o-ok',scored(6.1)),installable('x-unscored')]};
 const latest=[copyOnly('r-copy'),installable('r-1'),installable('r-2')];
 const h=await page(t,{featured,catalog:params=>{const n=Number(params.get('page')??1);return {items:n===1?latest:[installable('r-p'+n)],page:n,totalPages:9,nextCursor:'cursor_'+n,paginationReset:false,nativeBundles:[]};}});
 const frame=await h.render();
 assert.deepEqual(find(frame.props.body,n=>n.type===h.Discovery).props.items.map(i=>i.hanaId),['o-ok','o-two'],'starter picks drop entries DSH cannot install');
 for(const domain of Object.keys(featured))assert(h.calls.some(c=>c.path.endsWith('/discovery/featured')&&c.params.get('domain')===domain),'featured reads every domain '+domain);
 assert.deepEqual(ids(section(frame,'featured'),h.Card),['c-ok','o-ok','x-unscored'],'each domain contributes its first installable pick once, best score first, at most three');
 const recent=h.calls.filter(c=>c.path.endsWith('/catalog')&&c.params.get('sort')==='latest');
 assert(recent.every(c=>!c.params.has('installable')),'the provider installable filter fails on staging (503); cards are checked here');
 assert.deepEqual(recent.map(c=>c.params.get('page')),['1','2','3'],'a short section reads a bounded number of extra pages');
 assert.deepEqual(ids(section(frame,'recent'),h.Card),['r-1','r-2','r-p2','r-p3']);
 const shown=text(frame.props.body);assert.doesNotMatch(shown,/猜你喜欢|推荐数据尚未提供|复制命令/);
});

test('CLI1 keyword and semantic search drop cards DSH cannot install without the provider installable filter',async t=>{
 const h=await page(t,{featured:{office:[]},catalog:()=>({items:[installable('k-ok'),copyOnly('k-copy')],page:1,totalPages:1,nextCursor:null,paginationReset:false,nativeBundles:[]})});
 let frame=await h.render();frame.props.onNavigate('search');frame=await h.render();
 find(frame.props.body,n=>n.type==='form').props.onSubmit({preventDefault(){}});frame=await h.render();
 const keyword=h.calls.filter(c=>c.path.endsWith('/catalog')&&!c.params.has('sort'));assert(keyword.length>0&&keyword.every(c=>!c.params.has('installable')));
 assert.deepEqual(find(frame.props.body,n=>n.type===h.Results).props.snapshot.items.map(i=>i.hanaId),['k-ok']);
 const semantic=find(frame.props.body,n=>n.type==='input'&&n.props.type==='checkbox'&&!n.props.disabled);semantic.props.onChange({target:{checked:true}});frame=await h.render();
 find(frame.props.body,n=>n.type==='input'&&n.props.type==='search').props.onChange({target:{value:'notes'}});frame=await h.render();
 find(frame.props.body,n=>n.type==='form').props.onSubmit({preventDefault(){}});frame=await h.render();
 const search=h.calls.filter(c=>c.path.endsWith('/search'));assert(search.length>0&&search.every(c=>c.body.installable===undefined));
 assert.deepEqual(find(frame.props.body,n=>n.type===h.Results).props.snapshot.items.map(i=>i.hanaId),['semantic-ok']);
});

test('CLI1 catalog client forwards installable and the latest sort to the website catalog query; semantic search keeps relevance',async()=>{
 const urls=[],client=createCatalogClient({websiteOrigin:'https://site.example',serverOrigin:'https://api.example',fetchImpl:async url=>{urls.push(new URL(url));return Response.json(catalogPage([],{pageNumber:1,total:0}));}});
 await client.list({sort:'latest',installable:true,page:1});
 assert.equal(urls[0].searchParams.get('sort'),'latest');assert.equal(urls[0].searchParams.get('installable'),'true');
 await client.search({query:'notes',installable:true});assert.equal(urls[1].searchParams.get('sort'),'relevance');assert.equal(urls[1].searchParams.get('installable'),'true');
 await assert.rejects(client.list({sort:'nope'}),/INVALID_QUERY/);await assert.rejects(client.search({query:'x',sort:'latest'}),/INVALID_QUERY/);
});

test('CLI1 interface text follows the DSH language: no hard-coded Chinese outside the locale dictionary, the suite upgrade is named in that language',async()=>{
 const {readdir,readFile}=await import('node:fs/promises');
 for(const name of (await readdir(new URL('../src/',import.meta.url))).filter(name=>name.endsWith('.js')&&name!=='client-locale.js'))
  assert.doesNotMatch(await readFile(new URL('../src/'+name,import.meta.url),'utf8'),/\p{Script=Han}/u,name+' must take interface text from client-locale');
 const React={createElement:(type,props,...children)=>({type,props:props??{},children}),useState:value=>[value,()=>{}]};
 const m=await loadClient({React}),{marketMessages}=await import('../src/client-locale.js');
 m.apply({effect(){},slots:{},locale:{getSnapshot:()=>({active:'en'}),bind:()=>key=>marketMessages.en[key]}});
 const review={item:{hanaId:'hanamesh-suite',displayName:'HanaMesh',kind:'suite-upgrade'},install:{spec:'@hanamesh/hanamesh@1.0.0',version:'1.0.0'}};
 const tree=m.NativeMarketConfirmation({review,actions:{cancel(){},confirm(){}},Modal:()=>{},onClose(){}});
 assert.match(tree.props.title,/HanaMesh suite/);assert.match(text(tree.children),/HanaMesh suite/);
});
