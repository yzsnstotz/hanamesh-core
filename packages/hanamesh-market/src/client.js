import {hostPath} from './host-path.js';
import {NAME_CONFLICT,REPOSITORY_RENAMED,SOURCE_UNKNOWN,NOT_ENABLED,blockedBuilds,bundleEnabled,failureCause,hostTooOld,installFailure,lowestVersion,settledNativeInstall} from './market-facts.js';
import {isInstallFailureKind} from '@hanamesh/api-contracts/host/install-confirmation';
import {InstallFeedback,MarketTicker,installStyles,tokenText} from './client-facts.js';
import {marketMessages,marketContentLocale,marketCapabilitySelection,marketFactLabels} from './client-locale.js';
import * as React from 'react';
import {Modal} from '@deepseek-ai/dsh-client-ui-primitives';
import {createNativeMarketActions,createNativeMarketListing,createMarketDiscoveryState,withDiscoveryFields,shownResult} from './client-state.js';
import {marketDomains,marketIcons} from './client-visual.js';
const h=React.createElement;
export const name='hanamesh-market-client',inject=['slots','locale'];
let locale,pluginNavigation;
const t=key=>locale?locale.bind('hanamesh.market')(key):marketMessages.zh[key]??key;
const language=()=>locale?.getSnapshot?.().active??'zh';
const words=()=>marketFactLabels[language().startsWith('zh')?'zh':'en'];
const heldName=code=>code===NAME_CONFLICT?t('nameConflict'):code===REPOSITORY_RENAMED?words().repositoryRenamed:code===SOURCE_UNKNOWN?words().sourceUnknown:null;
/** Refusals about this one plugin on this DSH: its own card says them, because the top of the page may be scrolled out of sight. */
const aboutThisPlugin=failure=>Boolean(failure?.host||heldName(failure?.code));
/** Why something failed and what to do next, in one line. An unlisted code is shown as not recognized, never guessed at. */
const causeText=failure=>{
 const {cause}=failureCause(failure),{host,code}=failure,text=words().causes,range=host?.required??'—',lowest=lowestVersion(host?.required);
 return heldName(code)??(cause==='unknown'?text.unknown.replace('{code}',()=>code??'—'):text[cause==='hostOld'&&!lowest?'hostOldRange':cause].replace('{lowest}',()=>lowest).replace('{required}',()=>range.length>60?range.slice(0,60).trimEnd()+'…':range).replace('{running}',()=>host?.running??'—'));
};
const outcomeText=outcome=>outcome.kind&&outcome.kind!=='unknown'&&!outcome.host&&words().reasons[outcome.kind]||causeText(outcome);
const buildUnnamed=outcome=>outcome?.kind==='build-blocked'&&outcome.code!==APPROVAL_WAITING;
const feedback=(attempt,onRetry,seconds)=>h(InstallFeedback,{attempt,onRetry,seconds,words:words(),retry:t('retry'),restart:t('restartToApply'),...(attempt?.code===NOT_ENABLED?{title:t('notEnabledTitle'),reason:t('notEnabled')}:buildUnnamed(attempt)?{reason:t('buildsUnnamed')}:attempt?.state==='failed'?{reason:outcomeText(attempt)}:{})});
/** DSH can reload Market while it installs a plugin, and the page that asked is gone when the answer comes. The outcome
 * is kept for this browser tab, and the next Market page shows it until the user closes it or starts another install. */
