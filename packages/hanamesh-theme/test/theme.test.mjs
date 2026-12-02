import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {apply,inject,tokens} from '../src/client.js';
import {siteTokensCss} from '../src/styles.js';

/** Minimal document for the owning stylesheet effect. */
const fakeDocument=()=>{const head=[];return {head:{append(node){head.push(node);node.remove=()=>head.splice(head.indexOf(node),1);}},createElement:()=>({dataset:{}}),nodes:head};};
const withDocument=(run)=>{const previous=globalThis.document,doc=fakeDocument();globalThis.document=doc;try{return run(doc);}finally{globalThis.document=previous;}};
const tokenTable=JSON.parse(await readFile(new URL('../src/tokens.json',import.meta.url),'utf8'));
const components=await readFile(new URL('../src/components.css',import.meta.url),'utf8');

test('A palette uses paired website colors, fonts and consumed radius tokens',()=>{
  assert.deepEqual(inject,['theme']);
  assert.deepEqual(tokens['--dsw-alias-bg-base'],{light:'#f4f6fb',dark:'#06080e'});
  assert.deepEqual(tokens['--dsw-alias-label-primary'],{light:'#0d1424',dark:'#eaf0fb'});
  assert.deepEqual(tokens['--dsw-alias-brand-primary'],{light:'#0891b2',dark:'#22d3ee'});
  for(const [key,value] of Object.entries(tokens)){
    assert.match(key,/^--(dsw|dsh)-/);
    assert.equal(typeof value.light,'string'); assert.equal(typeof value.dark,'string');
    assert(value.light.length&&value.dark.length);
  }
  assert.equal(tokens['--dsw-specific-sidebar-fill'].dark,'#0a0e18');
  assert.equal(tokens['--dsw-specific-input-major'].dark,'#0f1422');
  assert.equal(tokens['--dsw-radius-lg'].dark,'18px');
  assert.match(tokens['--dsh-font-family-text-default'].dark,/PingFang SC/);
  assert.match(tokens['--dsh-font-family-code-default'].light,/Menlo/);
});
test('one owning effect retracts precisely its layer without changing theme preference or settings',()=>withDocument(()=>{
  const calls=[],layers=new Map();let dispose;
  const theme={overrideTokens(source,value){calls.push(source);layers.set(source,value);return()=>layers.delete(source);}};
  layers.set('other-plugin',{keep:true});
  apply({theme,effect(run,label){if(label==='hanamesh-theme:tokens')dispose=run();}});
  assert.deepEqual(calls,['@hanamesh/theme']);assert.equal(layers.get('@hanamesh/theme'),tokens);
  dispose();assert.equal(layers.has('@hanamesh/theme'),false);assert.deepEqual(layers.get('other-plugin'),{keep:true});
  apply({theme,effect(run,label){if(label==='hanamesh-theme:tokens')dispose=run();}});assert.equal(layers.size,2);dispose();assert.equal(layers.size,1);
}));
test('the shared component stylesheet is mounted by its own effect and removed on dispose',()=>withDocument(doc=>{
  const labels=[],disposers=[];
  apply({theme:{overrideTokens:()=>()=>{}},effect(run,label){labels.push(label);disposers.push(run());}});
  assert.deepEqual(labels,['hanamesh-theme:tokens','hanamesh-theme:components']);
  assert.equal(doc.nodes.length,1);const [style]=doc.nodes;
  assert.equal(style.dataset.hanameshTheme,'components');
  // DSH marks dark with body[data-ds-dark-theme]; both palettes come from the one token table.
  assert.match(style.textContent,/body\[data-ds-dark-theme\] \.hm-design\{color-scheme:dark;--status-text:#59d9eb;--bg:#06080e/);
  assert.match(style.textContent,/^\.hm-design\{color-scheme:light;--status-text:#0e7490;--bg:#f4f6fb/);
  assert(style.textContent.endsWith(components));
  for(const dispose of disposers)dispose();assert.equal(doc.nodes.length,0);
}));
test('website tokens.css carries the website design-token values from the same table',()=>{
  const css=siteTokensCss(tokenTable);
  assert.match(css,/^\/\*[^]*?\*\/\n\.hm-design\{color-scheme:dark;--status-text:#59d9eb;--bg:#06080e;/);
  assert.match(css,/:root\[data-theme="light"\] \.hm-design,:root\[data-theme="light"\]\.hm-design\{color-scheme:light;--status-text:#0e7490;--bg:#f4f6fb;/);
  assert.match(css,/@media \(prefers-color-scheme:light\)\{:root:not\(\[data-theme="dark"\]\) \.hm-design/);
  assert.equal(Object.keys(tokenTable.dark).join(),Object.keys(tokenTable.light).join());
  // DSH token layer and website tokens agree on the shared brand accent.
  assert.equal(tokenTable.dark.accent,tokens['--dsw-alias-brand-primary'].dark);assert.equal(tokenTable.light.accent,tokens['--dsw-alias-brand-primary'].light);
});
test('component layer uses tokens only: no literal colors outside tokens.json',()=>{
  assert.doesNotMatch(components.replace(/\/\*[^]*?\*\//g,''),/#[0-9a-f]{3,8}\b|rgba?\(|hsl\(/i);
  for(const used of new Set([...components.matchAll(/var\(--([\w-]+)/g)].map(m=>m[1]))){
    if(['dc'].includes(used))continue; // per-domain color supplied inline by the renderer
    assert(used in tokenTable.dark||used in tokenTable.modeless||used in tokenTable.component,'undefined token --'+used);
  }
});
test('missing override API is an explicit compatibility failure',()=>{
  assert.throws(()=>apply({theme:{},effect(run){run();}}),/HANAMESH_THEME_API_UNAVAILABLE/);
});
test('packed client factory has no duplicated React or host runtime',async()=>{
  const source=await readFile(new URL('../lib/client.js',import.meta.url),'utf8');let factory;
  assert.doesNotMatch(source,/from '\.\/stylesheet\.js'|node:fs/);
  runInNewContext(source,{window:{__ModuleLoader__:{load(record){assert.equal(record.id,'@hanamesh/theme');factory=record.factory;}}}});
  const client=factory(()=>{throw Error('UNEXPECTED_RUNTIME_IMPORT');});
  assert.equal(typeof client.apply,'function');assert.equal(String(client.inject),'theme');
});
