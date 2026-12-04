export function installFailure(value,isKnownKind) {
 const kind=value?.packageResult?.kind??value?.kind;
 const code=value?.error?.code??value?.code;
 return {kind:isKnownKind(kind)?kind:'unknown',code:typeof code==='string'&&/^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/.test(code)?code:null};
}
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
