/** The package is in the profile, but DSH did not switch it on or could not start it. */
export const NOT_ENABLED='DSH_BUNDLE_NOT_ENABLED';
export const failureCode=result=>result?.changed===true&&result.stage==='enable'&&result.application==='failed'&&!result.packageResult?.kind?NOT_ENABLED:result?.error?.code;
export function installFailure(value,isKnownKind) {
 const kind=value?.packageResult?.kind??value?.kind;
 const code=failureCode(value)??value?.code;
 return {kind:isKnownKind(kind)?kind:'unknown',code:typeof code==='string'&&/^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/.test(code)?code:null};
}
/** The packages whose scripts stopped this run. DSH's pendingBuilds also keeps undecided names of earlier cancelled
 * installs, so only the names this run's own output reports are asked about. */
export function blockedBuilds(result) {
 const pending=result?.pendingBuilds,kind=result?.packageResult?.kind;
 if(!Array.isArray(pending)||kind!==undefined&&kind!=='build-blocked')return [];
 const output=String(result.packageResult?.output??''),words=new Set(output.split(/[\s,]+/).map(word=>word.replace(/:$/,'')));
 const named=pending.filter(name=>words.has(name)||name.includes(' ')&&output.includes(name));
 return named.length?named:[...pending];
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
