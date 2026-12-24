/** The package is in the profile, but DSH did not switch it on or could not start it. */
export const NOT_ENABLED='DSH_BUNDLE_NOT_ENABLED';
/** Another plugin with the same package name is installed; DSH holds one per name. */
export const NAME_CONFLICT='DSH_NAME_CONFLICT';
/** The installed plugin is this card's own, from the address its repository had before a rename. */
export const REPOSITORY_RENAMED='DSH_REPOSITORY_RENAMED';
export const failureCode=result=>result?.changed===true&&result.stage==='enable'&&result.application==='failed'&&!result.packageResult?.kind?NOT_ENABLED:result?.error?.code;
export function installFailure(value,isKnownKind) {
 const kind=value?.packageResult?.kind??value?.kind;
 const code=failureCode(value)??value?.code;
 return {kind:isKnownKind(kind)?kind:'unknown',code:typeof code==='string'&&/^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/.test(code)?code:null};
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
