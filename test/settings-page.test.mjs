import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {SessionController} from '../lib/controller.js';
import {createRouteHandler, ROUTES} from '../lib/routes.js';
import {INITIAL_CORE_SNAPSHOT} from '../lib/contracts.js';
import {memoryStore} from './fixtures/core-store.mjs';

// Exercise the shipped callback and registered components. This is a hook/slot
// fixture; real focus, top-layer layout and HTTP data are checked in the host UI.
const DSHModal = function DSHModal() {};
async function clientFixture(fetcher) {
  const slots = new Map();
  const timers = [];
  const clearedTimers = [];
  const windowEvents = new EventTarget();
  const documentEvents = new EventTarget();
  let current;
  let hostQueries = 0;
  const React = {
    Fragment: Symbol('Fragment'),
    createElement: (type, props, ...children) => ({type, props: props ?? {}, children}),
    useState(initial) {
      const owner = current; const index = owner.cursor++;
      if (!(index in owner.state)) owner.state[index] = initial;
      return [owner.state[index], next => { owner.state[index] = next; }];
    },
    useRef(value) {
      const owner = current; const index = owner.cursor++;
      if (!(index in owner.state)) owner.state[index] = {current: value};
      return owner.state[index];
    },
    useEffect(run) { current.effects.push(run); },
  };
  let plugin;
  const sandbox = {
    fetch: fetcher,
    URLSearchParams,
    document: {
      visibilityState: 'visible',
      addEventListener: documentEvents.addEventListener.bind(documentEvents),
      removeEventListener: documentEvents.removeEventListener.bind(documentEvents),
      createElement: () => ({dataset: {}, remove() {}}), head: {append() {}},
      querySelector() { hostQueries++; return null; },
      querySelectorAll() { hostQueries++; return []; },
    },
    window: {__ModuleLoader__: {load: spec => { plugin = spec.factory(name => name === '@deepseek-ai/dsh-client-ui-primitives' ? {Modal: DSHModal} : React); }}, open() {},
      addEventListener: windowEvents.addEventListener.bind(windowEvents),
      removeEventListener: windowEvents.removeEventListener.bind(windowEvents),
      setTimeout() {}, setInterval(run) { timers.push(run); return timers.length; }, clearInterval(id) { clearedTimers.push(id); }},
  };
  vm.runInNewContext(await readFile('lib/client.js', 'utf8'), sandbox);
  plugin.apply({effect: run => run(), slots: {
    inject: (_name, run) => run(),
    register: (spec, component) => { slots.set(spec.name, component); return () => {}; },
  }});
  const mount = (component, props = {}) => {
    const owner = {state: [], cursor: 0, effects: []};
    return {render() { current = owner; owner.cursor = 0; owner.effects = []; return component(props); }, effects: () => owner.effects};
  };
  return {slots, businessSection: plugin.HanaMeshSection, modal: plugin.CoreModal, mount, timers, clearedTimers, hostQueries: () => hostQueries,
    focus: () => windowEvents.dispatchEvent(new Event('focus')),
    visibility(value) { sandbox.document.visibilityState = value; documentEvents.dispatchEvent(new Event('visibilitychange')); },
  };
}
const elements = tree => tree && typeof tree === 'object' ? [tree, ...tree.children.flatMap(elements)] : [];

test('Core configuration uses native plugin detail slots and never registers a settings/footer entry', async () => {
  const f = await clientFixture();
  assert.equal(f.slots.has('settings.section'), false);
  assert.equal(f.slots.has('sidebar.footer.action'), false);
  assert(f.slots.has('plugins.bundle.config'));
  assert(f.slots.has('plugins.row.config'));
  assert(f.slots.has('shell.overlay'));
  assert.equal(f.hostQueries(), 0);
});

