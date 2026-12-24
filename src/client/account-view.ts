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
export function WebsiteAction({label,reason,run,disabled,primary}:{label:string;reason:string;run:()=>void;disabled?:boolean;primary?:boolean}):ReactNode {
  return h('div',{className:'hm-view-action'},h('button',{type:'button',onClick:run,disabled,...(primary?{className:'hm-core-primary'}:{})},label+' ↗'),h('small',{className:'hm-core-muted'},reason));
}

/** Where an unbound device stands (OND1): recording off → turn it on; on → bind on the website; bind page opened →
 *  wait for the website's confirmation (OND1 N5). */
export type GatePhase='consent'|'bind'|'waiting';
export interface AccountGateProps {
  language:string;phase:GatePhase;
  /** What this tab gains once bound. */
  benefit:string;
  /** Why binding cannot start right now (offline, address mismatch…); null = it can. */
  blocked:string|null;
  deviceId:string|null;websiteHost:string|null;busy?:boolean;
  turnOn:()=>void;bind:()=>void;cancel:()=>void;
}
/** OND1 N2/N5: the one bind card the points and account tabs share — one primary action per phase. */
export function AccountGate({language,phase,benefit,blocked,deviceId,websiteHost,busy,turnOn,bind,cancel}:AccountGateProps):ReactNode {
  const l=(zh:string,en:string)=>L(language,zh,en);
  const shortId=deviceId?(deviceId.length>12?deviceId.slice(0,8)+'…'+deviceId.slice(-2):deviceId):'—';
  const step=(id:'consent'|'bind',label:string)=>{
    const done=id==='consent'&&phase!=='consent',current=id===phase;
    return h('li',{key:id,'data-step':id,className:done?'hm-gate-step-done':current?'hm-gate-step-current':undefined,'aria-current':current?'step':undefined},
      h('span',{className:'hm-gate-step-mark','aria-hidden':true},done?'✓':id==='consent'?'1':'2'),label);
  };
  const title=phase==='consent'?l('还没开始：先开启使用记录，再绑定账号','Not started: turn on usage recording, then link your account')
    :phase==='waiting'?l('已在浏览器打开绑定页','The binding page is open in your browser'):l('这台设备还没绑定账号','This device is not linked to an account');
  const body=phase==='waiting'
    ?l(`在网站登录或注册，核对设备号 ${shortId} 后点「确认绑定」。完成后回到这里会自动更新，不用重启。`,`Sign in or sign up on the website, check device ${shortId}, then confirm. This page updates by itself when you come back.`)
    :benefit+' '+l('没有账号也可以：在网站用 GitHub、Google 等方式注册，回到这里会自动更新。','No account yet? Sign up on the website with GitHub, Google and more; this page updates when you come back.');
  const actions=phase==='consent'
    ?[h('button',{key:'on',type:'button',className:'hm-core-primary',disabled:busy,onClick:turnOn},l('开启使用记录','Turn on usage recording')),
      h('small',{key:'why',className:'hm-core-muted'},l('开启后会上传插件或技能标识、动作（安装、打开、使用或卸载）、时间、渠道、设备编号和记录编号。相关回合还会上传 token 用量、模型调用次数、模型服务商和型号名。不含对话和文件内容。','When on, HanaMesh sends the plugin or skill identifier, action (install, open, use or uninstall), time, channel, and device and record IDs. For related turns it also sends token usage, number of model calls, model provider and model name. It never sends conversations or file contents.'))]
    :phase==='waiting'
      ?[h('span',{key:'wait',className:'hm-gate-wait',role:'status'},h('span',{className:'hm-gate-spinner','aria-hidden':true}),l('等网站确认…','Waiting for the website…')),
        h('button',{key:'again',type:'button',disabled:!!blocked,onClick:bind},l('重新打开绑定页','Reopen binding page')+' ↗'),
        h('button',{key:'cancel',type:'button',className:'hm-core-link',onClick:cancel},l('取消','Cancel')),
        h('small',{key:'why',className:'hm-core-muted'},blocked??l('链接过期后再点一次「重新打开」即可。','If the link expires, reopen it.'))]
      :[h('button',{key:'bind',type:'button',className:'hm-core-primary',disabled:!!blocked,onClick:bind},l('去网站绑定','Link on website')+' ↗'),
        h('small',{key:'why',className:'hm-core-muted'},blocked??(websiteHost?l(`将在浏览器打开 ${websiteHost}，登录后由你确认绑定。`,`Opens ${websiteHost} in your browser; you confirm binding after signing in.`):l('登录后须由你在网站上确认绑定。','Sign in and confirm device binding on the website.')))];
  return h('section',{className:'hm-core-card hm-gate','data-hanamesh-gate':phase,'data-hanamesh-gate-blocked':blocked?'true':'false'},
    h('span',{className:'hm-gate-mark','aria-hidden':true}),
    h('div',{className:'hm-gate-body'},h('h2',null,title),h('p',{className:'hm-core-muted'},body),
      phase==='waiting'?null:h('ol',{className:'hm-gate-steps'},step('consent',l('开启使用记录（本机）','Usage recording (this device)')),step('bind',l('在网站登录或注册，确认绑定这台设备','Sign in or sign up on the website and confirm this device'))),
      h('div',{className:'hm-core-actions hm-gate-actions'},...actions)));
}

