import test from 'node:test';
import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
import {loadClient,settle} from './fixtures/client-loader.mjs';
import {createMarketHandler} from '../src/routes.js';
import {createMarketService,initialState} from '../src/service.js';
import {marketMessages} from '../src/client-locale.js';
// Same shape as the Indexer domain directory: names in every catalog locale come from the server.
const directory=JSON.parse(await readFile(new URL('./fixtures/domain-directory-locales.json',import.meta.url),'utf8'));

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
const find=(n,p)=>{if(Array.isArray(n)){for(const c of n){const v=find(c,p);if(v)return v;}}else if(n&&typeof n==='object'){if(p(n))return n;return find(n.children,p);}};
const all=(n,p,out=[])=>{if(Array.isArray(n))n.forEach(c=>all(c,p,out));else if(n&&typeof n==='object'){if(p(n))out.push(n);all(n.children,p,out);}return out;};
/** Expand function components so their output can be inspected (hooks are not used inside the leaf views). */
const expand=n=>Array.isArray(n)?n.map(expand):n&&typeof n==='object'?typeof n.type==='function'&&!/^(Masonry|InstalledPackages|InstalledPackageRow|WebsiteEmbed|StarterRow)$/.test(n.type.name)?expand(n.type({...n.props,children:n.children})):{...n,children:expand(n.children)}:n;
const text=n=>n==null||n===false?'':Array.isArray(n)?n.map(text).join(''):typeof n==='object'?text(n.children):String(n);
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const installable=(n,extra={})=>({hanaId:uuid(n),displayName:'plugin-'+n,publisher:{name:'author'+n},oneClickInstall:{allowed:true},installMethods:[{channel:'dsh',target:{source:'npm',name:'plugin-'+n,version:'1.0.'+n}}],nativeInstallation:{status:'not-installed'},signals:{stars:1200,npmDownloads:3400},...extra});
const browseOnly=(n,extra={})=>({hanaId:uuid(n),displayName:'claude-'+n,oneClickInstall:{allowed:false,reason:'agent-channel-only'},installMethods:[{channel:'claude',command:'x'}],nativeInstallation:{status:'not-installed'},...extra});
const page=(items,extra={})=>({items,page:1,totalPages:1,nextCursor:null,paginationReset:false,nativeBundles:[],total:items.length,facets:{all:items.length+6,subdivisions:[{id:'voice',count:2},{id:'docs',count:0}]},...extra});

