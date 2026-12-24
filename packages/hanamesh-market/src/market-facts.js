/** The package is in the profile, but DSH did not switch it on or could not start it. */
export const NOT_ENABLED='DSH_BUNDLE_NOT_ENABLED';
/** Another plugin with the same package name is installed; DSH holds one per name. */
export const NAME_CONFLICT='DSH_NAME_CONFLICT';
/** The installed plugin is this card's own, from the address its repository had before a rename. */
export const REPOSITORY_RENAMED='DSH_REPOSITORY_RENAMED';
/** A plugin with this name is installed and nothing says which repository it came from. */
export const SOURCE_UNKNOWN='DSH_SOURCE_UNKNOWN';
export const failureCode=result=>result?.changed===true&&result.stage==='enable'&&result.application==='failed'&&!result.packageResult?.kind?NOT_ENABLED:result?.error?.code;
const releaseParts=value=>{const [main,...pre]=value.split('+')[0].split('-');return {main:main.split('.').map(Number),pre:pre.join('-').split('.').filter(Boolean)};};
function releaseBelow(a,b){
 const x=releaseParts(a),y=releaseParts(b);
 for(let i=0;i<3;i++){const d=(x.main[i]??0)-(y.main[i]??0);if(d)return d<0;}
 if(!x.pre.length||!y.pre.length)return x.pre.length>0&&!y.pre.length;
 for(let i=0;i<Math.max(x.pre.length,y.pre.length);i++){
  const p=x.pre[i],q=y.pre[i];if(p===undefined)return true;if(q===undefined)return false;if(p===q)continue;
  const m=/^\d+$/.test(p),n=/^\d+$/.test(q);return m&&n?Number(p)<Number(q):m!==n?m:p<q;
 }
 return false;
}
/** The Indexer joins a plugin's separate requirements with "∩": all of them must hold. */
const requirements=range=>typeof range==='string'?range.split('∩').map(part=>part.trim()).filter(Boolean):[];
/** The versions one alternative names as a lower bound, with their operators. */
const lowerBounds=part=>[...part.replace(/\s+-\s+.*$/,'').matchAll(/(<=|>=|<|>|\^|~|=)?\s*v?(\d+(?:\.\d+){0,2}(?:-[0-9A-Za-z.-]+)?)(?:\+[0-9A-Za-z.-]+)?/g)].filter(match=>!match[1]?.startsWith('<')).map(match=>({operator:match[1],version:match[2]}));
/** True only when the running DSH is below the lowest version of every alternative of some requirement, so updating DSH is the fix.
 * Usage applies the same rule to plugins that did not load (hostTooOld in its core/plugin-errors). */
export function hostTooOld(running,range){
 if(typeof running!=='string'||!/^\d+\.\d+/.test(running))return false;
 return requirements(range).some(one=>one.length<=500&&one.split('||').every(part=>lowerBounds(part).some(low=>releaseBelow(running,low.version))));
}
/** The lowest DSH version that can meet every requirement, to tell the person what to update to at least; null when the
 * range does not name one. A requirement without a lower bound asks for no update. */
