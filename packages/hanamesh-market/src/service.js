import {randomUUID} from 'node:crypto';
import semver from 'semver';
import {createCatalogClient,readJson,publicOrigin,MarketError,ensure} from './catalog.js';
import {createDiscoveryHttpClient} from './discovery.js';
import {createNativeMarketPolicy} from './native-market-policy.js';
import {SerialQueue} from './errors.js';
import {createCoreSuiteAdapter,prepareSuiteUpgrade,readSuiteSourceState,SUITE_TARGET} from './library/suite.js';
import {installedCard,npmInstallName,namedBundle,otherRepository,catalogInstallProjection,sameInstallTarget,pinnedGithubSpec} from './library/github-target.js';
import {NAME_CONFLICT,REPOSITORY_RENAMED,SOURCE_UNKNOWN,NOT_ENABLED,blockedBuilds,bundleEnabled,failureCause,failureCode,hostRequirement,tokenBadge} from './market-facts.js';
const empty={schema:1,revision:0,settings:null};
export const initialState=()=>structuredClone(empty);
const installName=target=>target.source==='npm'?target.name:target.packageName;
/** The HanaMesh page's Market tab has no Plugins-page install dialog, so the confirmed exact version installs through
 * the Host plugin manager, as DSH's own outside-the-Plugins-page installs do (plugin and creation recommendations):
 * pinned spec, saveExact, and `expected` so any other package or version is undone before it loads. Blocked install
 * scripts come back as `approveBuilds`; `approvedBuilds` are the names the user then allowed. */
