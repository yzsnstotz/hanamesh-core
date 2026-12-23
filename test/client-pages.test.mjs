import {runOnPage} from './fixtures/page.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
async function client(react={}){let value;runOnPage(await readFile('lib/client.js','utf8'),{window:{__ModuleLoader__:{load:r=>value=r.factory(()=>react)}}});return value;}
test('Core partitions package addresses and row diagnostics without losing facts',async()=>{
 const api=await client();
 assert.equal(api.corePageShowsRow('configuration','configuration'),true);assert.equal(api.corePageShowsRow('configuration','activity'),false);
 assert.equal(api.corePageShowsRow('diagnostics','activity'),true);
});
test('Core declares one keyed main, self-owned tabs and disposes only its registrations',async()=>{
 const api=await client(),entries=[],released=[];
 const stop=api.registerCorePages({layout:{selectPanel(){}},slots:{inject(_slot,run){return run();},register(options,component){entries.push([options,component]);return()=>released.push([options.name,options.key??options.id]);}}});
 assert.deepEqual(entries.filter(([s])=>s.name==='main').map(([s])=>s.key),['hanamesh-home']);
 assert(entries.some(([s])=>s.name==='sidebar.panellist'&&s.id==='hanamesh-home'&&s.label==='HanaMesh'));
 assert.equal(entries.some(([s])=>['root','sidebar','conversation'].includes(s.name)),false);
 assert.equal(entries.find(([s])=>s.key==='hanamesh-home')[0].children['hanamesh.tab'].kind,'list');
 assert.deepEqual(entries.filter(([s])=>s.name==='hanamesh.tab').map(([s])=>s.id),['home','points','account']);
 stop();
 assert.deepEqual(released,[
  ['sidebar.panellist','hanamesh-home'],
  ['hanamesh.tab','account'],
  ['hanamesh.tab','points'],
  ['hanamesh.tab','home'],
  ['main','hanamesh-home'],
 ]);
});
test('home reads the shared Core facts (state, points, local Usage) and writes nothing on open',async()=>{
 let api;const effects=[],requests=[],entries=[];
 const react={createElement:(type,props,...children)=>({type,props:props??{},children}),useState:value=>[typeof value==='function'?value():value,()=>{}],useRef:value=>({current:value}),useEffect:run=>effects.push(run)};
 runOnPage(await readFile('lib/client.js','utf8'),{window:{__ModuleLoader__:{load:r=>api=r.factory(()=>react)},addEventListener(){},removeEventListener(){},setInterval(){return 1;},clearInterval(){}},fetch:async(path,init)=>{requests.push({path,init});return Response.json({consent:{state:'withheld'},session:{bound:false},components:[]});}});
 const stop=api.registerCorePages({layout:{selectPanel(){}},slots:{inject(_name,run){return run();},register(spec,component){entries.push([spec,component]);return()=>{};}}});
 const home=entries.find(([spec])=>spec.name==='hanamesh.tab'&&spec.id==='home');assert.equal(home[0].children,undefined,'the overview declares no child slots');
 home[1]({version:1,navigateTab(){},openPlugins(){},requestConsent:async()=>false});
 const releases=effects.map(run=>run());await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(requests.map(row=>row.path).sort(),['/api/hanamesh/core/points','/api/hanamesh/core/state','/api/hanamesh/usage/panel']);assert(requests.every(row=>!row.init?.method));
 for(const release of releases)release?.();stop();
});
