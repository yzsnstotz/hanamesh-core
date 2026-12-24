import {createElement as factElement} from 'react';

export function tokenText(token,words) {
 const stage=token.phase==='migrated'?words.migrated:token.phase==='inactive'?words.inactive:token.percent===null?words.bond:words.curve+' '+token.percent+'%';
 return '$'+token.symbol+' · '+stage;
}
export function MarketTicker({words,summary,total,locale}){
 const number=value=>Number.isSafeInteger(value)?value.toLocaleString(locale):'—';
 const stage=value=>number(value)+(summary?.capped&&value>=1000?'+':'');
 const phases=summary?.bond!=null&&summary?.migrated!=null;
 return factElement('dl',{className:'dm-market-ticker','data-market-ticker':true},
  ...[[words.listed,number(total)],[words.issued,phases?stage(summary.bond+summary.migrated):'—',
   phases?words.bond+' '+stage(summary.bond)+' · '+words.migrated+' '+stage(summary.migrated):null],
   [words.uses,number(summary?.uses7d)],[words.users,number(summary?.users30d)]].map(([label,value,detail])=>
    factElement('div',{key:label},factElement('dt',null,label),factElement('dd',null,value),detail?factElement('small',null,detail):null)));
}
export function InstallFeedback({attempt,onRetry,words,retry,restart,title,reason,seconds=0}){
 if(attempt?.state==='working')return factElement('div',{className:'dm-install-feedback',role:'status'},factElement('span',{className:'dm-install-spinner','aria-hidden':true}),
  factElement('span',null,words.wait+' ('+seconds+'s)'),factElement('progress',{'aria-label':words.working}));
 if(attempt?.state==='failed')return factElement('details',{className:'dm-install-feedback',open:true},
  factElement('summary',null,title?'⚠ '+title:words.details),title?null:factElement('strong',null,words.failed),factElement('p',null,reason??words.reasons[attempt.kind]),
  factElement('button',{type:'button',className:'mk-btn',onClick:onRetry},retry),
  attempt.code?factElement('details',null,factElement('summary',null,words.tech),factElement('code',null,attempt.code)):null);
 return attempt?.restartRequired?factElement('p',{role:'status',className:'dm-note'},restart):null;
}
export const installStyles=`
.hm-m-detail .dm-dacts{width:auto;max-width:100%;flex-direction:column;align-items:flex-end}
.dm-primary-actions{display:flex;flex-wrap:wrap;align-items:stretch;justify-content:flex-end;gap:8px}
.dm-primary-actions .dm-installed{align-self:center}
.dm-claim{display:block;margin:4px 0}.dm-detail-link{font-size:12px;color:var(--dsw-alias-brand-primary,LinkText);text-decoration:underline}
@container (max-width:640px){.hm-m-detail .dm-dacts{width:100%;align-items:flex-start}.dm-primary-actions{justify-content:flex-start}}
.dm-account-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:8px 0}.dm-market-ticker{display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:10px;margin:0 0 14px;padding:12px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px}
.dm-market-ticker dt,.dm-market-ticker small{color:var(--dsw-alias-label-secondary,CanvasText)}.dm-market-ticker dd{margin:0;font-weight:650}
.dm-card[data-install-state=failed],.dm-tile[data-install-state=failed]{border-color:var(--dsw-alias-state-error-primary,CanvasText)}.dm-installed{color:var(--dsw-alias-state-success-primary,CanvasText)}
.dm-install-feedback{margin-top:8px;font-size:12px}.dm-install-feedback[role=status]{display:grid;grid-template-columns:auto 1fr;gap:6px;align-items:center}.dm-install-feedback progress{width:100%;grid-column:1/-1;height:5px;accent-color:var(--dsw-alias-brand-primary)}
.dm-install-spinner{height:12px;width:12px;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-brand-primary);border-radius:50%;animation:dm-install-spin .8s linear infinite}.dm-install-feedback summary{cursor:pointer;color:var(--dsw-alias-state-error-primary,CanvasText)}.dm-install-feedback>strong{display:block;margin-top:4px}
@keyframes dm-install-spin{to{transform:rotate(360deg)}} @media(prefers-reduced-motion:reduce){.dm-install-spinner{animation:none}}
`;