const settle = () => new Promise(resolve => setImmediate(resolve));
const switchIn = section => elements(section.render()).find(e => e.type === 'input' && e.props.type === 'checkbox');
const confirmConsent = section => {
  const button = elements(section.render()).find(e => e.type === 'button' && ['确认开启', '确认撤回'].some(label => e.children.includes(label)));
  assert.ok(button, 'all consent writes must follow an explicit review');button.props.onClick();
};
const textIn = tree => typeof tree === 'string' ? tree : tree && typeof tree === 'object' ? tree.children.map(textIn).join(' ') : '';
test('main settings visibly explains registration recovery and its real retry deadline', async t => {
  let state;
  const fixture=await consentSection(path=>path==='/api/hanamesh/core/state'&&state?Response.json(state):undefined);
  t.after(async()=>{fixture.cleanup();await fixture.controller.dispose();});
  state={...fixture.controller.state(),registrationRecovery:{state:'failed',message:'设备重新注册尚未完成，请核对服务端。',nextAttemptAt:'2026-10-16T01:02:03.000Z',principalChanged:false}};
  fixture.f.timers[0]();await settle();
  assert.match(textIn(fixture.section.render()),/设备重新注册尚未完成/);
  const row=elements(fixture.section.render()).find(e=>e.props['data-hanamesh-registration-recovery']==='failed');assert.ok(row);
  assert.ok(elements(row).some(e=>e.type==='time'&&e.props.dateTime==='2026-10-16T01:02:03.000Z'));
});
async function consentSection(override = () => undefined) {
  const memory = memoryStore(INITIAL_CORE_SNAPSHOT);
  const controller = await SessionController.create({serverOrigin: null, websiteOrigin: null}, memory.store);
  const handle = createRouteHandler(controller);
  const f = await clientFixture(async (path, init = {}) => {
    const overridden = override(path, init);
    if (overridden) return overridden;
    return handle(new Request(`http://127.0.0.1:41001${path}`, {...init, headers: {...init.headers, origin: 'http://127.0.0.1:41001', 'sec-fetch-site': 'same-origin'}}));
  });
  const section = f.mount(f.businessSection);
  section.render();
  const cleanups = section.effects().map(run => run());
  await settle();
  return {f, section, controller, memory, cleanup: () => cleanups.forEach(run => run?.())};
}

test('suite repair text shows the safe startup reason and action, and recheck clears it after recovery', async t => {
  const fixture = await consentSection();
  t.after(async () => { fixture.cleanup(); await fixture.controller.dispose(); });
  let repaired = false;
  fixture.controller.attachHealth({getHealth: () => ({revision: 1, mode: repaired ? 'normal' : 'repair', components: [{
    id: 'usage', label: '使用记录', status: repaired ? 'satisfied' : 'failed', version: '0.2.0-rc.27', requiredRange: '>=0.2.0-rc.26 <0.3.0-0',
    reason: repaired ? '正常' : 'invalid-record（hanamesh_usage_events）：本地存储记录不符合当前组件的数据格式。',
    nextStep: repaired ? null : '先备份本地数据，再安装支持此数据格式的组件版本；保留原数据并重新检查。',
  }]}), recheck: async () => { repaired = true; return fixture.controller.service.getHealth(); }});
  fixture.f.timers[0]();
  await settle();
  const failed = textIn(fixture.section.render());
  assert.match(failed, /invalid-record（hanamesh_usage_events）/);
  assert.match(failed, /本地存储记录不符合/);
  assert.match(failed, /先备份本地数据/);
  const button = elements(fixture.section.render()).find(e => e.type === 'button' && e.children.includes('重新检查'));
  button.props.onClick();
  await settle();
  const healthy = textIn(fixture.section.render());
  assert.match(healthy, /使用记录：版本 0\.2\.0-rc\.27 · 已安装/);
  assert.doesNotMatch(healthy, /invalid-record|先备份本地数据/);
});

test('suite repair rows from older providers remain renderable without reason', async t => {
  const fixture = await consentSection();
  t.after(async () => { fixture.cleanup(); await fixture.controller.dispose(); });
  fixture.controller.attachHealth({getHealth: () => ({revision: 1, mode: 'repair', components: [{id: 'usage', label: '使用记录', status: 'failed', version: null, requiredRange: '*', nextStep: 'restore-pinned-component'}]}), recheck: async () => {}});
  fixture.f.timers[0]();
  await settle();
  assert.match(textIn(fixture.section.render()), /使用记录：版本 未知 · 需修复：restore-pinned-component/);
  assert.doesNotMatch(textIn(fixture.section.render()), /undefined/);
});