const LAST_INSTALL='hanamesh-market:last-install',APPROVAL_WAITING='BUILD_APPROVAL_WAITING';
const lastInstall={
 read(){try{const value=JSON.parse(globalThis.sessionStorage.getItem(LAST_INSTALL));return typeof value?.name==='string'&&['installed','failed'].includes(value.outcome?.state)?value:null;}catch{return null;}},
 write(value){try{if(value)globalThis.sessionStorage.setItem(LAST_INSTALL,JSON.stringify(value));else globalThis.sessionStorage.removeItem(LAST_INSTALL);globalThis.dispatchEvent(new Event(LAST_INSTALL));}catch{/* no storage: only the card shows the outcome */}},
};
function LastInstall({value,onClose}){
 const{name,outcome}=value,failed=outcome.state==='failed',started=outcome.code!==NOT_ENABLED;
 const text=!failed?[t('installed'),outcome.restartRequired?t('restartToApply'):null]:!started?[t('notEnabledTitle'),t('notEnabled')]:
  outcome.code===APPROVAL_WAITING?[t('buildsWaiting')]:[words().failed,buildUnnamed(outcome)?t('buildsUnnamed'):outcomeText(outcome)];
 return h('p',{role:'status',className:'dm-note','data-last-install':outcome.state,style:{display:'flex',alignItems:'center',gap:8,margin:'0 0 12px'}},
  h('span',{style:{flex:1}},h('strong',null,t('lastInstall').replace('{name}',()=>name)),' ',text.filter(Boolean).join(' · ')),h('button',{type:'button',className:'mk-btn',onClick:onClose},t('close')));
}
function useLocale(){const[,set]=React.useState(0);React.useEffect(()=>locale?.subscribe(()=>set(n=>n+1)),[]);}
const plainFailure=cause=>cause?.name==='AbortError'?cause:new Error(t('hostUnreachable'));
async function request(path,body,signal){const url=hostPath('/api/hanamesh/market/'+path);const response=await globalThis.fetch(url,{method:body===undefined?'GET':'POST',credentials:'same-origin',redirect:'error',headers:{'content-type':'application/json','X-HanaMesh-Client':'market-v1'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal}).catch(cause=>{throw plainFailure(cause);});const value=await response.json().catch(cause=>{throw plainFailure(cause);});if(!response.ok){const code=value.error?.code??'MARKET_READ_FAILED';const guidance=code==='LIBRARY_INSTALL_UNAVAILABLE'?' '+t('appInstallUnavailable'):'';const kind=value.error?.kind,host=value.error?.host;const recovery=value.error?.recovery;const status=recovery==='restored'?' '+t('appRecoveryRestored'):recovery==='failed'?' '+t('appRecoveryFailed'):'';throw Object.assign(new Error((['MARKET_READ_FAILED','UPSTREAM_UNAVAILABLE'].includes(code)?t('serverUnreachable'):code==='LIBRARY_INSTALL_UNAVAILABLE'||recovery?code:causeText({code,kind,status:response.status,host}))+guidance+status),{code,status:response.status,...(typeof kind==='string'?{kind}:{}),...(host?{host}:{})});}return value;}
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
// Domain and subdivision names are served by the Indexer directory in every catalog locale; an id it has not named shows as the id.
const taxonomyNames={domain:new Map(),subdivision:new Map()};
function learnTaxonomy(directory){
 for(const domain of directory?.domains??[]){
  if(domain?.id&&domain.name)taxonomyNames.domain.set(domain.id,domain.name);
  for(const sub of domain?.subdivisions??[])if(sub?.id&&sub.name)taxonomyNames.subdivision.set(sub.id,sub.name);
 }
}
function taxonomyName(value,id){
 if(typeof value==='string')return value;
 const lang=marketContentLocale(language()),server=value?.byLocale;
 return typeof server?.[lang]==='string'?server[lang]:typeof server?.zh==='string'?server.zh:id;
}
const domainName=id=>taxonomyName(taxonomyNames.domain.get(id),id);
const subdivisionName=id=>taxonomyName(taxonomyNames.subdivision.get(id),id);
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
/** Quote-unit value of a Registry fraction in quote base units (website market-data decimalFraction, 2 places). */
const quoteNumber=(fraction,decimals)=>Number(BigInt(fraction.numerator)*100n/(BigInt(fraction.denominator)*10n**BigInt(decimals)))/100;
/** Usage and market-cap trend (website UsageMarketSpark small size: each line its own vertical scale, shared dates,
 * missing days split the line). Shown only when the plugin was used in the last 30 days or has a market cap. */
function Trend({usage,cap}){
 const used=usage?.uses30d>0;if(!used&&!cap)return null;
 const W=92,H=28,pad=2,dates=[...new Set([...(used?usage.dailyUses.map(d=>d.date):[]),...(cap?cap.daily.map(d=>d.date):[])])].sort();
 const x=i=>pad+i/Math.max(1,dates.length-1)*(W-pad*2),y=f=>H-pad-f*(H-pad*2);
 const line=values=>{const max=Math.max(...values.filter(v=>v!==null),0)||1;let path='',open=false;values.forEach((v,i)=>{if(v===null){open=false;return;}path+=`${open?'L':'M'}${x(i).toFixed(1)} ${y(v/max).toFixed(1)}`;open=true;});return path;};
 const byDate=(rows,value)=>{const map=new Map(rows.map(row=>[row.date,value(row)]));return dates.map(date=>map.has(date)?map.get(date):null);};
 const locale=marketContentLocale(language()),text=[used?t('usesInThirtyDays').replace('{count}',()=>usage.uses30d.toLocaleString(locale)):null,
  cap?t('marketCapNow').replace('{value}',()=>quoteNumber(cap.marketCap,cap.decimals).toLocaleString(locale,{maximumFractionDigits:2})+' '+cap.symbol):null].filter(Boolean).join(' · ');
 return h('div',{className:'dm-trend'},dates.length>1?h('svg',{className:'dm-spark',viewBox:`0 0 ${W} ${H}`,role:'img','aria-label':t('usageTrend')},
  used?h('path',{d:line(byDate(usage.dailyUses,d=>d.count)),className:'u'}):null,cap?h('path',{d:line(byDate(cap.daily,d=>d.value?quoteNumber(d.value,cap.decimals):null)),className:'m'}):null):null,h('span',null,text));
}
/** dsh-market hostRequirementChip (MarketStatusParts.tsx:16-44): the requirement, else undeclared / unknown; the
 * title lists the verdict and each declaration; only a confirmed mismatch takes colour. */
export function hostChip(compatibility){
 if(!compatibility)return null;
 const label=compatibility.requirement?t('hostRequirement').replace('{range}',()=>compatibility.requirement):t(compatibility.basis==='undeclared'?'hostRequirementUndeclared':'hostRequirementUnavailable');
 const detail=(compatibility.declarations??[]).map(row=>row.kind==='engine'?'engines.dsh: '+row.range:(row.package??'peer')+': '+row.range).join('\n')||label;
 const verdict=compatibility.status==='compatible'||compatibility.status==='incompatible'?t(compatibility.status==='compatible'?'hostStatusCompatible':'hostStatusIncompatible')+'\n':'';
 return {label,title:verdict+detail,bad:compatibility.status==='incompatible'};
}
/** Why an incompatible release cannot be installed here (dsh-market hostIncompatibleBodyInstall, first sentences). */
const incompatibleReason=item=>t('hostIncompatibleReason').replace('{plugin}',()=>[item.displayName,targetOf(item)?.version].filter(Boolean).join(' ')).replace('{requirement}',()=>item.hostCompatibility?.requirement??'—').replace('{host}',()=>item.hostCompatibility?.runtimeVersion??'—');
/** On the card itself, next to the disabled button: a tooltip alone is easily missed and does not exist on touch. */
function HostNote({item,attempt}){
 const {status,requirement:required,runtimeVersion:running}=item.hostCompatibility??{};
 if(attempt||['installed','provided','different-version','update-available'].includes(item.nativeInstallation?.status)||status!=='incompatible'||!required||!running)return null;
 return h('p',{className:'dm-note','data-host-note':true,style:{margin:'8px 0 0'}},causeText({code:'DSH_INCOMPATIBLE',host:{required,running,tooOld:hostTooOld(running,required)}}));
}
function Tags({item,match}){
 const chip=hostChip(item.hostCompatibility);
 return h('div',{className:'dm-tags'},match&&item.matchKind?h('span',{className:'dm-tag','data-search-match':item.matchKind},t(item.matchKind==='name'?'nameMatch':'meaningMatch')):null,chip?h('span',{className:'dm-tag host'+(chip.bad?' bad':''),title:chip.title,tabIndex:0,'data-host-status':item.hostCompatibility.status},chip.label):null,...(item.subdivisions??[]).slice(0,2).map(id=>h('span',{key:id,className:'dm-tag'},subdivisionName(id))),
  item.featured?.length?h('span',{className:'dm-tag acc'},t('platformPick')):null,item.official?h('span',{className:'dm-tag ok'},t('official')):null);
}
function MoreMenu({item,link,open,onToggle,onManage}){
 const sources=item.sourceLinks??[];
 return h('span',{className:'mk-ctl',style:{position:'relative'}},h('button',{type:'button',className:'dm-ico','aria-label':t('moreActions'),'aria-expanded':open,onClick:onToggle},h(Icon,{name:'dots'})),
  open?h('div',{className:'mk-pop',role:'menu'},onManage?h('button',{type:'button',role:'menuitem',onClick:onManage},words().open):null,link?h('a',{href:link,target:'_blank',rel:'noopener noreferrer'},t('openInBrowser')):null,h('small',null,t('sourcesCount').replace('{count}',()=>sources.length)),
   ...sources.map((source,index)=>{const url=safeLink(source.sourceUrl);return url?h('a',{key:index,href:url,target:'_blank',rel:'noopener noreferrer'},source.sourceId+' · '+source.sourceRef+' ↗'):h('small',{key:index},source.sourceId);})):null);
}
function DetailTitle({name,onOpen,style}){
 return h('button',{type:'button',className:'dm-nm',title:name,onClick:onOpen,
  style:{display:'block',maxWidth:'100%',textAlign:'start',...style}},name);
}
function openCardDetails(event,onOpen){
 if(!event.target.closest('a,button,details,.mk-ctl,[tabindex]'))onOpen();
}
/** Card (dsh-market pluginCard order): name, byline, stats with the one install action top right; description;
 * screenshots only when present (the card grows); HanaMesh score; usage trend when there is data; tags and actions. */
export function NativeMarketCard({item,install,usage,cap,link,menuOpen,onMenu,onDetails,onShot,match=false,token,attempt,onRetry,onToken,seconds,onManage}){
 return h('article',{className:'dm-card','data-market-entry':item.hanaId,'data-install-state':attempt?.state,onClick:event=>openCardDetails(event,onDetails)},
  h('div',{className:'dm-row1'},h('div',{style:{minWidth:0,flex:1}},h(DetailTitle,{name:item.displayName,onOpen:onDetails}),h(Byline,{item}),h(Stats,{item})),install),
  h(OneLine,{item}),h(Shots,{item,limit:3,onOpen:onShot}),h(ScoreBar,{item}),h(Trend,{usage,cap}),
  h('div',{className:'dm-foot'},h(Tags,{item,match}),token?h('button',{type:'button',className:'dm-tag acc',onClick:onToken},tokenText(token,words())):null,h('span',{className:'dm-acts'},h(MoreMenu,{item,link,open:menuOpen,onToggle:onMenu,onManage}))),
  h(HostNote,{item,attempt}),feedback(attempt,onRetry,seconds));
}
/** dsh-market Masonry: items dealt alternately into columns; 290px minimum column, at most 3, one column under 681px. */
function Masonry({items,render}){
 const ref=React.useRef(null),[width,setWidth]=React.useState(0);
 React.useEffect(()=>{const node=ref.current;if(!node||typeof ResizeObserver!=='function')return;const observer=new ResizeObserver(([entry])=>setWidth(entry.contentRect.width));observer.observe(node);return()=>observer.disconnect();},[]);
 const columns=width&&width<=680?1:Math.max(1,Math.min(3,Math.floor(((width||960)+10)/300)));
 const stacks=Array.from({length:columns},()=>[]);items.forEach((item,index)=>stacks[index%columns].push(render(item)));
 return h('div',{className:'dm-masonry',ref},...stacks.map((cards,index)=>h('div',{key:index,className:'dm-col'},...cards)));
}
/** The shared filter component (MKD1 §19.2, owner 12-03): the website's always-shown rows in the client shell — no channel
 * row (only DSH one-click plugins are listed) and no claim status (claims live on the website). Domain pills; subdivision
 * pills with counts (non-empty ones, as before) on one row that expands, the chosen one first (dsh-market orderedCategories); Official, the sort
 * and its direction (website F9, dsh-market SortDir: the catalog's api-contracts `direction`, absent = descending; no local reversal of a page).
 * Same markup and @hanamesh/theme classes as the website's FindPlugins. */
function FilterRows({filters,facets,open,onOpen,onSet}){
 const subdivisions=[...(facets?.subdivisions??[])].filter(row=>row.count>0||row.id===filters.subdivision).sort((a,b)=>Number(b.id===filters.subdivision)-Number(a.id===filters.subdivision));
 const pill=(on,key,label,onClick,extra={})=>h('button',{type:'button',key,className:'dm-pill'+(on?' on':''),'aria-pressed':on,'data-filter-option':key,onClick,...extra},...label);
 const count=n=>Number.isSafeInteger(n)?[' ',h('em',{key:'n'},n.toLocaleString(marketContentLocale(language())))]:[];
 return [
  h('div',{className:'fb-row',key:'domain'},h('span',{className:'fb-l'},t('domain')),h('div',{className:'dm-catswrap open',role:'group','aria-label':t('domain')},
   pill(!filters.domain,'domain:all',[t('all')],()=>onSet({domain:''})),
   ...marketDomains.map(row=>pill(filters.domain===row.id,'domain:'+row.id,[h('i',{key:'dot',className:'fb-dot','data-dom':row.id}),domainName(row.id)],()=>onSet({domain:row.id}),{'data-domain':row.id})))),
  h('div',{className:'fb-row',key:'category'},h('span',{className:'fb-l'},t('category')),h('div',{className:'dm-catswrap'+(open?' open':''),role:'group','aria-label':t('category')},
   pill(!filters.subdivision,'subdivision:all',[t('all')],()=>onSet({subdivision:''})),
   ...subdivisions.map(row=>pill(filters.subdivision===row.id,'subdivision:'+row.id,[subdivisionName(row.id),...count(row.count)],()=>onSet({subdivision:row.id})))),
   h('button',{type:'button',className:'dm-text fb-more','aria-expanded':open,onClick:()=>onOpen(!open)},t(open?'collapse':'expand')+' ',h(Icon,{name:open?'chevu':'chevd',size:13}))),
  h('div',{className:'fb-row fb-ctl',key:'controls'},
   h('button',{type:'button',className:'dm-pill bd'+(filters.official?' on':''),'aria-pressed':filters.official,'data-filter-option':'official',onClick:()=>onSet({official:!filters.official})},t('official')),h('span',{className:'fb-sep'}),
   h('div',{className:'fb-seg',role:'group','aria-label':t('sortField')},...SORTS.map(([id,key])=>h('button',{type:'button',key:id,className:filters.sort===id?'on':'','aria-pressed':filters.sort===id,'data-filter-option':'sort:'+id,onClick:()=>onSet({sort:id})},t(key)))),
   h('button',{type:'button',className:'dm-pill bd',title:t('sortDir'),'aria-pressed':filters.ascending,'data-filter-option':'dir:'+(filters.ascending?'desc':'asc'),onClick:()=>onSet({ascending:!filters.ascending})},filters.ascending?'↑ '+t('asc'):'↓ '+t('desc')))];
}
function StarterRow({domain,items,state,onState,install,onDetails,tokenOf,attemptOf,onRetry,seconds}){
 const label=domainName(domain);
 if(state.hidden)return h('button',{type:'button',className:'dm-recentshow',onClick:()=>onState({hidden:false})},h(Icon,{name:'chev'}),' '+t('starterShow').replace('{domain}',()=>label));
 return h('section',{className:'dm-recent'},h('div',{className:'dm-recenthead'},h('button',{type:'button',className:'dm-recenttoggle','aria-expanded':!state.collapsed,onClick:()=>onState({collapsed:!state.collapsed})},h(Icon,{name:state.collapsed?'chev':'chevd'}),' '+label+' · '+t('starterPicks')),h('span',{style:{flex:1}}),h('button',{type:'button',className:'dm-text',onClick:()=>onState({hidden:true})},t('hideBlock'))),
  state.collapsed?null:h('div',{className:'dm-recentrow'},...items.slice(0,STARTER_TILES).map(item=>{const m=mainScore(item),open=()=>onDetails(item);return h('div',{className:'dm-tile',key:item.hanaId,'data-starter-record':item.hanaId,'data-install-state':attemptOf(item)?.state,onClick:event=>openCardDetails(event,open)},
   h('div',{className:'dm-row1'},h('span',{className:'dm-av lg',style:{background:`linear-gradient(135deg,hsl(${hue(item.displayName)} 68% 52%),hsl(${(hue(item.displayName)+50)%360} 68% 44%))`}},initial(item.displayName)),h(DetailTitle,{name:item.displayName,onOpen:open,style:{flex:1,minWidth:0}}),h('span',{className:'dm-tilesc'},m.value===null?'':m.value.toFixed(1)),install(item)),h(OneLine,{item,lines:3}),tokenOf(item)?h('button',{type:'button',className:'dm-tag acc',onClick:()=>onDetails(item,true)},tokenText(tokenOf(item),words())):null,h(HostNote,{item,attempt:attemptOf(item)}),feedback(attemptOf(item),()=>onRetry(item),seconds));})));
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
 // Cross-origin prefers-color-scheme uses the iframe element's color scheme, inherited from the DSH theme boundary.
 return h('iframe',{ref:frame,className:'mk-embed',src,title:item.displayName,sandbox:'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox',referrerPolicy:'no-referrer',style:{width:'100%',border:0,display:'block',colorScheme:'inherit',background:'var(--bg)',height:height??'70vh'},'data-hanamesh-embed':item.hanaId});
}
/** Core owns the signed Registry read/write seat. Match the configured server before using it from Market. */
async function coreAccount(path,init) {
 const response=await globalThis.fetch(hostPath('/api/hanamesh/core/'+path),{cache:'no-store',credentials:'same-origin',redirect:'error',...init});
 if(!response.ok)throw new Error('CORE_ACCOUNT_VIEW_UNAVAILABLE');
 return await response.json();
}
function useWebsiteClaim(hanaId,serverOrigin){
 const scope=hanaId&&serverOrigin?JSON.stringify([hanaId,serverOrigin]):null;
 const [confirmed,setConfirmed]=React.useState(null);
 React.useEffect(()=>{
  setConfirmed(null);
  if(!scope)return;
  const controller=new AbortController();
  void request('claim-status?'+new URLSearchParams({itemId:hanaId}),undefined,controller.signal).then(value=>{
   if(!controller.signal.aborted&&value.claimable===true)setConfirmed(scope);
  }).catch(()=>{});
  return ()=>controller.abort();
 },[scope]);
 return scope!==null&&confirmed===scope;
}
function usePluginRelations(hanaId,serverOrigin) {
 const [value,setValue]=React.useState(null),[busy,setBusy]=React.useState(false),[failed,setFailed]=React.useState(false),[revision,reload]=React.useState(0);
 const [notice,setNotice]=React.useState(null);
 const mounted=React.useRef(false),inFlight=React.useRef(false),selected=React.useRef(null);
 const key=hanaId&&serverOrigin?JSON.stringify([hanaId,serverOrigin]):null;
 React.useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 React.useEffect(()=>{selected.current=key;setFailed(false);setNotice(null);return()=>{selected.current=null;};},[key]);
 React.useEffect(()=>{
  setValue(null);
  if(!key)return;
  const controller=new AbortController();
  void (async()=>{
   const state=await coreAccount('state',{signal:controller.signal});
   const origin=safeLink(state.serverOrigin);
   if(!origin||origin!==safeLink(serverOrigin)||controller.signal.aborted)return;
   if(state.session?.bound===false){setValue({key,unbound:true});return;}
   if(state.session?.bound!==true)return;
   const read=await coreAccount('account-view?'+new URLSearchParams({section:'pluginRelations',cursor:hanaId}),{signal:controller.signal});
   if(!controller.signal.aborted)setValue({key,origin:state.serverOrigin,saved:read.saved,canSave:read.canSave===true,author:read.author});
  })().catch(()=>{});
  return ()=>controller.abort();
 },[key,revision]);
 const current=key&&value?.key===key?value:null;
 const change=async(action)=>{
  if(inFlight.current)return;
  const saving=action==='setSaved';
  const field=saving?current?.saved:current?.author?.following;
  if(typeof field!=='boolean'&&(!saving||!current?.canSave)){
   if(saving)setNotice(current?.unbound?'saveUnbound':'saveUnavailable');
   return;
  }
  inFlight.current=true;setBusy(true);setFailed(false);setNotice(null);
  try{
   const id=saving?hanaId:current.author.authorPrincipalId;
   const body={action,id,enabled:!field,serverOrigin:current.origin};
   const receipt=await coreAccount('account-view',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
   if(receipt.durability!=='committed'||receipt[saving?'saved':'following']!==body.enabled||
     receipt[saving?'hanaId':'authorPrincipalId']!==id)throw new Error('CORE_ACCOUNT_RESULT_UNCONFIRMED');
   if(mounted.current)setValue(old=>old!==current?old:saving?{...old,saved:body.enabled}:{...old,author:{...old.author,following:body.enabled}});
  }catch{
   if(mounted.current&&selected.current===key){reload(previous=>previous+1);setFailed(true);}
  }finally{inFlight.current=false;if(mounted.current)setBusy(false);}
 };
 return {current,change,busy,failed,notice};
}
function Detail({item,install,link,claim,origin,onBack,onShot,token,tokenSection,attempt,onRetry,seconds,relations}){
 const target=targetOf(item),pushed=pushedOf(item),meta=[target?.version?'v'+target.version:null,pushed?t('lastUpdated')+' '+pushed:null].filter(Boolean).join(' · ');
 const {current,change,busy,failed,notice}=relations,label=words();
 const following=current?.author?.following;
 const incompatible=item.hostCompatibility?.status==='incompatible'&&!['installed','provided','different-version','update-available'].includes(item.nativeInstallation?.status);
 return h('div',{className:'hm-m-detail'},h('div',{className:'mk-crumb'},h('button',{type:'button',onClick:onBack},h(Icon,{name:'back',size:13}),' '+t('backToMarket'))),
  h('div',{className:'dm-dhead'},h('div',{className:'mk-avatar',style:{background:`linear-gradient(135deg,hsl(${hue(item.displayName)} 68% 52%),hsl(${(hue(item.displayName)+50)%360} 68% 44%))`}},initial(item.displayName)),
   h('div',{style:{minWidth:0,flex:1}},h('h1',null,item.displayName),h(Byline,{item}),
    claim?h('small',{className:'dm-claim'},h('a',{className:'dm-detail-link',href:claim,target:'_blank',rel:'noopener noreferrer',title:label.claimTitle,'aria-description':label.claimTitle},label.claim)):null,
    meta?h('div',{className:'dm-stats'},meta):null,h('div',{className:'dm-tags',style:{marginTop:8}},h(Tags,{item}))),
   h('div',{className:'dm-dacts'},h('div',{className:'dm-primary-actions'},install,
    h('button',{type:'button',className:'mk-btn',disabled:busy,'aria-pressed':typeof current?.saved==='boolean'?current.saved:undefined,onClick:()=>void change('setSaved')},current?.saved?label.unsave:label.save)),
    incompatible?h('p',{className:'dm-note',role:'note'},h('b',null,t('hostIncompatibleTitle')),h('br'),incompatibleReason(item)):null,
    failed||notice?h('small',{role:'status'},failed?label.relationFailed:label[notice]):null,
    link?h('a',{className:'dm-detail-link',href:link,target:'_blank',rel:'noopener noreferrer'},t('openInBrowser')):null)),
  typeof following==='boolean'?h('div',{className:'dm-account-actions'},h('button',{type:'button',className:'mk-btn',disabled:busy,'aria-pressed':following,onClick:()=>void change('setFollowing')},following?label.unfollow:label.follow)):null,
  feedback(attempt,onRetry,seconds),
  token?h('section',{className:'dm-note',tabIndex:-1,ref:tokenSection,'data-market-token':true},h('h2',null,words().token),h('span',null,tokenText(token,words()))):null,
  h('p',{className:'dm-ddesc',lang:marketCapabilitySelection(item,language()).locale??undefined},marketCapabilitySelection(item,language()).text),
  h(Shots,{item,limit:6,className:'dm-dshots',onOpen:onShot}),h(WebsiteEmbed,{item,origin}));
}
/** dsh-market install dialog: author · version · downloads · stars · date, subdivision tags, description, screenshots,
 * folded install command, the trust reminder, Cancel / Confirm install. */
export function NativeMarketConfirmation({review,actions,Modal:NativeModal=Modal,onClose,onConfirm}){
 const item=review.item??review.entry,manage=review.action==='openPackage',close=()=>{actions?.cancel();onClose?.();};
 // The suite upgrade target is named in the interface language, not by the host's neutral label.
 const displayName=item.kind==='suite-upgrade'?t('suite'):item.displayName;
 const title=manage?t('manage'):t('installTitle').replace('{name}',()=>displayName);
 const label=manage?t('manage'):t('confirm');
 const version=review.install.version;
 const meta=[version?'v'+version:null,fmt(downloadsOf(item))?'↓ '+fmt(downloadsOf(item)):null,fmt(item.signals?.stars)?'★ '+fmt(item.signals.stars):null,pushedOf(item)].filter(Boolean).join(' · ');
 return h(NativeModal,{open:true,title,closeLabel:t('close'),onClose:close,footer:h('div',{className:'hm-design dm-confirm',style:{display:'flex',justifyContent:'flex-end',gap:10}},h('button',{type:'button',className:'mk-btn',onClick:close},t('cancel')),h('button',{type:'button',className:'mk-btn pri dark',onClick:onConfirm??(()=>{actions.confirm(review);onClose?.();})},label))},
  h('section',{className:'hm-design hm-m-confirmation'},h('div',{className:'dm-byline',style:{margin:'0 0 8px'}},item.publisher?.name?h('span',{className:'dm-av',style:{background:`hsl(${hue(item.publisher.name)} 55% 45%)`}},item.publisher.name[0].toUpperCase()):null,item.publisher?.name?h('span',null,item.publisher.name):null,meta?h('span',{className:'dm-stats',style:{margin:0}},(item.publisher?.name?' · ':'')+meta):null),
   item.subdivisions?.length?h('div',{className:'dm-tags',style:{marginBottom:10}},...item.subdivisions.map(id=>h('span',{key:id,className:'dm-tag'},subdivisionName(id)))):null,
   item.kind==='suite-upgrade'?null:h('p',{style:{margin:'0 0 10px'}},marketCapabilitySelection(item,language()).text),
   h(Shots,{item,limit:6,className:'dm-dshots sm',onOpen:()=>{}}),
   h('details',{className:'dm-fold'},h('summary',null,h(Icon,{name:'copy'}),' '+t('installCommand')),h('code',null,review.install.spec)),
   h('p',{className:'mk-fine',style:{marginTop:10}},t('installPermissions'))));
}
/** DSH stopped the install because these packages want to run scripts. Nothing runs before Allow; Cancel installs nothing. */
export function BuildApproval({name,builds,again,onAllow,onCancel}){
 return h(Modal,{open:true,title:t('buildsTitle'),closeLabel:t('close'),onClose:onCancel,footer:h('div',{className:'hm-design dm-confirm',style:{display:'flex',justifyContent:'flex-end',gap:10}},h('button',{type:'button',className:'mk-btn',onClick:onCancel},t('cancel')),h('button',{type:'button',className:'mk-btn pri dark',onClick:onAllow},t('buildsAllow')))},
  h('section',{className:'hm-design hm-m-confirmation','data-build-approval':true},h('p',{style:{margin:'0 0 8px'}},h('strong',null,t('buildsDanger'))),h('p',{style:{margin:'0 0 8px'}},t(again?'buildsMore':'buildsLead').replace('{name}',()=>name)),
   h('ul',{style:{margin:'0 0 10px',paddingInlineStart:20,maxHeight:220,overflow:'auto'}},...builds.map(build=>h('li',{key:build},h('code',{style:{overflowWrap:'anywhere'}},build)))),
   h('p',{style:{margin:'0 0 8px'}},t('buildsRisk')),h('p',{className:'mk-fine'},t('buildsRemember'))));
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
const BLANK_FILTERS={domain:'',subdivision:'',official:false,sort:'relevance',ascending:false};
/** `host` is the HanaMesh page's Market tab: it has no Plugins-page install dialog, so a confirmed install runs on the
 * Host plugin manager and package pages open through DSH's public pluginNavigation. */
function renderMarketPage(owner,presentation,observeInstall,host=false,directSeat){
 const{Card=NativeMarketCard,Confirmation=NativeMarketConfirmation}=presentation;
 useLocale();
 const[input,setInput]=React.useState(''),[query,setQuery]=React.useState(''),[filters,setFilters]=React.useState(BLANK_FILTERS);
 const[subsOpen,setSubsOpen]=React.useState(false),searchInput=React.useRef(null),withoutSubdivision=React.useRef(null),[starter,setStarter]=React.useState({hidden:false,collapsed:false}),[cardMenu,setCardMenu]=React.useState(null),[shot,setShot]=React.useState(null);
 const[visible,setVisible]=React.useState(PAGE_STEP),[allCount,setAllCount]=React.useState(null),[usage,setUsage]=React.useState({}),[caps,setCaps]=React.useState({});
 const[detail,setDetail]=React.useState(null),[review,setReview]=React.useState(null),[error,setError]=React.useState(null),[settings,setSettings]=React.useState(null),[notInstallable,setNotInstallable]=React.useState(new Set());
 const relations=usePluginRelations(detail?.hanaId,settings?.serverOrigin);
 const claimable=useWebsiteClaim(detail?.hanaId,settings?.serverOrigin);
 const[attempts,setAttempts]=React.useState({}),[tokens,setTokens]=React.useState({}),[ticker,setTicker]=React.useState(null),[showToken,setShowToken]=React.useState(false);
 const[approval,setApproval]=React.useState(null);
 const inFlight=React.useRef(false),actedReview=React.useRef(null);
 const setAttempt=(id,value)=>setAttempts(old=>({...old,[id]:value}));
 const mounted=React.useRef(false),[last,setLast]=React.useState(null);
 React.useEffect(()=>{
  mounted.current=true;const show=()=>{if(!inFlight.current)setLast(lastInstall.read());};show();
  globalThis.addEventListener?.(LAST_INSTALL,show);return()=>{mounted.current=false;globalThis.removeEventListener?.(LAST_INSTALL,show);};
 },[]);
 const begin=item=>{setLast(null);lastInstall.write(null);setAttempt(item.hanaId,{state:'working',startedAt:Date.now()});};
 /** While this page is open its card shows the outcome; a later page only needs what the user has not seen or must act on. */
 const finish=(item,outcome)=>{if(mounted.current)setAttempt(item.hanaId,outcome);if(!mounted.current||outcome.state==='failed')lastInstall.write({name:item.displayName,outcome});};
 const reconcileInstallAttempts=items=>setAttempts(previous=>{
  const removed=items.filter(item=>['not-installed','name-conflict'].includes(item.nativeInstallation?.status)&&previous[item.hanaId]?.state==='installed');
  if(!removed.length)return previous;
  const next={...previous};
  for(const item of removed)delete next[item.hanaId];
  return next;
 });
 const activeInstall=Object.values(attempts).find(attempt=>attempt?.state==='working');
 const installing=activeInstall!==undefined,[seconds,setSeconds]=React.useState(0),tokenSection=React.useRef(null);
 React.useEffect(()=>{
  if(!activeInstall)return;
  const update=()=>setSeconds(Math.max(0,Math.floor((Date.now()-activeInstall.startedAt)/1000)));
  update();const timer=setInterval(update,1000);return()=>clearInterval(timer);
 },[activeInstall]);
 React.useEffect(()=>{if(showToken&&detail&&tokens[detail.hanaId]){tokenSection.current?.focus();tokenSection.current?.scrollIntoView?.({block:'nearest'});}},[showToken,detail?.hanaId,detail?tokens[detail.hanaId]?.symbol:undefined]);
 const discoveryRef=React.useRef(null);
 if(!discoveryRef.current)discoveryRef.current=createMarketDiscoveryState({read:(kind,value,{signal})=>{
  const paths={domains:'discovery/domains',featured:'discovery/featured',detail:'discovery/detail',stage:'discovery/stage-config',fields:'discovery/list-fields'};
  return kind==='fields'?request(paths[kind],value,signal):request(paths[kind]+(Object.keys(value).length?'?'+new URLSearchParams(value):''),undefined,signal);
 }});
 const[discovery,setDiscovery]=React.useState(discoveryRef.current.snapshot());
 React.useEffect(()=>{const stop=discoveryRef.current.subscribe(setDiscovery);return()=>{stop();discoveryRef.current.reset();};},[]);
 React.useEffect(()=>{if(filters.domain&&!query)void discoveryRef.current.featured(filters.domain);},[filters.domain,query]);
 const [directReady,setDirectReady]=React.useState(()=>Boolean(directSeat?.get()));
 React.useEffect(()=>directSeat?.subscribe(()=>setDirectReady(Boolean(directSeat.get()))),[directSeat]);
 const directInstall=Boolean(directSeat)&&directReady&&!host;
 const native=React.useRef(null);React.useEffect(()=>{native.current=createNativeMarketActions(owner);return()=>{native.current?.cancel();native.current=null;};},[owner.install,owner.openPackage,owner.update]);
 const storeRef=React.useRef(null);
 if(!storeRef.current)storeRef.current=createNativeMarketListing({pagination:'catalog',readPage:(value,{signal})=>{
  const {q,sort,ascending,official,limit,...selectors}=value;
  // The DSH channel selector keeps pages installable (staging 12-02: 49 of 50 cards one-click); each card is still checked.
  const selected={channel:'dsh',...Object.fromEntries(Object.entries(selectors).filter(([,v])=>v))};
  const keep=page=>({...page,items:page.items.filter(oneClick)});
  if(q)return request('search',{query:q,...selected,...(official?{official:true}:{})},signal).then(keep);
  return request('catalog?'+new URLSearchParams({...selected,sort,...(ascending?{direction:'asc'}:{}),...(official?{official:'true'}:{})}),undefined,signal).then(keep);
 }});
 const[snapshot,setSnapshot]=React.useState(storeRef.current.snapshot());
 React.useEffect(()=>{
  const stop=storeRef.current.subscribe(value=>{
   if(value.status==='ready'){
    reconcileInstallAttempts(value.acceptedBatch);
    setDetail(previous=>{
     if(!previous)return previous;
     const removed=value.acceptedBatch.find(item=>item.hanaId===previous.hanaId&&['not-installed','name-conflict'].includes(item.nativeInstallation?.status));
     return removed?{...previous,nativeInstallation:removed.nativeInstallation,nativeUpdate:removed.nativeUpdate}:previous;
    });
   }
   setSnapshot(value);
  });
  void request('settings').then(value=>setSettings(value.settings),setError);
  return()=>{stop();storeRef.current.dispose();};
 },[]);
 // The catalog takes a subdivision within a domain. A plugin in a subdivision is in every domain of that subdivision, so a
 // subdivision picked under All is read inside its first domain in the Indexer directory: the same plugins and count.
 React.useEffect(()=>{void discoveryRef.current.domains();},[]);
 learnTaxonomy(discovery.domains);
 const readDomain=filters.domain||(filters.subdivision?discovery.domains?.domains?.find(row=>row.subdivisions?.some(sub=>sub.id===filters.subdivision))?.id??null:'');
 React.useEffect(()=>{if(readDomain===null)return;setVisible(PAGE_STEP);void storeRef.current.load({q:query,...filters,domain:readDomain});},[query,filters,readDomain]);
 // The slash key focuses the search (website F1), unless typing in a field.
 React.useEffect(()=>{const focus=event=>{const active=globalThis.document?.activeElement;if(event.key==='/'&&!event.metaKey&&!event.ctrlKey&&!event.altKey&&!(active?.isContentEditable||['INPUT','SELECT','TEXTAREA'].includes(active?.tagName))&&searchInput.current){event.preventDefault();searchInput.current.focus();}};globalThis.document?.addEventListener('keydown',focus);return()=>globalThis.document?.removeEventListener('keydown',focus);},[]);
 // Every accepted batch gets its list fields (ratingSummary, subdivisions, score) and usage in one bounded read each.
 React.useEffect(()=>{
  if(!settings)return;
  const controller=new AbortController();setTicker(null);setTokens({});
  void request('market-summary',undefined,controller.signal).then(value=>{if(!controller.signal.aborted)setTicker(value);},()=>{});
  return()=>controller.abort();
 },[settings?.serverOrigin,settings?.websiteOrigin]);
 const batch=snapshot.acceptedBatch;
 React.useEffect(()=>{const ids=(batch??[]).map(item=>item.hanaId);if(!ids.length)return;void discoveryRef.current.fields(ids);
  const controller=new AbortController();void request('popularity?'+new URLSearchParams({hanaIds:ids.join(',')}),undefined,controller.signal).then(value=>setUsage(old=>({...old,...Object.fromEntries(value.items.map(row=>[row.hanaId,row]))})),()=>{});
  void request('market-history?'+new URLSearchParams({hanaIds:ids.join(',')}),undefined,controller.signal).then(value=>setCaps(old=>({...old,...Object.fromEntries(value.items.map(row=>[row.hanaId,row]))})),()=>{});return()=>controller.abort();},[batch]);
 const starterItems=(discovery.featured?.items??[]).filter(oneClick);
 const tokenBatch=Array.from(new Set([...(batch??[]),...starterItems,...(detail?[detail]:[])].map(item=>item.hanaId))).join(',');
 React.useEffect(()=>{
  if(!settings||!tokenBatch)return;
  const controller=new AbortController();
  void request('market-rows?'+new URLSearchParams({hanaIds:tokenBatch}),undefined,controller.signal).then(value=>{
   if(!controller.signal.aborted)setTokens(old=>({...old,...Object.fromEntries(tokenBatch.split(',').map(id=>[id,null])),...Object.fromEntries(value.items.map(row=>[row.hanaId,row]))}));
  },()=>{});
  return()=>controller.abort();
 },[tokenBatch,settings?.serverOrigin]);
 React.useEffect(()=>{const ids=starterItems.map(item=>item.hanaId).filter(id=>!discovery.fields[id]);if(ids.length)void discoveryRef.current.fields(ids);},[discovery.featured]);
 // Counts of the unfiltered list: the one-click pool (All pill) and the rest of the catalog (shown on the website).
 React.useEffect(()=>{if(!filters.domain&&!filters.subdivision&&!filters.official&&!query&&Number.isSafeInteger(snapshot.total)&&snapshot.status==='ready')setAllCount({pool:snapshot.total,hidden:Number.isSafeInteger(snapshot.facets?.all)?Math.max(0,snapshot.facets.all-snapshot.total):null});},[snapshot.total,snapshot.status]);
 const prepare=async item=>{if(inFlight.current)return;try{setError(null);const value=await request('prepare',{itemId:item.hanaId});if(value.action==='install'&&!host&&!directSeat)native.current.review({entry:value.item,install:value.install,compatibility:value.compatibility});setAttempts(old=>aboutThisPlugin(old[item.hanaId])?{...old,[item.hanaId]:undefined}:old);setReview({...value,item:{...enrich(item),...value.item}});}catch(error){
  const failure=installFailure(error,isInstallFailureKind);if(aboutThisPlugin(failure)){setAttempt(item.hanaId,{state:'failed',...failure});return;}
  setError(error);if(['DSH_BUNDLE_REQUIRED','NOT_INSTALLABLE'].includes(error.code))setNotInstallable(previous=>new Set([...previous,item.hanaId]));}};
 const detailRead=React.useRef({id:null,controller:null});
 const closeDetail=()=>{detailRead.current.controller?.abort();detailRead.current={id:null,controller:null};};
 const readDetail=async id=>{
  detailRead.current.controller?.abort();
  const controller=new AbortController(),read={id,controller};detailRead.current=read;
  try{
   const fresh=await request('item?'+new URLSearchParams({itemId:id}),undefined,controller.signal);
   if(detailRead.current!==read)return;
   reconcileInstallAttempts([fresh]);
   setDetail(previous=>({...previous,...fresh}));
  }
  catch(error){if(detailRead.current===read&&!controller.signal.aborted)setError(error);}
  finally{if(detailRead.current===read)detailRead.current={id,controller:null};}
 };
 const showDetail=(item,token=false)=>{setShowToken(token);setCardMenu(null);setDetail(enrich(item));globalThis.scrollTo?.(0,0);return readDetail(item.hanaId);};
 React.useEffect(()=>{
  const stop=observeInstall?.(()=>{const {id}=detailRead.current;if(id!==null)void readDetail(id);void storeRef.current.retry();});
  return()=>{stop?.();closeDetail();};
 },[observeInstall]);
 const openPackage=item=>{try{native.current.openInstalled(nameOf(item));}catch(error){setError(error);}};
 const updatePackage=item=>{try{native.current.updateAvailable(item.nativeUpdate??{action:'openPackage',packageName:nameOf(item)});}catch(error){setError(error);}};
 const enrich=base=>withDiscoveryFields(base,discovery.fields[base.hanaId]??base.discovery);
 /** dsh-market install states: Install, ✓ Installed, Update available, Provided with DSH. */
 const installButton=(item,primary=false)=>{
  const status=snapshot.bundles===null&&!detail?'unknown':item.nativeInstallation?.status??'unknown',installed=['installed','provided','different-version','update-available'].includes(status);
  const className=primary?'mk-btn pri':'dm-install mk-ctl';
  if(notInstallable.has(item.hanaId))return h('span',{className:'dm-note'},t('cannotInstall'));
  const attempt=attempts[item.hanaId];
  if(attempt?.state==='working')return h('span',{className:'dm-note'},words().working);
  if(attempt?.state==='failed'&&!installed)return null;
  if((attempt?.state==='installed'&&!installed)||status==='installed')return h(React.Fragment,null,
    h('span',{className:'dm-installed'},'✓ '+t('installed').replace(/^✓\s*/,'')),
    primary?h('button',{type:'button',className:'mk-btn',onClick:()=>openPackage(item)},words().open):null);
  if(installed)return h('button',{type:'button',className,onClick:()=>status==='update-available'?updatePackage(item):openPackage(item)},t(({installed:'installed',provided:'provided','different-version':'different','update-available':'update'})[status]));
  // A confirmed host mismatch blocks installation here, with the reason on the button (dsh-market hostIncompatibleTitle).
  const incompatible=item.hostCompatibility?.status==='incompatible';
  return h('button',{type:'button',className,disabled:incompatible||status==='unknown'||installing||!(host||(directSeat?directInstall:native.current?.capabilities.install)),title:incompatible?t('hostIncompatibleTitle')+'\n'+incompatibleReason(item):undefined,'data-host-incompatible':incompatible||undefined,onClick:()=>void prepare(item)},t(status==='unknown'?'unknown':'install'));
 };
 const origin=settings?.websiteOrigin??'https://market.hanamesh.com';
 const card=base=>{const item=enrich(base);return h(Card,{key:item.hanaId,item,usage:usage[item.hanaId],cap:caps[item.hanaId],seconds,onManage:item.nativeInstallation?.status==='installed'||attempts[item.hanaId]?.state==='installed'?()=>openPackage(item):null,token:tokens[item.hanaId],attempt:attempts[item.hanaId],onRetry:()=>void prepare(item),onToken:()=>void showDetail(base,true),link:websiteFor(item,origin),menuOpen:cardMenu===item.hanaId,onMenu:()=>setCardMenu(cardMenu===item.hanaId?null:item.hanaId),install:installButton(item),onDetails:()=>void showDetail(base),onShot:(entry,index)=>setShot({item:entry,index}),match:Boolean(query)});};
 const set=update=>{setFilters(old=>({...old,...update,...(update.domain!==undefined?{subdivision:''}:{})}));};
 const clear=()=>{setInput('');setQuery('');setFilters(BLANK_FILTERS);};
 const active=[query?['q','“'+query+'”',()=>{setInput('');setQuery('');}]:null,filters.domain?['domain',domainName(filters.domain),()=>set({domain:''})]:null,filters.subdivision?['subdivision',subdivisionName(filters.subdivision),()=>set({subdivision:''})]:null,filters.official?['official',t('official'),()=>set({official:false})]:null].filter(Boolean);
 const items=snapshot.items.map(enrich),shown=items.slice(0,visible),hidden=allCount?.hidden??null;
 const more=()=>{const next=visible+PAGE_STEP;setVisible(next);if(next>items.length&&snapshot.hasMore)void storeRef.current.more();};
 // The catalog counts subdivisions inside the current filters, so a chosen subdivision's own read lists only itself; the row
 // keeps the list read without it (same search and other filters), as the website does.
 const facetScope=JSON.stringify([query,filters.domain,filters.official,filters.sort,filters.ascending]);
 if(!filters.subdivision&&snapshot.status==='ready'&&snapshot.facets?.subdivisions)withoutSubdivision.current={scope:facetScope,facets:snapshot.facets.subdivisions};
 const facetSubdivisions=filters.subdivision&&withoutSubdivision.current?.scope===facetScope?withoutSubdivision.current.facets:snapshot.facets?.subdivisions;
 const head=h('div',{className:'dm-sticky'},
  h('form',{className:'dm-searchrow',role:'search',onSubmit:event=>{event.preventDefault();setQuery(input.trim());}},
   h('label',{className:'dm-search'},h(Icon,{name:'search',size:15}),h('input',{ref:searchInput,type:'search',value:input,placeholder:t('describeTask'),'aria-label':t('describeTask'),onChange:event=>setInput(event.target.value)}),h('kbd',{className:'fb-kbd'},'/')),
   h('button',{type:'submit',className:'mk-btn pri'},t('search'))),
  ...FilterRows({filters,facets:{subdivisions:facetSubdivisions},open:subsOpen,onOpen:setSubsOpen,onSet:set}),
  active.length?h('div',{className:'mk-active',role:'group','data-active-filters':true},t('filtered'),...active.map(([key,label,remove])=>h('button',{type:'button',key,className:'dm-tag x','data-active-filter':key,onClick:remove},label+' ✕')),h('button',{type:'button',className:'mk-link',onClick:clear},t('clear'))):null,
  hidden?h('p',{className:'dm-note'},t('hiddenNote').replace('{count}',()=>hidden.toLocaleString(marketContentLocale(language())))+' ',h('a',{className:'mk-link',href:safeLink(origin+'/plugins')??undefined,target:'_blank',rel:'noopener noreferrer'},t('viewOnWebsite'))):null);
 const starterRow=filters.domain&&!query&&starterItems.length?h(StarterRow,{domain:filters.domain,items:starterItems.map(enrich).map((item,order)=>({item,order})).sort((a,b)=>rankKey(b.item)-rankKey(a.item)||a.order-b.order).map(row=>row.item),state:starter,onState:next=>setStarter(old=>({...old,...next})),install:installButton,onDetails:(item,token)=>void showDetail(item,token),tokenOf:item=>tokens[item.hanaId],attemptOf:item=>attempts[item.hanaId],onRetry:item=>void prepare(item),seconds}):null;
  const answered=shownResult(snapshot);
 const count=h('div',{className:'dm-count'},answered.query?t('resultsFor').replace('{query}',()=>answered.query)+' · ':'',answered.total!==null?t('resultCount').replace('{count}',()=>answered.total.toLocaleString(marketContentLocale(language()))):null);
 const loading=snapshot.status==='loading';
 const list=snapshot.error&&!items.length?h('div',{className:'dm-empty',role:'alert'},h('div',null,t('failurePrevious')),h('button',{type:'button',className:'mk-btn',onClick:()=>void storeRef.current.retry()},t('retry')))
  :!items.length&&!loading&&snapshot.status!=='idle'?h('div',{className:'dm-empty'},h('div',null,t('none')),active.length||filters.domain?h('button',{type:'button',className:'mk-btn',onClick:clear},t('clear')):null)
  :h('div',{'aria-busy':loading},snapshot.error?h(ErrorNotice,{error:new Error(t('failurePrevious')),retry:()=>void storeRef.current.retry()}):null,snapshot.semanticNotice?h('p',{className:'dm-note',role:'status'},snapshot.semanticNotice):null,
   items.length?h(Masonry,{items:shown,render:card}):h('div',{className:'dm-masonry'},...Array.from({length:3},(_,key)=>h('div',{key,className:'dm-col'},h('article',{className:'dm-card','aria-hidden':true,'data-hanamesh-market-skeleton':true,style:{minHeight:180}})))),
   visible<items.length||snapshot.hasMore?h('div',{className:'mk-loadmore'},h('button',{type:'button',className:'mk-btn',disabled:loading,onClick:more},t(loading?'loading':'more'))):null);
 /** An install ends installed, failed, or waiting for the user to allow the scripts DSH stopped. */
 const settle=(item,outcome,again=false)=>{
  if(outcome.builds){
   if(!mounted.current){outcome.cancel?.();finish(item,{state:'failed',kind:'build-blocked',code:APPROVAL_WAITING});return;}
   setAttempt(item.hanaId,undefined);setApproval({...outcome,item,again});return;
  }
  finish(item,outcome);
  if(mounted.current&&outcome.state==='installed'){void storeRef.current.retry();if(detailRead.current.id!==null)void readDetail(detailRead.current.id);}
 };
 const hostOutcome=reply=>reply.action==='approveBuilds'?{builds:reply.builds,
  allow:async()=>hostOutcome(await request('confirm',{reviewId:reply.reviewId,install:'host',approvedBuilds:reply.builds})),
  cancel:()=>void request('cancel',{reviewId:reply.reviewId}).catch(setError)}:
  {state:'installed',restartRequired:(reply.installed??reply.application).restartRequired};
 const installDirect=async(current,approvedBuilds)=>{
  const install=directSeat.get(),expectedName=current.target?.source==='npm'?current.target.name:current.target?.packageName;
  if(!install||typeof expectedName!=='string'||typeof current.install?.version!=='string'||typeof current.install.spec!=='string'||
    !(current.compatibility?.compatible===true||current.compatibility?.exempted===true))
   throw Object.assign(new Error('DSH_INSTALL_UNAVAILABLE'),{code:'DSH_INSTALL_UNAVAILABLE'});
  const reply=await install(current.install.spec,{saveExact:true,expected:{name:expectedName,version:current.install.version},
    ...(current.install.registry?{registry:current.install.registry}:{}),...(approvedBuilds?{approvedBuilds}:{})});
  const builds=blockedBuilds(reply?.ok===true?reply.value:reply);
  if(builds.length)return{builds,allow:()=>installDirect(current,builds)};
  const outcome=settledNativeInstall(reply,isInstallFailureKind);
  if(approvedBuilds&&outcome.state==='installed'){
   const rows=await install.listBundles();
   if(!bundleEnabled(rows?.ok===true?rows.value:rows,expectedName))return{state:'failed',kind:'unknown',code:NOT_ENABLED};
  }
  return outcome;
 };
 /** Installs that DSH runs from this page: the Host never sees them fail, so the page passes on the listed code. */
 const watched=async(reviewId,run)=>{
  let outcome;try{outcome=await run();}catch(error){outcome={state:'failed',...installFailure(error,isInstallFailureKind),name:error?.name,thrown:error};}
  const {errorCode}=outcome.state==='failed'?failureCause(outcome):{};
  if(errorCode)void request('install-failure',{reviewId,errorCode,stage:outcome.code===NOT_ENABLED?'load':'install'}).catch(()=>{});
  if(outcome.thrown)throw outcome.thrown;
  return outcome.builds?{...outcome,allow:()=>watched(reviewId,outcome.allow)}:outcome;
 };
 const messages=h(React.Fragment,null,h(ErrorNotice,{error,retry:()=>{setError(null);void storeRef.current.retry();}}),last?h(LastInstall,{value:last,onClose:()=>{setLast(null);lastInstall.write(null);}}):null);
 const body=detail?h(Detail,{item:enrich(detail),token:tokens[detail.hanaId],tokenSection,seconds,relations,attempt:attempts[detail.hanaId],onRetry:()=>void prepare(detail),install:installButton(enrich(detail),true),link:websiteFor(detail,origin),claim:claimable?safeLink(origin+'/claim/'+encodeURIComponent(detail.hanaId)):null,origin,onBack:()=>{closeDetail();setDetail(null);},onShot:(entry,index)=>setShot({item:entry,index})})
  :h(React.Fragment,null,h(MarketTicker,{words:words(),locale:marketContentLocale(language()),summary:ticker,total:allCount===null?null:allCount.hidden===null?allCount.pool:allCount.pool+allCount.hidden}),head,starterRow,count,list);
 return h('section',{className:'hm-design hm-market','data-plugin-tab':'hanamesh',style:{containerType:'inline-size'},onClick:event=>{if(cardMenu&&!event.target.closest?.('.mk-pop,.dm-ico'))setCardMenu(null);}},h('style',null,installStyles),messages,body,
  shot?h(Lightbox,{shot,onClose:()=>setShot(null),onMove:index=>setShot(old=>({...old,index}))}):null,
  review?h(Confirmation,{review,actions:native.current,onClose:()=>{void request('cancel',{reviewId:review.reviewId}).catch(setError);setReview(null);},onConfirm:async()=>{
   const selected=review;
   if(actedReview.current===selected||inFlight.current)return;
   actedReview.current=selected;
   setReview(null);
   const installingPlugin=selected.action==='install'||selected.action==='installApplication';
   const onHost=host&&selected.action==='install';
   if(installingPlugin){inFlight.current=true;begin(selected.item);}
   try{
    const current=await request('confirm',{reviewId:selected.reviewId,...(onHost?{install:'host'}:{})});
    if(current.action==='openPackage')native.current.openInstalled(current.target.source==='npm'?current.target.name:current.target.packageName);
    else settle(selected.item,['installApplication','installedOnHost','approveBuilds'].includes(current.action)?hostOutcome(current):await watched(selected.reviewId,async()=>directSeat?await installDirect(current):
     settledNativeInstall(await native.current.confirm(native.current.review({entry:current.item,install:current.install,compatibility:current.compatibility})),isInstallFailureKind)));
   }catch(error){
    if(installingPlugin)finish(selected.item,{state:'failed',...installFailure(error,isInstallFailureKind)});
    else setError(error);
   }finally{
    if(installingPlugin)inFlight.current=false;
   }
  }}):null,
  approval?h(BuildApproval,{name:approval.item.displayName,builds:approval.builds,again:approval.again,onCancel:()=>{setApproval(null);approval.cancel?.();},onAllow:async()=>{
   if(inFlight.current)return;
   inFlight.current=true;setApproval(null);begin(approval.item);
   try{settle(approval.item,await approval.allow(),true);}
   catch(error){finish(approval.item,{state:'failed',...installFailure(error,isInstallFailureKind)});}
   finally{inFlight.current=false;}
  }}):null);
}
export function apply(ctx){locale=ctx.locale;ctx.effect(()=>locale?.register('hanamesh.market',marketMessages),'hanamesh-market:locale');
 // DSH's public cross-plugin navigation (ui-plugin-manager README): opens a bundle's page on the Plugins page.
 ctx.inject?.(['pluginNavigation'],child=>{pluginNavigation=child.pluginNavigation;return()=>{pluginNavigation=undefined;};});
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
 const directListeners=new Set();
 let installDirect=null;
 const directSeat={get:()=>installDirect,subscribe(listener){directListeners.add(listener);listener();return()=>directListeners.delete(listener);}};
 const setDirect=next=>{installDirect=next;for(const listener of directListeners)listener();};
 ctx.inject?.(['remote','remote.pluginManager','remoteAccess'],child=>{
  const manager=child.remote?.pluginManager;
  if(typeof manager?.installBundle!=='function'||typeof child.remoteAccess?.whenAccess!=='function')return;
  return child.remoteAccess.whenAccess('pluginManager/installBundle',function*(){
   const install=Object.assign((...args)=>manager.installBundle(...args),{listBundles:()=>manager.listBundles()});
   setDirect(install);
   yield ()=>{if(installDirect===install)setDirect(null);};
  });
 });
 const Page=owner=>renderMarketPage(owner,{},observeInstall,false,directSeat);
 // HanaMesh page (owner: one HanaMesh entry). Core's tab owner carries no Plugins-page callbacks; installs confirm on the
 // Host plugin manager and package pages open through pluginNavigation.
 const hostOwner={openPackage:name=>{if(!pluginNavigation)throw new Error('DSH_PACKAGE_PAGE_UNAVAILABLE');pluginNavigation.openBundle(name);}};
 const HanaMeshTab=()=>renderMarketPage(hostOwner,{},observeInstall,true);
 ctx.effect(()=>ctx.slots.inject('plugins.tab',()=>ctx.slots.register({name:'plugins.tab',id:'hanamesh',order:10,label:'HanaMesh'},Page)),'hanamesh-market:tab');
 // Core reads the label as a string when it lists tabs; the getter keeps it in the current language.
 ctx.effect(()=>ctx.slots.inject('hanamesh.tab',()=>ctx.slots.register({name:'hanamesh.tab',id:'market',order:10,get label(){return t('marketTab');}},HanaMeshTab)),'hanamesh-market:hanamesh-tab');
 for(const key of ['@hanamesh/market#hanamesh-market','@hanamesh/hanamesh#hanamesh-market'])ctx.effect(()=>ctx.slots.inject('plugins.row.config',()=>ctx.slots.register({name:'plugins.row.config',key},MarketSettings)),'hanamesh-market:config:'+key);
 ctx.effect(()=>ctx.slots.inject('plugins.bundle.config',()=>ctx.slots.register({name:'plugins.bundle.config',key:'@hanamesh/market'},MarketSettings)),'hanamesh-market:bundle-config');
}
