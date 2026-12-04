/** Authenticated same-origin read adapter. Remote data destinations are configured by the plugin, never the browser. */
import {randomUUID} from 'node:crypto';
import {MarketError,ensure} from './catalog.js';
const DISCOVERY_READS={'/hanamesh/market/discovery/domains':['domains','GET'],'/hanamesh/market/discovery/featured':['featured','GET'],'/hanamesh/market/discovery/detail':['detail','GET'],'/hanamesh/market/discovery/stage-config':['stage','GET'],'/hanamesh/market/discovery/list-fields':['fields','POST']};
export const ROUTES=[...Object.keys(DISCOVERY_READS),'/hanamesh/market/catalog','/hanamesh/market/item','/hanamesh/market/claim-status','/hanamesh/market/search','/hanamesh/market/prepare','/hanamesh/market/confirm','/hanamesh/market/cancel','/hanamesh/market/settings','/hanamesh/market/popularity','/hanamesh/market/market-history','/hanamesh/market/market-summary','/hanamesh/market/market-rows','/hanamesh/market/suite'];
export function send(res,status,value){res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});res.end(JSON.stringify(value));}
async function body(req,maxBytes){ensure(req.headers['content-type']?.split(';')[0]==='application/json','CONTENT_TYPE_REQUIRED',415);let total=0;const chunks=[];for await(const chunk of req){total+=chunk.length;ensure(total<=maxBytes,'BODY_TOO_LARGE',413);chunks.push(chunk);}try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new MarketError('INVALID_JSON');}}
export function createMarketHandler({service,connection,maxBodyBytes=65536}){
 return async(req,res)=>{const traceId=randomUUID(),controller=new AbortController(),abort=()=>{if(!res.writableEnded)controller.abort();};req.once('aborted',abort);res.once('close',abort);
 try{
  ensure(req.url?.startsWith('/')&&!req.url.startsWith('//')&&!req.url.includes('\\'),'BAD_TARGET');
  ensure(typeof connection?.requestRejection==='function'&&connection.requestRejection(req)===undefined,'UNAUTHENTICATED',403);
  ensure(req.headers['sec-fetch-dest']!=='iframe','FRAME_CONTROL_DENIED',403);
  const url=new URL(req.url,'http://127.0.0.1'),path=url.pathname;ensure(ROUTES.includes(path),'NOT_FOUND',404);
  ensure(req.method==='GET'||req.method==='POST','METHOD_NOT_ALLOWED',405);const read=req.method==='GET';
  if(!read)ensure(req.headers['x-hanamesh-client']==='market-v1'&&!url.search,'CSRF_DENIED',403);
  ensure(new Set(url.searchParams.keys()).size===[...url.searchParams.keys()].length,'DUPLICATE_QUERY');
  const input=read?Object.fromEntries(url.searchParams):await body(req,maxBodyBytes);let result;
  if(Object.hasOwn(DISCOVERY_READS,path)){const [kind,method]=DISCOVERY_READS[path];ensure(req.method===method,'METHOD_NOT_ALLOWED',405);result=await service.discovery(kind,input,{signal:controller.signal});}
  else if(read&&path.endsWith('/catalog')){const flags=['official','installable'];ensure(flags.every(key=>input[key]===undefined||input[key]==='true'||input[key]==='false'),'INVALID_QUERY');const query={...input,...(input.page!==undefined?{page:Number(input.page)}:{}),...Object.fromEntries(flags.filter(key=>input[key]!==undefined).map(key=>[key,input[key]==='true']))};result=await service.list(query,{signal:controller.signal});}
  else if(read&&path.endsWith('/item')){ensure(Object.keys(input).length===1&&typeof input.itemId==='string','INVALID_INPUT');result=await service.detail(input.itemId,{signal:controller.signal});}
  else if(read&&path.endsWith('/claim-status')){ensure(Object.keys(input).length===1&&typeof input.itemId==='string','INVALID_INPUT');result=await service.claimStatus(input.itemId,{signal:controller.signal});}
  else if(!read&&path.endsWith('/search'))result=await service.search(input,{signal:controller.signal});
  else if(!read&&path==='/hanamesh/market/prepare')result=await service.prepare(input);
  else if(!read&&path.endsWith('/confirm')){ensure(input&&typeof input==='object'&&typeof input.reviewId==='string'&&Object.keys(input).every(key=>key==='reviewId'||key==='install'&&input.install==='host'),'INVALID_INPUT');result=await service.confirm({reviewId:input.reviewId,...(input.install?{install:'host'}:{})});}
  else if(!read&&path.endsWith('/cancel')){ensure(Object.keys(input).length===1&&typeof input.reviewId==='string','INVALID_INPUT');result=service.cancel(input);}
  else if(path.endsWith('/settings')){if(read){ensure(!url.search,'INVALID_INPUT');result={settings:service.settings()};}else{result={settings:await service.saveSettings(input)};}}
  else if(read&&path.endsWith('/market-summary')){ensure(!url.search,'INVALID_INPUT');result=await service.marketSummary({signal:controller.signal});}
  else if(read&&path.endsWith('/market-rows')){ensure(Object.keys(input).length===1&&typeof input.hanaIds==='string','INVALID_INPUT');result=await service.marketRows(input.hanaIds.split(','),{signal:controller.signal});}
  else if(read&&path.endsWith('/market-history')){ensure(Object.keys(input).length===1&&typeof input.hanaIds==='string','INVALID_INPUT');result=await service.marketHistory(input.hanaIds.split(','),{signal:controller.signal});}
  else if(read&&path.endsWith('/popularity')){ensure(Object.keys(input).length===1&&typeof input.hanaIds==='string','INVALID_INPUT');result=await service.popularity(input.hanaIds.split(','),{signal:controller.signal});}
  else if(read&&path.endsWith('/suite')){ensure(!url.search,'INVALID_INPUT');result=await service.suiteStatus();}
  else throw new MarketError('METHOD_NOT_ALLOWED',405);
  if(!controller.signal.aborted)send(res,200,{...result,traceId});
 }catch(error){if(!controller.signal.aborted){const trusted=error instanceof MarketError||typeof error.code==='string'&&Number.isInteger(error.status);send(res,trusted?error.status:500,{error:{code:trusted?error.code:'MARKET_READ_FAILED',...(error instanceof MarketError&&typeof error.kind==='string'&&/^[a-z][a-z-]{0,63}$/u.test(error.kind)?{kind:error.kind}:{}),...(error instanceof MarketError&&error.recovery?{recovery:error.recovery}:{})},traceId});}}
 finally{req.off('aborted',abort);res.off('close',abort);}
 };
}
