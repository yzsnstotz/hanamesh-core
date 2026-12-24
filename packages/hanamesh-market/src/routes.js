/** Same-origin read adapter on DSH Connection exact Fetch routes: DSH admits the caller (owner Peer only) before a route runs. Remote data destinations are configured by the plugin, never the browser. */
import {randomUUID} from 'node:crypto';
import {MarketError,ensure} from './catalog.js';
const DISCOVERY_READS={'/api/hanamesh/market/discovery/domains':['domains','GET'],'/api/hanamesh/market/discovery/featured':['featured','GET'],'/api/hanamesh/market/discovery/detail':['detail','GET'],'/api/hanamesh/market/discovery/stage-config':['stage','GET'],'/api/hanamesh/market/discovery/list-fields':['fields','POST']};
export const ROUTES=[...Object.keys(DISCOVERY_READS),'/api/hanamesh/market/catalog','/api/hanamesh/market/item','/api/hanamesh/market/claim-status','/api/hanamesh/market/search','/api/hanamesh/market/prepare','/api/hanamesh/market/confirm','/api/hanamesh/market/cancel','/api/hanamesh/market/install-failure','/api/hanamesh/market/settings','/api/hanamesh/market/popularity','/api/hanamesh/market/market-history','/api/hanamesh/market/market-summary','/api/hanamesh/market/market-rows','/api/hanamesh/market/suite'];
export function send(status,value){return new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});}
async function body(request,maxBytes){ensure(request.headers.get('content-type')?.split(';')[0]==='application/json','CONTENT_TYPE_REQUIRED',415);const bytes=new Uint8Array(await request.arrayBuffer());ensure(bytes.byteLength<=maxBytes,'BODY_TOO_LARGE',413);try{return JSON.parse(Buffer.from(bytes).toString('utf8'));}catch{throw new MarketError('INVALID_JSON');}}
const buildNames=value=>Array.isArray(value)&&value.length>0&&value.length<=200&&value.every(name=>typeof name==='string'&&name.length>0&&name.length<=2048);
export function createMarketHandler({service,maxBodyBytes=65536}){
 return async request=>{const traceId=randomUUID(),controller={signal:request.signal};
 try{
  ensure(request.headers.get('sec-fetch-dest')!=='iframe','FRAME_CONTROL_DENIED',403);
  const url=new URL(request.url),path=url.pathname;ensure(ROUTES.includes(path),'NOT_FOUND',404);
  ensure(request.method==='GET'||request.method==='POST','METHOD_NOT_ALLOWED',405);const read=request.method==='GET';
  if(!read)ensure(request.headers.get('x-hanamesh-client')==='market-v1'&&!url.search,'CSRF_DENIED',403);
  ensure(new Set(url.searchParams.keys()).size===[...url.searchParams.keys()].length,'DUPLICATE_QUERY');
  const input=read?Object.fromEntries(url.searchParams):await body(request,maxBodyBytes);let result;
  if(Object.hasOwn(DISCOVERY_READS,path)){const [kind,method]=DISCOVERY_READS[path];ensure(request.method===method,'METHOD_NOT_ALLOWED',405);result=await service.discovery(kind,input,{signal:controller.signal});}
  else if(read&&path.endsWith('/catalog')){const flags=['official','installable'];ensure(flags.every(key=>input[key]===undefined||input[key]==='true'||input[key]==='false'),'INVALID_QUERY');const query={...input,...(input.page!==undefined?{page:Number(input.page)}:{}),...Object.fromEntries(flags.filter(key=>input[key]!==undefined).map(key=>[key,input[key]==='true']))};result=await service.list(query,{signal:controller.signal});}
  else if(read&&path.endsWith('/item')){ensure(Object.keys(input).length===1&&typeof input.itemId==='string','INVALID_INPUT');result=await service.detail(input.itemId,{signal:controller.signal});}
  else if(read&&path.endsWith('/claim-status')){ensure(Object.keys(input).length===1&&typeof input.itemId==='string','INVALID_INPUT');result=await service.claimStatus(input.itemId,{signal:controller.signal});}
  else if(!read&&path.endsWith('/search'))result=await service.search(input,{signal:controller.signal});
  else if(!read&&path==='/api/hanamesh/market/prepare')result=await service.prepare(input);
  else if(!read&&path.endsWith('/confirm')){ensure(input&&typeof input==='object'&&typeof input.reviewId==='string'&&Object.keys(input).every(key=>key==='reviewId'||key==='install'&&input.install==='host'||key==='approvedBuilds'&&buildNames(input.approvedBuilds)),'INVALID_INPUT');result=await service.confirm({reviewId:input.reviewId,...(input.install?{install:'host'}:{}),...(input.approvedBuilds?{approvedBuilds:input.approvedBuilds}:{})});}
  else if(!read&&path.endsWith('/cancel')){ensure(Object.keys(input).length===1&&typeof input.reviewId==='string','INVALID_INPUT');result=service.cancel(input);}
  else if(!read&&path.endsWith('/install-failure')){ensure(input&&Object.keys(input).sort().join()==='errorCode,reviewId,stage'&&Object.values(input).every(value=>typeof value==='string'&&value.length<=64),'INVALID_INPUT');result=service.installFailed(input);}
  else if(path.endsWith('/settings')){if(read){ensure(!url.search,'INVALID_INPUT');result={settings:service.settings()};}else{result={settings:await service.saveSettings(input)};}}
  else if(read&&path.endsWith('/market-summary')){ensure(!url.search,'INVALID_INPUT');result=await service.marketSummary({signal:controller.signal});}
  else if(read&&path.endsWith('/market-rows')){ensure(Object.keys(input).length===1&&typeof input.hanaIds==='string','INVALID_INPUT');result=await service.marketRows(input.hanaIds.split(','),{signal:controller.signal});}
  else if(read&&path.endsWith('/market-history')){ensure(Object.keys(input).length===1&&typeof input.hanaIds==='string','INVALID_INPUT');result=await service.marketHistory(input.hanaIds.split(','),{signal:controller.signal});}
  else if(read&&path.endsWith('/popularity')){ensure(Object.keys(input).length===1&&typeof input.hanaIds==='string','INVALID_INPUT');result=await service.popularity(input.hanaIds.split(','),{signal:controller.signal});}
  else if(read&&path.endsWith('/suite')){ensure(!url.search,'INVALID_INPUT');result=await service.suiteStatus();}
  else throw new MarketError('METHOD_NOT_ALLOWED',405);
  return send(200,{...result,traceId});
 }catch(error){const trusted=error instanceof MarketError||typeof error.code==='string'&&Number.isInteger(error.status);return send(trusted?error.status:500,{error:{code:trusted?error.code:'MARKET_READ_FAILED',...(error instanceof MarketError&&typeof error.kind==='string'&&/^[a-z][a-z-]{0,63}$/u.test(error.kind)?{kind:error.kind}:{}),...(error instanceof MarketError&&error.recovery?{recovery:error.recovery}:{}),...(error instanceof MarketError&&error.host?{host:error.host}:{})},traceId});}
 };
}