async function market(t,{catalog=()=>page([installable(1),browseOnly(2),installable(3)]),fields=()=>({items:[]}),popularity=()=>({items:[]}),marketHistory=()=>({items:[]}),confirm=()=>({action:'install'}),item,tab='plugins.tab',lang,serverDirectory,nativeInstall=async()=>({ok:true,value:{changed:true,stage:'install',application:'applied'}}),
 relations=null,relationWrite=null,claimStatus=()=>({claimable:false})}={}){
 const ui=hooks(),calls=[],slots=new Map(),registered=new Map(),effects=[],listeners=new Set(),opened=[],nativeCalls=[];
 const scope={fetch:async(raw,init)=>{const u=new URL(raw,'http://127.0.0.1'),path=u.pathname.replace('/api/hanamesh/market/','');const body=init?.body&&JSON.parse(init.body);calls.push({path,params:u.searchParams,body,signal:init?.signal});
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
  remote:{pluginManager:{async installBundle(...args){nativeCalls.push(args);return await nativeInstall(...args);}},$on(_event,listener){listeners.add(listener);return()=>listeners.delete(listener);}}};
 m.apply(ctx);t.after(()=>{ui.unmount();for(const stop of effects.reverse())stop();});
 const Page=slots.get(tab),reviews=[],owner=tab==='plugins.tab'?{install(target){reviews.push(target);}}:{version:1,navigateTab(){},openPlugins(){}};
 let tree;const render=async()=>{for(let n=0;n<6;n++){await settle();tree=ui.render(Page,owner);}return tree;};
 // Masonry deals the rendered cards into columns; read the cards it was given.
 const cards=()=>{const grid=find(tree,n=>n.type?.name==='Masonry');return grid?grid.props.items.map(item=>grid.props.render(item)):[];};
 return {m,ui,calls,render,cards,slots,registered,listeners,owner,reviews,opened,nativeCalls,tree:()=>tree};
}

test('MKA one market: the plugins tab registers a single page; favorites, packs, settings and recommendation tabs are gone',async t=>{
 const h=await market(t);await h.render();
 assert.deepEqual([...h.slots.keys()].sort(),['hanamesh.tab','plugins.bundle.config','plugins.row.config','plugins.tab']);
 const shown=text(expand(h.tree()));
 assert.doesNotMatch(shown,/整合包|收藏|市场设置|猜你喜欢|推荐数据尚未提供|复制命令|已装插件|检查全部更新/);
 assert.equal(h.tree().props.className,'hm-design hm-market','the theme component layer is scoped by .hm-design');
});

test('MKA list reads the catalog with the DSH channel, never the installable filter, and keeps only one-click cards',async t=>{
 const h=await market(t);await h.render();
 const reads=h.calls.filter(c=>c.path==='catalog');
 assert(reads.length>0&&reads.every(c=>c.params.get('channel')==='dsh'&&!c.params.has('installable')&&c.params.get('sort')==='relevance'));
 assert.deepEqual(h.cards().map(c=>c.props.item.displayName),['plugin-1','plugin-3']);
 const fields=h.calls.find(c=>c.path==='discovery/list-fields');assert.deepEqual(fields.body.hanaIds,[uuid(1),uuid(3)],'list fields for the accepted batch');
 const usage=h.calls.find(c=>c.path==='popularity');assert.equal(usage.params.get('hanaIds'),[uuid(1),uuid(3)].join(','));
 assert.match(text(expand(h.tree())),/另有 6 个在网站上查看/,'hidden count = catalog all − DSH total');
});

test('MKA main score: rating card first, then platform initial score marked 初评, else one line 还没评分',async t=>{
 const rated={ratingSummary:{language:'zh',total:7.4,oneLiner:'把会议录音整理成纪要',shortReason:'适合常开会的人',recommendation:'r',unratedReason:null,translations:{}}};
 const h=await market(t,{fields:ids=>({items:ids.map((hanaId,i)=>({hanaId,...(i===0?rated:i===1?{score:{status:'scored',displayTotal:10}}:{})}))}),catalog:()=>page([installable(1),installable(3),installable(4)])});
 await h.render();
 const bars=h.cards().map(c=>text(expand(h.m.NativeMarketCard(c.props))));
 assert.match(bars[0],/7\.4适合常开会的人/);assert.match(bars[0],/把会议录音整理成纪要/,'card line is the rating oneLiner');
 assert.match(bars[1],/10\.0初评还没有详细评分/);
 assert.match(bars[2],/还没评分/);assert.doesNotMatch(bars[2],/平台还在整理/,'unrated card keeps one short line');
 assert.deepEqual(['rated','initial','none'].map((kind,i)=>h.m.mainScore([{...rated},{score:{status:'scored',displayTotal:6}},{score:{status:'insufficient'}}][i]).kind),['rated','initial','none']);
 assert.equal(h.m.mainScore({ratingSummary:{total:null},score:{status:'scored',displayTotal:6}}).kind,'initial','a card without a total falls back to the initial score');
});

test('MKA card: dsh-market order with stats, screenshots only when present (≤3), usage trend only with data, tags and more menu',async t=>{
 const shots=['https://raw.githubusercontent.com/a/b/1.png','https://raw.githubusercontent.com/a/b/2.png','https://raw.githubusercontent.com/a/b/3.png','https://raw.githubusercontent.com/a/b/4.png','http://insecure.example/x.png'];
 const daily=Array.from({length:31},(_,i)=>({date:'2026-11-'+String(i%30+1).padStart(2,'0'),count:i===4?4:0}));
 const h=await market(t,{catalog:()=>page([installable(1,{screenshots:shots,featured:[{domainId:'office',rank:1}],official:true,sourceLinks:[{sourceId:'awesome',sourceRef:'r',sourceUrl:'https://github.com/x'}]}),installable(3)]),
  fields:ids=>({items:ids.map(hanaId=>({hanaId,subdivisions:['voice','docs','session']}))}),popularity:()=>({items:[{hanaId:uuid(1),uses30d:4,dailyUses:daily}]})});
 await h.render();
 const [first,second]=h.cards().map(c=>expand(h.m.NativeMarketCard(c.props)));
 assert.equal(text(first).startsWith('plugin-1'),true);assert.match(text(first),/v1\.0\.1 · ↓ 3\.4k · ★ 1\.2k/);
 assert.equal(all(first,n=>n.type==='img').length,3,'at most three https screenshots');assert.equal(all(second,n=>n.type==='img').length,0,'no screenshot row without screenshots');
 assert.match(text(first),/近 30 天使用 4 次/);assert.doesNotMatch(text(second),/近 30 天使用/);
 assert.deepEqual(all(first,n=>/^dm-tag( |$)/.test(n.props?.className??'')).map(text),['语音音频','文档处理','平台精选','官方'],'two subdivisions, featured, official');
 const install=find(first,n=>n.props?.className==='dm-install mk-ctl');assert.equal(text(install),'安装');
 const title=find(first,n=>n.type==='button'&&n.props?.className==='dm-nm');
 assert.equal(text(title),'plugin-1');assert.equal(typeof title.props.onClick,'function');
 h.cards()[0].props.onMenu();await h.render();
 const menu=expand(h.m.NativeMarketCard(h.cards()[0].props));assert.match(text(menu),/在浏览器打开 ↗来源 · 1awesome · r ↗/);
});

test('MKA search, domain pills, the shared filter rows and active tags drive the same catalog/search reads',async t=>{
 const h=await market(t);let tree=await h.render();
 const pill=label=>find(tree,n=>n.props?.className?.startsWith?.('dm-pill')&&text(n).startsWith(label));
 pill('办公写作').props.onClick();tree=await h.render();
 assert.equal(h.calls.filter(c=>c.path==='catalog').at(-1).params.get('domain'),'office');
 assert(h.calls.some(c=>c.path==='discovery/featured'&&c.params.get('domain')==='office'),'starter row reads the domain picks');
 const starter=find(tree,n=>n.type?.name==='StarterRow');assert.deepEqual(starter.props.items.map(i=>i.displayName),['plugin-3','plugin-1'],'starter: one-click only, ranked by the main score');
 // Shared filter rows (MKD1 §19.2): always shown; no channel row and no claim status in the client.
 const option=key=>find(tree,n=>n.props?.['data-filter-option']===key);
 assert.equal(all(tree,n=>/^(channel|claim):/.test(n.props?.['data-filter-option']??'')).length,0,'channels and claim status are website-only');
 assert.deepEqual(all(tree,n=>/^sort:/.test(n.props?.['data-filter-option']??'')).map(text),['推荐（评分）','npm 下载量（近 30 天）','Star 数','最近更新']);
 assert.deepEqual(all(tree,n=>/^subdivision:/.test(n.props?.['data-filter-option']??'')).map(text),['全部','语音音频 2'],'zero-count subdivisions are not offered');
 option('sort:stars').props.onClick();tree=await h.render();
 option('subdivision:voice').props.onClick();tree=await h.render();
 option('official').props.onClick();tree=await h.render();
 let last=h.calls.filter(c=>c.path==='catalog').at(-1).params;
 assert.deepEqual([last.get('sort'),last.get('subdivision'),last.get('official'),last.get('domain')],['stars','voice','true','office']);
 // Sort direction (website F9, api-contracts 0.34.0 `direction`): descending by default (no parameter), one button toggles.
 assert.equal(last.has('direction'),false);assert.equal(text(option('dir:asc')),'↓ 降序');
 option('dir:asc').props.onClick();tree=await h.render();
 last=h.calls.filter(c=>c.path==='catalog').at(-1).params;
 assert.deepEqual([last.get('direction'),last.get('sort'),last.get('subdivision')],['asc','stars','voice'],'the same read, ascending');
 assert.equal(text(option('dir:desc')),'↑ 升序');assert.equal(option('dir:desc').props['aria-pressed'],true);
 option('dir:desc').props.onClick();tree=await h.render();
 assert.equal(h.calls.filter(c=>c.path==='catalog').at(-1).params.has('direction'),false,'back to descending');
 find(tree,n=>n.type==='input'&&n.props.type==='search').props.onChange({target:{value:'整理会议记录'}});tree=await h.render();
 find(tree,n=>n.type==='form').props.onSubmit({preventDefault(){}});tree=await h.render();
 const search=h.calls.filter(c=>c.path==='search').at(-1);
 assert.deepEqual(search.body,{query:'整理会议记录',channel:'dsh',domain:'office',subdivision:'voice',official:true});
 assert.match(text(tree),/「整理会议记录」的结果/);
 for(const tag of all(tree,n=>n.props?.className==='dm-tag x'))tag.props.onClick();tree=await h.render();
 pill('全部').props.onClick();tree=await h.render();
 const reset=h.calls.filter(c=>c.path==='catalog').at(-1).params;assert.deepEqual([reset.get('domain'),reset.get('subdivision'),reset.get('official')],[null,null,null]);
});

test('MKA empty result shows the dsh-market empty state with Clear filters',async t=>{
 const h=await market(t,{catalog:params=>page(params.get('domain')?[]:[installable(1)])});let tree=await h.render();
 find(tree,n=>n.props?.className?.startsWith?.('dm-pill')&&text(n)==='编程开发').props.onClick();tree=await h.render();
 const empty=find(tree,n=>n.props?.className==='dm-empty');assert.match(text(empty),/没有匹配的插件清除筛选/);
});

test('MKA load more shows 24 at a time and reads the next catalog page only when the loaded cards run out',async t=>{
 const first=Array.from({length:30},(_,i)=>installable(i+1));
 const h=await market(t,{catalog:params=>params.has('after')?page([installable(99)],{page:2}):page(first,{nextCursor:'c1',total:60})});let tree=await h.render();
 assert.equal(h.cards().length,24);
 find(tree,n=>n.type==='button'&&text(n)==='加载更多').props.onClick();tree=await h.render();
 assert.equal(h.cards().length,31,'the next 24 exceed the 30 loaded cards, so the next catalog page is read');
 assert.equal(h.calls.filter(c=>c.path==='catalog'&&c.params.get('after')==='c1').length,1);
});

test('MKA detail embeds the website detail (embed=dsh) under a native head with install and open-in-browser',async t=>{
 const h=await market(t);await h.render();
 h.cards()[0].props.onDetails();const tree=await h.render();
 const detail=find(expand(tree),n=>n.props?.className==='hm-m-detail');assert(detail);
 const shown=detail;assert.match(text(shown),/返回市场.*plugin-1.*安装收藏在浏览器打开 ↗/);
 const embed=find(detail,n=>n.type?.name==='WebsiteEmbed');const frame=embed.type(embed.props);
 assert.equal(frame.type,'iframe');assert.equal(frame.props.src,`https://site.example/hana/${uuid(1)}?embed=dsh&lang=zh`);
 assert.match(frame.props.sandbox,/allow-scripts/);
 assert.equal(find(shown,n=>n.type==='a'&&text(n)==='在浏览器打开 ↗').props.href,`https://site.example/hana/${uuid(1)}`);
 find(shown,n=>n.type==='button'&&text(n).includes('返回市场')).props.onClick();assert(!find(expand(await h.render()),n=>n.props?.className==='hm-m-detail'));
});

test('MKA install opens the dsh-market confirmation; the install command is folded and nothing installs before Confirm',async t=>{
 const h=await market(t,{fields:ids=>({items:ids.map(hanaId=>({hanaId,subdivisions:['voice']}))})});await h.render();
 find(expand(h.m.NativeMarketCard(h.cards()[0].props)),n=>n.props?.className==='dm-install mk-ctl').props.onClick();
 const tree=await h.render();const dialog=find(tree,n=>n.type===h.m.NativeMarketConfirmation);assert(dialog);
 const Modal=props=>props;const view=h.m.NativeMarketConfirmation({...dialog.props,Modal});
 assert.equal(view.type,Modal);assert.equal(view.props.title,'安装「x」？');
 const body=expand(view.children);assert.match(text(body),/语音音频/);assert.match(text(find(body,n=>n.type==='details')),/安装命令plugin-1@1\.0\.1/);
 assert.match(text(body),/插件在你的电脑上以你的权限运行/);assert.deepEqual(h.reviews,[]);
 assert.deepEqual(all(expand(view.props.footer),n=>n.type==='button').map(text),['取消','确认安装']);
});

test('MKA native install notification refreshes the open detail; stale reads never reopen or overwrite',async t=>{
 const reads=[];
 const h=await market(t,{item:id=>{const {promise,resolve}=Promise.withResolvers();reads.push({id,ok:value=>resolve(Response.json(value))});return promise;}});await h.render();
 h.cards()[0].props.onDetails();await settle();const first=reads.shift();first.ok(installable(1,{displayName:'A initial'}));let tree=await h.render();
 const title=()=>text(find(expand(h.tree()),n=>n.type==='h1'));assert.equal(title(),'A initial');
 for(const listener of h.listeners)listener({reason:'install'});await settle();
 const old=reads.shift();assert.equal(old.id,uuid(1));
 for(const listener of h.listeners)listener({reason:'install'});await settle();
 const current=reads.shift();current.ok(installable(1,{displayName:'A installed',nativeInstallation:{status:'installed'}}));tree=await h.render();
 assert.equal(title(),'A installed');old.ok(installable(1,{displayName:'A stale'}));await h.render();assert.equal(title(),'A installed','superseded read does not overwrite');
 find(find(expand(h.tree()),n=>n.props?.className==='hm-m-detail'),n=>n.type==='button'&&text(n).includes('返回市场')).props.onClick();await h.render();
 for(const listener of h.listeners)listener({reason:'install'});await settle();assert.equal(reads.length,0,'no detail read once the detail is closed');
 h.ui.unmount();assert.equal(h.listeners.size,0);assert.equal(h.ui.writesAfterUnmount(),0);
});

test('MKA popularity route returns only plugins used in the last 30 days, through Custody\'s public batch read',async()=>{
 const urls=[];const daily=Array.from({length:31},(_,i)=>({date:'2026-11-'+String(i%30+1).padStart(2,'0'),count:i===4?4:0}));
 const fetchImpl=async url=>{urls.push(new URL(url));return Response.json({asOf:'2026-12-02T10:00:00.000Z',items:[{hanaId:uuid(1),status:'available',uses30d:4,users30d:1,dailyUses:daily},{hanaId:uuid(2),status:'no-data',uses30d:0,users30d:0,dailyUses:daily}]});};
 let state=initialState();const service=createMarketService({config:{serverOrigin:'https://api.example'},domain:{global:{get:async()=>state,set:async next=>{state=next;}}},manager:()=>({listBundles:async()=>[]}),anchor:new URL('../package.json',import.meta.url),fetchImpl});await service.init();
 const value=await service.popularity([uuid(1),uuid(2)]);
 assert.equal(urls[0].href,`https://api.example/v1/custody/hanas/popularity?hanaIds=${encodeURIComponent(uuid(1)+','+uuid(2))}`);
 assert.deepEqual(value.items.map(row=>[row.hanaId,row.uses30d,row.dailyUses.length]),[[uuid(1),4,31]]);
 await assert.rejects(service.popularity(['not-an-id']),/INVALID_INPUT/);
 await assert.rejects(service.popularity(Array.from({length:201},(_,i)=>uuid(i))),/INVALID_INPUT/);
 const handler=createMarketHandler({service:{popularity:async ids=>({items:ids})}});
 const response=await handler(new Request('http://127.0.0.1/api/hanamesh/market/popularity?hanaIds=a,b'));
 assert.equal(response.status,200);assert.deepEqual((await response.json()).items,['a','b']);
});

test('MKA interface text stays in the locale dictionary; colors stay in @hanamesh/theme',async()=>{
 for(const name of (await readdir(new URL('../src/',import.meta.url))).filter(name=>name.endsWith('.js')&&name!=='client-locale.js')){
  const source=await readFile(new URL('../src/'+name,import.meta.url),'utf8');
  assert.doesNotMatch(source,/\p{Script=Han}/u,name+' must take interface text from client-locale');
  if(name.startsWith('client'))assert.doesNotMatch(source,/#[0-9a-f]{3,8}\b/i,name+' must not carry color values (功能归属表 §3.3)');
 }
});

test('MKA HanaMesh page Market tab: same market, confirmed installs run on the Host plugin manager, packages open through pluginNavigation',async t=>{
 let status='not-installed';
 const h=await market(t,{tab:'hanamesh.tab',catalog:()=>page([installable(1,{nativeInstallation:{status}}),installable(3)]),confirm:body=>{
  status='installed';
  return {action:'installedOnHost',installed:{packageName:'plugin-1',version:'1.0.1',restartRequired:true},echo:body};
 }});
 const options=h.registered.get('hanamesh.tab');assert.equal(options.id,'market');assert.equal(options.order,10);assert.equal(typeof options.label,'string');assert.equal(options.label,'市场');
 await h.render();assert.deepEqual(h.cards().map(c=>c.props.item.displayName),['plugin-1','plugin-3']);
 const install=find(expand(h.m.NativeMarketCard(h.cards()[0].props)),n=>n.props?.className==='dm-install mk-ctl');assert.equal(install.props.disabled,false,'installable without a Plugins-page owner');
 install.props.onClick();let tree=await h.render();
 const dialog=find(tree,n=>n.type===h.m.NativeMarketConfirmation);await dialog.props.onConfirm();tree=await h.render();
 assert.deepEqual(h.calls.find(c=>c.path==='confirm').body,{reviewId:'r1',install:'host'});assert.deepEqual(h.reviews,[],'no Plugins-page install callback is used');
 const installed=expand(h.m.NativeMarketCard(h.cards()[0].props));
 assert.match(text(installed),/✓ 已安装/);assert.match(text(installed),/重启后生效/);
 assert.equal(find(installed,n=>n.type==='button'&&text(n)==='✓ 已安装'),undefined);
 const installedEntry=installable(1,{nativeInstallation:{status:'installed'}});
 const h2=await market(t,{tab:'hanamesh.tab',catalog:()=>page([installedEntry]),item:id=>{assert.equal(id,installedEntry.hanaId);return installedEntry;}});
 await h2.render();
 h2.cards()[0].props.onDetails();const detail=expand(await h2.render());
 find(detail,n=>n.type==='button'&&text(n)==='打开已安装的插件').props.onClick();assert.deepEqual(h2.opened,['plugin-1']);
});

test('Market retires a successful Host receipt after catalog or detail confirms a native removal',async t=>{
 for(const observation of ['catalog','detail'])await t.test(observation,async t=>{
  let status='not-installed';
  const entry=()=>installable(1,{nativeInstallation:{status}});
  const h=await market(t,{tab:'hanamesh.tab',item:entry,catalog:()=>page([entry()],{nativeBundles:status==='unknown'?null:[]}),confirm:()=>{
   status='installed';
   return {action:'installedOnHost',installed:{packageName:'plugin-1',version:'1.0.1',restartRequired:true}};
  }});
  const card=()=>expand(h.m.NativeMarketCard(h.cards()[0].props));
  const install=tree=>find(tree,n=>n.type==='button'&&text(n)==='安装');
  await h.render();install(card()).props.onClick();
  await find(await h.render(),n=>n.type===h.m.NativeMarketConfirmation).props.onConfirm();
  await h.render();assert.match(text(card()),/✓ 已安装.*重启后生效/);
  status='unknown';
  for(const listener of h.listeners)listener({reason:'install'});
  await h.render();assert.match(text(card()),/✓ 已安装.*重启后生效/);
  status='not-installed';
  if(observation==='catalog'){
   find(h.tree(),n=>n.type==='input'&&n.props.type==='search').props.onChange({target:{value:'plugin-1'}});
   find(await h.render(),n=>n.type==='form'&&n.props.role==='search').props.onSubmit({preventDefault(){}});
   await h.render();assert.equal(install(card())?.props.disabled,false);
   assert.doesNotMatch(text(card()),/✓ 已安装|重启后生效/);
  }
  h.cards()[0].props.onDetails();const detail=expand(await h.render());
  assert.equal(install(detail)?.props.disabled,false);
  assert.doesNotMatch(text(detail),/打开已安装的插件|重启后生效/);
 });
});

test('Market applies a fresh catalog removal to the open detail when its refresh is unavailable',async t=>{
 let status='not-installed',detailAvailable=true;
 const entry=()=>installable(1,{nativeInstallation:{status}});
 const h=await market(t,{tab:'hanamesh.tab',catalog:()=>page([entry()]),item:()=>detailAvailable?entry():new Response('{}',{status:503}),confirm:()=>{
  status='installed';
  return {action:'installedOnHost',installed:{packageName:'plugin-1',version:'1.0.1',restartRequired:true}};
 }});
 const install=tree=>find(tree,n=>n.type==='button'&&text(n)==='安装');
 await h.render();
 h.cards()[0].props.onDetails();await h.render();
 install(expand(h.tree())).props.onClick();
 await find(await h.render(),n=>n.type===h.m.NativeMarketConfirmation).props.onConfirm();
 await h.render();
 assert.match(text(expand(h.tree())),/打开已安装的插件.*重启后生效|重启后生效.*打开已安装的插件/);
 status='not-installed';detailAvailable=false;
 for(const listener of h.listeners)listener({reason:'install'});
 const detail=expand(await h.render());
 assert.equal(install(detail)?.props.disabled,false);
 assert.doesNotMatch(text(detail),/打开已安装的插件|重启后生效/);
});

test('MKA host install verifies the exact package and reports restart; a build approval or another package is refused',async()=>{
 const {installOnHost}=await import('../src/service.js');
 let result;const calls=[];
 const manager={installBundle:async(spec,options)=>{calls.push([spec,options]);return result;}};
 const review={action:'install',target:{source:'npm',name:'plugin-1',version:'1.0.1'},install:{spec:'plugin-1@1.0.1',version:'1.0.1',title:'plugin-1'}};
 const run=value=>installOnHost(manager,value);
 result={changed:true,application:'restart-required',stage:'enable',target:'plugin-1',version:'1.0.1'};
 assert.deepEqual(await run(review),{action:'installedOnHost',installed:{packageName:'plugin-1',version:'1.0.1',restartRequired:true}});
 assert.deepEqual(calls[0],['plugin-1@1.0.1',{saveExact:true,expected:{name:'plugin-1',version:'1.0.1'}}]);
 result={changed:false,application:'failed',stage:'install',target:'plugin-1',pendingBuilds:['esbuild']};await assert.rejects(run(review),/DSH_BUILD_APPROVAL_REQUIRED/);
 result={changed:false,application:'failed',stage:'install',target:'plugin-1',error:{code:'UNEXPECTED_PACKAGE'}};await assert.rejects(run(review),/UNEXPECTED_PACKAGE/);
});

test('MKA card market cap: the website\'s public Registry history batch, shown only for issued plugins',async t=>{
 const daily=[{date:'2026-11-30',value:{numerator:'191080000000000000000',denominator:'1'}},{date:'2026-12-01',value:null}];
 const h=await market(t,{marketHistory:()=>({items:[{hanaId:uuid(1),symbol:'WETH',decimals:18,marketCap:{numerator:'191080000000000000000',denominator:'1'},daily}]})});await h.render();
 const [first,second]=h.cards().map(c=>expand(h.m.NativeMarketCard(c.props)));
 assert.match(text(first),/市值 191\.08 WETH/);assert(find(first,n=>n.type==='path'&&n.props.className==='m'));assert.doesNotMatch(text(second),/市值/);
 const urls=[];const responses=[{schema:'hanamesh-host-market-target-v1',status:'configured',target:{deploymentId:'hanamesh-staging'}},{items:[{hanaId:uuid(1),status:'available',quote:{symbol:'WETH',decimals:18},marketCap:{quoteValue:{numerator:'5',denominator:'1'}},records:[{bucketStart:'1764460800',status:'available',marketCap:{quoteValue:{numerator:'5',denominator:'1'}}}]},{hanaId:uuid(2),status:'unissued',quote:null,marketCap:null,records:[]}]}];
 const {createMarketService,initialState}=await import('../src/service.js');let state=initialState();
 const service=createMarketService({config:{serverOrigin:'https://api.example'},domain:{global:{get:async()=>state,set:async next=>{state=next;}}},manager:()=>({listBundles:async()=>[]}),anchor:new URL('../package.json',import.meta.url),fetchImpl:async(url,init)=>{urls.push([String(url),init.method,init.body]);return Response.json(responses.shift());}});await service.init();
 const value=await service.marketHistory([uuid(1),uuid(2)]);
 assert.deepEqual(urls.map(u=>u.slice(0,2)),[['https://api.example/v1/host/market-target','GET'],['https://api.example/v1/registry/market/history/batch','POST']]);
 assert.deepEqual(JSON.parse(urls[1][2]),{deploymentId:'hanamesh-staging',hanaIds:[uuid(1),uuid(2)],limit:30});
 assert.deepEqual(value.items.map(row=>[row.hanaId,row.symbol,row.daily[0].date]),[[uuid(1),'WETH','2025-11-30']]);
});

test('MKA a failed list read keeps the shown cards and their installed states (no “state unknown” flash)',async()=>{
 const {createNativeMarketListing}=await import('../src/client-state.js');let fail=false;
 const store=createNativeMarketListing({pagination:'catalog',readPage:async()=>{if(fail)throw new Error('UPSTREAM_UNAVAILABLE');return {items:[{hanaId:'a'}],page:1,nextCursor:null,paginationReset:false,nativeBundles:[{name:'a'}]};}});
 await store.load({});assert.deepEqual(store.snapshot().bundles,[{name:'a'}]);
 fail=true;await store.load({q:'x'});
 assert.equal(store.snapshot().status,'error');assert.deepEqual(store.snapshot().items.map(i=>i.hanaId),['a']);assert.deepEqual(store.snapshot().bundles,[{name:'a'}]);
 store.dispose();
});

test('CXI1 the result line describes the list on screen: a failed search keeps the previous query and total, not the new query',async()=>{
 const {createNativeMarketListing,shownResult}=await import('../src/client-state.js');let fail=false;
 const store=createNativeMarketListing({pagination:'catalog',readPage:async query=>{if(fail)throw new Error('UPSTREAM_UNAVAILABLE');return {items:[{hanaId:'a'}],page:1,nextCursor:null,paginationReset:false,total:query.q?7:35607,nativeBundles:[]};}});
 await store.load({});assert.deepEqual(shownResult(store.snapshot()),{query:'',total:35607});
 await store.load({q:'notes'});assert.deepEqual(shownResult(store.snapshot()),{query:'notes',total:7});
 fail=true;await store.load({q:'meeting'});
 assert.equal(store.snapshot().status,'error');assert.deepEqual(shownResult(store.snapshot()),{query:'notes',total:7});
 store.dispose();
});

test('MKA2 host requirement verdict: the install gate SDK for engines/peers, dsh-market rangeResult for dsh dependencies',async()=>{
 const {createNativeMarketPolicy}=await import('../src/native-market-policy.js');
 const manager={listVersionExemptions:async()=>({exemptions:{'old-plugin@1.0.0':['0.2.2-rc.1']},warnings:[]})};
 const policy=createNativeMarketPolicy({anchor:new URL('../package.json',import.meta.url),pluginManager:()=>manager});
 const judge=await policy.hostJudge();assert.equal(typeof judge,'function');
 const req=(declarations,requirement=declarations.map(d=>d.range).join(' ∩ '))=>({basis:'manifest',requirement,declarations});
 assert.equal(judge(req([{kind:'engine',range:'>=0.2.0-0 <0.3.0'}]),{name:'a',version:'1.0.0'}).status,'compatible');
 const bad=judge(req([{kind:'engine',range:'>=0.3.0'}]),{name:'a',version:'1.0.0'});assert.deepEqual([bad.status,bad.requirement,bad.runtimeVersion],['incompatible','>=0.3.0','0.2.2-rc.1']);
 assert.equal(judge(req([{kind:'peer',package:'@deepseek-ai/dsh-client-ui-slots',range:'^0.1.0'}]),{name:'a',version:'1.0.0'}).status,'incompatible','peers are judged as the install gate judges them');
 assert.equal(judge(req([{kind:'engine',range:'>=0.3.0'}]),{name:'old-plugin',version:'1.0.0'}).status,'compatible','a user exemption counts, as at install');
 assert.equal(judge(req([{kind:'engine',range:'>=0.2.0-0'},{kind:'dependency',package:'@deepseek-ai/dsh-settings',range:'^0.1.0-rc.5'}]),{name:'a',version:'1.0.0'}).status,'incompatible','the dsh-qqbot case: a dsh dependency outside the running line');
 assert.deepEqual(judge({basis:'undeclared',requirement:null,declarations:[]},{name:'a',version:'1.0.0'}).basis,'undeclared');
 assert.deepEqual(judge(null,{name:'a',version:'1.0.0'}).basis,'unavailable');
});

test('MKA2 card shows the DSH requirement chip; a confirmed mismatch greys Install and says why',async t=>{
 const compat=(status,extra={})=>({hostCompatibility:{status,basis:'manifest',requirement:'>=0.3.0',declarations:[{kind:'engine',range:'>=0.3.0'}],runtimeVersion:'0.2.2-rc.5',...extra}});
 const h=await market(t,{catalog:()=>page([installable(1,compat('incompatible')),installable(3,compat('compatible',{requirement:'^0.2.0',declarations:[{kind:'peer',package:'@deepseek-ai/dsh',range:'^0.2.0'}]})),installable(4,{hostCompatibility:{status:'unknown',basis:'undeclared',requirement:null,declarations:[]}})])});
 await h.render();
 const [bad,good,undeclared]=h.cards().map(c=>expand(h.m.NativeMarketCard(c.props)));
 const chip=n=>find(n,x=>/dm-tag host/.test(x.props?.className??''));
 assert.equal(text(chip(bad)),'DSH >=0.3.0');assert.match(chip(bad).props.className,/ bad$/);assert.match(chip(bad).props.title,/确证与当前 DSH 不兼容\nengines\.dsh: >=0\.3\.0/);
 assert.equal(text(chip(good)),'DSH ^0.2.0');assert.doesNotMatch(chip(good).props.className,/bad/);assert.match(chip(good).props.title,/符合宿主要求（依据声明）\n@deepseek-ai\/dsh: \^0\.2\.0/);
 assert.equal(text(chip(undeclared)),'未声明宿主要求');
 const install=n=>find(n,x=>x.props?.className==='dm-install mk-ctl');
 assert.equal(install(bad).props.disabled,true);assert.match(install(bad).props.title,/这个插件版本与当前 DSH 不兼容\nplugin-1 1\.0\.1 声明需要 DSH >=0\.3\.0，而你现在运行的是 0\.2\.2-rc\.5。装上去很可能用不了。/);
 assert.equal(install(good).props.disabled,false);assert.equal(install(good).props.title,undefined);
 h.cards()[0].props.onDetails();const tree=await h.render();
 assert.match(text(find(expand(tree),n=>n.props?.className==='dm-dacts')),/这个插件版本与当前 DSH 不兼容.*声明需要 DSH >=0\.3\.0/);
});

test('MKA2 optional discovery fields (hostRequirement, screenshots, ratingSummary) validate under the pinned api-contracts 0.34.0 schema only when well formed',async()=>{
 const {decodeDiscovery}=await import('../src/discovery.js'),{discoveryFixture}=await import('./fixtures/discovery-031.mjs');
 const page=Object.values((await discoveryFixture('featured')).byDomain)[0];
 const good={hostRequirement:{basis:'manifest',requirement:'>=0.2.0',declarations:[{kind:'engine',range:'>=0.2.0'}]},screenshots:['https://raw.githubusercontent.com/a/b/x.png']};
 const extended={...page,items:page.items.map((item,i)=>i===0?{...item,...good}:item)};
 assert.equal(decodeDiscovery('page',extended),extended,'accepted and returned unchanged');
 const broken=extra=>({...page,items:page.items.map((item,i)=>i===0?{...item,...extra}:item)});
 assert.throws(()=>decodeDiscovery('page',broken({hostRequirement:{basis:'guess',requirement:null,declarations:[]}})),/DISCOVERY_RESPONSE_INVALID/);
 assert.throws(()=>decodeDiscovery('page',broken({screenshots:['http://insecure.example/x.png']})),/DISCOVERY_RESPONSE_INVALID/);
 assert.throws(()=>decodeDiscovery('page',broken({ratingSummary:{language:'zh'}})),/DISCOVERY_RESPONSE_INVALID/);
});

test('CLX1 ordinary Plugins-page install reads native ChangeResult and retries the same reviewed plugin',async t=>{
 let tries=0;
 const h=await market(t,{
  catalog:()=>page([installable(1,{nativeInstallation:{status:tries===2?'installed':'not-installed'}})]),
  confirm:()=>({action:'install',target:{source:'npm',name:'plugin-1'},install:{spec:'plugin-1@1.0.1',version:'1.0.1'},compatibility:{compatible:true}}),
  nativeInstall:async()=>++tries===1
   ?{ok:true,value:{changed:false,stage:'install',application:'failed',packageResult:{kind:'network',output:'internal pnpm trace'},error:{code:'operation-error'}}}
   :{ok:true,value:{changed:true,stage:'install',application:'restart-required'}},
 });
 await h.render();
 find(expand(h.m.NativeMarketCard(h.cards()[0].props)),n=>n.type==='button'&&text(n)==='安装').props.onClick();
 let tree=await h.render();
 await find(tree,n=>n.type===h.m.NativeMarketConfirmation).props.onConfirm();
 await h.render();
 let card=expand(h.m.NativeMarketCard(h.cards()[0].props));
 assert.match(text(card),/安装失败.*网络连接失败/);
 assert.match(text(card),/operation-error/);
 assert.doesNotMatch(text(card),/internal pnpm trace/);
 find(card,n=>n.type==='button'&&text(n)==='重试').props.onClick();
 tree=await h.render();
 await find(tree,n=>n.type===h.m.NativeMarketConfirmation).props.onConfirm();
 await h.render();
 card=expand(h.m.NativeMarketCard(h.cards()[0].props));
 assert.match(text(card),/✓ 已安装/);
 assert.match(text(card),/重启后生效/);
 assert.deepEqual(h.nativeCalls,Array.from({length:2},()=>['plugin-1@1.0.1',{saveExact:true,expected:{name:'plugin-1',version:'1.0.1'}}]));
 assert.deepEqual(h.reviews,[],'the owner callback opens a new dialog and supplies no native result');
 assert.deepEqual(h.calls.filter(c=>c.path==='confirm').map(c=>c.body),[{reviewId:'r1'},{reviewId:'r1'}]);
});
test('CLX1 Market applies only committed saved and following receipts for the selected plugin',async t=>{
 const authorPrincipalId=uuid(42);
 const h=await market(t,{claimStatus:()=>({claimable:true}),relations:{saved:false,author:{following:true,authorPrincipalId}},
  relationWrite:body=>{
   if(body.action==='setSaved')return {durability:'committed',hanaId:uuid(1),saved:body.enabled};
   return {durability:'committed',authorPrincipalId,following:body.enabled};
  }});
 await h.render();h.cards()[0].props.onDetails();
 let detail=expand(await h.render());
 const row=find(detail,n=>n.props?.className==='dm-primary-actions');
 const install=find(row,n=>n.type==='button'&&text(n)==='安装');
 const save=find(row,n=>n.type==='button'&&text(n)==='收藏');
 assert.equal(install.props.className,'mk-btn pri');
 assert.equal(save.props.className,'mk-btn');
 assert.equal(save.props['aria-pressed'],false);
 const claim=find(detail,n=>n.type==='a'&&text(n)==='你是作者？去网站认领 ↗');
 assert.equal(claim.props.href,`https://site.example/claim/${uuid(1)}`);
 assert.equal(claim.props.target,'_blank');
 assert.equal(claim.props.rel,'noopener noreferrer');
 assert(!find(row,n=>n===claim));
 save.props.onClick();
 detail=expand(await h.render());
 assert.equal(find(detail,n=>n.type==='button'&&text(n)==='取消收藏').props['aria-pressed'],true);
 find(detail,n=>n.type==='button'&&text(n)==='取消关注').props.onClick();
 detail=expand(await h.render());
 assert.equal(find(detail,n=>n.type==='button'&&text(n)==='关注作者').props['aria-pressed'],false);
 assert.deepEqual(h.calls.filter(call=>call.path==='/api/hanamesh/core/account-view'&&call.body).map(call=>call.body),[
  {action:'setSaved',id:uuid(1),enabled:true,serverOrigin:'https://api.example'},
  {action:'setFollowing',id:authorPrincipalId,enabled:false,serverOrigin:'https://api.example'},
 ]);
});

test('CLX1 Market claim read is anonymous and only a verified unclaimed plugin offers the website handoff',async()=>{
 const calls=[],fixtures=[
  {state:'unclaimed',claimedByPrincipalId:null},
  {state:'claimed',claimedByPrincipalId:uuid(42)},
  {state:'claiming',claimedByPrincipalId:null},
  {state:'unclaimed',claimedByPrincipalId:uuid(42)},
 ];
 const service=createMarketService({
  config:{serverOrigin:'https://api.example'},domain:{global:{get:async()=>initialState()}},
  anchor:new URL('../package.json',import.meta.url),
  fetchImpl:async(url,init)=>{calls.push({url,...init});return fixtures.length?Response.json(fixtures.shift()):Response.json({error:{code:'CLAIM_UNAVAILABLE'}},{status:503});},
 });
 await service.init();
 for(const claimable of [true,false,false,false])assert.deepEqual(await service.claimStatus(uuid(1)),{claimable});
 await assert.rejects(service.claimStatus(uuid(1)),{code:'CLAIM_UNAVAILABLE'});
 await assert.rejects(service.claimStatus('../wrong'),{code:'INVALID_INPUT'});
 assert.equal(calls.length,5);
 for(const call of calls){
  assert.equal(call.url,`https://api.example/v1/claim/hanas/${uuid(1)}/status`);
  assert.equal(call.method,'GET');
  assert.equal(call.credentials,'omit');
  assert.equal(call.redirect,'error');
 }
});

test('CLX1 Market shows local save guidance when the device is unbound and hides an unconfirmed claim action',async t=>{
 const h=await market(t);await h.render();h.cards()[0].props.onDetails();
 let detail=expand(await h.render());
 assert(!find(detail,n=>n.type==='a'&&n.props?.href?.includes('/claim/')));
 find(detail,n=>n.type==='button'&&text(n)==='收藏').props.onClick();
 detail=expand(await h.render());
 assert(find(detail,n=>n.props?.role==='status'&&text(n)==='请先在 HanaMesh 的账号页绑定此设备。'));
 assert(!h.calls.some(call=>call.path==='/api/hanamesh/core/account-view'&&call.body));
});

test('MKA domain and subdivision names come from the Indexer directory in the interface language',async t=>{
 // Server wording that no client copy has: only a client that reads the directory can show it.
 const serverDirectory=structuredClone(directory);
 serverDirectory.domains.find(d=>d.id==='office').name.byLocale.en='Office (server)';
 for(const d of serverDirectory.domains)for(const s of d.subdivisions)if(s.id==='voice')s.name.byLocale.en='Voice (server)';
 const h=await market(t,{lang:'en',serverDirectory});const tree=await h.render();
 const pills=all(tree,n=>n.props?.className?.startsWith?.('dm-pill')).map(text);
 assert(pills.includes('Office (server)'),'domain pill uses the server English name');
 assert(all(tree,n=>/^subdivision:/.test(n.props?.['data-filter-option']??'')).map(text).includes('Voice (server) 2'),'subdivision row uses the server English name');
});

test('MKA taxonomy uses all nine directory locales and falls back to Chinese then the stable ID',async t=>{
 for(const lang of ['zh','en','ja','pt-BR','es','ko','vi','id','ru']){
  const serverDirectory=structuredClone(directory);
  const names=Object.fromEntries(['zh','en','ja','pt-BR','es','ko','vi','id','ru'].map(l=>[l,'wire-'+l]));
  for(const domain of serverDirectory.domains){
   if(domain.id==='office')domain.name.byLocale=names;
   for(const sub of domain.subdivisions)if(sub.id==='voice')sub.name.byLocale=names;
  }
  const h=await market(t,{lang,serverDirectory});
  const tree=await h.render();
  const label=key=>text(find(tree,n=>n.props?.['data-filter-option']===key));
  assert.equal(label('domain:office'),'wire-'+lang);
  assert.equal(label('subdivision:voice'),'wire-'+lang+' 2');
 }
 const serverDirectory=structuredClone(directory);
 for(const domain of serverDirectory.domains){
  domain.subdivisions=domain.subdivisions.filter(s=>s.id!=='docs');
  for(const sub of domain.subdivisions)if(sub.id==='voice')sub.name.byLocale={zh:'服务端名称'};
 }
 const h=await market(t,{lang:'ja',serverDirectory,catalog:()=>page([installable(1)],{
  facets:{all:3,subdivisions:[{id:'voice',count:2},{id:'docs',count:1},{id:'empty',count:0}]},
 })});
 const tree=await h.render();
 assert.equal(text(find(tree,n=>n.props?.['data-filter-option']==='subdivision:voice')),'服务端名称 2');
 assert.equal(text(find(tree,n=>n.props?.['data-filter-option']==='subdivision:docs')),'docs 1');
 assert.equal(find(tree,n=>n.props?.['data-filter-option']==='subdivision:empty'),undefined);
});
