import {createElement as h,Fragment,useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {L,fields,list,cell,items,Table,Section,WebsiteAction,LocalAction,LockedList,useAccountRead,type ReadView,type WriteView} from './account-view.js';

type Sources=Record<string,number>;
export interface HanaPointRow {
  hanaId:string;displayName:string|null;pending:number;
  userPoints?:Sources|null;pendingUserPoints?:Sources|null;creatorReward?:Sources|null;unclassified?:number|null;
}
export interface PointView {
  status:'ready'|'unavailable';hanas:HanaPointRow[];
  subtotals?:{userPoints:number;pendingUserPoints:number;creatorReward:number;unclassified:number}|null;
}
const privateSections=['recent','airdrops','boost','claimDetails','holdings','balance','intents','authors','issued','rewards'] as const;
const overviewSections=['claimDetails','operations','registration','holdings','authors','issued'] as const;
const pendingSections=['pending'] as const;
const marketSections=['market'] as const;
const pointSources={install:['安装','Install'],open:['打开','Open'],use:['使用','Use'],launchInitiator:['发行发起','Launch initiator'],claimBonus:['认领奖励','Claim bonus'],creatorMirror:['使用奖励','Usage reward']} as const;
const finite=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value);
const positive=(value:unknown):boolean=>(typeof value==='string'&&/^\d+$/.test(value)&&BigInt(value)>0n)||finite(value)&&value>0;
const decimals=(value:unknown,scale:unknown):string=>{
  if(typeof value!=='string'||!/^\d{1,80}$/.test(value)||!Number.isInteger(scale)||Number(scale)<0||Number(scale)>36)return '—';
  const i=Number(scale);
  if(i===0)return value;
  const digits=value.padStart(i+1,'0'),fraction=digits.slice(-i).replace(/0+$/,'');
  return digits.slice(0,-i)+(fraction?'.'+fraction:'');
};
const ratio=(part:unknown,total:unknown):string=>typeof part==='string'&&typeof total==='string'&&/^\d{1,80}$/.test(part)&&/^\d{1,80}$/.test(total)&&BigInt(total)>0n
  ?String(BigInt(part)*100n/BigInt(total))+'%':'—';
const valuation=(row:Record<string,unknown>):string=>{
  const {balance,numerator,denominator,quoteDecimals,quoteSymbol}=row;
  if(row.valuationReason!==null||![balance,numerator,denominator].every(value=>typeof value==='string'&&/^\d{1,80}$/.test(value))||
    BigInt(String(denominator))===0n||typeof quoteSymbol!=='string')return '—';
  const amountQuote=BigInt(String(balance))*BigInt(String(numerator))/BigInt(String(denominator));
  const formatted=decimals(String(amountQuote),quoteDecimals);
  return formatted==='—'?formatted:formatted+' '+quoteSymbol;
};
const holdingRows=(value:unknown)=>list(fields(value).portfolios)?.flatMap(wallet=>items(wallet.value)??[])??null;
const claimedAuthors=(value:unknown)=>items(value)?.filter(row=>['claimed','on_chain','withdrawable'].includes(String(row.state)))??null;
const claimReady=(value:unknown)=>items(value)?.filter(row=>fields(row.detail).chain&&positive(fields(row.detail).claimable))??null;