test('About displays the package release and supported DSH line', async t => {
  const pkg = JSON.parse(await readFile('package.json', 'utf8'));
  const profile = JSON.parse(await readFile('profile/suite.profile.json', 'utf8'));
  assert.equal(pkg.version, '0.3.42');
  assert.equal(profile.version, pkg.version);
  const fixture = await consentSection();
  t.after(async () => { fixture.cleanup(); await fixture.controller.dispose(); });
  assert.ok(textIn(fixture.section.render()).includes(`hanamesh-core ${pkg.version} · 支持 DSH 0.2.x`));
});

async function coreSection(t, config, snapshot = INITIAL_CORE_SNAPSHOT, fetcher = async () => Response.json({}, {status: 404})) {
  const memory = memoryStore(snapshot);
  const controller = await SessionController.create({websiteOrigin: null, ...config}, memory.store, {fetcher});
  t.after(() => controller.dispose());
  const handle = createRouteHandler(controller);
  const requests = [];
  const f = await clientFixture(async (path, init = {}) => {
    requests.push({path, method: init.method ?? 'GET', body: init.body});
    return handle(new Request(`http://127.0.0.1:41001${path}`, {...init, headers: {...init.headers, origin: 'http://127.0.0.1:41001', 'sec-fetch-site': 'same-origin'}}));
  });
  const section = f.mount(f.businessSection);
  section.render();
  const cleanups = section.effects().map(run => run());
  t.after(() => cleanups.forEach(run => run?.()));
  await settle();
  return {f, section, controller, memory, requests};
}
const serverRow = section => elements(section.render()).find(e => e.props['data-hanamesh-core-server']);
const buttonIn = (tree, label) => elements(tree).find(e => e.type === 'button' && textIn(e).includes(label));

test('服务端 row shows the effective address and its source, saves a new one and restores the default', async t => {
  const {section, controller, requests} = await coreSection(t, {serverOrigin: 'https://api.fixture.invalid'});
  let row = serverRow(section);
  assert.ok(row, 'server row is rendered');
  assert.equal(row.props['data-hanamesh-core-server'], 'config');
  assert.match(textIn(row), /https:\/\/api\.fixture\.invalid/);
  assert.match(textIn(row), /出厂默认/);
  const input = () => elements(serverRow(section)).find(e => e.type === 'input');
  input().props.onChange({currentTarget: {value: 'http://127.0.0.1:49151'}});
  buttonIn(serverRow(section), '保存').props.onClick();
  await settle();
  row = serverRow(section);
  assert.equal(row.props['data-hanamesh-core-server'], 'setting');
  assert.match(textIn(row), /你设置的/);
  assert.match(textIn(row), /http:\/\/127\.0\.0\.1:49151/);
  assert.equal(controller.service.getServerOrigin(), 'http://127.0.0.1:49151');
  assert.deepEqual(JSON.parse(requests.find(r => r.path === ROUTES.server).body), {serverOrigin: 'http://127.0.0.1:49151'});

  input().props.onChange({currentTarget: {value: 'http://evil.fixture.invalid'}});
  buttonIn(serverRow(section), '保存').props.onClick();
  await settle();
  assert.match(textIn(serverRow(section)), /地址无效/);
  assert.equal(controller.service.getServerOrigin(), 'http://127.0.0.1:49151', 'an invalid address changes nothing');

  buttonIn(serverRow(section), '恢复默认').props.onClick();
  await settle();
  row = serverRow(section);
  assert.equal(row.props['data-hanamesh-core-server'], 'config');
  assert.match(textIn(row), /出厂默认/);
  assert.doesNotMatch(textIn(row), /地址无效/);
  assert.equal(controller.service.getServerOrigin(), 'https://api.fixture.invalid');
});

