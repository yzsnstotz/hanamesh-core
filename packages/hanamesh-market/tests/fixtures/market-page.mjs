import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {loadClient,settle} from './client-loader.mjs';
import {marketMessages} from '../../src/client-locale.js';
// Same shape as the Indexer domain directory: names in every catalog locale come from the server.
export const directory=JSON.parse(await readFile(new URL('./domain-directory-locales.json',import.meta.url),'utf8'));

/** Minimal hooks renderer: state, refs and effects run synchronously after each render. */
function hooks(){
 const values=[],effects=[],cleanups=[];let cursor=0,mounted=true,writesAfterUnmount=0;
 return {
  React:{Fragment:Symbol.for('fragment'),createElement:(type,props,...children)=>({type,props:props??{},children}),
   useState(initial){const i=cursor++;if(!(i in values))values[i]=typeof initial==='function'?initial():initial;return [values[i],next=>{if(!mounted)writesAfterUnmount++;values[i]=typeof next==='function'?next(values[i]):next;}];},
   useRef(value){const i=cursor++;return values[i]??(values[i]={current:value});},
   useEffect(fn,deps){const i=cursor++;const previous=values[i];if(!previous||!deps||deps.some((d,n)=>!Object.is(d,previous[n]))){values[i]=deps;effects.push(()=>{cleanups[i]?.();cleanups[i]=fn();});}}},
  render(Page,owner){cursor=0;const tree=Page(owner);while(effects.length)effects.shift()();return tree;},
  unmount(){mounted=false;for(const stop of cleanups.splice(0))stop?.();},
  writesAfterUnmount:()=>writesAfterUnmount,
 };
}
export const find=(n,p)=>{if(Array.isArray(n)){for(const c of n){const v=find(c,p);if(v)return v;}}else if(n&&typeof n==='object'){if(p(n))return n;return find(n.children,p);}};
export const all=(n,p,out=[])=>{if(Array.isArray(n))n.forEach(c=>all(c,p,out));else if(n&&typeof n==='object'){if(p(n))out.push(n);all(n.children,p,out);}return out;};
/** Expand function components so their output can be inspected (hooks are not used inside the leaf views). */
export const expand=n=>Array.isArray(n)?n.map(expand):n&&typeof n==='object'?typeof n.type==='function'&&!/^(Masonry|InstalledPackages|InstalledPackageRow|WebsiteEmbed|StarterRow|Modal)$/.test(n.type.name)?expand(n.type({...n.props,children:n.children})):{...n,children:expand(n.children)}:n;
export const text=n=>n==null||n===false?'':Array.isArray(n)?n.map(text).join(''):typeof n==='object'?text(n.children):String(n);
export const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
export const installable=(n,extra={})=>({hanaId:uuid(n),displayName:'plugin-'+n,publisher:{name:'author'+n},oneClickInstall:{allowed:true},installMethods:[{channel:'dsh',target:{source:'npm',name:'plugin-'+n,version:'1.0.'+n}}],nativeInstallation:{status:'not-installed'},signals:{stars:1200,npmDownloads:3400},...extra});
export const browseOnly=(n,extra={})=>({hanaId:uuid(n),displayName:'claude-'+n,oneClickInstall:{allowed:false,reason:'agent-channel-only'},installMethods:[{channel:'claude',command:'x'}],nativeInstallation:{status:'not-installed'},...extra});
export const page=(items,extra={})=>({items,page:1,totalPages:1,nextCursor:null,paginationReset:false,nativeBundles:[],total:items.length,facets:{all:items.length+6,subdivisions:[{id:'voice',count:2},{id:'docs',count:0}]},...extra});