export function PointTable({points,language}:{points:PointView|null;language:string}):ReactNode {
  const l=(zh:string,en:string)=>L(language,zh,en);
  return h(Table,{language,columns:[l('插件','Plugin'),l('用户积分','User points'),l('作者奖励','Creator rewards'),l('待入账','Pending')],
    rows:points?.status==='ready'?[...points.hanas].sort((a,b)=>(b.userPoints?.total??0)-(a.userPoints?.total??0)).map(row=>[row.displayName??row.hanaId,cell(row.userPoints?.total),cell(row.creatorReward?.total),cell(row.pending)]):null});
}
export function OverviewData({read,scope,publicScope,revision,language,open,visit,ready,unbound,offline}:{read:ReadView;scope:string|null;publicScope:string|null;revision:number;language:string;open:(section:string)=>void;visit:(path:string)=>void;ready:boolean;unbound?:boolean;offline?:boolean}):ReactNode {
  const l=(zh:string,en:string)=>L(language,zh,en);
  const account=useAccountRead(read,overviewSections,scope,revision),market=useAccountRead(read,marketSections,publicScope);
  const marketCard=(id:string)=>h('button',{key:id,type:'button',className:'hm-core-stat',onClick:()=>open('market')},
    h('span',null,l('插件行情','Plugin market')),h('strong',{className:'hm-core-card-value'},cell(fields(market.market).uses7d)),h('small',null,l('近 7 天使用 · 公开数据','Uses in 7 days · public data')));
  // OND1 N3: unbound, the four account cards would only say "—"; name them once and keep the public market card.
  if(unbound)return h('div',{className:'hm-view-locked-row'},
    h(LockedList,{language,offline:!!offline,entries:[
      ['claims',l('可领取','Claimable'),l('代币与释放计划','Tokens and release schedules')],
      ['holdings',l('持有代币','Tokens held'),l('资产与余额','Assets and balances')],
      ['authors',l('作者','Creator'),l('认领和作者积分','Claims and creator points')],
      ['issued',l('发行人','Issuer'),l('我发行的代币','Tokens I issued')],
    ]}),marketCard('market'));
  const holdings=holdingRows(account.holdings),authors=claimedAuthors(account.authors),issued=fields(account.issued).totalIssued;
  const operations=items(account.operations),notices=items(account.registration);
  const rights=claimReady(account.claimDetails);
  return h(Fragment,null,
    (rights?.length||operations?.length||notices?.length)?h(Section,{id:'todos',title:l('待办','To do')},
      h(Fragment,null,
        rights?.length?h('div',{className:'hm-core-home-item'},l('查看代币领取状态','Review token claim status'),h('button',{type:'button',onClick:()=>open('claims')},l('查看','View'))):null,
        operations?.length?h('div',{className:'hm-core-home-item'},l('未完成操作','Incomplete operations')+' · '+operations.length,
          h(WebsiteAction,{label:l('去网站核对','Review on website'),reason:l('继续领取或发行需要钱包。','Continuing a claim or issuance requires your wallet.'),disabled:!ready,run:()=>visit('/me/operations')})):null,
        notices?.map((notice,i)=>h('p',{key:i},l('发币登记提醒','Token issuance registration reminder'),' · ',cell(notice.registrationDeadline))))):null,
    h('div',{className:'hm-core-stats hm-view-metrics'},...[
      ['claims',l('可领取','Claimable'),rights?.length,l('查看代币与释放计划','See tokens and release schedules')],
      ['holdings',l('持有代币','Tokens held'),holdings?.length,l('查看资产与余额','View assets and balances')],
      ['authors',l('作者','Creator'),authors?.length,l('查看认领和作者积分','View claims and creator points')],
      ['issued',l('发行人','Issuer'),issued,l('查看发行的代币','View issued tokens')],
      ['market',l('插件行情','Plugin market'),fields(market.market).uses7d,l('近 7 天使用','Uses in 7 days')],
    ].map(([id,label,count,detail])=>h('button',{key:String(id),type:'button',className:'hm-core-stat',onClick:()=>open(String(id))},
      h('span',null,String(label)),h('strong',{className:'hm-core-card-value'},cell(count)),h('small',null,String(detail))))));
}