export async function installOnHost(native,review,approvedBuilds){
 ensure(typeof native?.installBundle==='function','DSH_INSTALL_UNAVAILABLE',503);
 const name=installName(review.target);
 const result=await native.installBundle(review.install.spec,{saveExact:true,expected:{name,version:review.install.version},...(review.install.registry?{registry:review.install.registry}:{}),...(approvedBuilds?{approvedBuilds}:{})});
 const builds=blockedBuilds(result);
 if(builds.length)return {action:'approveBuilds',packageName:name,version:review.install.version,builds};
 if(result?.changed!==true||result.stage==='remove'||!['applied','restart-required'].includes(result.application)){
  const code=failureCode(result);
  const error=new MarketError(typeof code==='string'?code:'NATIVE_INSTALL_FAILED',409);
  error.kind=result?.packageResult?.kind;
  const host=hostRequirement(result?.error?.incompatible?.[0]);if(host)error.host=host;
  throw error;
 }
 if(approvedBuilds)ensure(bundleEnabled(await native.listBundles(),name),NOT_ENABLED,409);
 return {action:'installedOnHost',installed:{packageName:name,version:result.version??review.install.version,restartRequired:result.application==='restart-required'}};
}
export function nativeInstallation(name,version,bundles){
 if(bundles===null)return{status:'unknown'};const bundle=bundles.find(row=>row.name===name);
 if(!bundle||!bundle.installed&&bundle.availability!=='installation')return{status:'not-installed'};
 const installedVersion=bundle.version;
 if(!bundle.installed)return{status:'provided',installedVersion};
 if(version===null||installedVersion===version)return{status:'installed',installedVersion};
 return{status:semver.valid(version??'')&&semver.valid(installedVersion??'')&&semver.gt(version,installedVersion)?'update-available':'different-version',installedVersion};
}
export function createMarketService({config={},domain,manager=()=>undefined,core=()=>undefined,suiteSource=()=>undefined,appHost=()=>undefined,usage=()=>undefined,fetchImpl=fetch,anchor,logger}){
 let state=initialState();const writer=new SerialQueue(),reviews=new Map(),lifetime=new AbortController();
 const transport=(url,init={})=>fetchImpl(url,{...init,signal:AbortSignal.any([lifetime.signal,...(init.signal?[init.signal]:[])])});
 const defaults={websiteOrigin:config.websiteOrigin??'https://market.hanamesh.com',serverOrigin:config.serverOrigin??'https://api.hanamesh.com',registry:config.registry||null,suiteSourceMode:'configured'};
 const settings=()=>state.settings===null?defaults:{...defaults,...Object.fromEntries(Object.keys(defaults).filter(key=>Object.hasOwn(state.settings,key)).map(key=>[key,state.settings[key]]))};
 const client=()=>createCatalogClient({...settings(),fetchImpl:transport,timeoutMs:config.readTimeoutMs??8000,maxBytes:config.maxResponseBytes??2097152});
 const discoveryClient=()=>createDiscoveryHttpClient({...settings(),fetchImpl:transport,timeoutMs:config.readTimeoutMs??8000,maxBytes:config.maxResponseBytes??2097152});
 const policy=createNativeMarketPolicy({anchor,pluginManager:manager});
 let adapterRevision=-1,adapter;const suiteAdapter=()=>{if(adapterRevision!==state.revision){adapterRevision=state.revision;adapter=createCoreSuiteAdapter({core,registry:settings().registry??undefined,suiteSourceMode:()=>settings().suiteSourceMode,suiteSourceService:suiteSource,profileName:config.profileName});}return adapter;};
 async function bundles(){try{const native=manager();ensure(typeof native?.listBundles==='function','DSH_BUNDLES_UNAVAILABLE',503);const rows=await native.listBundles();ensure(manager()===native&&Array.isArray(rows),'DSH_BUNDLES_UNAVAILABLE',503);return rows;}catch(error){logger?.warn?.('hanamesh-market native installed facts unavailable: %s',error.code??'DSH_BUNDLES_UNAVAILABLE');return null;}}
 /** Market cap for the cards on screen: the website's public sources (market-daily.ts): the Host market target, then
  * Registry's daily history batch (24 members per read). Only issued plugins with a current market cap are returned. */
 let targetRead={revision:-1,value:null};
 async function marketTarget(signal){
  if(targetRead.revision===state.revision&&targetRead.value)return targetRead.value;
  const value=await readJson(transport,new URL('/v1/host/market-target',publicOrigin(settings().serverOrigin)).href,{method:'GET',signal},{timeoutMs:config.readTimeoutMs??8000,maxBytes:65536});
  if(value?.schema!=='hanamesh-host-market-target-v1'||value.status!=='configured')return null;
  ensure(typeof value.target?.deploymentId==='string'&&value.target.deploymentId,'MARKET_TARGET_INVALID',502);
  targetRead={revision:state.revision,value:value.target};return value.target;
 }
 /** Each listed DSH target gets the host verdict for its Indexer hostRequirement (see policy.hostJudge). */
 const readMarketJson=(origin,path,signal,body)=>readJson(transport,new URL(path,publicOrigin(origin)).href,
  body===undefined?{method:'GET',signal}:{method:'POST',signal,headers:{'content-type':'application/json'},body:JSON.stringify(body)},
  {timeoutMs:config.readTimeoutMs??8000,maxBytes:config.maxResponseBytes??2097152});
 const validCount=value=>Number.isSafeInteger(value)&&value>=0;
 async function withHostCompatibility(items,{onlyDeclared=false}={}){
  let judge=null;try{judge=await policy.hostJudge();}catch(error){logger?.warn?.('hanamesh-market host compatibility unavailable: %s',error.code??error.message);}
  return items.map(item=>{
   const {targets:[target]}=catalogInstallProjection(item);if(!target)return item;
   const requirement=item.hostRequirement??item.discovery?.hostRequirement??null;
   if(onlyDeclared&&!requirement)return item; // a detail read without the field keeps the card's verdict
   const hostCompatibility=judge?judge(requirement,{name:installName(target),version:target.version}):
    requirement?{status:'unknown',basis:requirement.basis,requirement:requirement.requirement,declarations:requirement.declarations}:{status:'unknown',basis:'unavailable',requirement:null,declarations:[]};
   return {...item,hostCompatibility};
  });
 }
 /** Which card owns each npm package name, from the server's DSH table (the one Usage credits by). It is the whole
  * catalog, so it is read only when an npm-installed plugin shares its name with a card at hand. */
 let ownersRead={origin:null,value:null,next:0,pending:null};
 async function npmOwners(rows,cards){
  const needed=rows&&cards.some(card=>{const {targets:[target]}=catalogInstallProjection(card),bundle=target&&namedBundle(rows,installName(target));return bundle&&npmInstallName(bundle)!==null;});
  if(!needed)return null;
  const origin=publicOrigin(settings().serverOrigin);
  if(ownersRead.origin!==origin)ownersRead={origin,value:null,next:0,pending:null};
  const read=ownersRead;if(Date.now()<read.next)return read.value;
  return read.pending??=(async()=>{
   try{
    const table=await readJson(transport,new URL('/v1/indexer/dsh-catalog',origin).href,{method:'GET'},{timeoutMs:config.readTimeoutMs??8000,maxBytes:16777216});
    ensure(table?.schemaVersion===1&&Array.isArray(table.plugins),'DSH_CATALOG_INVALID',502);
    read.value=new Map(table.plugins.filter(row=>row?.npmOwner===true).map(row=>[row.packageName,row.hanaId]));read.next=Date.now()+1200000;
   }catch(error){logger?.warn?.('hanamesh-market npm owners unavailable: %s',error.code??error.name);read.next=Date.now()+60000;}
   finally{read.pending=null;}
   return read.value;
  })();
 }
 /** The installed plugin that keeps DSH from installing this card's own under the same package name, if any. */
 function nameHeld(rows,item,target,owners){
  const bundle=rows&&namedBundle(rows,installName(target));
  if(!bundle||!bundle.installed&&bundle.availability!=='installation')return null;
  const holder=bundle.name===installName(target)?installedCard(bundle,item,target,owners):'other';
  return holder==='own'?null:holder==='other'?'name-conflict':'source-unknown';
 }
 /** GitHub forwards a renamed repository's old address to the new one; without its answer nothing is claimed. */
 async function renamed(rows,item,target){
  const other=otherRepository(namedBundle(rows,installName(target)),item,target);if(!other)return false;
  try{
   const response=await transport('https://api.github.com/repos/'+other.from,{credentials:'omit',redirect:'follow',headers:{accept:'application/vnd.github+json'},signal:AbortSignal.timeout(config.readTimeoutMs??8000)});
   if(!response.ok)return false;const name=(await response.json())?.full_name;
   return typeof name==='string'&&name.toLowerCase()===other.to;
  }catch{return false;}
 }
 function project(card,rows,owners){const {item,targets}=catalogInstallProjection(card),[target]=targets,held=target&&nameHeld(rows,item,target,owners);if(held)return{...item,nativeInstallation:{status:held}};return{...item,nativeInstallation:target?nativeInstallation(installName(target),target.source==='npm'?target.version:null,rows):{status:'not-installed'},...(target?{nativeUpdate:{action:'openPackage',packageName:installName(target)}}:{})};}
 const projectAll=async(cards,rows)=>{const owners=await npmOwners(rows,cards);return cards.map(card=>project(card,rows,owners));};
 async function resolveTarget(input){
  ensure(input&&typeof input==='object'&&Object.keys(input).every(key=>['itemId','version'].includes(key)),'INVALID_INPUT');
  if(input.itemId===SUITE_TARGET){const plan=await prepareSuiteUpgrade({coreSuitePlan:suiteAdapter(),bundleVersion:input.version});return{item:{hanaId:SUITE_TARGET,id:SUITE_TARGET,displayName:'HanaMesh',package:{name:plan.bundle.name},kind:'suite-upgrade',suiteUpgrade:plan},target:{source:'npm',name:plan.bundle.name,version:plan.bundle.to,allowBuild:[]},suite:plan};}
  ensure(typeof input.itemId==='string','INVALID_INPUT');
  const {item,targets}=catalogInstallProjection(await client().detail(input.itemId));
  let [target]=targets;
  ensure(target,'NOT_INSTALLABLE',409);if(input.version!==undefined){ensure(target.source==='npm'&&semver.valid(input.version)===input.version,'INVALID_VERSION');target={...target,version:input.version};}
  return{item:{...item,id:item.hanaId,package:{name:installName(target)},kind:'plugin'},target};
 }
 async function nativePlan({target,item},suite,expectedAction){const rows=await bundles();ensure(rows!==null,'DSH_BUNDLES_UNAVAILABLE',503);const held=suite?null:nameHeld(rows,item,target,await npmOwners(rows,[item]));if(held)throw new MarketError(held==='source-unknown'?SOURCE_UNKNOWN:await renamed(rows,item,target)?REPOSITORY_RENAMED:NAME_CONFLICT,409);const installed=rows.some(row=>row.name===installName(target)&&(row.installed||row.availability==='installation'));const action=suite||installed?'openPackage':'install';if(expectedAction)ensure(action===expectedAction,'NATIVE_INSTALLATION_CHANGED',409);if(suite)return{action:'openPackage',metadataPlan:suite};if(!installed)return{action:'install'};if(target.source==='github')return{action:'openPackage'};const native=manager();ensure(typeof native?.registries==='function','DSH_REGISTRY_UNAVAILABLE',503);const plan=await native.registries();ensure(manager()===native,'DSH_REGISTRY_UNAVAILABLE',503);const registry=settings().registry??plan.registry??plan.resolved;ensure(typeof registry==='string','DSH_REGISTRY_UNAVAILABLE',503);return{action:'openPackage',metadataPlan:{registry}};}
 async function manifestFor(target,suite){
  if(target.source==='github'){const path=target.path?target.path+'/':'';return{manifest:await readJson(transport,'https://raw.githubusercontent.com/'+target.repo+'/'+target.ref+'/'+path+'package.json',{method:'GET'},{timeoutMs:config.readTimeoutMs??8000}),install:{spec:pinnedGithubSpec(target.repo,target.ref,target.path),title:'',version:''}};}
  const native=manager();ensure(typeof native?.inspect==='function','DSH_INSTALL_UNAVAILABLE',503);
  const result=suite?{status:'accepted',registry:suite.registry}:await native.inspect(target.name+'@'+target.version,settings().registry?{registry:settings().registry}:undefined);ensure(result.status==='accepted',result.problem==='not-a-bundle'?'DSH_BUNDLE_REQUIRED':'DSH_INSPECT_FAILED',409);
  const registry=result.registry??(await native.registries()).resolved;ensure(typeof registry==='string','DSH_REGISTRY_UNAVAILABLE',503);const origin=new URL(registry);ensure(!origin.username&&!origin.password&&!origin.search&&!origin.hash,'INVALID_REGISTRY');publicOrigin(origin.origin);
  const manifest=await readJson(transport,new URL(encodeURIComponent(target.name)+'/'+encodeURIComponent(target.version),registry.endsWith('/')?registry:registry+'/').href,{method:'GET'},{timeoutMs:config.readTimeoutMs??8000});
  return{manifest,install:{spec:target.name+'@'+target.version,registry,title:'',version:target.version}};
 }
 function isApplication(item,manifest){
  return item.categories?.includes('hanamesh-app')||Object.hasOwn(manifest.hanamesh??{},'app');
 }
 function isApplicationTarget(item,manifest,nativeAction){
  if(nativeAction!=='install'||!isApplication(item,manifest))return false;
  const declaration=manifest.hanamesh?.app;
  ensure(declaration===true||typeof declaration==='string'&&declaration.length>0,'APPHOST_DEFINITION_REQUIRED',409);
  return true;
 }
 /** Hands one failed install to Usage, which alone decides whether anything is kept or sent. Market never sends it. */
 function reportFailure({errorCode,stage,hanaId}){try{void Promise.resolve(usage()?.reportPluginError?.({errorCode,stage,...(typeof hanaId==='string'?{hanaId}:{})})).catch(()=>{});}catch{/* reporting never changes an install's outcome */}}
 async function reported(subject,run){
  try{return await run();}
  catch(error){const {errorCode}=failureCause(error);if(errorCode)reportFailure({...subject(),errorCode,...(error.code===NOT_ENABLED?{stage:'load'}:{})});throw error;}
 }
 const subjectOf=(itemId,suite)=>({hanaId:itemId,stage:suite||itemId===SUITE_TARGET?'upgrade':'install'});
 function ensureHost(compatibility){
  if(compatibility.compatible||compatibility.exempted)return;
  const error=new MarketError('DSH_INCOMPATIBLE',409),host=hostRequirement(compatibility);if(host)error.host=host;throw error;
 }
 /** Reviews this page now installs itself; a failure it reports is matched to the plugin here, never by its own word. */
 const handedOver=new Map();
 function applicationInstaller(){
  const provider=appHost();
  return typeof provider?.installApplication==='function'?provider:undefined;
 }
 async function installApplication(provider,target,install){
  let result;
  try{result=await provider.installApplication({target,version:install.version,...(target.source==='npm'?{registry:install.registry}:{})});}
  catch(error){
   const code=typeof error?.code==='string'&&/^[A-Z][A-Z0-9_]+$/u.test(error.code)?error.code:'APPHOST_INSTALL_FAILED';
   const failure=new MarketError(code,Number.isInteger(error?.status)&&error.status>=400&&error.status<=599?error.status:502);
   failure.kind=error?.kind;
   if(['not-needed','restored','failed'].includes(error?.recovery?.status))failure.recovery=error.recovery.status;
   throw failure;
  }
  ensure(result?.status==='ready'&&result.packageName===installName(target)&&result.version===install.version&&
    typeof result.restartRequired==='boolean'&&typeof result.appId==='string'&&result.appId,'APPHOST_INSTALL_READBACK_INVALID',502);
  return{status:result.status,packageName:result.packageName,version:result.version,appId:result.appId,restartRequired:result.restartRequired};
 }
 return{
  async init(){state=await domain.global.get();ensure(state?.schema===1&&Number.isSafeInteger(state.revision),'MARKET_STATE_INVALID',500);return this;},
  settings(){return structuredClone(settings());},
  async saveSettings(input){return writer.run(async()=>{ensure(input&&Object.keys(input).every(key=>Object.hasOwn(defaults,key)),'INVALID_SETTINGS');const next={...settings(),...input};next.websiteOrigin=publicOrigin(next.websiteOrigin);next.serverOrigin=publicOrigin(next.serverOrigin);ensure(next.registry===null||typeof next.registry==='string','INVALID_REGISTRY');if(next.registry)publicOrigin(new URL(next.registry).origin);ensure(['configured','core'].includes(next.suiteSourceMode),'INVALID_SUITE_SOURCE_SETTINGS');const record={schema:1,revision:state.revision+1,settings:next};await domain.global.set(record);state=record;reviews.clear();return this.settings();});},
  async discovery(kind,input={},options={}){
   const inputs={domains:[],stage:[],featured:['domain'],detail:['hanaId'],fields:['hanaIds']};
   ensure(Object.hasOwn(inputs,kind),'DISCOVERY_READ_UNAVAILABLE',404);
   ensure(input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).every(key=>inputs[kind].includes(key)),'INVALID_QUERY');
   const revision=state.revision,source=discoveryClient();let value;
   if(kind==='domains')value=await source.domains(options);
   else if(kind==='stage')value=await source.stage(options);
   else if(kind==='detail')value=await source.detail(input.hanaId,options);
   else if(kind==='fields'){
    value=await source.listFields(input.hanaIds,options);
    ensure(value.items.length===input.hanaIds.length&&new Set(value.items.map(row=>row.hanaId)).size===value.items.length&&value.items.every(row=>input.hanaIds.includes(row.hanaId)),'DISCOVERY_RESPONSE_INVALID',502);
   }else{
    const [page,rows]=await Promise.all([source.featured(input.domain,options),bundles()]);
    value={...page,items:await withHostCompatibility(await projectAll(page.items,rows)),nativeBundles:rows};
   }
   ensure(revision===state.revision,'CATALOG_CHANGED',409);return value;
  },
  async list(query,options){const revision=state.revision;const [page,rows]=await Promise.all([client().list(query,options),bundles()]);ensure(revision===state.revision,'CATALOG_CHANGED',409);return{...page,items:await withHostCompatibility(await projectAll(page.items,rows)),nativeBundles:rows};},
  async search(input,options){
   const revision=state.revision,[page,rows]=await Promise.all([client().search(input,options),bundles()]);
   ensure(revision===state.revision,'CATALOG_CHANGED',409);
   return {...page,items:await withHostCompatibility(await projectAll(page.items,rows)),nativeBundles:rows};
  },
  async detail(id,options){
   const revision=state.revision,[item,rows]=await Promise.all([client().detail(id,options),bundles()]);
   const [value]=await withHostCompatibility(await projectAll([item],rows),{onlyDeclared:true}),target=catalogInstallProjection(value).targets[0],bundle=target&&!['name-conflict','source-unknown'].includes(value.nativeInstallation.status)?rows?.find(row=>row.name===installName(target)):undefined;
   // A pinned Git target has no catalog npm version. Read its immutable manifest only for
   // an installed Git copy's detail; the official SDK owns repository-origin eligibility.
   if(target?.source==='github'&&bundle?.installed&&bundle.update==='git'){
    const facts=await manifestFor(target);ensure(facts.manifest.name===target.packageName&&semver.valid(facts.manifest.version)&&facts.manifest.dsh?.bundle?.patch,'PACKAGE_IDENTITY_CHANGED',409);
    value.nativeInstallation=nativeInstallation(target.packageName,facts.manifest.version,rows);
    const compatibility=await policy.compatibility(facts.manifest);
    const update=compatibility.compatible||compatibility.exempted?await policy.gitUpdate(bundle,facts.install.spec,facts.manifest.version):null;
    if(update)value.nativeUpdate={action:'update',target:update};
   }
   ensure(revision===state.revision,'CATALOG_CHANGED',409);return value;
  },
  async claimStatus(id,{signal}={}){
   ensure(typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(id),'INVALID_INPUT');
   const revision=state.revision;
   const url=new URL('/v1/claim/hanas/'+encodeURIComponent(id)+'/status',publicOrigin(settings().serverOrigin));
   const status=await readJson(transport,url.href,{method:'GET',signal},{timeoutMs:config.readTimeoutMs??8000,maxBytes:config.maxResponseBytes??2097152});
   ensure(revision===state.revision,'CATALOG_CHANGED',409);
   return {claimable:status?.state==='unclaimed'&&status.claimedByPrincipalId===null};
  },
  prepare(input){return reported(()=>subjectOf(input?.itemId),async()=>{
   const revision=state.revision,resolved=await resolveTarget(input),{item,target,suite}=resolved;
   const native=await nativePlan(resolved,suite),facts=await manifestFor(target,native.metadataPlan);
   ensure(facts.manifest.name===installName(target)&&semver.valid(facts.manifest.version),'PACKAGE_IDENTITY_CHANGED',409);
   if(target.source==='npm')ensure(facts.manifest.version===target.version,'PACKAGE_IDENTITY_CHANGED',409);
   ensure(facts.manifest.dsh?.bundle?.patch,'DSH_BUNDLE_REQUIRED',409);
   const compatibility=await policy.compatibility(facts.manifest);ensureHost(compatibility);
   const applicationTarget=isApplicationTarget(item,facts.manifest,native.action);
   const provider=applicationTarget?applicationInstaller():undefined;
   const action=provider?'installApplication':native.action;
   ensure(revision===state.revision,'CATALOG_CHANGED',409);
   const install={...facts.install,title:item.displayName,version:facts.manifest.version};
   const value={reviewId:randomUUID(),item,target,install,compatibility,action,...(suite?{suite}:{})};
   reviews.set(value.reviewId,{...value,revision,input:structuredClone(input),nativeAction:native.action,applicationTarget,provider});
   return value;
  });},
  async confirm({reviewId,install:mode,approvedBuilds}){
   const review=reviews.get(reviewId);
   return reported(()=>subjectOf(review?.input.itemId,review?.suite),async()=>{
   ensure(review,'CONFIRMATION_STALE',409);
   reviews.delete(reviewId);ensure(review.revision===state.revision,'CATALOG_CHANGED',409);
   // Only the names this review reported can be allowed, and only for the install that reported them.
   ensure(JSON.stringify(approvedBuilds)===JSON.stringify(review.builds)&&(!review.builds||mode==='host'),'BUILD_APPROVAL_CHANGED',409);
   const current=await resolveTarget(review.input);
   ensure(sameInstallTarget(current.target,review.target),'CATALOG_CHANGED',409);
   if(review.suite){
    const binding=plan=>({declarationId:plan.declarationId,sourceBinding:plan.sourceBinding,selectedUpgrade:plan.selectedUpgrade,physicalBaseline:plan.physicalBaseline});
    ensure(JSON.stringify(binding(current.suite))===JSON.stringify(binding(review.suite)),'SUITE_PLAN_CHANGED',409);
   }
   const native=await nativePlan(current,review.suite,review.nativeAction);
   const fresh=await manifestFor(review.target,native.metadataPlan);
   ensure((fresh.install.registry??null)===(review.install.registry??null),'CATALOG_CHANGED',409);
   ensure(fresh.manifest.name===installName(review.target)&&fresh.manifest.version===review.install.version&&
    fresh.manifest.dsh?.bundle?.patch,'PACKAGE_IDENTITY_CHANGED',409);
   const compatibility=await policy.compatibility(fresh.manifest);
   ensureHost(compatibility);
   const applicationTarget=isApplicationTarget(current.item,fresh.manifest,native.action);
   ensure(applicationTarget===review.applicationTarget,'CATALOG_CHANGED',409);
   ensure(review.revision===state.revision,'CATALOG_CHANGED',409);
   if(applicationTarget)ensure(applicationInstaller()===review.provider,'APPHOST_INSTALL_CHANGED',409);
   if(review.action==='installApplication'){
    const application=await installApplication(review.provider,review.target,review.install);
    return{action:review.action,application};
   }
   if(mode==='host'&&review.action==='install'){
    // Not in the writer queue: DSH serializes installs itself, and may reload Market before it answers this one, while
    // close() waits for the queue.
    const outcome=await installOnHost(manager(),review,approvedBuilds);
    if(outcome.action!=='approveBuilds')return outcome;
    const next=randomUUID();reviews.set(next,{...review,reviewId:next,builds:outcome.builds});
    return {...outcome,reviewId:next};
   }
   if(review.action==='install'){
    handedOver.set(reviewId,subjectOf(review.input.itemId,review.suite));
    if(handedOver.size>50)handedOver.delete(handedOver.keys().next().value);
   }
   return{install:review.install,target:review.target,item:review.item,compatibility,action:review.action,...(review.suite?{suite:review.suite}:{})};
  });},
  installFailed({reviewId,errorCode,stage}){
   const subject=handedOver.get(reviewId);handedOver.delete(reviewId);
   if(subject)reportFailure({...subject,errorCode,...(stage==='load'?{stage}:{})});
   return{noted:subject!==undefined};
  },
  cancel({reviewId}){reviews.delete(reviewId);return{cancelled:true};},
  /** Usage for the cards on screen: Custody's public batch read (website popularity-data.ts, ≤200 ids); only plugins
   * used in the last 30 days are returned, with their daily uses for the card trend. */
  async popularity(hanaIds,{signal}={}){
   ensure(Array.isArray(hanaIds)&&hanaIds.length>0&&hanaIds.length<=200&&new Set(hanaIds).size===hanaIds.length&&hanaIds.every(id=>/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)),'INVALID_INPUT');
   const url=new URL('/v1/custody/hanas/popularity?'+new URLSearchParams({hanaIds:hanaIds.join(',')}),publicOrigin(settings().serverOrigin));
   const value=await readJson(transport,url.href,{method:'GET',signal},{timeoutMs:config.readTimeoutMs??8000,maxBytes:config.maxResponseBytes??2097152});
   const count=v=>Number.isSafeInteger(v)&&v>=0,day=d=>d&&typeof d.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d.date)&&count(d.count);
   ensure(value&&Array.isArray(value.items)&&value.items.every(row=>hanaIds.includes(row?.hanaId)&&['available','no-data'].includes(row.status)&&count(row.uses30d)&&Array.isArray(row.dailyUses)&&row.dailyUses.length<=31&&row.dailyUses.every(day)),'POPULARITY_RESPONSE_INVALID',502);
   return {items:value.items.filter(row=>row.status==='available'&&row.uses30d>0).map(row=>({hanaId:row.hanaId,uses30d:row.uses30d,dailyUses:row.dailyUses.map(d=>({date:d.date,count:d.count}))}))};
  },
  async marketSummary({signal}={}){
   const {serverOrigin,websiteOrigin}=settings();
   const [usage,stages]=await Promise.allSettled([
    readMarketJson(websiteOrigin,'/api/v2/usage-overview',signal),
    marketTarget(signal).then(target=>target?readMarketJson(serverOrigin,'/v1/registry/market/launch-catalog?'+new URLSearchParams({deploymentId:target.deploymentId,q:'',phase:'all',claim:'all',page:'1',limit:'24'}),signal):null),
   ]);
   const u=usage.status==='fulfilled'?usage.value:null,c=stages.status==='fulfilled'?stages.value?.counts:null;
   return {uses7d:['available','no-data'].includes(u?.status)&&validCount(u.uses7d)?u.uses7d:null,
    users30d:['available','no-data'].includes(u?.status)&&validCount(u.users30d)?u.users30d:null,
    bond:validCount(c?.bond)?c.bond:null,migrated:validCount(c?.migrated)?c.migrated:null,
    capped:stages.status==='fulfilled'&&stages.value?.window?.countsCapped===true};
  },
  async marketRows(hanaIds,{signal}={}){
   ensure(Array.isArray(hanaIds)&&hanaIds.length>0&&hanaIds.length<=200&&new Set(hanaIds).size===hanaIds.length&&hanaIds.every(id=>/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)),'INVALID_INPUT');
   const target=await marketTarget(signal);if(!target)return {items:[]};
   const items=[];
   for(let offset=0;offset<hanaIds.length;offset+=24){
    const ids=hanaIds.slice(offset,offset+24);
    const value=await readMarketJson(settings().serverOrigin,'/v1/registry/market/rows/batch',signal,{deploymentId:target.deploymentId,hanaIds:ids});
    ensure(value?.schema==='hanamesh-registry-market-rows-v1'&&Array.isArray(value.items)&&value.items.length===ids.length,'MARKET_RESPONSE_INVALID',502);
    for(const [index,row] of value.items.entries()){
     const hanaId=row?.profile?.hanaId;
     ensure(ids[index]===hanaId,'MARKET_RESPONSE_INVALID',502);
     const badge=tokenBadge(row.market);
     if(badge)items.push({hanaId,...badge});
    }
   }
   return {items};
  },
  async marketHistory(hanaIds,{signal}={}){
   ensure(Array.isArray(hanaIds)&&hanaIds.length>0&&hanaIds.length<=200&&new Set(hanaIds).size===hanaIds.length&&hanaIds.every(id=>/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)),'INVALID_INPUT');
   const target=await marketTarget(signal);if(!target)return {items:[]};
   const uint=v=>typeof v==='string'&&/^(0|[1-9][0-9]*)$/.test(v),fraction=v=>v&&uint(v.numerator)&&uint(v.denominator)&&v.denominator!=='0';
   const items=[];
   for(let offset=0;offset<hanaIds.length;offset+=24){
    const ids=hanaIds.slice(offset,offset+24);
    const value=await readJson(transport,new URL('/v1/registry/market/history/batch',publicOrigin(settings().serverOrigin)).href,{method:'POST',signal,headers:{'content-type':'application/json'},body:JSON.stringify({deploymentId:target.deploymentId,hanaIds:ids,limit:30})},{timeoutMs:config.readTimeoutMs??8000,maxBytes:config.maxResponseBytes??2097152});
    ensure(value&&Array.isArray(value.items)&&value.items.length===ids.length&&value.items.every((row,i)=>row?.hanaId===ids[i]&&Array.isArray(row.records)),'MARKET_RESPONSE_INVALID',502);
    for(const row of value.items){
     if(row.status!=='available'||!fraction(row.marketCap?.quoteValue)||typeof row.quote?.symbol!=='string'||!Number.isInteger(row.quote.decimals))continue;
     items.push({hanaId:row.hanaId,symbol:row.quote.symbol,decimals:row.quote.decimals,marketCap:row.marketCap.quoteValue,
      daily:row.records.filter(day=>uint(day.bucketStart)).map(day=>({date:new Date(Number(day.bucketStart)*1000).toISOString().slice(0,10),value:day.status==='available'&&fraction(day.marketCap?.quoteValue)?day.marketCap.quoteValue:null}))});
    }
   }
   return {items};
  },
  async suiteStatus(){return suiteAdapter().readFacts();},
  suiteSource(){return readSuiteSourceState(suiteSource());},
  async close(){lifetime.abort();reviews.clear();await writer.drained();},
 };
}
