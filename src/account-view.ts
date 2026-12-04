import {CoreError} from './errors.js';

const readers = {
  account:'/v1/identity/me',
  methods:'/v1/identity/me/login-methods',
  wallets:'/v1/identity/me/wallets',
  devices:'/v1/identity/me/devices',
  agents:'/v1/identity/me/agents',
  recent:'/v1/custody/me/ledger?limit=6',
  ledger:'/v1/custody/me/ledger?limit=50',
  pending:'/v1/custody/me/pending-events?limit=50',
  airdrops:'/v1/custody/me/points-airdrops',
  operations:'/v1/custody/me/pending-operations',
  registration:'/v1/custody/releases/pending-registration/me',
  boost:'/v1/custody/boost/me',
  balance:'/v1/custody/me/balance',
  claims:'/v1/host/release-claims?limit=20',
  authors:'/v1/claim/me/claims',
  rewards:'/v1/custody/me/issuer-rewards?limit=20',
  saved:'/v1/registry/me/saved',
  following:'/v1/registry/me/following',
} as const;
const cursorKeys = new Map([['ledger','after'],['pending','after'],['airdrops','cursor'],['operations','cursor'],['claims','cursor'],['rewards','cursor'],['saved','cursor'],['following','cursor']]);
const bad=(): never=>{throw new CoreError('CORE_INPUT_INVALID',400);};
export const safeSegment=(value:unknown): value is string=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,120}$/.test(value);

export function accountRead(section:string,cursor:string|null): string {
  if(section==='pluginLedger'){
    if(!safeSegment(cursor))return bad();
    return '/v1/custody/me/ledger?'+new URLSearchParams({limit:'50',hanaId:cursor,direction:'desc'});
  }
  if(!Object.hasOwn(readers,section))return bad();
  const path=readers[section as keyof typeof readers];
  if(cursor===null)return path;
  const key=cursorKeys.get(section);
  if(!key||!cursor||new TextEncoder().encode(cursor).length>2048||/[\r\n\x00]/.test(cursor))return bad();
  return path+(path.includes('?')?'&':'?')+new URLSearchParams({[key]:cursor});
}

export function accountWrite(input:unknown): {path:string;body:string} {
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==2||!('action' in input)||!('id' in input)||!safeSegment(input.id))return bad();
  if(input.action==='claimBoost')return {path:'/v1/custody/boost/promotions/'+encodeURIComponent(input.id)+'/claim',body:'{}'};
  if(input.action==='revokeAgent')return {path:'/v1/identity/me/agents/revoke',body:JSON.stringify({agentId:input.id})};
  return bad();
}
