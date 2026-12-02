import {marketMessages,marketContentLocale,marketCapabilitySelection} from './client-locale.js';
import * as React from 'react';
import {Modal} from '@deepseek-ai/dsh-client-ui-primitives';
import {createNativeMarketActions,createNativeMarketListing,createMarketDiscoveryState,withDiscoveryFields} from './client-state.js';
import {marketDomains,marketIcons} from './client-visual.js';
const h=React.createElement;
export const name='hanamesh-market-client',inject=['slots','locale'];
let locale,navigate;
const t=key=>locale?locale.bind('hanamesh.market')(key):marketMessages.zh[key]??key;
const language=()=>locale?.getSnapshot?.().active??'zh';
function useLocale(){const[,set]=React.useState(0);React.useEffect(()=>locale?.subscribe(()=>set(n=>n+1)),[]);}
async function request(path,body,signal){const response=await globalThis.fetch('/hanamesh/market/'+path,{method:body===undefined?'GET':'POST',credentials:'same-origin',redirect:'error',headers:{'content-type':'application/json','X-HanaMesh-Client':'market-v1'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal});const value=await response.json();if(!response.ok){const code=value.error?.code??'MARKET_READ_FAILED';const guidance=code==='LIBRARY_INSTALL_UNAVAILABLE'?' '+t('appInstallUnavailable'):'';const recovery=value.error?.recovery;const status=recovery==='restored'?' '+t('appRecoveryRestored'):recovery==='failed'?' '+t('appRecoveryFailed'):'';throw Object.assign(new Error(code+guidance+status),{code});}return value;}
function safeLink(value){try{const url=new URL(value);return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password?url.href:null;}catch{return null;}}
const targetOf=item=>item.oneClickInstall?.allowed===true?(item.installMethods??[]).find(method=>['dsh','hanamesh'].includes(method.channel)&&method.target)?.target:null;
/** Owner 12-02: the client lists only plugins DSH can install in one click. */
const oneClick=item=>Boolean(targetOf(item));
const nameOf=item=>{const target=targetOf(item);return target?(target.source==='npm'?target.name:target.packageName):item.npmPackageName;};
const websiteFor=(item,origin)=>safeLink(origin+'/hana/'+encodeURIComponent(item.hanaId));
/** Unified market (MKD1 12-02, owner OK). The catalog is read with the DSH channel selector so a page is mostly
 * installable; each card is still checked (oneClick). Sort ids are the catalog's own (api-contracts CATALOG_QUERY_SORTS). */
const SORTS=[['relevance','sortRecommended'],['downloads','sortDownloads'],['stars','sortStars'],['latest','sortLatest']];
const PAGE_STEP=24,STARTER_TILES=8;
function ErrorNotice({error,retry}){return error?h('div',{role:'alert',className:'dm-note'},String(error.message??error),retry?h('button',{type:'button',className:'mk-link',onClick:retry},' '+t('retry')):null):null;}
function Icon({name,size=14}){const markup=marketIcons[name];return markup?h('svg',{className:'i',viewBox:'0 0 24 24',style:{width:size,height:size},'aria-hidden':true,dangerouslySetInnerHTML:{__html:markup}}):null;}
const hue=(value='')=>[...value].reduce((n,c)=>(n*31+c.charCodeAt(0))%360,7);
const initial=name=>(name.replace(/^dsh-/i,'')[0]??'?').toUpperCase();
/** dsh-market formatCount: 1.2k / 3.4M. */
const fmt=n=>!Number.isFinite(n)?null:n>=1e6?(n/1e6).toFixed(1).replace(/\.0$/,'')+'M':n>=1e3?(n/1e3).toFixed(1).replace(/\.0$/,'')+'k':String(n);
const downloadsOf=item=>item.signals?.npmDownloads30d??item.signals?.npmDownloads;
/** GitHub pushed_at as observed by the platform score (the date the website shows as Last updated). */
const pushedOf=item=>{const check=item.score?.checks?.find(row=>row.key==='pushedAt'&&row.state==='observed');return typeof check?.value==='string'?check.value.slice(0,10):null;};
/** Screenshots (S1): the catalog's own list, https only, cards show the first three (dsh-market CARD_SHOT_LIMIT). */
const shotsOf=item=>(Array.isArray(item.screenshots)?item.screenshots:[]).map(row=>safeLink(typeof row==='string'?row:row?.url)).filter(url=>url?.startsWith('https:'));
/** One main-score rule for card, ranking and starter row (MKD1 §5): rating card > platform initial score > not rated. */
export function mainScore(item){
 const total=item.ratingSummary?.total;
 if(Number.isFinite(total))return {kind:'rated',value:total};
 const score=item.score;
 if(score?.status==='scored'&&Number.isFinite(score.displayTotal))return {kind:'initial',value:score.displayTotal};
 return {kind:'none',value:null};
}
const rankKey=item=>{const m=mainScore(item);return m.kind==='rated'?100+m.value:m.kind==='initial'?m.value:-1;};
function reasonOf(item){
 const rating=item.ratingSummary;if(!rating)return null;
 const lang=marketContentLocale(language()),texts=lang===rating.language?rating:rating.translations?.[lang];
 return texts?.shortReason??rating.shortReason;
}
function taxonomyName(value,key){
 const lang=marketContentLocale(language()),server=value?.byLocale??(value&&typeof value==='object'?value:null);
 if(typeof server?.[lang]==='string')return server[lang];
 const mapped=marketMessages[lang==='pt-BR'?'pt':lang]?.[key];
 if(typeof mapped==='string')return mapped;
 return server?.zh??(typeof value==='string'?value:'');
}
const domainName=id=>taxonomyName(null,'domainName_'+id);
const subdivisionName=id=>taxonomyName(null,'subdivisionName_'+id)||id;
function Byline({item}){const publisher=item.publisher?.name;return publisher?h('div',{className:'dm-byline'},h('span',{className:'dm-av',style:{background:`hsl(${hue(publisher)} 55% 45%)`}},publisher[0].toUpperCase()),h('span',null,publisher)):null;}
function Stats({item}){const target=targetOf(item),parts=[];if(target?.version)parts.push('v'+target.version);const dl=fmt(downloadsOf(item));if(dl)parts.push('↓ '+dl);const stars=fmt(item.signals?.stars);if(stars)parts.push('★ '+stars);return parts.length?h('div',{className:'dm-stats'},parts.join(' · ')):null;}
function OneLine({item,lines}){const {text,locale:lang}=marketCapabilitySelection(item,language());const foreign=lang&&lang!==marketContentLocale(language());return h('p',{className:'dm-desc'+(lines===3?' c3':''),lang:lang??undefined,title:text},text,foreign?h('span',{className:'mk-lang'},' '+t('originalText')):null);}
function Shots({item,limit,className='dm-shots mk-ctl',onOpen}){const shots=shotsOf(item).slice(0,limit);return shots.length?h('div',{className},...shots.map((src,index)=>h('img',{key:src,src,alt:'',onClick:()=>onOpen(item,index)}))):null;}
function ScoreBar({item}){
 const m=mainScore(item);
 if(m.kind==='none')return h('p',{className:'dm-unrated'},t('notRated'));
 if(m.kind==='initial')return h('div',{className:'mk-scorebar'},h('div',{className:'mk-sc init'},m.value.toFixed(1),h('small',null,t('initialTag'))),h('div',{className:'mk-why'},t('initialWhy')));
 const why=reasonOf(item);return h('div',{className:'mk-scorebar'},h('div',{className:'mk-sc'},m.value.toFixed(1)),h('div',{className:'mk-why',title:why??undefined},why));
}
/** Usage trend (website UsageMarketSpark small size): shown only when the plugin has uses in the last 30 days. */
function Trend({usage}){
 if(!usage||!(usage.uses30d>0))return null;
 const daily=usage.dailyUses,W=92,H=28,pad=2,max=Math.max(1,...daily.map(d=>d.count));
 const x=i=>pad+i/Math.max(1,daily.length-1)*(W-pad*2),y=f=>H-pad-f*(H-pad*2);
 const path=daily.map((d,i)=>`${i?'L':'M'}${x(i).toFixed(1)} ${y(d.count/max).toFixed(1)}`).join(' ');
 return h('div',{className:'dm-trend'},h('svg',{className:'dm-spark',viewBox:`0 0 ${W} ${H}`,role:'img','aria-label':t('usageTrend')},h('path',{d:path,className:'u'})),h('span',null,t('usesInThirtyDays').replace('{count}',()=>usage.uses30d.toLocaleString(marketContentLocale(language())))));
}
function Tags({item}){
 return h('div',{className:'dm-tags'},...(item.subdivisions??[]).slice(0,2).map(id=>h('span',{key:id,className:'dm-tag'},subdivisionName(id))),
  item.featured?.length?h('span',{className:'dm-tag acc'},t('platformPick')):null,item.official?h('span',{className:'dm-tag ok'},t('official')):null);
}
function MoreMenu({item,link,open,onToggle}){
 const sources=item.sourceLinks??[];
 return h('span',{className:'mk-ctl',style:{position:'relative'}},h('button',{type:'button',className:'dm-ico','aria-label':t('moreActions'),'aria-expanded':open,onClick:onToggle},h(Icon,{name:'dots'})),
  open?h('div',{className:'mk-pop',role:'menu'},link?h('a',{href:link,target:'_blank',rel:'noopener noreferrer'},t('openInBrowser')):null,h('small',null,t('sourcesCount').replace('{count}',()=>sources.length)),
   ...sources.map((source,index)=>{const url=safeLink(source.sourceUrl);return url?h('a',{key:index,href:url,target:'_blank',rel:'noopener noreferrer'},source.sourceId+' · '+source.sourceRef+' ↗'):h('small',{key:index},source.sourceId);})):null);
}
/** Card (dsh-market pluginCard order): name, byline, stats with the one install action top right; description;
 * screenshots only when present (the card grows); HanaMesh score; usage trend when there is data; tags and actions. */
export function NativeMarketCard({item,install,usage,link,menuOpen,onMenu,onDetails,onShot}){
 return h('article',{className:'dm-card','data-market-entry':item.hanaId},
  h('a',{className:'mk-cover',href:'#','aria-label':item.displayName,onClick:event=>{event.preventDefault();onDetails();}}),
  h('div',{className:'dm-row1'},h('div',{style:{minWidth:0,flex:1}},h('div',{className:'dm-nm',title:item.displayName},item.displayName),h(Byline,{item}),h(Stats,{item})),install),
  h(OneLine,{item}),h(Shots,{item,limit:3,onOpen:onShot}),h(ScoreBar,{item}),h(Trend,{usage}),
  h('div',{className:'dm-foot'},h(Tags,{item}),h('span',{className:'dm-acts'},h(MoreMenu,{item,link,open:menuOpen,onToggle:onMenu}))));
}
/** dsh-market Masonry: items dealt alternately into columns; 290px minimum column, at most 3, one column under 681px. */
function Masonry({items,render}){
 const ref=React.useRef(null),[width,setWidth]=React.useState(0);
 React.useEffect(()=>{const node=ref.current;if(!node||typeof ResizeObserver!=='function')return;const observer=new ResizeObserver(([entry])=>setWidth(entry.contentRect.width));observer.observe(node);return()=>observer.disconnect();},[]);
 const columns=width&&width<=680?1:Math.max(1,Math.min(3,Math.floor(((width||960)+10)/300)));
 const stacks=Array.from({length:columns},()=>[]);items.forEach((item,index)=>stacks[index%columns].push(render(item)));
 return h('div',{className:'dm-masonry',ref},...stacks.map((cards,index)=>h('div',{key:index,className:'dm-col'},...cards)));
}
function FilterMenu({filters,facets,onSet}){
 const option=(on,label,value)=>h('button',{type:'button',className:'dm-mopt',role:'menuitemradio','aria-checked':on,onClick:value},label,on?h(Icon,{name:'check'}):null);
 const section=(title,...items)=>[h('div',{className:'dm-msec',key:title},title),...items];
 const subdivisions=(facets?.subdivisions??[]).filter(row=>row.count>0);
 return h('div',{className:'dm-menu',role:'menu'},
  ...section(t('sortField'),...SORTS.map(([id,key])=>h(React.Fragment,{key:id},option(filters.sort===id,t(key),()=>onSet({sort:id}))))),h('hr'),
  ...section(t('subdivision'),option(!filters.subdivision,t('all'),()=>onSet({subdivision:''})),...subdivisions.map(row=>h(React.Fragment,{key:row.id},option(filters.subdivision===row.id,subdivisionName(row.id),()=>onSet({subdivision:row.id}))))),h('hr'),
  ...section(t('officialOnly'),option(filters.official,t('officialOnly'),()=>onSet({official:!filters.official}))));
}
function StarterRow({domain,items,state,onState,install,onDetails}){
 const label=domainName(domain);
 if(state.hidden)return h('button',{type:'button',className:'dm-recentshow',onClick:()=>onState({hidden:false})},h(Icon,{name:'chev'}),' '+t('starterShow').replace('{domain}',()=>label));
 return h('section',{className:'dm-recent'},h('div',{className:'dm-recenthead'},h('button',{type:'button',className:'dm-recenttoggle','aria-expanded':!state.collapsed,onClick:()=>onState({collapsed:!state.collapsed})},h(Icon,{name:state.collapsed?'chev':'chevd'}),' '+label+' · '+t('starterPicks')),h('span',{style:{flex:1}}),h('button',{type:'button',className:'dm-text',onClick:()=>onState({hidden:true})},t('hideBlock'))),
  state.collapsed?null:h('div',{className:'dm-recentrow'},...items.slice(0,STARTER_TILES).map(item=>{const m=mainScore(item);return h('div',{className:'dm-tile',key:item.hanaId,'data-starter-record':item.hanaId},h('a',{className:'mk-cover',href:'#','aria-label':item.displayName,onClick:event=>{event.preventDefault();onDetails(item);}}),
   h('div',{className:'dm-row1'},h('span',{className:'dm-av lg',style:{background:`linear-gradient(135deg,hsl(${hue(item.displayName)} 68% 52%),hsl(${(hue(item.displayName)+50)%360} 68% 44%))`}},initial(item.displayName)),h('div',{className:'dm-nm',style:{flex:1,minWidth:0}},item.displayName),h('span',{className:'dm-tilesc'},m.value===null?'':m.value.toFixed(1)),install(item)),h(OneLine,{item,lines:3}));})));
}
function Lightbox({shot,onClose,onMove}){
 const shots=shotsOf(shot.item),count=shots.length,index=(shot.index+count)%count;
 return h('div',{className:'hm-design'},h('div',{className:'dm-lb',onClick:event=>{if(event.target===event.currentTarget)onClose();}},h('img',{src:shots[index],alt:''}),
  count>1?h('button',{type:'button',className:'dm-lbn l','aria-label':t('previous'),onClick:()=>onMove(index-1)},h(Icon,{name:'back',size:20})):null,
  count>1?h('button',{type:'button',className:'dm-lbn r','aria-label':t('next'),onClick:()=>onMove(index+1)},h(Icon,{name:'chev',size:20})):null,
  h('button',{type:'button',className:'dm-lbn x','aria-label':t('close'),onClick:onClose},h(Icon,{name:'x',size:18}))));
}
/** Detail = the website's public detail page embedded (feature ownership table §1.4); the client keeps only the head with its own
 * install action. The embed reports its height with postMessage, checked against the configured website origin. */
function WebsiteEmbed({item,origin}){
 const frame=React.useRef(null),[height,setHeight]=React.useState(null),site=safeLink(origin);
 const src=site?safeLink(new URL('/hana/'+encodeURIComponent(item.hanaId)+'?'+new URLSearchParams({embed:'dsh',lang:marketContentLocale(language())}),site).href):null;
 React.useEffect(()=>{if(!src)return;const expected=new URL(src).origin;const listen=event=>{if(event.origin!==expected||event.source!==frame.current?.contentWindow)return;const value=event.data;if(value?.type==='hanamesh:embed-height'&&Number.isFinite(value.height)&&value.height>0)setHeight(Math.min(Math.ceil(value.height),20000));};globalThis.addEventListener?.('message',listen);return()=>globalThis.removeEventListener?.('message',listen);},[src]);
 if(!src)return null;
 if(globalThis.navigator?.onLine===false)return h('p',{className:'dm-empty',role:'status'},t('embedOffline'));
 return h('iframe',{ref:frame,className:'mk-embed',src,title:item.displayName,sandbox:'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox',referrerPolicy:'no-referrer',style:{width:'100%',border:0,display:'block',height:height??'70vh'},'data-hanamesh-embed':item.hanaId});
}
function Detail({item,install,link,origin,onBack,onShot}){
 const target=targetOf(item),pushed=pushedOf(item),meta=[target?.version?'v'+target.version:null,pushed?t('lastUpdated')+' '+pushed:null].filter(Boolean).join(' · ');
 return h('div',{className:'hm-m-detail'},h('div',{className:'mk-crumb'},h('button',{type:'button',onClick:onBack},h(Icon,{name:'back',size:13}),' '+t('backToMarket'))),
  h('div',{className:'dm-dhead'},h('div',{className:'mk-avatar',style:{background:`linear-gradient(135deg,hsl(${hue(item.displayName)} 68% 52%),hsl(${(hue(item.displayName)+50)%360} 68% 44%))`}},initial(item.displayName)),
   h('div',{style:{minWidth:0,flex:1}},h('h1',null,item.displayName),h(Byline,{item}),meta?h('div',{className:'dm-stats'},meta):null,h('div',{className:'dm-tags',style:{marginTop:8}},h(Tags,{item}))),
   h('div',{className:'dm-dacts'},install,link?h('a',{className:'mk-btn',href:link,target:'_blank',rel:'noopener noreferrer'},t('openInBrowser')):null)),
  h('p',{className:'dm-ddesc',lang:marketCapabilitySelection(item,language()).locale??undefined},marketCapabilitySelection(item,language()).text),
  h(Shots,{item,limit:6,className:'dm-dshots',onOpen:onShot}),h(WebsiteEmbed,{item,origin}));
}
/** dsh-market install dialog: author · version · downloads · stars · date, subdivision tags, description, screenshots,
 * folded install command, the trust reminder, Cancel / Confirm install. */
export function NativeMarketConfirmation({review,actions,Modal:NativeModal=Modal,onClose,onConfirm}){
 const item=review.item??review.entry,manage=review.action==='openPackage',upgrade=review.action==='updateInstalled',close=()=>{actions?.cancel();onClose?.();};
 // The suite upgrade target is named in the interface language, not by the host's neutral label.
 const displayName=item.kind==='suite-upgrade'?t('suite'):item.displayName;
 const title=manage?t('manage'):t(upgrade?'upgradeTitle':'installTitle').replace('{name}',()=>displayName);
 const label=manage?t('manage'):t(upgrade?'update':'confirm');
 const version=upgrade?review.from+' → '+review.install.version:review.install.version;
 const meta=[version?'v'+version:null,fmt(downloadsOf(item))?'↓ '+fmt(downloadsOf(item)):null,fmt(item.signals?.stars)?'★ '+fmt(item.signals.stars):null,pushedOf(item)].filter(Boolean).join(' · ');
 return h(NativeModal,{open:true,title,closeLabel:t('close'),onClose:close,footer:h('div',{className:'hm-design dm-confirm',style:{display:'flex',justifyContent:'flex-end',gap:10}},h('button',{type:'button',className:'mk-btn',onClick:close},t('cancel')),h('button',{type:'button',className:'mk-btn pri dark',onClick:onConfirm??(()=>{actions.confirm(review);onClose?.();})},label))},
  h('section',{className:'hm-design hm-m-confirmation'},h('div',{className:'dm-byline',style:{margin:'0 0 8px'}},item.publisher?.name?h('span',{className:'dm-av',style:{background:`hsl(${hue(item.publisher.name)} 55% 45%)`}},item.publisher.name[0].toUpperCase()):null,item.publisher?.name?h('span',null,item.publisher.name):null,meta?h('span',{className:'dm-stats',style:{margin:0}},(item.publisher?.name?' · ':'')+meta):null),
   item.subdivisions?.length?h('div',{className:'dm-tags',style:{marginBottom:10}},...item.subdivisions.map(id=>h('span',{key:id,className:'dm-tag'},subdivisionName(id)))):null,
   item.kind==='suite-upgrade'?null:h('p',{style:{margin:'0 0 10px'}},marketCapabilitySelection(item,language()).text),
   h(Shots,{item,limit:6,className:'dm-dshots sm',onOpen:()=>{}}),
   h('details',{className:'dm-fold'},h('summary',null,h(Icon,{name:'copy'}),' '+t('installCommand')),h('code',null,review.install.spec)),
   h('p',{className:'mk-fine',style:{marginTop:10}},t('installPermissions'))));
}
function InstalledPackageRow({pkg,busy,onOpen,onUpdate}){
 const [selected,setSelected]=React.useState('');
 const versions=pkg.versions??[];
 const offered=versions.find(row=>row.version===selected)??versions.find(row=>row.version===pkg.latest);
 return h('li',{className:'dm-card'},h('div',{className:'dm-nm'},pkg.name),h('div',{className:'dm-stats'},[pkg.version??'—',pkg.availability==='installation'?t('provided'):null,pkg.status==='listed'?t('latestVersion')+' '+(pkg.latest??'—'):null].filter(Boolean).join(' · ')),
  pkg.status==='unavailable'?h('p',{className:'dm-note',role:'status'},t('updatesUnavailable')):null,
  pkg.status==='listed'&&!versions.length?h('p',{className:'dm-note'},t('noUpdateTargets')):null,
  pkg.omitted>0?h('p',{className:'dm-note'},t('additionalVersions').replace('{count}',()=>pkg.omitted)):null,
  h('div',{className:'dm-foot'},h('button',{type:'button',className:'mk-btn',onClick:()=>onOpen(pkg.name)},t('manage')),
   versions.length?h('select',{className:'mk-btn',value:offered?.version??'','aria-label':t('upgradeVersion')+' · '+pkg.name,disabled:busy,onChange:event=>setSelected(event.currentTarget.value)},
    h('option',{value:'',disabled:true},t('upgradeVersion')),...versions.map(row=>h('option',{key:row.version,value:row.version},row.version+(row.deprecated?' · '+t('deprecatedVersion'):'')))):null,
   versions.length?h('button',{type:'button',className:'mk-btn',disabled:busy||!offered,onClick:()=>onUpdate(pkg.name,offered.version)},t('update')):null));
}
/** Installed HanaMesh packages and their upgrades (kept from the previous Market; not part of the MKD1 design). */
function InstalledPackages({onOpen,onUpdate,refreshKey,updating}){
 const [open,setOpen]=React.useState(false),[view,setView]=React.useState({packages:null,loading:false}),current=React.useRef(null);
 const load=async check=>{
  current.current?.abort();const controller=new AbortController();current.current=controller;
  setView(previous=>({...previous,loading:true,error:null}));
  try{const result=await request(check?'installed/updates':'installed',check?{}:undefined,controller.signal);if(!controller.signal.aborted)setView({packages:result.packages,loading:false});}
  catch(error){if(!controller.signal.aborted)setView(previous=>({...previous,loading:false,error}));}
 };
 React.useEffect(()=>{if(open)void load(false);return()=>current.current?.abort();},[open,refreshKey]);
 return h('section',{className:'dm-recent','data-hanamesh-installed':true},h('div',{className:'dm-recenthead'},h('button',{type:'button',className:'dm-recenttoggle','aria-expanded':open,onClick:()=>setOpen(!open)},h(Icon,{name:open?'chevd':'chev'}),' '+t('installedPackages')),h('span',{style:{flex:1}}),open?h('button',{type:'button',className:'dm-text',disabled:view.loading||updating,onClick:()=>void load(true)},t('checkAllUpdates')):null),
  open?h('div',{'aria-busy':view.loading},h(ErrorNotice,{error:view.error,retry:()=>void load(false)}),view.loading?h('p',{className:'dm-note',role:'status'},t('loading')):null,
   view.packages?.length?h('ul',{className:'dm-col',style:{listStyle:'none',padding:0,margin:0}},...view.packages.map(pkg=>h(InstalledPackageRow,{key:pkg.name+'@'+pkg.version,pkg,busy:view.loading||updating,onOpen,onUpdate}))):!view.loading&&view.packages!==null?h('p',{className:'dm-note',role:'status'},t('none')):null):null);
}
export function MarketSettings({view='page',onChanged}={}){
 useLocale();const[value,set]=React.useState(null),[error,setError]=React.useState(null),[saved,setSaved]=React.useState(false);
 const load=()=>request('settings').then(result=>set(result.settings),setError);React.useEffect(()=>{if(view==='page')void load();},[view]);
 if(view==='summary')return h('span',null,t('settingsIntro'));
 const field=(key,label)=>h('label',{key},label,h('input',{value:value[key]??'',onChange:event=>set(old=>({...old,[key]:event.target.value||null}))}));
 return h('section',{className:'hm-market hm-m-settings'},h('h2',null,t('settings')),h('p',null,t('settingsIntro')),h(ErrorNotice,{error,retry:load}),value?h('form',{onSubmit:async event=>{event.preventDefault();try{const saved=await request('settings',value);onChanged?.(saved.settings);setSaved(true);setError(null);}catch(error){setError(error);}}},field('websiteOrigin',t('websiteOrigin')),field('serverOrigin',t('semanticOrigin')),field('registry',t('npmRegistry')),h('label',null,t('suiteSource'),h('select',{value:value.suiteSourceMode,onChange:event=>set(old=>({...old,suiteSourceMode:event.target.value}))},h('option',{value:'configured'},t('configuredRegistry')),h('option',{value:'core'},t('coreLocalSource')))),h('button',{type:'submit'},t('save')),saved?h('p',{role:'status'},t('saved')):null):h('p',{role:'status'},t('loading')));
}
// Internal React composition seam. Views receive facts and bound actions, not a transport or DSH manager.
export function createMarketPage(presentation={}){const selected={...presentation};return function MarketPageWithPresentation(owner){return renderMarketPage(owner,selected);};}
export function MarketPage(owner){return renderMarketPage(owner,{});}
const BLANK_FILTERS={domain:'',subdivision:'',official:false,sort:'relevance'};
function renderMarketPage(owner,presentation,observeInstall){
 const{Card=NativeMarketCard,Confirmation=NativeMarketConfirmation}=presentation;
 useLocale();
 const[input,setInput]=React.useState(''),[query,setQuery]=React.useState(''),[filters,setFilters]=React.useState(BLANK_FILTERS);
 const[menu,setMenu]=React.useState(false),[pillsOpen,setPillsOpen]=React.useState(false),[starter,setStarter]=React.useState({hidden:false,collapsed:false}),[cardMenu,setCardMenu]=React.useState(null),[shot,setShot]=React.useState(null);
 const[visible,setVisible]=React.useState(PAGE_STEP),[allCount,setAllCount]=React.useState(null),[usage,setUsage]=React.useState({});
 const[detail,setDetail]=React.useState(null),[review,setReview]=React.useState(null),[error,setError]=React.useState(null),[settings,setSettings]=React.useState(null),[notice,setNotice]=React.useState(''),[notInstallable,setNotInstallable]=React.useState(new Set());
 const[installedRefresh,setInstalledRefresh]=React.useState(0),[updating,setUpdating]=React.useState(false);
 const updatePrepare=React.useRef(null),actedReview=React.useRef(null);
 React.useEffect(()=>()=>updatePrepare.current?.abort(),[]);
 const discoveryRef=React.useRef(null);
 if(!discoveryRef.current)discoveryRef.current=createMarketDiscoveryState({read:(kind,value,{signal})=>{
  const paths={domains:'discovery/domains',featured:'discovery/featured',detail:'discovery/detail',stage:'discovery/stage-config',fields:'discovery/list-fields'};
  return kind==='fields'?request(paths[kind],value,signal):request(paths[kind]+(Object.keys(value).length?'?'+new URLSearchParams(value):''),undefined,signal);
 }});
 const[discovery,setDiscovery]=React.useState(discoveryRef.current.snapshot());
 React.useEffect(()=>{const stop=discoveryRef.current.subscribe(setDiscovery);return()=>{stop();discoveryRef.current.reset();};},[]);
 React.useEffect(()=>{if(filters.domain&&!query)void discoveryRef.current.featured(filters.domain);},[filters.domain,query]);
 const native=React.useRef(null);React.useEffect(()=>{native.current=createNativeMarketActions(owner);return()=>{native.current?.cancel();native.current=null;};},[owner.install,owner.openPackage,owner.update]);
 const storeRef=React.useRef(null);
 if(!storeRef.current)storeRef.current=createNativeMarketListing({pagination:'catalog',readPage:(value,{signal})=>{
  const {q,sort,official,limit,...selectors}=value;
  // The DSH channel selector keeps pages installable (staging 12-02: 49 of 50 cards one-click); each card is still checked.
  const selected={channel:'dsh',...Object.fromEntries(Object.entries(selectors).filter(([,v])=>v))};
  const keep=page=>({...page,items:page.items.filter(oneClick)});
  if(q)return request('search',{query:q,...selected,...(official?{official:true}:{})},signal).then(keep);
  return request('catalog?'+new URLSearchParams({...selected,sort,...(official?{official:'true'}:{})}),undefined,signal).then(keep);
 }});
 const[snapshot,setSnapshot]=React.useState(storeRef.current.snapshot());
 React.useEffect(()=>{const stop=storeRef.current.subscribe(setSnapshot);void request('settings').then(value=>setSettings(value.settings),setError);return()=>{stop();storeRef.current.dispose();};},[]);
 React.useEffect(()=>{setVisible(PAGE_STEP);void storeRef.current.load({q:query,...filters});},[query,filters]);
 // Every accepted batch gets its list fields (ratingSummary, subdivisions, score) and usage in one bounded read each.
 const batch=snapshot.acceptedBatch;
 React.useEffect(()=>{const ids=(batch??[]).map(item=>item.hanaId);if(!ids.length)return;void discoveryRef.current.fields(ids);
  const controller=new AbortController();void request('popularity?'+new URLSearchParams({hanaIds:ids.join(',')}),undefined,controller.signal).then(value=>setUsage(old=>({...old,...Object.fromEntries(value.items.map(row=>[row.hanaId,row]))})),()=>{});return()=>controller.abort();},[batch]);
 const starterItems=(discovery.featured?.items??[]).filter(oneClick);
 React.useEffect(()=>{const ids=starterItems.map(item=>item.hanaId).filter(id=>!discovery.fields[id]);if(ids.length)void discoveryRef.current.fields(ids);},[discovery.featured]);
 // Counts of the unfiltered list: the one-click pool (All pill) and the rest of the catalog (shown on the website).
 React.useEffect(()=>{if(!filters.domain&&!filters.subdivision&&!filters.official&&!query&&Number.isSafeInteger(snapshot.total)&&snapshot.status==='ready')setAllCount({pool:snapshot.total,hidden:Number.isSafeInteger(snapshot.facets?.all)?Math.max(0,snapshot.facets.all-snapshot.total):null});},[snapshot.total,snapshot.status]);
 const prepare=async item=>{try{setError(null);const value=await request('prepare',{itemId:item.hanaId});if(value.action==='install')native.current.review({entry:value.item,install:value.install,compatibility:value.compatibility});setReview({...value,item:{...enrich(item),...value.item}});}catch(error){setError(error);if(['DSH_BUNDLE_REQUIRED','NOT_INSTALLABLE'].includes(error.message))setNotInstallable(previous=>new Set([...previous,item.hanaId]));}};
 const detailRead=React.useRef({id:null,controller:null});
 const closeDetail=()=>{detailRead.current.controller?.abort();detailRead.current={id:null,controller:null};};
 const readDetail=async id=>{
  detailRead.current.controller?.abort();
  const controller=new AbortController(),read={id,controller};detailRead.current=read;
  try{const fresh=await request('item?'+new URLSearchParams({itemId:id}),undefined,controller.signal);if(detailRead.current!==read)return;setDetail(previous=>({...previous,...fresh}));}
  catch(error){if(detailRead.current===read&&!controller.signal.aborted)setError(error);}
  finally{if(detailRead.current===read)detailRead.current={id,controller:null};}
 };
 const showDetail=item=>{setCardMenu(null);setDetail(enrich(item));globalThis.scrollTo?.(0,0);return readDetail(item.hanaId);};
 React.useEffect(()=>{
  const stop=observeInstall?.(()=>{setInstalledRefresh(value=>value+1);const {id}=detailRead.current;if(id!==null)void readDetail(id);void storeRef.current.retry();});
  return()=>{stop?.();closeDetail();};
 },[observeInstall]);
 const openPackage=item=>{try{native.current.openInstalled(nameOf(item));}catch(error){setError(error);}};
 const updatePackage=item=>{try{native.current.updateAvailable(item.nativeUpdate??{action:'openPackage',packageName:nameOf(item)});}catch(error){setError(error);}};
 const prepareUpdate=async(packageName,version)=>{
  if(updatePrepare.current||updating)return;
  const controller=new AbortController();updatePrepare.current=controller;
  try{setError(null);const value=await request('installed/prepare',{packageName,version},controller.signal);if(!controller.signal.aborted)setReview(value);}
  catch(error){if(!controller.signal.aborted)setError(error);}
  finally{updatePrepare.current=null;}
 };
 const enrich=base=>withDiscoveryFields(base,discovery.fields[base.hanaId]??base.discovery);
 /** dsh-market install states: Install, ✓ Installed, Update available, Provided with DSH. */
 const installButton=(item,primary=false)=>{
  const status=snapshot.bundles===null&&!detail?'unknown':item.nativeInstallation?.status??'unknown',installed=['installed','provided','different-version','update-available'].includes(status);
  const className=primary?'mk-btn pri':'dm-install mk-ctl';
  if(notInstallable.has(item.hanaId))return h('span',{className:'dm-note'},t('cannotInstall'));
  if(installed)return h('button',{type:'button',className,onClick:()=>status==='update-available'?updatePackage(item):openPackage(item)},t(({installed:'installed',provided:'provided','different-version':'different','update-available':'update'})[status]));
  return h('button',{type:'button',className,disabled:status==='unknown'||!native.current?.capabilities.install,onClick:()=>void prepare(item)},t(status==='unknown'?'unknown':'install'));
 };
 const origin=settings?.websiteOrigin??'https://market.hanamesh.com';
 const card=base=>{const item=enrich(base);return h(Card,{key:item.hanaId,item,usage:usage[item.hanaId],link:websiteFor(item,origin),menuOpen:cardMenu===item.hanaId,onMenu:()=>setCardMenu(cardMenu===item.hanaId?null:item.hanaId),install:installButton(item),onDetails:()=>void showDetail(base),onShot:(entry,index)=>setShot({item:entry,index})});};
 const set=update=>{setFilters(old=>({...old,...update,...(update.domain!==undefined?{subdivision:''}:{})}));};
 const clear=()=>{setInput('');setQuery('');setFilters(BLANK_FILTERS);};
 const active=[query?['q','“'+query+'”',()=>{setInput('');setQuery('');}]:null,filters.subdivision?['subdivision',subdivisionName(filters.subdivision),()=>set({subdivision:''})]:null,filters.official?['official',t('officialOnly'),()=>set({official:false})]:null].filter(Boolean);
 const items=snapshot.items.map(enrich),shown=items.slice(0,visible),hidden=allCount?.hidden??null;
 const more=()=>{const next=visible+PAGE_STEP;setVisible(next);if(next>items.length&&snapshot.hasMore)void storeRef.current.more();};
 const head=h('div',{className:'dm-sticky'},
  h('form',{className:'dm-searchrow',onSubmit:event=>{event.preventDefault();setQuery(input.trim());}},
   h('label',{className:'dm-search'},h(Icon,{name:'search',size:15}),h('input',{type:'search',value:input,placeholder:t('describeTask'),'aria-label':t('describeTask'),onChange:event=>setInput(event.target.value)})),
   h('span',{style:{position:'relative'}},h('button',{type:'button',className:'dm-filterbtn'+(menu?' on':''),'aria-expanded':menu,onClick:()=>setMenu(!menu)},h(Icon,{name:menu?'chevu':'chevd'}),' '+t('filter')),menu?h(FilterMenu,{filters,facets:snapshot.facets,onSet:set}):null)),
  h('div',{className:'dm-cats',role:'group','aria-label':t('domainFilter')},h('div',{className:'dm-catswrap'+(pillsOpen?' open':'')},
   h('button',{type:'button',className:'dm-pill'+(!filters.domain?' on':''),'aria-pressed':!filters.domain,onClick:()=>set({domain:''})},t('all')+(allCount===null?'':' ('+allCount.pool.toLocaleString(marketContentLocale(language()))+')')),
   ...marketDomains.map(row=>h('button',{type:'button',key:row.id,className:'dm-pill'+(filters.domain===row.id?' on':''),'aria-pressed':filters.domain===row.id,onClick:()=>set({domain:row.id})},domainName(row.id)))),
   h('button',{type:'button',className:'dm-ico','aria-expanded':pillsOpen,'aria-label':t(pillsOpen?'fewerDomains':'moreDomains'),onClick:()=>setPillsOpen(!pillsOpen)},h(Icon,{name:pillsOpen?'chevu':'chevd'}))),
  hidden?h('p',{className:'dm-note'},t('hiddenNote').replace('{count}',()=>hidden.toLocaleString(marketContentLocale(language())))+' ',h('a',{className:'mk-link',href:safeLink(origin+'/plugins')??undefined,target:'_blank',rel:'noopener noreferrer'},t('viewOnWebsite'))):null);
 const starterRow=filters.domain&&!query&&starterItems.length?h(StarterRow,{domain:filters.domain,items:starterItems.map(enrich).map((item,order)=>({item,order})).sort((a,b)=>rankKey(b.item)-rankKey(a.item)||a.order-b.order).map(row=>row.item),state:starter,onState:next=>setStarter(old=>({...old,...next})),install:installButton,onDetails:item=>void showDetail(item)}):null;
 const count=h('div',{className:'dm-count'},query?t('resultsFor').replace('{query}',()=>query)+' · ':'',Number.isSafeInteger(snapshot.total)?t('resultCount').replace('{count}',()=>snapshot.total.toLocaleString(marketContentLocale(language()))):null,
  ...active.flatMap(([key,label,remove])=>[' · ',h('button',{type:'button',key,className:'dm-tag x',onClick:remove},label+' ✕')]));
 const loading=snapshot.status==='loading';
 const list=snapshot.error&&!items.length?h('div',{className:'dm-empty',role:'alert'},h('div',null,t('failurePrevious')),h('button',{type:'button',className:'mk-btn',onClick:()=>void storeRef.current.retry()},t('retry')))
  :!items.length&&!loading&&snapshot.status!=='idle'?h('div',{className:'dm-empty'},h('div',null,t('none')),active.length||filters.domain?h('button',{type:'button',className:'mk-btn',onClick:clear},t('clear')):null)
  :h('div',{'aria-busy':loading},snapshot.error?h(ErrorNotice,{error:new Error(t('failurePrevious')),retry:()=>void storeRef.current.retry()}):null,snapshot.semanticNotice?h('p',{className:'dm-note',role:'status'},snapshot.semanticNotice):null,
   items.length?h(Masonry,{items:shown,render:card}):h('div',{className:'dm-masonry'},...Array.from({length:3},(_,key)=>h('div',{key,className:'dm-col'},h('article',{className:'dm-card','aria-hidden':true,'data-hanamesh-market-skeleton':true,style:{minHeight:180}})))),
   visible<items.length||snapshot.hasMore?h('div',{className:'mk-loadmore'},h('button',{type:'button',className:'mk-btn',disabled:loading,onClick:more},t(loading?'loading':'more'))):null);
 const installed=h(InstalledPackages,{refreshKey:installedRefresh,updating,onOpen:packageName=>{try{native.current.openInstalled(packageName);}catch(error){setError(error);}},onUpdate:(packageName,version)=>void prepareUpdate(packageName,version)});
 const messages=h(React.Fragment,null,h(ErrorNotice,{error,retry:()=>{setError(null);void storeRef.current.retry();}}),notice?h('p',{className:'dm-note',role:'status'},notice):null);
 const body=detail?h(Detail,{item:enrich(detail),install:installButton(enrich(detail),true),link:websiteFor(detail,origin),origin,onBack:()=>{closeDetail();setDetail(null);},onShot:(entry,index)=>setShot({item:entry,index})})
  :h(React.Fragment,null,head,starterRow,count,list,installed);
 return h('section',{className:'hm-design hm-market','data-plugin-tab':'hanamesh',style:{containerType:'inline-size'},onClick:event=>{if(cardMenu&&!event.target.closest?.('.mk-pop,.dm-ico'))setCardMenu(null);}},messages,body,
  shot?h(Lightbox,{shot,onClose:()=>setShot(null),onMove:index=>setShot(old=>({...old,index}))}):null,
  review?h(Confirmation,{review,actions:native.current,onClose:()=>{void request('cancel',{reviewId:review.reviewId}).catch(setError);setReview(null);},onConfirm:async()=>{
   const selected=review;
   if(actedReview.current===selected.reviewId)return;
   actedReview.current=selected.reviewId;
   setReview(null);
   if(selected.action==='installApplication')setNotice(t('appInstalling'));
   if(selected.action==='updateInstalled'){setUpdating(true);setNotice(t('updatingPackage'));}
   try{
    const current=await request('confirm',{reviewId:selected.reviewId});
    if(current.action==='installApplication')setNotice(t('appReady')+(current.application.restartRequired?' '+t('appRestart'):''));
    else if(current.action==='updateInstalled')setNotice(current.update.packageName+' @ '+current.update.installedVersion+(current.update.restartRequired?' · '+t('restartToApply'):''));
    else if(current.action==='openPackage')native.current.openInstalled(current.target.source==='npm'?current.target.name:current.target.packageName);
    else{const reviewed=native.current.review({entry:current.item,install:current.install,compatibility:current.compatibility});native.current.confirm(reviewed);}
   }catch(error){
    if(['installApplication','updateInstalled'].includes(selected.action))setNotice('');
    setError(error);
   }finally{
    if(selected.action==='updateInstalled'){setUpdating(false);setInstalledRefresh(value=>value+1);if(detailRead.current.id!==null)void readDetail(detailRead.current.id);}
   }
  }}):null);
}
function EntryHint({slots}){useLocale();const[available,set]=React.useState(()=>Boolean(slots.snapshot?.('plugins.tab')?.length));React.useEffect(()=>slots.subscribe?.('plugins.tab',()=>set(Boolean(slots.snapshot?.('plugins.tab')?.length))),[slots]);return h('section',{className:'hm-market'},h('p',null,available?'HanaMesh Market':t('unavailable')),h('button',{type:'button',disabled:!available||!navigate,onClick:()=>navigate?.('plugins')},t('openPlugins')));}
export function apply(ctx){locale=ctx.locale;ctx.effect(()=>locale?.register('hanamesh.market',marketMessages),'hanamesh-market:locale');ctx.inject?.(['layout'],child=>{navigate=id=>child.layout.selectPanel(id);return()=>{navigate=undefined;};});
 // The Host sends this after processing an install, including unsuccessful attempts.
 // It invalidates the snapshot; only a fresh detail read can prove it is installed.
 const installObservers=new Set();let start,stop;
 const syncObserver=()=>{
  if(start&&installObservers.size){stop??=start();}else{stop?.();stop=undefined;}
 };
 const observeInstall=listener=>{installObservers.add(listener);syncObserver();return()=>{installObservers.delete(listener);syncObserver();};};
 ctx.inject?.(['remote','remoteAccess'],child=>{
  if(!child.remote?.$on||!child.remoteAccess?.whenAccess)return;
  start=()=>child.remoteAccess.whenAccess('pluginManager/listBundles',function*(){
   yield child.remote.$on('plugin-manager/changed',change=>{
    if(change?.reason==='install')for(const listener of installObservers)listener();
   });
  });
  syncObserver();
  return()=>{start=undefined;syncObserver();};
 });
 const Page=owner=>renderMarketPage(owner,{},observeInstall);
 ctx.effect(()=>ctx.slots.inject('plugins.tab',()=>ctx.slots.register({name:'plugins.tab',id:'hanamesh',order:10,label:'HanaMesh'},Page)),'hanamesh-market:tab');
 ctx.effect(()=>ctx.slots.inject('hanamesh.home.continue',()=>ctx.slots.register({name:'hanamesh.home.continue',id:'market-entry',order:100},()=>h(EntryHint,{slots:ctx.slots}))),'hanamesh-market:entry-hint');
 for(const key of ['@hanamesh/market#hanamesh-market','@hanamesh/hanamesh#hanamesh-market'])ctx.effect(()=>ctx.slots.inject('plugins.row.config',()=>ctx.slots.register({name:'plugins.row.config',key},MarketSettings)),'hanamesh-market:config:'+key);
 ctx.effect(()=>ctx.slots.inject('plugins.bundle.config',()=>ctx.slots.register({name:'plugins.bundle.config',key:'@hanamesh/market'},MarketSettings)),'hanamesh-market:bundle-config');
}