test('contribution labels follow contributionWindowDays and an incomplete window is marked as such', async t => {
  const snapshot = {...INITIAL_CORE_SNAPSHOT, consent: {state: 'granted', changedAt: '2026-10-15T00:00:00.000Z'}};
  const fetcher = async url => String(url).includes('/v1/usage/me/contributions')
    ? Response.json({availability: 'unavailable', byHana: [{actions: {install: 1, open: 2, use: 3, uninstall: 0}}]})
    : Response.json({}, {status: 404});
  const {f, section, controller} = await coreSection(t, {serverOrigin: 'https://api.fixture.invalid', contributionWindowDays: 30}, snapshot, fetcher);
  await controller.refreshContributions();
  f.timers[0](); // the regular state poll
  await settle();
  const tree = section.render();
  const text = textIn(tree);
  assert.match(text, /本设备近 30 天贡献事件/);
  assert.match(text, /贡献窗口 30 天/);
  assert.doesNotMatch(text, /近 90 天/);
  assert.match(text, /窗口：近 30 天/);
  assert.match(text, /服务端只保留了这个窗口的一部分记录，数字不完整/);
  assert.match(text, /install 1 · open 2 · use 3/);
});


test('main settings show the actual version for installed, inactive and failed components, and mark unread versions', async t => {
  const fixture = await consentSection();
  t.after(async () => {fixture.cleanup();await fixture.controller.dispose();});
  const components = [
    {id:'usage',label:'使用记录',status:'failed',version:'0.2.0-rc.33',requiredRange:'>=0.2.0-rc.26 <0.3.0-0',reason:'真实加载错误',nextStep:'重新安装'},
    {id:'app-host',label:'应用宿主',status:'inactive',version:'0.6.2',requiredRange:'*',nextStep:null},
    {id:'unknown',label:'未读组件',status:'failed',version:null,requiredRange:'0.9.9',nextStep:null},
  ];
  fixture.controller.attachHealth({getHealth:()=>({revision:1,mode:'repair',components}),recheck:async()=>{}});
  fixture.f.timers[0]();await settle();const text=textIn(fixture.section.render());
  assert.match(text,/使用记录：版本 0\.2\.0-rc\.33 · 需修复：真实加载错误/);
  assert.match(text,/应用宿主：版本 0\.6\.2 · 已安装但未启用/);
  assert.match(text,/未读组件：版本 未知 · 需修复/);
  assert.doesNotMatch(text,/未读组件：版本 0\.9\.9/,'a required range cannot pretend to be the installed version');
  const pkg=JSON.parse(await readFile('package.json','utf8'));assert.ok(text.includes(`HanaMesh Core：版本 ${pkg.version}`));
});

test('Core own page discovers the real source state and offers explicit preserve/disable/custom controls',async t=>{
 const state={protocolVersion:'1',status:'disabled',selection:'configured',registry:null,archiveCount:0,lastError:null,configuration:{configured:null,selection:{mode:'configured'}}};const calls=[];
 const fixture=await consentSection((path,init)=>{if(path!=='/api/hanamesh/core/suite-source')return undefined;calls.push({path,init:init??{}});return Response.json(state)});t.after(async()=>{fixture.cleanup();await fixture.controller.dispose()});
 const element=elements(fixture.section.render()).find(e=>typeof e.type==='function'&&e.props['data-suite-source-section']===true);assert.ok(element,'Core-owned settings must render its source section');
 // Mount the actual shipped component against its own declared source API.
 const page=fixture.f.mount(element.type);page.render();const cleanup=page.effects().map(run=>run());await settle();t.after(()=>cleanup.forEach(f=>f?.()));
 assert.match(textIn(page.render()),/本机套件来源/);assert.match(textIn(page.render()),/未配置/);const controls=elements(page.render());assert(controls.some(e=>e.type==='textarea'&&e.props['aria-label']==='本机来源配置'));assert(controls.some(e=>e.type==='button'&&e.children.includes('停用本机来源')));assert(controls.some(e=>e.type==='button'&&e.children.includes('使用插件配置')));assert.equal(calls[0].path,'/api/hanamesh/core/suite-source');assert.equal(calls.filter(c=>c.init.method==='POST').length,0,'opening page is read-only');
 const input=controls.find(e=>e.type==='textarea');input.props.onChange({currentTarget:{value:'not JSON'}});elements(page.render()).find(e=>e.type==='button'&&e.children.includes('保存本机来源')).props.onClick();await settle();assert.equal(calls.filter(c=>c.init.method==='POST').length,0);assert.match(textIn(page.render()),/CORE_SUITE_SOURCE_CONFIG_INVALID/);
 elements(page.render()).find(e=>e.type==='button'&&e.children.includes('停用本机来源')).props.onClick();await settle();assert.deepEqual(JSON.parse(calls.find(c=>c.init.method==='POST').init.body),{mode:'disabled'});
});