export function PointsView({points,read,write,scope,pendingScope,revision,language,visit,ready,focus,unbound,offline,gate}:{points:PointView|null;read:ReadView;write:WriteView;scope:string|null;pendingScope:string|null;revision:number;language:string;visit:(path:string)=>void;ready:boolean;focus:string|null;
  /** Not bound (OND1 S1–S3): the bind card leads, local numbers stay, account-only sections become one locked list. */
  unbound?:boolean;offline?:boolean;gate?:ReactNode}):ReactNode {
  const l=(zh:string,en:string)=>L(language,zh,en);
  const [localRevision,setLocalRevision]=useState(0),[extra,setExtra]=useState<{scope:string;revision:number;data:Record<string,{rows:Record<string,unknown>[];cursor:string|null}>}|null>(null);
  const readRevision=revision+localRevision;
  const expanded=extra?.scope===scope&&extra.revision===readRevision?extra.data:{};
  const [failed,setFailed]=useState(''),[reading,setReading]=useState(false);
  const pageRequest=useRef<AbortController|null>(null);
  useEffect(()=>{
    setExtra(null);setReading(false);setFailed('');
    return()=>{pageRequest.current?.abort();pageRequest.current=null;};
  },[scope,readRevision]);
  const view=useAccountRead(read,privateSections,scope,readRevision),pending=useAccountRead(read,pendingSections,pendingScope,readRevision);
  useEffect(()=>{if(focus)globalThis.document?.getElementById?.('hm-view-'+focus)?.focus();},[focus]);
  const expand=async(section:string,cursor:string)=>{
    if(!scope||pageRequest.current)return;
    const controller=new AbortController();pageRequest.current=controller;setReading(true);setFailed('');
    try{
      const value=await read(section,controller.signal,cursor),rows=items(value);
      if(!rows)throw new Error('PAGE_UNAVAILABLE');
      if(!controller.signal.aborted)setExtra(previous=>{
        const data=previous?.scope===scope&&previous.revision===readRevision?previous.data:{};
        const cursor=fields(value).nextCursor;
        return {scope,revision:readRevision,data:{...data,[section]:{rows:[...data[section]?.rows??[],...rows],cursor:typeof cursor==='string'?cursor:null}}};
      });
    }catch{if(!controller.signal.aborted)setFailed(section);}
    finally{if(!controller.signal.aborted){pageRequest.current=null;setReading(false);}}
  };
  const page=(section:string)=>items(view[section])?.concat(expanded[section]?.rows??[])??null;
  const more=(section:string)=>{
    const next=Object.hasOwn(expanded,section)?expanded[section]?.cursor:fields(view[section]).nextCursor;
    return h(Fragment,null,failed===section?h('small',{role:'status'},l('无法读取这一页','Could not load this page')):null,
      typeof next==='string'&&next?h('button',{type:'button',disabled:reading,onClick:()=>void expand(section,next)},l('加载更多','Load more')):null);
  };
  const rows=points?.status==='ready'?points.hanas:[];
  const name=(id:unknown)=>rows.find(row=>row.hanaId===id)?.displayName??cell(id);
  const colPlugin=l('插件','Plugin'),colTime=l('时间','Time'),colPoints=l('积分','Points'),colType=l('类型','Type');
  const displayTime=(iso:unknown)=>typeof iso==='string'&&Number.isFinite(Date.parse(iso))?new Date(iso).toLocaleString(language):'—';
  const breakdown=(values:Sources|null|undefined)=>values?Object.entries(pointSources).filter(([key])=>finite(values[key])).map(([key,[zh,en]])=>l(zh,en)+' '+cell(values[key])).join(' · '):'—';
  const pendingRows=items(pending.pending),airdrops=page('airdrops');
  const ledgerRow=(row:Record<string,unknown>)=>[name(row.hanaId),(row.direction==='debit'?'−':'+')+(typeof row.asset==='string'&&row.asset.startsWith('pts:')?decimals(String(row.amount),3):cell(row.amount)+' '+cell(row.asset)),cell(row.pointsSource??row.kind),displayTime(row.createdAt)];
  const subtotals=points?.subtotals;
  const boost=fields(view.boost),promotions=list(boost.promotions),cards=list(boost.cards);
  const authors=page('authors')?.filter(row=>['claimed','on_chain','withdrawable'].includes(String(row.state)))??null,issued=page('issued'),holdings=holdingRows(view.holdings),balance=items(view.balance,'balances');
  const action=(label:string,reason:string,path:string)=>h(WebsiteAction,{label,reason,disabled:!ready,run:()=>visit(path)});
  const accountOnly=h('p',{className:'hm-core-muted hm-view-lockline'},h('span',{className:'hm-locked-icon','aria-hidden':true}),l('逐笔流水和空投份额属于账号数据，绑定后显示。','Ledger entries and airdrop allocations are account data, shown once linked.'));
  return h('div',{className:'hm-core-home'},unbound?gate:null,
    h(Section,{id:'points',title:l('积分','Points')},h(Fragment,null,
      unbound?h('span',{className:'hm-tag','data-hanamesh-points-scope':'local'},l('本机 · 未绑定','This device · not linked')):null,
      h('dl',{className:'hm-core-stats hm-view-metrics'},...([
        ['user',l('用户积分','User points'),subtotals?.userPoints],['creator',l('作者奖励','Creator rewards'),subtotals?.creatorReward],
        ['pending',l('待绑定','Pending account link'),subtotals?.pendingUserPoints],['unclassified',l('未归类','Unclassified'),subtotals?.unclassified],
      ] as const).map(([id,label,value])=>h('div',{key:id,className:unbound&&id==='pending'?'hm-metric-hot':undefined},h('dt',null,label),h('dd',null,cell(value))))),
      h('p',null,...Object.entries(pointSources).slice(0,4).map(([key,[zh,en]])=>h('span',{key},l(zh,en)+' '+(subtotals&&rows.every(row=>finite(row.userPoints?.[key]))?cell(rows.reduce((sum,row)=>sum+(row.userPoints?.[key]??0),0)):'—')+'  '))))),
    h(Section,{id:'plugins',title:l('按插件','By plugin')},rows.length===0?h('p',null,points?.status==='ready'?l('暂无积分','No points yet'):'—'):
      rows.map(row=>{
        const waiting=pendingRows?.filter(item=>item.hanaId===row.hanaId)??null,air=airdrops?.filter(item=>item.hanaId===row.hanaId)??null;
        return h(PluginDisclosure,{key:row.hanaId},h('summary',null,(row.displayName??row.hanaId)+' · '+l('用户','User')+' '+cell(row.userPoints?.total)+' · '+l('作者','Creator')+' '+cell(row.creatorReward?.total)+' · '+l('待入账','Pending')+' '+cell(row.pending)),
          h('p',null,breakdown(row.userPoints)),h('p',null,l('作者奖励','Creator rewards')+' · '+breakdown(row.creatorReward)),h('p',null,l('待入账来源','Pending sources')+' · '+breakdown(row.pendingUserPoints)),
          unbound?accountOnly:h(PluginLedger,{key:JSON.stringify([scope,revision]),read,scope,hanaId:row.hanaId,language,columns:[colPlugin,colPoints,colType,colTime],renderRow:ledgerRow}),
          h('h3',null,l('待入账记录','Pending records')),h(Table,{language,columns:[colType,colPoints,colTime],rows:waiting?.map(item=>[cell(item.kind),cell(item.points),displayTime(item.occurredAt)])??null}),
          unbound?null:h('h3',null,l('空投份额','Airdrop allocations')),unbound?null:h(Table,{language,columns:[colType,l('数量','Amount')],rows:air?.flatMap(item=>(list(item.frozen)??[]).map(frozen=>[l('冻结份额','Frozen allocation'),cell(frozen.amount)]))??null}));
      })),
    unbound?h(LockedList,{language,offline:!!offline,entries:[
      ['recent',l('最近获得的积分','Recently earned points'),l('每笔积分的来源和时间','Source and time of each point')],
      ['boost',l('加成卡','Boost cards'),l('当前加成、开放活动、我的卡','Current boost, open promotions, my cards')],
      ['claims',l('代币领取','Token claims'),l('冻结、已释放、可领取','Frozen, released, claimable')],
      ['holdings',l('持有代币','Tokens held'),l('资产、数量、估值','Assets, quantities, value')],
      ['authors',l('作者','Creator'),l('认领的插件和作者积分','Claimed plugins and creator points')],
      ['issued',l('发行人','Issuer'),l('我发行的代币和奖励','Tokens I issued and rewards')],
    ]}):h(Fragment,null,
    h(Section,{id:'recent',title:l('最近获得的积分','Recently earned points')},h(Table,{language,columns:[colPlugin,colPoints,colType,colTime],rows:items(view.recent)?.map(ledgerRow)??null})),
    h(Section,{id:'boost',title:l('加成卡','Boost cards')},h(Fragment,null,h('p',null,l('当前加成','Current boost')+' · '+cell(boost.effectiveMultiplier)),
      h('h3',null,l('开放活动','Open promotions')),
      h(Table,{language,columns:[l('活动','Promotion'),l('结束时间','Ends'),l('领取','Claim')],rows:promotions?.map(p=>[cell(fields(p.titles)[language.startsWith('zh')?'zh':'en']),displayTime(p.endsAt),p.claimed===true?l('已领取','Claimed'):p.remaining===0?l('已领完','Sold out'):typeof p.id==='string'?h(LocalAction,{language,text:l('领取','Claim'),action:()=>write({action:'claimBoost',id:String(p.id)}),after:()=>setLocalRevision(n=>n+1)}):'—'])??null}),
      h('h3',null,l('我的卡','My cards')),h(Table,{language,columns:[l('卡片','Card'),l('倍率','Multiplier'),l('状态','Status'),l('结束时间','Ends')],rows:cards?.map(card=>[cell(fields(card.names)[language.startsWith('zh')?'zh':'en']),cell(card.multiplier),cell(card.status),displayTime(card.endsAt)])??null}))),
    h(Section,{id:'claims',title:l('代币领取','Token claims')},h(Fragment,null,
      h(Table,{language,columns:[l('代币','Token'),l('冻结','Frozen'),l('已释放','Released'),l('已领取','Claimed'),l('可领取','Claimable'),l('释放计划','Release plan')],
        rows:page('claimDetails')?.map(row=>{
          const d=fields(row.detail),chain=fields(d.chain),policy=fields(chain.policy),start=fields(d.releaseStart);
          const plan=d.chain?displayTime(start.startedAt)+' · '+(finite(policy['release.initialBps'])?cell(policy['release.initialBps']/100)+'%':'—')+' · '+cell(policy['release.linearDays'])+' '+l('天','days'):'—';
          return [cell(row.assetAddress),cell(row.total),cell(d.chain?d.vested:null),cell(d.chain?d.claimed:null),cell(d.chain?d.claimable:null),plan];
        })??null}),
      more('claimDetails'),action(l('去网站领取','Claim on website'),l('领取需要钱包发起一笔链上交易。','Claiming requires an on-chain transaction from your wallet.'),'/me/release-claims'))),
    h(Section,{id:'holdings',title:l('持有代币','Tokens held')},h(Fragment,null,
      h(Table,{language,columns:[l('资产','Asset'),l('数量','Quantity'),l('估值','Estimated value')],
        rows:holdings?.map(row=>[cell(row.symbol??row.assetAddress),decimals(row.balance,row.decimals),valuation(row)])??null}),
      h('h3',null,l('余额','Balances')),h(Table,{language,columns:[l('资产','Asset'),l('数量','Quantity')],rows:balance?.map(row=>[cell(row.asset),cell(row.amount)])??null}),
      h('h3',null,l('提现意图','Withdrawal intents')),h(Table,{language,columns:[l('状态','Status'),colTime],rows:page('intents')?.filter(row=>row.kind==='withdraw').map(row=>[cell(row.state),displayTime(row.createdAt)])??null}),more('intents'))),
    h(Section,{id:'authors',title:l('作者','Creator')},h(Fragment,null,
      h('p',null,l('认领数','Claimed')+' '+cell(authors?.length)+' · '+l('待公开','Pending publication')+' '+cell(authors?.every(row=>typeof row.publication==='string'&&row.publication!=='unknown')?authors.filter(row=>row.publication==='not-found').length:null)+' · '+l('作者积分','Creator points')+' '+cell(subtotals?.creatorReward)),
      h(Table,{language,columns:[colPlugin,l('认领状态','Claim status')],rows:authors?.map(row=>[cell(row.githubRepo??row.hanaId),cell(row.state)])??null}),more('authors'),
      action(l('认领更多插件','Claim more plugins'),l('认领需要先在浏览器完成 GitHub 授权。','Claiming requires GitHub authorization in the browser.'),'/me/claims'))),
    h(Section,{id:'issued',title:l('发行人','Issuer')},h(Fragment,null,
      h('p',null,l('我发行的代币','Tokens I issued')+' · '+cell(fields(view.issued).totalIssued)),
      h(Table,{language,columns:[l('代币','Token'),l('曲线','Curve'),l('释放状态','Release state')],rows:issued?.map(row=>[cell(row.symbol),ratio(row.sold,row.sales),row.releaseStartedAt?l('释放中','Releasing')+' · '+displayTime(row.releaseStartedAt):row.phase==='migrated'?l('已迁池','Migrated'):row.earlyReleaseAllowed===true?l('可提前释放','Early release available'):cell(row.phase)])??null}),
      more('issued'),h('h3',null,l('发行人奖励','Issuer rewards')),h(Table,{language,columns:[colPlugin,l('数量','Amount')],rows:page('rewards')?.map(row=>[name(row.hanaId),cell(row.amount)])??null}),more('rewards'),
      action(l('发行或管理代币','Issue or manage tokens'),l('发币、提前释放和交易都需要钱包签名并发送链上交易。','Issuing, early release and trading require a wallet transaction.'),'/me/issuer')))));
}
function PluginDisclosure({children}:{children?:ReactNode[]}):ReactNode {
  const [open,setOpen]=useState(false);
  return h('details',{className:'hm-view-fold',onToggle:(event:{currentTarget:HTMLDetailsElement})=>setOpen(event.currentTarget.open)},
    children?.[0],...(open?children?.slice(1)??[]:[]));
}
function PluginLedger({read,scope,hanaId,language,columns,renderRow}:{read:ReadView;scope:string|null;hanaId:string;language:string;columns:string[];renderRow:(row:Record<string,unknown>)=>ReactNode[]}):ReactNode {
  const [page,setPage]=useState<{rows:Record<string,unknown>[];next:string|null}|null>(null);
  const [busy,setBusy]=useState(false),[failed,setFailed]=useState(false);
  const request=useRef<AbortController|null>(null);
  const load=useCallback(async(cursor:string|null)=>{
    if(!scope||request.current)return;
    const controller=new AbortController();request.current=controller;
    setBusy(true);setFailed(false);
    try{
      const value=await read('pluginLedger',controller.signal,cursor??undefined,hanaId);
      if(controller.signal.aborted)return;
      const rows=items(value),next=fields(value).nextCursor;
      if(rows===null||next!==null&&(typeof next!=='string'||!next||next===cursor))throw new Error('PAGE_UNAVAILABLE');
      setPage(previous=>({rows:cursor===null?rows:[...previous?.rows??[],...rows],next}));
    }catch{if(!controller.signal.aborted)setFailed(true);}
    finally{if(request.current===controller){request.current=null;setBusy(false);}}
  },[read,scope,hanaId]);
  useEffect(()=>{
    void load(null);
    return ()=>{request.current?.abort();request.current=null;};
  },[load]);
  return h(Fragment,null,h('h3',null,L(language,'最近账本','Recent ledger')+(page?' · '+page.rows.length:'')),
    h(Table,{language,columns,rows:page?.rows.map(renderRow)??null}),
    failed?h('small',{role:'status'},L(language,'无法读取这一页','Could not load this page')):null,
    failed||page?.next?h('button',{type:'button',disabled:busy,onClick:()=>void load(page?.next??null)},
      failed?L(language,'重试','Retry'):L(language,'加载更多','Load more')):null);
}
