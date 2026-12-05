import {createElement as h,Fragment,useEffect,useRef,useState,type ReactNode} from 'react';

type Fields=Record<string,unknown>;
export const fields=(value:unknown):Fields=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Fields:{};
export const list=(value:unknown):Fields[]|null=>Array.isArray(value)?value.map(fields):null;
export const cell=(value:unknown):string=>typeof value==='string'&&value!==''?value:typeof value==='number'&&Number.isFinite(value)?value.toLocaleString():'—';
export const items=(value:unknown,key='items'):Fields[]|null=>list(fields(value)[key]);
export const L=(language:string,zh:string,en:string):string=>language.startsWith('zh')?zh:en;
export type ReadView=(section:string,signal:AbortSignal,cursor?:string,hanaId?:string)=>Promise<unknown>;
export type AccountAction=
  | {action:'revokeAgent'|'claimBoost';id:string}
  | {action:'setSaved'|'setFollowing';id:string;enabled:boolean};
export type WriteView=(action:AccountAction)=>Promise<unknown>;

export function useAccountRead(read:ReadView, sections:readonly string[], scope:string|null, revision=0):Record<string,unknown> {
  const [result,setResult]=useState<{scope:string;revision:number;data:Record<string,unknown>}|null>(null);
  useEffect(()=>{
    if(scope===null)return;
    const controller=new AbortController();
    void Promise.all(sections.map(async name=>[name,await read(name,controller.signal).catch(()=>null)] as const)).then(entries=>{
      if(!controller.signal.aborted)setResult({scope,revision,data:Object.fromEntries(entries)});
    });
    return ()=>controller.abort();
  },[read,sections,scope,revision]);
  return scope!==null&&result?.scope===scope&&result.revision===revision?result.data:{};
}

export function Table({columns,rows,language}:{columns:readonly string[];rows:readonly ReactNode[][]|null;language:string}):ReactNode {
  if(rows===null||rows.length===0)return h('p',{className:'hm-core-muted'},rows===null?'—':L(language,'暂无记录','No records'));
  return h('div',{className:'hm-view-table'},h('table',{className:'hm-core-table'},
    h('thead',null,h('tr',null,...columns.map(column=>h('th',{key:column,scope:'col'},column)))),
    h('tbody',null,...rows.map((row,index)=>h('tr',{key:index},...row.map((value,i)=>h('td',{key:i},value)))))));
}
export function Section({id,title,children}:{id:string;title:string;children?:ReactNode}):ReactNode {
  return h('section',{className:'hm-core-card',id:'hm-view-'+id,tabIndex:-1},h('h2',null,title),children);
}
export function WebsiteAction({label,reason,run,disabled}:{label:string;reason:string;run:()=>void;disabled?:boolean}):ReactNode {
  return h('div',{className:'hm-view-action'},h('button',{type:'button',onClick:run,disabled},label+' ↗'),h('small',{className:'hm-core-muted'},reason));
}
export function LocalAction({text,language,action,after}:{text:string;language:string;action:()=>Promise<unknown>;after:()=>void}):ReactNode {
  const [busy,setBusy]=useState(false),[status,setStatus]=useState(''),running=useRef(false);
  const perform=async()=>{
    if(running.current)return;
    running.current=true;setBusy(true);setStatus('');
    try{await action();setStatus(L(language,'已完成','Done'));after();}
    catch{setStatus(L(language,'操作未确认，请查看当前状态后重试。','The action was not confirmed. Check its current state before retrying.'));after();}
    finally{running.current=false;setBusy(false);}
  };
  return h(Fragment,null,h('button',{type:'button',disabled:busy,onClick:()=>void perform()},text),status?h('small',{role:'status'},status):null);
}
export const accountStyles=`
.hm-view-table{overflow:auto;max-width:100%}.hm-view-action{display:flex;flex-direction:column;align-items:flex-start;gap:4px;margin-top:10px}
.hm-view-action small{font-size:12px}.hm-core-page .hm-view-metrics{grid-template-columns:repeat(auto-fit,minmax(145px,1fr))}
.hm-view-metrics dd{font-weight:650;font-size:20px;margin:0}.hm-view-metrics dt{font-size:12px}
.hm-view-fold{border-top:1px solid var(--dsw-alias-border-l1);padding:8px 0;overflow-wrap:anywhere}
.hm-view-fold summary{cursor:pointer}.hm-view-setup{display:flex;flex-direction:column;gap:12px}.hm-view-account dt{font-weight:600}
`;