/** OND1 N3: account-only data the unbound device cannot read yet, named instead of shown as empty tables. */
export function LockedList({language,entries,offline}:{language:string;entries:readonly (readonly [string,string,string])[];offline:boolean}):ReactNode {
  const l=(zh:string,en:string)=>L(language,zh,en);
  return h('section',{className:'hm-core-card hm-locked','data-hanamesh-locked':entries.map(([id])=>id).join(' ')},
    h('div',{className:'hm-core-section-head'},h('h2',null,h('span',{className:'hm-locked-icon','aria-hidden':true}),l('账号数据','Account data')),
      h('small',{className:'hm-core-muted'},offline?l('联网并绑定后显示','Shown once online and linked'):l('绑定后显示','Shown once linked'))),
    h('ul',{className:'hm-locked-list'},...entries.map(([id,title,detail])=>h('li',{key:id,'data-locked':id},
      h('span',{className:'hm-locked-dash','aria-hidden':true},'—'),h('div',null,h('b',null,title),h('small',{className:'hm-core-muted'},detail))))));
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
.hm-gate{display:flex;gap:18px;align-items:flex-start;border-left:3px solid var(--dsw-alias-brand-primary)}.hm-gate-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:10px}
.hm-gate-body h2{font-size:16px}.hm-core-card .hm-gate-body p{margin:0}
.hm-gate-mark{flex:none;width:40px;height:40px;border-radius:12px;background:conic-gradient(from 210deg,var(--dsw-alias-brand-primary),var(--dsw-alias-state-success-primary),var(--dsw-alias-state-warn-primary),var(--dsw-alias-state-error-primary),var(--dsw-alias-brand-primary))}
.hm-gate-steps{display:flex;flex-wrap:wrap;gap:8px;list-style:none;margin:0;padding:0}.hm-gate-steps li{display:inline-flex;align-items:center;gap:8px;padding:5px 12px 5px 6px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;font-size:13px;color:var(--dsw-alias-label-secondary)}
.hm-gate-step-mark{display:inline-grid;place-items:center;width:20px;height:20px;border:1px solid currentColor;border-radius:50%;font-size:11px}
.hm-gate-steps .hm-gate-step-done .hm-gate-step-mark{background:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-label-primary-inverted)}
.hm-gate-steps .hm-gate-step-current{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary);font-weight:600}.hm-gate-step-current .hm-gate-step-mark{color:var(--dsw-alias-brand-primary)}
.hm-gate-actions{gap:10px 14px}.hm-gate-actions small{font-size:12px}.hm-gate-wait{display:inline-flex;align-items:center;gap:8px;font-size:13px;font-weight:600}
.hm-gate-spinner{width:14px;height:14px;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-brand-primary);border-radius:50%;animation:hm-gate-spin 1s linear infinite}
@keyframes hm-gate-spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.hm-gate-spinner{animation:none}}
.hm-locked h2{display:flex;align-items:center;gap:8px}.hm-locked-icon{width:12px;height:10px;margin-top:4px;border-radius:2px;background:var(--dsw-alias-state-warn-primary);position:relative}
.hm-locked-icon::before{content:"";position:absolute;left:2px;top:-6px;width:4px;height:5px;border:2px solid var(--dsw-alias-state-warn-primary);border-bottom:0;border-radius:4px 4px 0 0}
.hm-locked-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px;list-style:none;margin:14px 0 0;padding:0}
.hm-locked-list li{display:flex;gap:10px;align-items:flex-start;padding:12px;border:1px dashed var(--dsw-alias-border-l2);border-radius:10px}.hm-locked-list li div{display:flex;flex-direction:column;gap:2px;min-width:0}
.hm-locked-dash{display:inline-grid;place-items:center;flex:none;width:22px;height:22px;border-radius:6px;background:var(--dsw-alias-bg-layer-3,var(--dsw-alias-bg-base));color:var(--dsw-alias-label-tertiary)}
.hm-tag{display:inline-block;margin-left:8px;padding:0 7px;border:1px solid var(--dsw-alias-state-warn-primary);border-radius:999px;color:var(--dsw-alias-state-warn-primary);font-size:11px;font-weight:600;vertical-align:middle}
.hm-view-metrics .hm-metric-hot{outline:1px solid var(--dsw-alias-state-warn-primary);border-radius:10px;padding:6px 8px}
#hm-view-points>h2{display:inline-block}.hm-view-lockline{display:flex;align-items:center;gap:10px;padding:8px 12px;border-radius:8px;background:var(--dsw-alias-bg-base)}
.hm-view-locked-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(180px,240px);gap:12px;align-items:stretch}.hm-core-page .hm-view-locked-row>.hm-core-stat{justify-content:flex-start}
@media(max-width:620px){.hm-gate{flex-direction:column}.hm-view-locked-row{grid-template-columns:1fr}}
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
  /** Not bound (OND1 S1–S3): `accountIntro` is the bind card and the account-only sections are a locked list. */
  unbound?:boolean;offline?:boolean;
}
export function AccountPanel(props:AccountPanelProps):ReactNode {
  return props.unbound?h(UnboundAccount,props):h(BoundAccount,props);
}
function UnboundAccount({language,localDevice,accountIntro,withdraw,canWithdraw,offline}:AccountPanelProps):ReactNode {
  const l=(zh:string,en:string)=>L(language,zh,en);
  return h(Fragment,null,accountIntro,
    h('section',{className:'hm-core-card',id:'hm-view-devices',tabIndex:-1},
      h('div',{className:'hm-core-section-head'},h('h2',null,l('本机设备','This device')),h('small',{className:'hm-core-muted'},l('不用绑定也能看','Visible without linking'))),
      localDevice,withdrawAction(language,withdraw,canWithdraw)),
    h(LockedList,{language,offline:!!offline,entries:[
      ['account',l('账号','Account'),l('显示名、账号 ID、登录方式、邮箱','Display name, account ID, sign-in methods, email')],
      ['wallets',l('本人钱包','My wallets'),l('主钱包和次钱包','Primary and secondary wallets')],
      ['devices',l('其他设备','Other devices'),l('账号下的其他电脑','Other computers on the account')],
      ['agents','Agent',l('名称、Key 前缀、撤销','Name, key prefix, revoke')],
      ['saved-following',l('收藏与关注','Saved and following'),l('收藏的插件和关注的作者','Saved plugins and followed authors')],
    ]}));
}
const withdrawAction=(language:string,withdraw:()=>void,canWithdraw:boolean):ReactNode=>canWithdraw
  ?h('div',{className:'hm-view-action'},h('button',{type:'button',onClick:withdraw},L(language,'撤回并删除本机在服务端的原始记录','Withdraw and delete this device’s raw server records')),h('small',{className:'hm-core-muted'},L(language,'这也会关闭本机使用记录上报。','This also turns off usage reporting on this device.'))):null;
function BoundAccount({read,write,scope,revision,language,deviceId,localDevice,accountIntro,visit,ready,withdraw,canWithdraw}:AccountPanelProps):ReactNode {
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
    h(Section,{id:'devices',title:l('设备','Devices')},h(Fragment,null,localDevice,withdrawAction(language,withdraw,canWithdraw),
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
