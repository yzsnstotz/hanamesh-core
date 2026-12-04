const kinds=new Set(['pnpm-missing','timeout','not-found','no-matching-version','network','disk-full','permission','build-blocked','integrity','unknown']);
export function installFailure(value) {
 const kind=value?.packageResult?.kind??value?.kind;
 const code=value?.error?.code??value?.code;
 return {kind:code==='DSH_BUILD_APPROVAL_REQUIRED'?'build-blocked':kinds.has(kind)?kind:'unknown',code:typeof code==='string'&&/^[A-Z][A-Z0-9_-]{0,79}$/.test(code)?code:null};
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