const accountSections=['account','methods','wallets','devices','agents'] as const;
function RelationList({kind,read,write,scope,revision,language}:{kind:'saved'|'following';read:ReadView;write:WriteView;scope:string|null;revision:number;language:string}):ReactNode {
  const [page,setPage]=useState<{rows:Fields[];next:string|null}|null>(null);
  const [pending,setPending]=useState(false),[error,setError]=useState(false);
  const active=useRef<AbortController|null>(null);
  const l=(zh:string,en:string)=>L(language,zh,en);
  const idKey=kind==='saved'?'hanaId':'authorPrincipalId';
  const readPage=(cursor:string|null)=>{
    if(!scope)return;
    active.current?.abort();
    const controller=new AbortController();active.current=controller;
    setPending(true);setError(false);
    void read(kind,controller.signal,cursor??undefined).then(value=>{
      if(controller.signal.aborted)return;
      const rows=items(value),next=fields(value).nextCursor;
      if(rows===null||(next!==null&&typeof next!=='string')||(next!==null&&next===cursor)){
        setError(true);return;
      }
      setPage(previous=>{
        const merged=new Map((cursor===null?[]:previous?.rows??[]).map(row=>[row[idKey],row]));
        for(const row of rows)merged.set(row[idKey],row);
        return {rows:[...merged.values()],next};
      });
    },()=>{if(!controller.signal.aborted)setError(true);})
      .finally(()=>{if(!controller.signal.aborted){active.current=null;setPending(false);}});
  };
  useEffect(()=>{setPage(null);if(scope!==null)readPage(null);else{setPending(false);setError(false);}return()=>active.current?.abort();},[scope,read,kind,revision]);
  const title=kind==='saved'?l('收藏','Saved'):l('关注','Following');
  return h(Fragment,null,h('h3',null,title),
    h(Table,{language,columns:[kind==='saved'?l('插件','Plugin'):l('作者','Author'),l('时间','Date'),l('操作','Action')],
      rows:page?.rows.map(row=>{
        const id=row[idKey];
        const when=typeof row.recordedAt==='string'?new Date(row.recordedAt).toLocaleString(language):'—';
        return [cell(row.displayName??id),when,typeof id==='string'?h(LocalAction,{
          language,text:kind==='saved'?l('取消收藏','Remove from saved'):l('取消关注','Unfollow'),
          action:async()=>{
            await write({action:kind==='saved'?'setSaved':'setFollowing',id,enabled:false});
            active.current?.abort();
            setPage(previous=>previous?{...previous,rows:previous.rows.filter(row=>row[idKey]!==id)}:null);
          },after:()=>readPage(null),
        }):null];
      })??null}),
    error?h('p',{role:'status'},l('暂时无法读取','Could not load right now')):null,
    page?.next!=null?h('button',{type:'button',disabled:pending,onClick:()=>readPage(page.next)},l('加载更多','Load more')):null);
}

