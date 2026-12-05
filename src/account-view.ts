import {CoreError} from './errors.js';

export const ACCOUNT_LEDGER_LIMIT=50;
const readers = {
  account:'/v1/identity/me',
  methods:'/v1/identity/me/login-methods',
  wallets:'/v1/identity/me/wallets',
  devices:'/v1/identity/me/devices',
  agents:'/v1/identity/me/agents',
  recent:`/v1/custody/me/ledger?direction=desc&limit=${ACCOUNT_LEDGER_LIMIT}`,
  ledger:`/v1/custody/me/ledger?limit=${ACCOUNT_LEDGER_LIMIT}`,
  pending:'/v1/custody/me/pending-events?limit=50',
  airdrops:'/v1/custody/me/points-airdrops',
  operations:'/v1/custody/me/pending-operations',
  registration:'/v1/custody/releases/pending-registration/me',
  boost:'/v1/custody/boost/me',
  balance:'/v1/custody/me/balance',
  intents:'/v1/custody/me/intents?limit=50',
  claims:'/v1/host/release-claims?limit=20',
  authors:'/v1/claim/me/claims?limit=50',
  rewards:'/v1/custody/me/issuer-rewards?limit=20',
  saved:'/v1/registry/me/saved?limit=50',
  following:'/v1/registry/me/following?limit=50',
} as const;
const cursorKeys = new Map([['recent','after'],['ledger','after'],['pluginLedger','after'],['pending','after'],['airdrops','cursor'],['operations','cursor'],['claims','cursor'],['authors','after'],['intents','after'],['rewards','cursor'],['saved','cursor'],['following','cursor']]);
const bad=(): never=>{throw new CoreError('CORE_INPUT_INVALID',400);};
export const safeSegment=(value:unknown): value is string=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,120}$/.test(value);

export const personalId=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
export const accountCursor=(value:unknown):value is string=>typeof value==='string'&&value.length>0&&new TextEncoder().encode(value).length<=2048&&!/[\r\n\x00]/.test(value);

export function accountRead(section:string,cursor:string|null,hanaId:string|null=null): string {
  if(section==='authorState'){
    if(!personalId(cursor))return bad();
    return '/v1/registry/hanas/'+encodeURIComponent(cursor)+'/author-state';
  }
  const path=section==='pluginLedger'&&safeSegment(hanaId)
    ?readers.ledger+'&'+new URLSearchParams({hanaId,direction:'desc'})
    :Object.hasOwn(readers,section)?readers[section as keyof typeof readers]:bad();
  if(cursor===null)return path;
  const key=cursorKeys.get(section);
  if(!key||!accountCursor(cursor))return bad();
  return path+(path.includes('?')?'&':'?')+new URLSearchParams({[key]:cursor});
}

export function accountWrite(input:unknown): {path:string;body:string;expectedOrigin?:string;relation?:{key:'hanaId'|'authorPrincipalId';flag:'saved'|'following';id:string;enabled:boolean}} {
  if(!input||typeof input!=='object'||Array.isArray(input)||!('action' in input)||!('id' in input)||!safeSegment(input.id))return bad();
  if(input.action==='setSaved'||input.action==='setFollowing'){
    const value=input as {enabled?:unknown;serverOrigin?:unknown};
    if(!personalId(input.id)||typeof value.enabled!=='boolean'||Object.keys(input).some(key=>!['action','id','enabled','serverOrigin'].includes(key))||
      (Object.hasOwn(input,'serverOrigin')&&(typeof value.serverOrigin!=='string'||value.serverOrigin.length>512)))return bad();
    const key=input.action==='setSaved'?'hanaId':'authorPrincipalId',flag=input.action==='setSaved'?'saved':'following';
    const path='/v1/registry/me/'+flag;
    return {path,body:JSON.stringify({[key]:input.id,[flag]:value.enabled}),relation:{key,flag,id:input.id,enabled:value.enabled},
      ...(typeof value.serverOrigin==='string'?{expectedOrigin:value.serverOrigin}:{})};
  }
  if(Object.keys(input).length!==2)return bad();
  if(input.action==='claimBoost')return {path:'/v1/custody/boost/promotions/'+encodeURIComponent(input.id)+'/claim',body:'{}'};
  if(input.action==='revokeAgent')return {path:'/v1/identity/me/agents/revoke',body:JSON.stringify({agentId:input.id})};
  return bad();
}
