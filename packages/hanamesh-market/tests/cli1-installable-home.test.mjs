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