interface AccountPanelProps {
  read:ReadView;write:WriteView;scope:string|null;revision:number;language:string;
  deviceId:string|null;localDevice:ReactNode;accountIntro:ReactNode;
  visit:(path:string)=>void;ready:boolean;withdraw:()=>void;canWithdraw:boolean;
}
export function AccountPanel({read,write,scope,revision,language,deviceId,localDevice,accountIntro,visit,ready,withdraw,canWithdraw}:AccountPanelProps):ReactNode {
  const l=(zh:string,en:string)=>L(language,zh,en);
  const [localRevision,setLocalRevision]=useState(0),[confirm,setConfirm]=useState<string|null>(null);
  const data=useAccountRead(read,accountSections,scope,revision+localRevision);
  const account=fields(fields(data.account).account),methods=fields(data.methods),wallets=fields(data.wallets);
  const displayTime=(iso:unknown)=>typeof iso==='string'&&Number.isFinite(Date.parse(iso))?new Date(iso).toLocaleString(language):'—';
  const website=(label:string,reason:string,path:string)=>h(WebsiteAction,{label,reason,disabled:!ready,run:()=>visit(path)});
  const otherDevices=items(data.devices,'devices')?.filter(row=>row.deviceId!==deviceId)??null;
  const providers=Array.isArray(methods.methods)?methods.methods.filter((method):method is string=>typeof method==='string'):[];
  const label=(method:string)=>({github:'GitHub',google:'Google',telegram:'Telegram','wallet-eoa':l('钱包','Wallet'),passkey:l('通行密钥','Passkey')}[method]??method);
  return h(Fragment,null,
    h(Section,{id:'account',title:l('账号','Account')},h(Fragment,null,accountIntro,
      scope?h(Fragment,null,
        h('dl',{className:'hm-core-facts hm-view-account'},h('dt',null,l('显示名','Display name')),h('dd',null,cell(account.displayName)),
          h('dt',null,l('账号 ID','Account ID')),h('dd',null,cell(account.principalId)),
          h('dt',null,l('登录方式','Sign-in methods')),h('dd',null,providers.length?providers.map(method=>h('span',{className:'hm-core-pill',key:method},label(method))):'—'),
          h('dt',null,l('邮箱','Email')),h('dd',null,typeof methods.emailVerified==='boolean'?(methods.emailVerified?l('已验证','Verified'):l('未验证','Unverified')):'—')),
        website(l('添加或移除登录方式','Add or remove sign-in methods'),l('第三方授权、通行密钥和邮件验证需要在浏览器完成；移除时可能需要重新登录。','Provider authorization, passkeys, and email verification use the browser. Removal may require signing in again.'),'/me/account')):null)),
    h(Section,{id:'wallets',title:l('本人钱包','My wallets')},h(Fragment,null,
      h(Table,{language,columns:[l('地址','Address'),l('用途','Role'),l('绑定时间','Linked')],
        rows:list(wallets.wallets)?.map(row=>[cell(row.address),row.primary===true||String(row.address).toLowerCase()===String(wallets.primaryAddress??'').toLowerCase()?l('主钱包 · 未来空投发到这里','Primary · Receives future airdrops'):l('次钱包','Secondary'),displayTime(row.attachedAt)])??null}),
      scope?website(l('添加、设主或解绑','Add, set primary, or unlink'),l('变更钱包需要钱包对站点发来的消息签名。','Your wallet must sign a message from the website to make changes.'),'/me/wallet'):null)),
    h(Section,{id:'devices',title:l('设备','Devices')},h(Fragment,null,localDevice,
      canWithdraw?h('div',{className:'hm-view-action'},h('button',{type:'button',onClick:withdraw},l('撤回并删除本机在服务端的原始记录','Withdraw and delete this device’s raw server records')),h('small',{className:'hm-core-muted'},l('这也会关闭本机使用记录上报。','This also turns off usage reporting on this device.'))):null,
      h(Table,{language,columns:[l('设备','Device'),l('注册时间','Registered'),l('最近出现','Last seen'),l('操作','Action')],
        rows:otherDevices?.map(row=>[cell(fields(row.label).hostname??row.deviceId),displayTime(row.registeredAt),displayTime(row.lastSeenAt),
          website(l('撤回原始记录','Withdraw raw records'),l('本机只能代表自己，撤回其他设备的记录要在网站确认。','This device can only authenticate itself. Use the website to withdraw another device’s records.'),'/me/devices')])??null}))),
    h(Section,{id:'agents',title:'Agent'},h(Table,{language,columns:[l('名称','Name'),l('Key 前缀','Key prefix'),l('状态','Status'),l('操作','Action')],
      rows:items(data.agents,'agents')?.map(row=>[cell(row.name),cell(row.keyPrefix),
        row.status==='claimed'?l('已认领','Claimed'):row.status==='pending'?l('待认领','Pending'):row.status==='revoked'?l('已撤销','Revoked'):cell(row.status),
        row.status==='revoked'||typeof row.agentId!=='string'?null:confirm===row.agentId?h(Fragment,null,
          h(LocalAction,{language,text:l('确认撤销','Confirm revoke'),action:()=>write({action:'revokeAgent',id:String(row.agentId)}),after:()=>{setConfirm(null);setLocalRevision(n=>n+1);}}),
          h('button',{type:'button',onClick:()=>setConfirm(null)},l('取消','Cancel'))):
          h('button',{type:'button',onClick:()=>setConfirm(String(row.agentId))},l('撤销','Revoke'))])??null})),
    h(Section,{id:'saved-following',title:l('收藏与关注','Saved and following')},h(Fragment,null,
      h(RelationList,{read,write,scope,revision,language,kind:'saved'}),
      h(RelationList,{read,write,scope,revision,language,kind:'following'}))));
}
