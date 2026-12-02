import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {SessionController} from '../lib/controller.js';
import {createRouteHandler} from '../lib/routes.js';
import {INITIAL_CORE_SNAPSHOT} from '../lib/contracts.js';
import {memoryStore} from './fixtures/core-store.mjs';

// The DSH locale service as @deepseek-ai/dsh-client-locale exposes it: register(ns, dicts), bind(ns)(key, params) with
// {name} interpolation and a per-key fallback chain that ends in English, getSnapshot().active, subscribe().
function fakeLocale(active) {
  const dicts = new Map(), listeners = new Set();let current = active;
  return {
    register(ns, value) {dicts.set(ns, value);return () => dicts.delete(ns);},
    bind: ns => (key, params) => {
      const chain = current === 'en' ? ['en'] : [current, 'en'];
      const template = chain.map(id => dicts.get(ns)?.[id]?.[key]).find(value => value !== undefined) ?? key;
      return params ? template.replace(/\{(\w+)\}/g, (match, name) => name in params ? String(params[name]) : match) : template;
    },
    getSnapshot: () => ({active: current}),
    subscribe(listener) {listeners.add(listener);return () => listeners.delete(listener);},
    switchTo(id) {current = id;for (const listener of listeners) listener();},
    dicts,
  };
}
async function render(active, state) {
  const memory = memoryStore(INITIAL_CORE_SNAPSHOT);
  const controller = await SessionController.create({serverOrigin: null, websiteOrigin: null}, memory.store);
  const handle = createRouteHandler(controller);
  let current;const React = {
    Fragment: Symbol('Fragment'), createElement: (type, props, ...children) => ({type, props: props ?? {}, children}),
    useState(initial) {const owner = current, index = owner.cursor++;if (!(index in owner.state)) owner.state[index] = initial;return [owner.state[index], next => {owner.state[index] = typeof next === 'function' ? next(owner.state[index]) : next;}];},
    useRef(value) {const owner = current, index = owner.cursor++;if (!(index in owner.state)) owner.state[index] = {current: value};return owner.state[index];},
    useEffect(run) {current.effects.push(run);},
  };
  let plugin;const locale = fakeLocale(active), registered = new Map();
  const sandbox = {URLSearchParams, URL,
    fetch: async (path, init = {}) => path === '/api/hanamesh/core/state' && state ? Response.json(state(controller.state())) : handle(new Request(`http://127.0.0.1:41001${path}`, {...init, headers: {...init.headers, origin: 'http://127.0.0.1:41001', 'sec-fetch-site': 'same-origin'}})),
    document: {visibilityState: 'visible', addEventListener() {}, removeEventListener() {}, createElement: () => ({dataset: {}, remove() {}}), head: {append() {}}},
    window: {__ModuleLoader__: {load: spec => {plugin = spec.factory(name => name === '@deepseek-ai/dsh-client-ui-primitives' ? {Modal() {}} : React);}}, open() {}, addEventListener() {}, removeEventListener() {}, setInterval: () => 1, clearInterval() {}}};
  vm.runInNewContext(await readFile('lib/client.js', 'utf8'), sandbox);
  const ctx = {effect: run => run(), slots: {inject: (_name, run) => run(), register: (spec, component) => {registered.set(`${spec.name}:${spec.id ?? spec.key}`, spec);return () => {};}}};
  plugin.apply({...ctx, inject: (names, run) => run({...ctx, locale, layout: {selectPanel() {}}})});
  const owner = {state: [], cursor: 0, effects: []};
  const draw = () => {current = owner;owner.cursor = 0;owner.effects = [];return plugin.HanaMeshSection({});};
  draw();const cleanups = owner.effects.map(run => run());await new Promise(resolve => setImmediate(resolve));
  const text = node => typeof node === 'string' ? node : node && typeof node === 'object' ? node.children.map(text).join(' ') : '';
  return {locale, text: () => text(draw()), registered, done: async () => {cleanups.forEach(run => run?.());await controller.dispose();}};
}
const cjk = /[一-鿿　-〿＀-￯]/;

test('Core registers its zh and en text under hanamesh.core and renders English when DSH is in English', async t => {
  const view = await render('en', base => ({...base, registrationRecovery: {state: 'failed', message: '设备重新注册或校验尚未完成。', nextAttemptAt: null, principalChanged: false},
    components: [{id: 'usage', label: '使用记录', status: 'failed', version: '0.3.0', requiredRange: '*', reason: 'invalid-record（hanamesh_usage_events）：本地存储记录不符合当前组件的数据格式。', nextStep: '先备份本地数据。'}]}));
  t.after(view.done);
  assert.deepEqual(Object.keys(view.locale.dicts.get('hanamesh.core')), ['zh', 'en']);
  const zh = view.locale.dicts.get('hanamesh.core').zh, en = view.locale.dicts.get('hanamesh.core').en;
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort(), 'every Chinese message has an English one');
  for (const key of Object.keys(zh)) assert.deepEqual((en[key].match(/\{\w+\}/g) ?? []).sort(), (zh[key].match(/\{\w+\}/g) ?? []).sort(), key);
  for (const [key, value] of Object.entries(en)) assert.doesNotMatch(value, cjk, key);
  const text = view.text();
  assert.doesNotMatch(text, cjk, 'no Chinese in the English page, including host-worded recovery and component diagnostics');
  assert.match(text, /Device id: /);assert.match(text, /Restore default/);assert.match(text, /Allow HanaMesh to record and report/);
  assert.match(text, /Usage: version 0\.3\.0 · Needs repair: local stored records don't match this component's data format\. Back up local data first/);
  assert.match(text, /Registering or verifying the device again hasn't finished/);
  assert.equal(view.registered.get('hanamesh.tab:home').label, 'Home');assert.equal(view.registered.get('hanamesh.tab:account').label, 'Account');
});

test('a DSH language switch re-renders Core in the new language; Chinese keeps the host wording', async t => {
  const view = await render('en');
  t.after(view.done);
  assert.match(view.text(), /Server address|Current: /);
  view.locale.switchTo('zh');
  assert.match(view.text(), /当前：未设置（不连接服务端）（出厂默认）/);
});