export function lowestVersion(range){
 const lows=[];
 for(const one of requirements(range)){
  const alternatives=one.split('||').map(lowerBounds);
  if(alternatives.some(bounds=>!bounds.length))continue;
  if(alternatives.flat().some(low=>low.operator==='>'))return null;
  lows.push(alternatives.map(bounds=>bounds.map(low=>low.version).reduce((a,b)=>releaseBelow(a,b)?b:a)).reduce((a,b)=>releaseBelow(b,a)?b:a));
 }
 return lows.length?lows.reduce((a,b)=>releaseBelow(a,b)?b:a):null;
}
/** Which DSH the plugin needs and which one runs, from DSH's own verdict. */
export function hostRequirement(verdict){
 const running=verdict?.runtimeVersion,ranges=Object.values(verdict?.requirements??{}).filter(range=>typeof range==='string'&&/^[\w.+*^~<>=| -]{1,200}$/.test(range));
 if(typeof running!=='string'||!/^\d[\w.+-]{0,63}$/.test(running)||!ranges.length)return null;
 const required=[...new Set(ranges)].join(' ∩ ');
 return {required,running,tooOld:hostTooOld(running,required)};
}
/** Answers to what the person did or to a page that is out of date; nothing is broken. */
const NOT_A_FAILURE=new Set(['CONFIRMATION_STALE','CATALOG_CHANGED','BUILD_APPROVAL_CHANGED','BUILD_APPROVAL_WAITING','SUITE_PLAN_CHANGED','NATIVE_INSTALLATION_CHANGED','APPHOST_INSTALL_CHANGED','INVALID_INPUT','INVALID_VERSION','INVALID_SETTINGS']);
/** One failure as one cause the page can word and one listed code Usage can report. `errorCode` null = not a plugin error. */
export function failureCause(error){
 const {code,kind,status,name,host}=error??{};
 if(code==='INVALID_ORIGIN'||code==='INVALID_REGISTRY')return {cause:'address',errorCode:null};
 if(code==='INVALID_QUERY')return {cause:'query',errorCode:null};
 if(NOT_A_FAILURE.has(code)||kind==='cancelled'||name==='AbortError')return {cause:'changed',errorCode:null};
 if(host||code==='DSH_INCOMPATIBLE'||code==='incompatible-version')return host?.tooOld?{cause:'hostOld',errorCode:'HOST_TOO_OLD'}:{cause:host?'hostOther':'unknown',errorCode:'UNKNOWN'};
 if([NAME_CONFLICT,REPOSITORY_RENAMED,SOURCE_UNKNOWN].includes(code))return {cause:'name',errorCode:'NAME_CONFLICT'};
 if(code==='PACKAGE_IDENTITY_CHANGED')return {cause:'source',errorCode:'SOURCE_MISMATCH'};
 if(['NOT_INSTALLABLE','DSH_BUNDLE_REQUIRED','NOT_FOUND'].includes(code)||status===404)return {cause:'unlisted',errorCode:'UNKNOWN'};
 if(kind==='permission')return {cause:'permission',errorCode:'PERMISSION'};
 if(kind==='network'||kind==='timeout'||code==='UPSTREAM_UNAVAILABLE'||[502,503,504].includes(status)&&!/^(?:DSH|APPHOST)_/.test(code??'')||name==='TimeoutError'||name==='TypeError'&&/fetch/i.test(error.message??''))return {cause:'network',errorCode:'NETWORK'};
 return {cause:'unknown',errorCode:'UNKNOWN'};
}
export function installFailure(value,isKnownKind) {
 const kind=value?.packageResult?.kind??value?.kind;
 const code=failureCode(value)??value?.code;
 const host=value?.host??hostRequirement(value?.error?.incompatible?.[0]);
 return {kind:isKnownKind(kind)?kind:'unknown',code:typeof code==='string'&&/^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/.test(code)?code:null,...(host?{host}:{})};
}
/** The packages whose scripts stopped this run. DSH's pendingBuilds also keeps undecided names of earlier cancelled
 * installs, so only names this run's own output reports are asked about; with none, the install simply failed. A name
 * with control or text-direction characters could read as another one, so it is never offered. */
export function blockedBuilds(result) {
 const pending=result?.pendingBuilds,kind=result?.packageResult?.kind;
 if(!Array.isArray(pending)||kind!==undefined&&kind!=='build-blocked')return [];
 const output=[result.packageResult?.output,result.error?.diagnostic].filter(part=>typeof part==='string').join('\n'),words=new Set(output.split(/[\s,]+/).map(word=>word.replace(/:$/,'')));
 return pending.filter(name=>!/\p{C}/u.test(name)&&(words.has(name)||name.includes(' ')&&output.includes(name)));
}
/** After an approved install: DSH must list the bundle as installed and switched on, whatever the install answered. */
export const bundleEnabled=(rows,name)=>Array.isArray(rows)&&rows.some(row=>row.name===name&&row.installed===true&&row.enabled===true&&!row.error);
export function settledNativeInstall(reply,isKnownKind) {
 const result=reply?.ok===true?reply.value:reply;
 if(result?.changed===true&&['install','enable'].includes(result.stage)&&['applied','restart-required'].includes(result.application)&&!result.error)
  return {state:'installed',restartRequired:result.application==='restart-required'};
 return {state:'failed',...installFailure(result,isKnownKind)};
}
const uint=value=>typeof value==='string'&&/^\d{1,80}$/.test(value);
export function tokenBadge(market) {
 if(market?.status!=='available'||!['bond','migrated','inactive'].includes(market.phase))return null;
 const symbol=market.metadata?.token?.symbol??market.issuance?.tokenMetadata?.symbol;
 if(typeof symbol!=='string'||!symbol.trim()||symbol.length>32)return null;
 let percent=null;
 if(market.phase==='bond'&&uint(market.sold)&&uint(market.sales)){
  const sold=BigInt(market.sold),total=BigInt(market.sales);
  if(total>0n&&sold<=total)percent=Number(sold*100n/total);
 }
 return {symbol,phase:market.phase,percent};
}
