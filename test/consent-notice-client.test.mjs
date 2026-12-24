import {runOnPage} from './fixtures/page.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
// Default-on usage recording (owner 2026-12-08): the first run says so once through DSH's own Toast, never a dialog.
const bundle=await readFile('lib/client.js','utf8');
const tick=async()=>{for(let i=0;i<30;i++)await new Promise(r=>setImmediate(r));};
const TOAST=Symbol('DSH Toast');
function fixture({show=true,stampFails=false}={}){
 const calls=[],opened=[];let client,states=[],effects=[],index=0,tree,mounted=true,pending=false;
 const render=()=>{pending=false;index=0;tree=client.ConsentNotice({openUsage(){opened.push('usage');}});for(const e of effects.splice(0)){const old=states[e.i];old?.cleanup?.();states[e.i]={deps:e.deps,cleanup:e.fn()};}};
 const schedule=()=>{if(!pending&&mounted){pending=true;queueMicrotask(()=>{if(mounted)render();});}};
 const react={Fragment:Symbol(),createElement:(type,props,...children)=>({type,props,children:children.flat()}),useState(init){const i=index++;if(!(i in states))states[i]=init;return [states[i],v=>{states[i]=typeof v==='function'?v(states[i]):v;schedule();}];},useRef(init){const i=index++;return states[i]??=({current:init});},useEffect(fn,deps){const i=index++;if(!states[i]||deps.some((x,k)=>x!==states[i].deps[k]))effects.push({i,fn,deps});}};
 const host=name=>name==='@deepseek-ai/dsh-client-ui-primitives'?{Toast:TOAST}:react;
 runOnPage(bundle,{queueMicrotask,navigator:{},window:{__ModuleLoader__:{load:s=>client=s.factory(host)}},fetch:async(path,options={})=>{calls.push([path,options.method??'GET']);
  if(path.endsWith('prompt-shown')){if(stampFails)return Response.json({error:{code:'CORE_STORAGE_UNAVAILABLE'}},{status:503});show=false;return Response.json({shownAt:'2026-12-08T00:00:00.000Z'});}
  return Response.json({consent:{state:'granted'},consentPrompt:{show,shownAt:null}});}});
 return {mount(){render();},unmount(){mounted=false;for(const s of states)s?.cleanup?.();},calls,opened,toast:()=>tree&&tree.type===TOAST?tree:null};
}
const writes=f=>f.calls.filter(([,method])=>method==='POST').map(([path])=>path);
test('a fresh install gets one non-blocking notice in the policy wording, marked shown, with no consent write',async()=>{const f=fixture();try{f.mount();await tick();
 const toast=f.toast();assert.ok(toast,'DSH Toast is rendered (not a Modal)');
 assert.match(toast.props.text,/已开启 HanaMesh 使用记录：记录插件名称、动作（安装、打开、使用或卸载）、时间和渠道；用到插件的那一轮对话，还记录 token 用量数字、模型调用次数、模型服务商和型号名。其他插件主动上报时，可能还包含来源插件、目标应用或会话的编号。不含对话、文件内容或凭据/);
 assert.doesNotMatch(toast.props.text,/功能名称|成功或失败/);
 assert.ok(toast.props.holdMs>=10000,'held long enough to read');
 assert.deepEqual([...toast.props.actions].map(a=>a.prefix+a.label),['可在「使用记录」页关闭']);
 assert.deepEqual(writes(f),['/api/hanamesh/core/consent/prompt-shown']);}finally{f.unmount();}});
test('the notice action opens the Usage tab (where the switch is) and writes nothing else',async()=>{const f=fixture();try{f.mount();await tick();
 f.toast().props.actions[0].onClick();await tick();assert.deepEqual(f.opened,['usage']);assert.ok(!f.toast(),'no notice');
 assert.deepEqual(writes(f),['/api/hanamesh/core/consent/prompt-shown']);}finally{f.unmount();}});
test('the notice leaves by itself when the Toast completes',async()=>{const f=fixture();try{f.mount();await tick();f.toast().props.onDone();await tick();assert.ok(!f.toast(),'no notice');}finally{f.unmount();}});
test('nothing is shown or marked when the host says the notice is not owed',async()=>{const f=fixture({show:false});try{f.mount();await tick();assert.ok(!f.toast(),'no notice');assert.deepEqual(writes(f),[]);}finally{f.unmount();}});
test('a failed marker write keeps the notice and never touches consent',async()=>{const f=fixture({stampFails:true});try{f.mount();await tick();assert.ok(f.toast());assert.deepEqual(writes(f),['/api/hanamesh/core/consent/prompt-shown']);}finally{f.unmount();}});
test('unmount before the first read settles shows and marks nothing',async()=>{const f=fixture();f.mount();f.unmount();await tick();assert.ok(!f.toast(),'no notice');assert.deepEqual(writes(f),[]);});

test('both enable prompts disclose usage metadata and exclude content in both languages',async()=>{
 const account=await readFile('src/client/account-view.ts','utf8');
 const index=await readFile('src/client/index.ts','utf8');
 for(const source of [account,index])assert.doesNotMatch(source,/只记录用了哪个插件|Only which plugin/i);
 for(const text of [account,index]){
  assert.match(text,/插件或技能.*动作.*时间.*token 用量.*模型调用次数.*模型服务商.*型号名.*不含对话和文件内容/);
  assert.match(text,/plugin or skill.*action.*time.*token usage.*number of model calls.*model provider.*model name.*conversations or file contents/);
 }
 for(const field of ['设备编号和记录编号','device and record IDs','When on, HanaMesh records'])assert.ok(index.includes(field),field);
});