export async function market(t,{catalog=()=>page([installable(1),browseOnly(2),installable(3)]),fields=()=>({items:[]}),popularity=()=>({items:[]}),marketHistory=()=>({items:[]}),confirm=()=>({action:'install'}),item,tab='plugins.tab',lang,serverDirectory,nativeInstall=async()=>({ok:true,value:{changed:true,stage:'install',application:'applied'}}),bundles=()=>[],
 relations=null,relationWrite=null,tabScope={},claimStatus=()=>({claimable:false})}={}){
 const ui=hooks(),calls=[],slots=new Map(),registered=new Map(),effects=[],listeners=new Set(),opened=[],nativeCalls=[];
 const scope={...tabScope,fetch:async(raw,init)=>{const u=new URL(raw,'http://127.0.0.1'),path=u.pathname.replace('/api/hanamesh/market/','');const body=init?.body&&JSON.parse(init.body);calls.push({path,params:u.searchParams,body,signal:init?.signal});
  if(u.pathname==='/api/hanamesh/core/state')return Response.json({serverOrigin:'https://api.example',session:{bound:relations!==null}});
  if(u.pathname==='/api/hanamesh/core/account-view'){
   const value=init?.method==='POST'?relationWrite?.(body):relations;
   return value instanceof Response?value:Response.json(value);
  }
  const value={settings:{settings:{websiteOrigin:'https://site.example',serverOrigin:'https://api.example'}},catalog:()=>catalog(u.searchParams),search:()=>catalog(new URLSearchParams(body)),'discovery/domains':()=>serverDirectory??directory,'discovery/list-fields':()=>fields(body.hanaIds),'discovery/featured':()=>({items:[installable(1),browseOnly(2),installable(3,{score:{status:'scored',displayTotal:9.5}})]}),popularity:()=>popularity(u.searchParams.get('hanaIds').split(',')),'market-history':()=>marketHistory(u.searchParams.get('hanaIds').split(',')),'market-rows':{items:[]},'claim-status':()=>claimStatus(u.searchParams.get('itemId')),'market-summary':{uses7d:14,users30d:9,bond:3,migrated:2},confirm:()=>confirm(body),item:()=>item?item(u.searchParams.get('itemId')):installable(Number(u.searchParams.get('itemId').slice(-12))),prepare:()=>({action:'install',reviewId:'r1',item:{hanaId:body.itemId,displayName:'x'},install:{spec:'plugin-1@1.0.1',title:'plugin-1',version:'1.0.1'},compatibility:{compatible:true}}),cancel:()=>({})}[path];
  if(value===undefined)assert.fail('unexpected read '+path);
  const result=typeof value==='function'?value():value;return result instanceof Promise||result instanceof Response?result:Response.json(result);}};
 const m=await loadClient({React:ui.React,scope});
 const ctx={locale:lang?{getSnapshot:()=>({active:lang}),register:()=>undefined,subscribe:()=>()=>{},bind:()=>key=>marketMessages[lang]?.[key]??key}:undefined,pluginNavigation:{openBundle:name=>opened.push(name)},slots:{inject(_slot,run){return run();},register(options,Page){slots.set(options.name,Page);registered.set(options.name,options);return()=>slots.delete(options.name);}},layout:{selectPanel(){}},
  effect(run){const stop=run();if(stop)effects.push(stop);},inject(_keys,run){const stop=run(ctx);if(stop)effects.push(stop);},
  remoteAccess:{whenAccess(_key,run){const stops=[...run()];return()=>{for(const stop of stops.reverse())stop();};}},
  remote:{pluginManager:{async installBundle(...args){nativeCalls.push(args);return await nativeInstall(...args);},async listBundles(){return {ok:true,value:bundles()};}},$on(_event,listener){listeners.add(listener);return()=>listeners.delete(listener);}}};
 m.apply(ctx);t.after(()=>{ui.unmount();for(const stop of effects.reverse())stop();});
 const Page=slots.get(tab),reviews=[],owner=tab==='plugins.tab'?{install(target){reviews.push(target);}}:{version:1,navigateTab(){},openPlugins(){}};
 let tree;const render=async()=>{for(let n=0;n<6;n++){await settle();tree=ui.render(Page,owner);}return tree;};
 // Masonry deals the rendered cards into columns; read the cards it was given.
 const cards=()=>{const grid=find(tree,n=>n.type?.name==='Masonry');return grid?grid.props.items.map(item=>grid.props.render(item)):[];};
 return {m,ui,calls,render,cards,slots,registered,listeners,owner,reviews,opened,nativeCalls,tree:()=>tree};
}