test('Core consent and a host onboarding dialog share the DSH modal mechanism', async () => {
  const f = await clientFixture();
  let closed = 0;
  const core = {type: f.modal, props: {title: '确认数据授权', className: 'hm-core-prompt', onClose: () => closed++}};
  const host = {type: DSHModal, props: {open: true, title: 'Add an API key to get started'}};
  const surface = elements(f.mount(core.type, core.props).render()).find(e => e.type === DSHModal);
  assert.equal(surface.type, host.type);
  assert.equal(surface.props.open, false);
  assert.equal(surface.props.headless, true);
  assert.equal(f.hostQueries(), 0);
  surface.props.onClose();assert.equal(closed, 1);
});

test('a failed registration names the server address in use and offers Restore default when it was set by hand (mini 12-02)', async t => {
  let state;const posts=[];
  const fixture = await consentSection((path, init) => {
    if (path === '/api/hanamesh/core/state' && state) return Response.json(state);
    if (init.method === 'POST' && (path === '/api/hanamesh/core/server' || path === '/api/hanamesh/core/website')) {posts.push([path, JSON.parse(init.body)]);return Response.json(state);}
    return undefined;
  });
  t.after(async () => { fixture.cleanup(); await fixture.controller.dispose(); });
  state = {...fixture.controller.state(), serverOrigin: 'http://127.0.0.1:34440', serverOriginSource: 'setting', configuredServerOrigin: 'https://staging-api.hanamesh.com',
    websiteOrigin: 'http://127.0.0.1:48606', websiteOriginSource: 'setting', configuredWebsiteOrigin: 'https://staging.hanamesh.com',
    registration: {status: 'failed', lastError: 'CORE_UPSTREAM_UNAVAILABLE'}, registrationFailure: {code: 'CORE_UPSTREAM_UNAVAILABLE', persistence: null}};
  fixture.f.timers[0]();await settle();
  const box = elements(fixture.section.render()).find(e => e.props['data-hanamesh-core-server-problem']);
  assert.equal(box.props['data-hanamesh-core-server-problem'], 'setting');assert.equal(box.props.role, 'alert');
  assert.match(textIn(box), /现在用的服务端地址：http:\/\/127\.0\.0\.1:34440（你设置的）/);
  assert.match(textIn(box), /出厂默认是 https:\/\/staging-api\.hanamesh\.com/);
  elements(box).find(e => e.type === 'button' && e.children.includes('恢复默认')).props.onClick();
  await settle();await settle();
  assert.deepEqual(posts, [['/api/hanamesh/core/server', {serverOrigin: null}], ['/api/hanamesh/core/website', {websiteOrigin: null}]]);
  state = {...state, serverOriginSource: 'config', serverOrigin: 'https://staging-api.hanamesh.com'};fixture.f.timers[0]();await settle();
  const fromConfig = elements(fixture.section.render()).find(e => e.props['data-hanamesh-core-server-problem']);
  assert.equal(fromConfig.props['data-hanamesh-core-server-problem'], 'config', 'the packaged address is named too, without a restore button');
  assert.equal(elements(fromConfig).some(e => e.type === 'button'), false);
  state = {...state, registration: {status: 'registered', lastError: null}, registrationFailure: null};fixture.f.timers[0]();await settle();
  assert.equal(elements(fixture.section.render()).some(e => e.props['data-hanamesh-core-server-problem']), false);
});
