import {runOnPage} from './fixtures/page.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

// CXI1 (12-02): one HanaMesh entry with Overview / Market / Usage / Account & device tabs (CXD1 design).
// Renders registerCorePages -> main renderSlot -> the registered tabs with real hooks, effects and native Modal admission.
const nodes = tree => tree && typeof tree === 'object' ? [tree, ...(tree.children ?? []).flatMap(nodes)] : [];
const text = tree => tree == null ? '' : typeof tree === 'object' ? (tree.children ?? []).map(text).join(' ') : String(tree);
const settle = async () => {for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve));};
const baseState = () => ({deviceId: 'Z9Sm4JDSabcdefghijklmnopq2', identity: {status: 'shared', source: null, location: '/fixture', reason: null, detail: null, replacedDeviceIds: []},
  consent: {state: 'withheld'}, registration: {status: 'unregistered', lastError: null, registeredAt: null}, registrationFailure: null, registrationRecovery: null,
  session: {bound: false}, account: null, serverOrigin: 'https://api.fixture.invalid', serverOriginSource: 'config', configuredServerOrigin: 'https://api.fixture.invalid',
  websiteOrigin: 'https://web.fixture.invalid', websiteOriginSource: 'config', websiteBinding: {ready: true, reason: null, message: null},
  health: {mode: 'normal', fault: null}, components: [], contributions: {status: 'unavailable', reason: 'CONSENT_WITHHELD'}, configuration: {clientPollIntervalMs: 10000, pointsRefreshMs: 60000}});
const boundState = () => ({...baseState(), consent: {state: 'granted'}, registration: {status: 'registered', lastError: null, registeredAt: '2026-12-02T04:56:00.000Z'},
  session: {bound: true}, account: {provider: 'github', displayName: 'leo'}, contributions: {status: 'ready', windowDays: 90, availability: 'available', actions: {install: 2, open: 5, use: 3, uninstall: 0}}});
const points = (hanas = []) => ({status: 'ready', reason: null, totalPoints: hanas.reduce((sum, row) => sum + row.points, 0), pendingTotal: 0, hanas, bound: true, configuration: {pointsRefreshMs: 60000}});
const hana = (id, name, value) => ({hanaId: id, displayName: name, points: value, pending: 0, breakdown: {install: 0, open: 0, use: value, claimBonus: 0, creatorMirror: 0, launchInitiator: 0}});

async function fixture({state = baseState(), routes = () => undefined, extraTabs = [], settings = false, connection, open = () => {}} = {}) {
  let api, current, tree, pending = false, alive = true;
  const owners = new Map(), ledger = [], timers = new Map(), calls = [], windowEvents = new Map(), documentEvents = new Map(), copied = [];
  let nextTimer = 0, live = state;
  const events = map => ({addEventListener(name, fn) {if (!map.has(name)) map.set(name, new Set());map.get(name).add(fn);}, removeEventListener(name, fn) {map.get(name)?.delete(fn);}});
  const document = {visibilityState: 'visible', body: {}, ...events(documentEvents)};
  const DSHModal = function DSHModal() {};
  const schedule = () => {if (alive && !pending) {pending = true;queueMicrotask(() => {pending = false;if (alive) render();});}};
  const React = {Fragment: Symbol('Fragment'), createElement: (type, props, ...children) => ({type, props: props ?? {}, children: children.flat(Infinity)}),
    useState(initial) {const o = current, i = o.cursor++;if (!(i in o.hooks)) o.hooks[i] = typeof initial === 'function' ? initial() : initial;return [o.hooks[i], value => {const next = typeof value === 'function' ? value(o.hooks[i]) : value;if (!Object.is(next, o.hooks[i])) {o.hooks[i] = next;schedule();}}];},
    useRef(initial) {const o = current, i = o.cursor++;return o.hooks[i] ??= {current: initial};},
    useEffect(run, deps) {const o = current, i = o.cursor++, old = o.hooks[i];if (!old || !deps || deps.some((v, j) => v !== old.deps[j])) o.effects.push(() => {old?.cleanup?.();o.hooks[i] = {deps, cleanup: run()};});},
  };
  class IO {constructor(fn) {this.fn = fn;} observe() {} disconnect() {}}
  class MO {constructor(fn) {this.fn = fn;} observe() {} disconnect() {}}
  const sandbox = {queueMicrotask, AbortController, URL, URLSearchParams, IntersectionObserver: IO, MutationObserver: MO, document, navigator: {clipboard: {writeText: async value => {copied.push(value);}}},
    window: {...events(windowEvents), setInterval(fn, ms) {const id = ++nextTimer;timers.set(id, {fn, ms});return id;}, clearInterval(id) {timers.delete(id);}, setTimeout(fn, ms) {const id = ++nextTimer;timers.set(id, {ms, fn() {timers.delete(id);fn();}});return id;}, clearTimeout(id) {timers.delete(id);}, open,
      __ModuleLoader__: {load: spec => {api = spec.factory(name => name === 'react' ? React : {Modal: DSHModal, isBehindModal: () => false});}}},
    fetch: async (path, options = {}) => {
      const method = options.method ?? 'GET';calls.push({path, method, body: options.body ? JSON.parse(options.body) : undefined});
      const custom = await routes(path, options, {get state() {return live;}, set state(value) {live = value;}});
      if (custom) return custom;
      if (path === '/api/hanamesh/core/state' || path === '/api/hanamesh/core/refresh') return Response.json(live);
      if (path === '/api/hanamesh/core/points') return Response.json(live.consent.state === 'granted' ? points() : {...points(), status: 'unavailable', reason: 'CONSENT_WITHHELD'});
      if (path === '/api/hanamesh/usage/panel') return Response.json({total: 39, outbox: {pending: 0, sent: 28, duplicate: 0, rejected: 11, lastUploadAt: '2026-12-02T04:52:00.000Z'}});
      if (path.startsWith('/api/hanamesh/core/account-view?')) {
        const section=new URL(path,'http://fixture.invalid').searchParams.get('section');
        return Response.json({
          account:{account:{displayName:'Leo',principalId:'fixture-account'}},
          methods:{methods:['github','passkey'],emailVerified:true},
          devices:{devices:[{deviceId:'another-fixture',label:{hostname:'Another device'},registeredAt:'2026-12-01T10:00:00Z'}]},
          wallets:{wallets:[]},agents:{agents:[]},saved:{items:[]},following:{items:[]},
        }[section]??{items:[]});
      }
      if (path === '/api/hanamesh/core/open-external') return Response.json({opened: true});
      if (path === '/api/hanamesh/core/bind-link') return Response.json({url: 'https://web.fixture.invalid/me/bind#c'});
      if (path === '/api/hanamesh/core/consent' && method === 'POST') {live = {...live, consent: {state: JSON.parse(options.body).state}};return Response.json({state: live.consent.state});}
      if (path === '/api/hanamesh/core/server' && method === 'POST') {live = {...live, serverOrigin: 'https://api.fixture.invalid', serverOriginSource: 'config', registration: {status: 'unregistered', lastError: null}, registrationFailure: null};return Response.json(live);}
      if (path === '/api/hanamesh/core/device/register' && method === 'POST') return Response.json({ok: true});
      assert.fail('unexpected request ' + method + ' ' + path);
    }};
  runOnPage(await readFile('lib/client.js', 'utf8'), sandbox);
  const slots = {inject: (_name, fn) => fn(), register: (options, component) => {const row = {options, component};ledger.push(row);return () => ledger.splice(ledger.indexOf(row), 1);},
    entriesOfSlot: name => ledger.filter(row => row.options.name === name).sort((a, b) => (a.options.order ?? 0) - (b.options.order ?? 0)), snapshot: name => name === 'plugins.tab' ? [{}] : [], subscribe: () => () => {}};
  api.apply({slots, connection, effect() {}});
  const panels = [];const release = api.registerCorePages({slots, layout: {selectPanel(id) {panels.push(id);}}});
  for (const tab of extraTabs) slots.register({name: 'hanamesh.tab', ...tab}, tab.component ?? (() => null));
  const owners_ = [];
  const renderSlot = (name, owner, options = {}) => {owners_.push(owner);return ledger.filter(row => row.options.name === name && (!options.only || row.options.id === options.only)).map(row => React.createElement(row.component, {...owner, renderSlot}));};
  const releaseSettings = api.registerCoreSettings({slots});
  const root = settings ? React.createElement(ledger.find(row => row.options.name === 'settings.section').component, {close() {}}) : ledger.find(row => row.options.name === 'main').component({renderSlot});
  function render() {
    const seen = new Set(), effects = [];
    function walk(node, path) {
      if (Array.isArray(node)) return {children: node.map((child, i) => walk(child, path + '.' + i))};
      if (!node || typeof node !== 'object') return node;
      if (node.type === DSHModal) return {...node, children: node.props.open ? node.children.map((child, i) => walk(child, path + '.modal.' + i)) : []};
      if (typeof node.type === 'function') {const key = path + ':' + node.type.name;seen.add(key);let o = owners.get(key);if (!o) owners.set(key, o = {cursor: 0, hooks: [], effects: []});current = o;o.cursor = 0;const result = node.type({...node.props, children: node.children});effects.push(...o.effects.splice(0));return {...node, children: [walk(result, path + '.render')]};}
      if (node.props?.ref) node.props.ref.current ??= {isConnected: true, ownerDocument: document};
      return {...node, children: (node.children ?? []).map((child, i) => walk(child, path + '.' + i))};
    }
    tree = walk(root, 'main');
    for (const [key, o] of owners) if (!seen.has(key)) {for (const h of o.hooks) h?.cleanup?.();owners.delete(key);}
    for (const effect of effects) effect();
  }
  const button = label => {const buttons = nodes(tree).filter(n => n.type === 'button');const result = buttons.find(n => text(n).trim() === label) ?? buttons.find(n => text(n).trim().includes(label));assert.ok(result, 'button ' + label + ' exists');return result;};
  render();await settle();
  const fire = (map, name) => {for (const fn of map.get(name) ?? []) fn();};
  return {DSHModal, panels, calls, timers, copied, tree: () => tree, text: () => text(tree), button, owner: () => owners_.at(-1),
    setState(value) {live = value;},
    tabs: () => nodes(tree).filter(n => n.props?.role === 'tab').map(n => text(n).trim()),
    async select(label) {const tab = nodes(tree).find(n => n.props?.role === 'tab' && text(n).trim() === label);assert.ok(tab, 'tab ' + label);tab.props.onClick();await settle();},
    async click(label) {button(label).props.onClick();await settle();},
    async tick(ms) {for (const [id, t] of [...timers]) if (t.ms === ms && timers.has(id)) t.fn();await settle();},
    async windowEvent(name) {fire(windowEvents, name);await settle();},
    find: predicate => nodes(tree).find(predicate),
    unmount() {if (!alive) return;alive = false;for (const o of owners.values()) for (const h of o.hooks) h?.cleanup?.();owners.clear();release();releaseSettings();},
    listenerCount: () => [...windowEvents.values(), ...documentEvents.values()].reduce((sum, s) => sum + s.size, 0)};
}
const card = (f, id) => text(f.find(n => n.props?.['data-hanamesh-card'] === id));

test('CXI1 one entry: Core tabs are 概览 and 账号与设备 around the modules\' own Market and Usage tabs', async () => {
  const f = await fixture({extraTabs: [{id: 'market', label: '市场', order: 10}, {id: 'usage', label: '使用记录', order: 20}]});
  try {
    assert.deepEqual(f.tabs(), ['概览', '市场', '积分与代币', '使用记录', '账号与设备']);
    const owner = f.owner();assert.equal(owner.version, 1);for (const key of ['navigateTab', 'openPlugins', 'requestConsent']) assert.equal(typeof owner[key], 'function', key);
    await f.select('使用记录');assert.equal(f.find(n => n.props?.role === 'tab' && n.props['aria-selected'] === true).props.id, 'hm-tab-usage');
  } finally {f.unmount();assert.equal(f.timers.size, 0);assert.equal(f.listenerCount(), 0);}
});

test('CXI1 new user overview: four status cards and the three-step start, consent first and binding gated on registration', async () => {
  const f = await fixture({extraTabs: [{id: 'market', label: '市场', order: 10}, {id: 'usage', label: '使用记录', order: 20}]});
  try {
    assert.match(card(f, 'account'), /未绑定.*绑定后积分记到你的账号/);
    assert.match(card(f, 'points'), /—.*开启使用记录后开始累计/);
    assert.match(card(f, 'device'), /待注册.*开启使用记录后自动完成/);
    assert.match(card(f, 'usage'), /未开启.*开启后才会记录和累计积分/);
    const guide = f.find(n => n.props?.['data-hanamesh-guide']);assert.equal(guide.props['data-hanamesh-guide'], 'consent');
    assert.deepEqual(nodes(guide).filter(n => n.type === 'li').map(n => n.props['data-step']), ['consent', 'bind', 'plugin']);
    assert.equal(f.button('去网站绑定').props.disabled, true, 'binding needs a registered device');
    assert.equal(f.find(n => n.props?.className === 'hm-core-pill hm-core-pill-connected'), undefined, 'an unregistered device has not reached the server');
    await f.click('去市场');assert.equal(f.find(n => n.props?.role === 'tab' && n.props['aria-selected'] === true).props.id, 'hm-tab-market');
    await f.select('概览');await f.click('使用记录');
    assert.ok(f.calls.every(c => c.method === 'GET'), 'opening the overview never writes');
  } finally {f.unmount();}
});

test('CXI1 consent stays Core\'s: requestConsent opens Core\'s review; cancel writes nothing, confirm writes once and reads back', async () => {
  const f = await fixture();
  try {
    await f.click('开启');
    assert.match(f.text(), /确认数据授权.*上报目的地：https:\/\/api\.fixture\.invalid/);
    await f.click('取消');assert.equal(f.calls.filter(c => c.path === '/api/hanamesh/core/consent').length, 0);assert.doesNotMatch(f.text(), /确认数据授权/);
    void f.owner().requestConsent('granted');await settle();
    f.find(n => n.type === f.DSHModal || n.props?.title === '确认数据授权').props.onClose();await settle();
    assert.doesNotMatch(f.text(), /确认数据授权/);assert.equal(f.calls.filter(c => c.path === '/api/hanamesh/core/consent').length, 0, 'Esc closes without a write');
    let answer;void f.owner().requestConsent('granted').then(value => {answer = value;});await settle();
    const confirm = f.button('确认开启');confirm.props.onClick();confirm.props.onClick();await settle();
    assert.equal(answer, true);
    assert.deepEqual(f.calls.filter(c => c.path === '/api/hanamesh/core/consent').map(c => c.body), [{state: 'granted'}]);
    assert.match(card(f, 'usage'), /正常上报/);
    assert.equal(f.find(n => n.props?.['data-hanamesh-guide'])?.props['data-hanamesh-guide'], 'bind');
  } finally {f.unmount();}
});

test('CXI1 consent is not claimed when the readback disagrees or the write fails', async () => {
  for (const [route, pattern] of [[(path, init) => path === '/api/hanamesh/core/consent' && init.method === 'POST' ? Response.json({state: 'granted'}) : undefined, /授权保存未确认.*CORE_CONSENT_NOT_CONFIRMED/],
    [(path, init) => path === '/api/hanamesh/core/consent' && init.method === 'POST' ? Response.json({error: {code: 'CORE_STORAGE_UNAVAILABLE'}}, {status: 503}) : undefined, /授权保存未确认.*CORE_STORAGE_UNAVAILABLE/]]) {
    const f = await fixture({routes: route});
    try {
      let answer;void f.owner().requestConsent('granted').then(value => {answer = value;});await settle();
      await f.click('确认开启');
      assert.equal(answer, false);assert.match(f.text(), pattern);assert.match(card(f, 'usage'), /未开启/);
    } finally {f.unmount();}
  }
});

test('CLX1 bound overview keeps account and upload cards and opens the split points table locally', async () => {
  const f = await fixture({state: boundState(), routes: path => path === '/api/hanamesh/core/points' ? Response.json(points([{...hana('h1', 'dsh-meeting-memo', 380),userPoints:{total:380},creatorReward:{total:0}}, {...hana('h2', 'dsh-session-flow', 620),userPoints:{total:600},creatorReward:{total:20}}])) : undefined});
  try {
    assert.match(card(f, 'account'), /已绑定.*GitHub · leo/);
    assert.match(card(f, 'points'), /1,000.*来自 2 个插件/);
    assert.match(card(f, 'device'), /已注册.*设备号 Z9Sm4JDS…/);
    assert.match(card(f, 'usage'), /正常上报.*最近 .* · 等待 0/);
    assert.equal(f.find(n => n.props?.['data-hanamesh-guide']), undefined, 'all three steps done');
    assert.deepEqual(nodes(f.find(n => n.props?.['data-hanamesh-points'])).filter(n => n.type === 'td').map(n => text(n).trim()), ['dsh-session-flow','600','20','0','dsh-meeting-memo','380','0','0']);
    assert.match(f.find(n => n.props?.['data-hanamesh-connection']).props['data-hanamesh-connection'], /^connected$/);
    await f.click('ⓘ');await f.click('全部积分');
    assert.equal(f.find(n=>n.props?.['aria-selected']===true).props.id,'hm-tab-points');
    assert.deepEqual(f.calls.filter(c => c.path === '/api/hanamesh/core/open-external').map(c => c.body.url), ['https://web.fixture.invalid/how-it-works']);
  } finally {f.unmount();}
});

test('Points and tokens discards expanded pages and cursors when the server changes', async () => {
  const first = boundState();
  const second = {...first, serverOrigin: 'https://other.fixture.invalid'};
  const f = await fixture({state: first, routes: (path, _options, scope) => {
    if (!path.startsWith('/api/hanamesh/core/account-view?')) return;
    const {searchParams} = new URL(path, 'https://fixture.invalid');
    const section = searchParams.get('section');
    const cursor = searchParams.get('cursor');
    if (section === 'authors') return Response.json({items: [{state: 'claimed', githubRepo: cursor ? 'first-expanded-author' : (scope.state.serverOrigin === first.serverOrigin ? 'first-author' : 'second-author')}], nextCursor: cursor ? 'first-authors-third' : 'authors-next'});
    if (section === 'claimDetails') return Response.json({items: [{assetAddress: cursor ? 'second-expanded-token' : 'initial-token'}], nextCursor: cursor ? null : 'claims-next'});
  }});
  const section = id => f.find(node => node.props?.id === `hm-view-${id}`);
  const more = id => nodes(section(id)).find(node => node.type === 'button' && text(node).trim() === '加载更多');
  try {
    await f.select('积分与代币');
    more('authors').props.onClick();await settle();
    assert.match(text(section('authors')), /first-expanded-author/);
    f.setState(second);await f.windowEvent('focus');
    more('claims').props.onClick();await settle();
    assert.match(text(section('claims')), /second-expanded-token/);
    assert.match(text(section('authors')), /second-author/);
    assert.doesNotMatch(text(section('authors')), /first-expanded-author/);
    more('authors').props.onClick();await settle();
    const authorReads = f.calls.map(call => new URL(call.path, 'https://fixture.invalid').searchParams).filter(params => params.get('section') === 'authors');
    assert.deepEqual(authorReads.flatMap(params => params.has('cursor') ? [params.get('cursor')] : []), ['authors-next', 'authors-next']);
  } finally {f.unmount();}
});

test('returning from website actions refreshes the mounted account and token views', async () => {
  let accountChanged=false,tokensChanged=false;
  const f=await fixture({state:boundState(),routes:path=>{
    if(!path.startsWith('/api/hanamesh/core/account-view?'))return;
    const params=new URL(path,'https://fixture.invalid').searchParams;
    switch(params.get('section')){
      case 'wallets':return Response.json({wallets:[{address:accountChanged?'wallet-after':'wallet-before'}]});
      case 'methods':return Response.json({methods:[accountChanged?'google':'github']});
      case 'claimDetails':return Response.json({items:[{assetAddress:tokensChanged?'claim-after':params.has('cursor')?'claim-expanded':'claim-before'}],nextCursor:tokensChanged||params.has('cursor')?null:'claims-next'});
      case 'issued':return Response.json({items:[{symbol:tokensChanged?'ISSUER-AFTER':'ISSUER-BEFORE'}],totalIssued:1});
    }
  }});
  const section=id=>f.find(node=>node.props?.id===`hm-view-${id}`);
  try{
    await f.select('账号与设备');
    assert.match(text(section('wallets')),/wallet-before/);
    await f.click('添加、设主或解绑');
    accountChanged=true;
    await f.windowEvent('focus');
    assert.match(text(section('wallets')),/wallet-after/);
    assert.match(text(section('account')),/Google/);
    assert.doesNotMatch(text(section('wallets')),/wallet-before/);
    await f.select('积分与代币');
    nodes(section('claims')).find(node=>node.type==='button'&&text(node).trim()==='加载更多').props.onClick();
    await settle();
    assert.match(text(section('claims')),/claim-expanded/);
    await f.click('去网站领取');
    tokensChanged=true;
    await f.windowEvent('focus');
    assert.match(text(section('claims')),/claim-after/);
    assert.doesNotMatch(text(section('claims')),/claim-before|claim-expanded/);
    assert.match(text(section('issued')),/ISSUER-AFTER/);
  }finally{f.unmount();}
});

test('CXI1 unreachable server: every tab shows the address in use, and a hand-set address restores to the default in one click', async () => {
  const state = {...boundState(), serverOrigin: 'http://127.0.0.1:34440', serverOriginSource: 'setting', registration: {status: 'failed', lastError: 'CORE_UPSTREAM_UNAVAILABLE'}, registrationFailure: {code: 'CORE_UPSTREAM_UNAVAILABLE', status: 503, persistence: null}};
  const f = await fixture({state, routes: path => path === '/api/hanamesh/usage/panel' ? Response.json({total: 42, outbox: {pending: 3, sent: 28, duplicate: 0, rejected: 11, lastUploadAt: null}}) : undefined});
  try {
    const banner = () => f.find(n => n.props?.['data-hanamesh-banner'] === 'unreachable');
    assert.match(text(banner()), /连不上 HanaMesh 服务器.*自定义地址 http:\/\/127\.0\.0\.1:34440.*连上后自动补报/);
    assert.equal(f.find(n => n.props?.['data-hanamesh-connection']).props['data-hanamesh-connection'], 'unreachable');
    assert.match(card(f, 'device'), /注册失败/);assert.match(card(f, 'usage'), /暂存在本机.*3 条连上后自动补报/);
    await f.select('账号与设备');assert.ok(banner(), 'the banner belongs to the page, not one tab');
    await f.click('恢复默认地址');
    assert.deepEqual(f.calls.filter(c => c.method === 'POST' && c.path === '/api/hanamesh/core/server').map(c => c.body), [{serverOrigin: null}]);
    assert.equal(banner(), undefined);
  } finally {f.unmount();}
});

test('CXI1 offline: the browser offline signal shows a status banner and the pill; back online refreshes', async () => {
  const f = await fixture({state: boundState()});
  try {
    await f.windowEvent('offline');
    assert.match(text(f.find(n => n.props?.['data-hanamesh-banner'] === 'offline')), /现在离线.*本机记录照常保存/);
    assert.equal(f.find(n => n.props?.['data-hanamesh-connection']).props['data-hanamesh-connection'], 'offline');
    assert.match(card(f, 'usage'), /正常上报/, 'nothing waiting: offline keeps nothing back');
    const refreshes = f.calls.filter(c => c.path === '/api/hanamesh/core/refresh').length;
    await f.windowEvent('online');
    assert.equal(f.find(n => n.props?.['data-hanamesh-banner'] === 'offline'), undefined);
    assert.equal(f.calls.filter(c => c.path === '/api/hanamesh/core/refresh').length, refreshes + 1);
  } finally {f.unmount();}
});

test('CLX1 preserves the binding gate and renders the bound account and its devices locally', async () => {
  const f = await fixture();
  try {
    await f.select('账号与设备');
    assert.match(f.text(), /还没开始：先开启使用记录，再绑定账号/);assert.equal(f.find(n => n.props?.['data-hanamesh-gate']).props['data-hanamesh-gate'], 'consent');
    assert.equal(f.button('开启使用记录').props.disabled, undefined, 'OND1: the bind card itself offers the missing first step (no dead end)');
    assert.doesNotMatch(f.text(), /邮箱绑定/);
    f.setState({...baseState(), consent: {state: 'granted'}, registration: {status: 'registered', lastError: null, registeredAt: '2026-12-02T04:56:00.000Z'}});
    await f.windowEvent('focus');
    assert.equal(f.button('去网站绑定').props.disabled, false);
    await f.click('去网站绑定');assert.deepEqual(f.calls.filter(c => c.path === '/api/hanamesh/core/bind-link').map(c => c.method), ['POST']);
    f.setState(boundState());await f.windowEvent('focus');
    assert.equal(f.find(n => n.props?.['data-hanamesh-core-account']).props['data-hanamesh-core-account'], 'leo');
    assert.match(f.text(), /fixture-account/);
    assert.match(f.text(), /GitHub.*通行密钥/);
    assert.match(f.text(), /Another device/);
    assert.match(f.text(), /本机只能代表自己/);
    await f.click('添加或移除登录方式');await f.click('撤回原始记录');
    assert.deepEqual(f.calls.filter(c => c.path === '/api/hanamesh/core/open-external').map(c => c.body.url), ['https://web.fixture.invalid/me/bind#c', 'https://web.fixture.invalid/me/account', 'https://web.fixture.invalid/me/devices']);
  } finally {f.unmount();}
});

test('CXI1 account tab: this device shows its id (copyable), registration time and the server in use', async () => {
  const f = await fixture({state: boundState()});
  try {
    await f.select('账号与设备');
    const device = f.find(n => n.props?.['data-hanamesh-core-device']);
    assert.equal(device.props['data-hanamesh-core-device'], 'Z9Sm4JDSabcdefghijklmnopq2');
    assert.match(text(device), /设备号 · 本机 +Z9Sm4JDS…q2.*注册时间 +\S+.*服务器 +默认/);
    await f.click('复制');assert.deepEqual(f.copied, ['Z9Sm4JDSabcdefghijklmnopq2']);assert.match(f.text(), /已复制/);
    assert.match(text(device), /在「设置 → HanaMesh」里修改/);assert.doesNotMatch(f.text(), /重试注册|恢复默认地址/);
  } finally {f.unmount();}
});

test('CXI1 a broken shared identity is one error banner with its location and the reload action, on every tab', async () => {
  const state = {...baseState(), deviceId: null, session: null, identity: {status: 'failed', source: null, location: '/fixture/identity/device.json', reason: 'CORE_DEVICE_CORRUPT', detail: null, replacedDeviceIds: []}};
  const f = await fixture({state});
  try {
    assert.match(card(f, 'device'), /设备身份异常/);
    const banner = () => text(f.find(n => n.props?.['data-hanamesh-banner'] === 'identity'));
    assert.match(banner(), /本机设备身份不可用.*设备身份文件已损坏.*\/fixture\/identity\/device\.json/);
    await f.select('账号与设备');assert.match(banner(), /device\.json/);assert.doesNotMatch(f.text(), /不会自动新建身份/);
    await f.click('重新读取设备身份');assert.ok(f.calls.some(c => c.path === '/api/hanamesh/core/refresh' && c.method === 'POST'));
  } finally {f.unmount();}
});

test('CXI1 the shared read: returning from the website (focus or visible) bypasses caches; unmount leaves no timers or listeners', async () => {
  const f = await fixture();
  try {
    const reads = () => f.calls.filter(c => c.path === '/api/hanamesh/core/refresh').length;
    assert.equal(reads(), 0);
    for (let i = 0; i < 3; i++) await f.windowEvent('focus');
    assert.equal(reads(), 3);
    assert.ok([...f.timers.values()].some(t => t.ms === 10000), 'polls at the host clientPollIntervalMs');
    assert.ok([...f.timers.values()].some(t => t.ms === 60000), 'reads points at the host pointsRefreshMs');
    assert.equal(f.calls.filter(c => c.path === '/api/hanamesh/core/state').length, 1, 'shell and overview share one read');
  } finally {f.unmount();assert.equal(f.timers.size, 0);assert.equal(f.listenerCount(), 0);}
});

test('CXI1 an unregistered device reads as not linked (it cannot be bound yet), and points wait for registration, not consent', async () => {
  const f = await fixture({state: {...baseState(), session: {bound: null}, consent: {state: 'granted'}}, routes: path => path === '/api/hanamesh/core/points' ? Response.json({...points(), status: 'unavailable', reason: 'NOT_REGISTERED'}) : undefined});
  try {
    assert.match(card(f, 'account'), /未绑定/);assert.match(card(f, 'points'), /设备注册后开始累计/);
    await f.select('账号与设备');assert.match(f.text(), /这台设备还没绑定账号/);assert.doesNotMatch(f.text(), /正在读取/);
  } finally {f.unmount();}
});

test('CXI1 overview usage card reads the Usage projection and never presents a missing Usage as zero', async () => {
  const f = await fixture({state: boundState(), routes: path => path === '/api/hanamesh/usage/panel' ? new Response('', {status: 404}) : undefined});
  try {assert.match(card(f, 'usage'), /—.*Usage/);assert.doesNotMatch(card(f, 'usage'), /\b0\b/);} finally {f.unmount();}
});

test('CXI1 readLocalUsage: only well-formed Usage counts become numbers; a missing service is "missing", never zero', async () => {
  let api;runOnPage(await readFile('lib/client.js', 'utf8'), {window: {__ModuleLoader__: {load: spec => {api = spec.factory(() => ({}));}}}});
  const read = async response => JSON.parse(JSON.stringify(await api.readLocalUsage(async () => response)));
  assert.deepEqual(await read(Response.json({total: 39, outbox: {pending: 0, sent: 27, duplicate: 1, rejected: 11, lastUploadAt: '2026-12-02T04:52:00.000Z'}})), {status: 'ready', total: 39, pending: 0, sent: 28, rejected: 11, lastUploadAt: '2026-12-02T04:52:00.000Z'});
  for (const status of [404, 503]) assert.deepEqual(await read(new Response('', {status})), {status: 'missing'});
  assert.deepEqual(await read(new Response('', {status: 500})), {status: 'unavailable'});
  for (const body of [{total: -1, outbox: {pending: 0, sent: 0, rejected: 0}}, {total: 1, outbox: {pending: '3', sent: 0, rejected: 0}}, {total: 1}]) assert.deepEqual(await read(Response.json(body)), {status: 'unavailable'});
  assert.deepEqual(JSON.parse(JSON.stringify(await api.readLocalUsage(async () => {throw new Error('offline');}))), {status: 'unavailable'});
});

test('CXI1 Settings → HanaMesh: one DSH settings section with the server and website addresses (default / custom) and restore default', async () => {
  const f = await fixture({settings: true, routes: async (path, init, live) => {
    if (path === '/api/hanamesh/core/server' && init.method === 'POST') {
      const {serverOrigin} = JSON.parse(init.body);
      if (serverOrigin === 'ftp://bad') return Response.json({error: {code: 'CORE_ORIGIN_REJECTED'}}, {status: 400});
      live.state = {...live.state, serverOrigin: serverOrigin ?? 'https://api.fixture.invalid', serverOriginSource: serverOrigin ? 'setting' : 'config'};return Response.json(live.state);
    }
    if (path === '/api/hanamesh/core/website' && init.method === 'POST') {const {websiteOrigin} = JSON.parse(init.body);live.state = {...live.state, websiteOrigin: websiteOrigin ?? 'https://web.fixture.invalid', websiteOriginSource: websiteOrigin ? 'setting' : 'config'};return Response.json(live.state);}
  }});
  try {
    const field = kind => f.find(n => n.props?.[`data-hanamesh-core-${kind}`]);
    const input = kind => nodes(field(kind)).find(n => n.type === 'input');
    const select = kind => nodes(field(kind)).find(n => n.type === 'select');
    assert.match(text(field('server')), /服务器地址.*默认.*自定义.*恢复默认地址.*一般不用改/);
    assert.equal(select('server').props.value, 'default');assert.equal(input('server').props.readOnly, true);assert.equal(input('server').props.value, 'https://api.fixture.invalid');
    assert.equal(f.button('恢复默认地址').props.disabled, true);
    select('server').props.onChange({currentTarget: {value: 'custom'}});await settle();
    input('server').props.onChange({currentTarget: {value: 'ftp://bad'}});await settle();input('server').props.onKeyDown({key: 'Enter'});await settle();
    assert.match(text(field('server')), /地址无效/);
    input('server').props.onChange({currentTarget: {value: 'http://127.0.0.1:9'}});await settle();input('server').props.onBlur();await settle();
    assert.equal(field('server').props['data-hanamesh-core-server'], 'setting');assert.equal(input('server').props.value, 'http://127.0.0.1:9');
    await f.click('恢复默认地址');
    assert.equal(field('server').props['data-hanamesh-core-server'], 'config');
    assert.deepEqual(f.calls.filter(c => c.path === '/api/hanamesh/core/server').map(c => c.body), [{serverOrigin: 'ftp://bad'}, {serverOrigin: 'http://127.0.0.1:9'}, {serverOrigin: null}]);
    select('website').props.onChange({currentTarget: {value: 'custom'}});await settle();
    input('website').props.onChange({currentTarget: {value: 'http://127.0.0.1:40002'}});await settle();input('website').props.onBlur();await settle();
    assert.equal(field('website').props['data-hanamesh-core-website'], 'setting');
    select('website').props.onChange({currentTarget: {value: 'default'}});await settle();
    assert.deepEqual(f.calls.filter(c => c.path === '/api/hanamesh/core/website').map(c => c.body), [{websiteOrigin: 'http://127.0.0.1:40002'}, {websiteOrigin: null}]);
    assert.equal(field('website').props['data-hanamesh-core-website'], 'config');
  } finally {f.unmount();}
});

test('CXI1 Settings → HanaMesh: a read started before a save cannot bring the old address back', async () => {
  let release, reads = 0;const held = new Promise(resolve => {release = resolve;});
  const f = await fixture({settings: true, routes: async (path, init, live) => {
    if (path === '/api/hanamesh/core/state' && ++reads === 2) {const old = structuredClone(live.state);await held;return Response.json(old);}
    if (path === '/api/hanamesh/core/website' && init.method === 'POST') {live.state = {...live.state, websiteOrigin: 'http://127.0.0.1:40002', websiteOriginSource: 'setting'};return Response.json(live.state);}
  }});
  try {
    await f.tick(10000);
    const field = () => f.find(n => n.props?.['data-hanamesh-core-website']);
    nodes(field()).find(n => n.type === 'select').props.onChange({currentTarget: {value: 'custom'}});await settle();
    nodes(field()).find(n => n.type === 'input').props.onChange({currentTarget: {value: 'http://127.0.0.1:40002'}});await settle();
    nodes(field()).find(n => n.type === 'input').props.onBlur();await settle();
    release();await settle();
    assert.equal(field().props['data-hanamesh-core-website'], 'setting');
  } finally {f.unmount();}
});

test('CXI1 Settings → HanaMesh: component versions, and "check for updates" reads the suite declaration once on request', async () => {
  const {version:coreVersion}=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
  const state = {...boundState(), components: [{id: 'usage', label: '使用记录', status: 'satisfied', version: '0.4.0', requiredRange: '*', nextStep: null}, {id: 'market', label: '市场（Market）', status: 'satisfied', version: '0.3.0', requiredRange: '*', nextStep: null}]};
  const f = await fixture({settings: true, state, routes: path => path === '/api/hanamesh/core/suite-declaration' ? Response.json({upgrades: [{targets: [{id: 'core', version: coreVersion}, {id: 'usage', version: '0.4.1'}, {id: 'market', version: '0.3.0'}]}], blocked: []}) : undefined});
  try {
    const rows = () => f.find(n => n.props?.['data-hanamesh-core-components']);
    assert.match(text(rows()), /HanaMesh 组件/);
    assert.deepEqual(nodes(rows()).filter(n=>n.type==='dt').map(text),['核心','使用记录','市场']);
    const versions = () => nodes(rows()).filter(n => n.type==='dd'&&n.props['data-hanamesh-component'])
      .map(n=>[n.props['data-hanamesh-component'],text(n)]);
    assert.deepEqual(versions(),[['core',coreVersion],['usage','0.4.0'],['market','0.3.0']]);
    assert.equal(f.calls.filter(c => c.path === '/api/hanamesh/core/suite-declaration').length, 0, 'no registry read until asked');
    await f.click('检查更新');
    assert.deepEqual(versions(),[['core',coreVersion+' · 已是最新'],['usage','0.4.0 · 可更新到 0.4.1'],['market','0.3.0 · 已是最新']]);
  } finally {f.unmount();}
});

// OND3 (OND1 design; owner 12-08: N1/N4/N5/separate steps all A, usage recording on by default).
const unboundState = () => ({...baseState(), consent: {state: 'granted'}, registration: {status: 'registered', lastError: null, registeredAt: '2026-12-08T01:00:00.000Z'}, session: {bound: false}});
const localPoints = () => ({...points([{...hana('h1', 'mesh-notes', 20), userPoints: {total: 0}, pendingUserPoints: {total: 20}}]), bound: false, subtotals: {userPoints: 0, pendingUserPoints: 35, creatorReward: 0, unclassified: 0}});
const pointsRoute = path => path === '/api/hanamesh/core/points' ? Response.json(localPoints()) : undefined;
const gate = f => f.find(n => n.props?.['data-hanamesh-gate']);
const badge = f => f.find(n => n.props?.['data-hanamesh-account-badge']);
const opened = f => f.calls.filter(c => c.path === '/api/hanamesh/core/open-external').length;

test('OND3 N1: an unbound device shows the account badge on every tab; it only switches to 账号与设备', async () => {
  const f = await fixture({state: unboundState(), extraTabs: [{id: 'market', label: '市场', order: 10}, {id: 'usage', label: '使用记录', order: 20}]});
  try {
    assert.match(text(badge(f)), /^\s*未绑定账号\s*去绑定\s*$/);
    for (const tab of ['市场', '使用记录']) {await f.select(tab);assert.equal(badge(f).props['data-hanamesh-account-badge'], 'bind', tab);}
    badge(f).props.onClick();await f.windowEvent('noop');
    assert.equal(f.find(n => n.props?.role === 'tab' && n.props['aria-selected'] === true).props.id, 'hm-tab-account');
    assert.equal(opened(f), 0, 'the badge never opens the website by itself');
    f.setState(boundState());await f.windowEvent('focus');assert.equal(badge(f), undefined, 'bound: no badge');
  } finally {f.unmount();}
});

test('OND3 default-on new user: the bind card leads with 去网站绑定 (step 1 already done) and account-only data is one locked list', async () => {
  const f = await fixture({state: unboundState(), routes: pointsRoute});
  try {
    await f.select('积分与代币');
    assert.equal(gate(f).props['data-hanamesh-gate'], 'bind');
    assert.match(text(gate(f)), /这台设备还没绑定账号.*和网站「我的」一致.*没有账号也可以：在网站用 GitHub、Google 等方式注册.*将在浏览器打开 web\.fixture\.invalid/);
    assert.equal(f.find(n => n.props?.['data-step'] === 'consent').props.className, 'hm-gate-step-done');
    assert.equal(f.button('去网站绑定').props.className, 'hm-core-primary');assert.equal(f.button('去网站绑定').props.disabled, false);
    assert.equal(f.find(n => n.type === 'button' && text(n).includes('开启使用记录')), undefined);
    assert.equal(f.find(n => n.props?.['data-hanamesh-locked']).props['data-hanamesh-locked'], 'recent boost claims holdings authors issued');
    assert.equal(f.find(n => n.props?.['data-hanamesh-points-scope']).props['data-hanamesh-points-scope'], 'local');
    for (const label of ['去网站领取', '认领更多插件', '发行或管理代币']) assert.equal(f.find(n => n.type === 'button' && text(n).includes(label)), undefined, label);
    assert.ok(!f.calls.some(c => c.path.includes('section=recent')), 'no account-only reads while unbound');
    await f.select('账号与设备');
    assert.equal(f.find(n => n.props?.['data-hanamesh-locked']).props['data-hanamesh-locked'], 'account wallets devices agents saved-following');
    assert.match(text(f.find(n => n.props?.['data-hanamesh-core-website'])), /web\.fixture\.invalid/);
    assert.match(f.text(), /撤回并删除本机在服务端的原始记录/);
  } finally {f.unmount();}
});

test('OND3 N5: after 去网站绑定 the card waits for the website with the device id, reopen and cancel; binding clears it', async () => {
  const f = await fixture({state: unboundState(), extraTabs: [{id: 'usage', label: '使用记录', order: 20}]});
  try {
    await f.select('账号与设备');
    await f.click('去网站绑定');
    assert.equal(gate(f).props['data-hanamesh-gate'], 'waiting');
    assert.match(text(gate(f)), /已在浏览器打开绑定页.*核对设备号 Z9Sm4JDS…q2.*等网站确认…/);
    assert.equal(badge(f).props['data-hanamesh-account-badge'], 'waiting');assert.match(text(badge(f)), /等网站确认绑定/);
    await f.click('重新打开绑定页');assert.equal(f.calls.filter(c => c.path === '/api/hanamesh/core/bind-link').length, 2);
    await f.click('取消');assert.equal(gate(f).props['data-hanamesh-gate'], 'bind');
    await f.click('去网站绑定');assert.equal(gate(f).props['data-hanamesh-gate'], 'waiting');
    await f.select('概览');assert.match(f.text(), /等确认/);assert.ok(f.button('重新打开绑定页'));
    f.setState(boundState());await f.windowEvent('focus');
    assert.equal(badge(f), undefined);await f.select('账号与设备');assert.equal(gate(f), undefined);
    f.setState(unboundState());await f.windowEvent('focus');assert.equal(gate(f).props['data-hanamesh-gate'], 'bind', 'waiting does not survive a completed binding');
  } finally {f.unmount();}
});

test('OND3 N4: a server/website mismatch is a page banner with both addresses and 恢复默认地址; binding is disabled with the reason', async () => {
  const mismatch = {...unboundState(), serverOrigin: 'https://staging.fixture.invalid', serverOriginSource: 'setting',
    websiteBinding: {ready: false, reason: 'CORE_WEBSITE_CONFIGURATION_REQUIRED', message: '服务端已改为本机或非默认地址；请在同一处设置对应的网站地址。'}};
  const f = await fixture({state: mismatch});
  try {
    await f.select('账号与设备');
    const banner = f.find(n => n.props?.['data-hanamesh-banner'] === 'mismatch');
    assert.match(text(banner), /服务器和网站地址不对应，暂时不能绑定.*服务器地址 https:\/\/staging\.fixture\.invalid +（自定义）.*网站地址 https:\/\/web\.fixture\.invalid +（默认）/);
    assert.equal(f.find(n => n.props?.['data-hanamesh-connection']).props['data-hanamesh-connection'], 'mismatch');
    assert.equal(f.button('去网站绑定').props.disabled, true);assert.match(text(gate(f)), /地址不对应，先处理上方提示。/);
    assert.equal(f.find(n => n.props?.['data-hanamesh-core-website']).props['data-hanamesh-core-website'], 'mismatch');
    await f.click('恢复默认地址');
    assert.deepEqual(f.calls.filter(c => c.method === 'POST' && c.path === '/api/hanamesh/core/server').map(c => c.body), [{serverOrigin: null}]);
    f.setState(unboundState());await f.windowEvent('focus');
    assert.equal(f.find(n => n.props?.['data-hanamesh-banner'] === 'mismatch'), undefined);assert.equal(f.button('去网站绑定').props.disabled, false);
  } finally {f.unmount();}
});

test('OND3 overview: step 2 is the primary next step, local points are labelled 待绑定, account cards are one locked list', async () => {
  const f = await fixture({state: unboundState(), routes: pointsRoute});
  try {
    assert.match(card(f, 'account'), /未绑定.*本机 35 分待绑定/);
    assert.equal(f.find(n => n.props?.['data-hanamesh-guide']).props['data-hanamesh-guide'], 'bind');
    assert.equal(f.button('去网站绑定').props.className, 'hm-core-primary');
    assert.match(text(f.find(n => n.props?.['data-step'] === 'bind')), /没有账号就注册，有账号就登录.*没有账号可在网站注册/);
    assert.match(text(f.find(n => n.props?.['data-step'] === 'plugin')), /不需要先绑定/);
    assert.match(text(f.find(n => n.props?.['data-hanamesh-points'] === 'table')), /待绑定.*这 35 分记在本机，还没记到账号/);
    assert.equal(f.find(n => n.props?.['data-hanamesh-locked']).props['data-hanamesh-locked'], 'claims holdings authors issued');
    assert.match(f.text(), /插件行情/);
    f.setState({...unboundState(), consent: {state: 'withheld'}, registration: {status: 'unregistered', lastError: null, registeredAt: null}});await f.windowEvent('focus');
    assert.equal(f.button('去网站绑定').props.disabled, true);assert.match(text(f.find(n => n.props?.['data-step'] === 'bind')), /先完成第 1 步/);
  } finally {f.unmount();}
});

// MBL1: on a phone (or any other computer) the website opens there, not on the DSH machine.
const unbound = () => ({...boundState(), session: {bound: false}, account: null});
function browserTabs({blocked = false} = {}) {
  const log = [], tabs = [];
  return {log, tabs, open(...args) {
    log.push(['open', ...args]);if (blocked) return null;
    const tab = {closed: false, opener: 'page', went: [], close() {tab.closed = true;}, document: {head: {append() {}}, body: {textContent: '', append() {}}, createElement: () => ({click() {assert.equal(tab.opener, null, 'opener is cut before leaving the blank page');tab.went.push([this.href, this.rel]);}})}};
    tabs.push(tab);return tab;
  }};
}
const bindUrl = 'https://web.fixture.invalid/me/bind#c';
const externalCalls = f => f.calls.filter(c => c.path === '/api/hanamesh/core/open-external').length;
const websiteLink = f => f.find(n => n.props?.['data-hanamesh-website-link']);

test('MBL1 another device: bind opens a blank tab in the click, then goes to the website; the DSH machine opens nothing', async () => {
  let answer;const browser = browserTabs();
  const f = await fixture({state: unbound(), connection: {isLoopback: false}, open: browser.open, routes: path => path === '/api/hanamesh/core/bind-link' ? new Promise(resolve => {answer = () => resolve(Response.json({url: bindUrl}));}) : undefined});
  try {
    await f.select('账号与设备');f.button('去网站绑定').props.onClick();
    assert.deepEqual(browser.log, [['open', 'about:blank', '_blank']], 'opened before the first wait');
    await settle();assert.deepEqual(browser.tabs[0].went, []);answer();await settle();
    assert.deepEqual(browser.tabs[0].went, [[bindUrl, 'noreferrer']]);assert.equal(browser.tabs[0].closed, false);
    assert.equal(externalCalls(f), 0);assert.equal(websiteLink(f), undefined);
  } finally {f.unmount();}
});
test('MBL1 a blocked tab leaves a link to press; a tab closed while waiting does too', async () => {
  for (const closing of [false, true]) {
    const browser = browserTabs({blocked: !closing});
    const f = await fixture({state: unbound(), connection: {isLoopback: false}, open: browser.open, routes: path => {if (closing && path === '/api/hanamesh/core/bind-link') browser.tabs[0].closed = true;}});
    try {
      await f.select('账号与设备');await f.click('去网站绑定');
      const link = websiteLink(f);assert.equal(link.props.href, bindUrl);assert.equal(link.props.target, '_blank');assert.equal(link.props.rel, 'noopener noreferrer');assert.match(text(link), /点这里打开网站/);
      assert.equal(externalCalls(f), 0);assert.doesNotMatch(f.text(), /已在浏览器打开绑定页/, 'nothing opened yet, so nothing is awaited');
      const panel = text(f.find(n => n.props?.id === 'hm-tab-panel')).trim();assert.match(panel, /^浏览器没有打开新页面/, 'first thing in the tab');
      let shown = 0;f.find(n => n.props?.['data-hanamesh-website-notice']).props.ref({scrollIntoView() {shown++;}});assert.equal(shown, 1);
      link.props.onClick();await settle();assert.equal(websiteLink(f), undefined);assert.match(f.text(), /已在浏览器打开绑定页/);
    } finally {f.unmount();}
  }
});
test('MBL1 a failed or foreign bind link closes the blank tab and says so, without repeating the address', async () => {
  for (const answer of [() => new Response(null, {status: 404}), ...['https://evil.example/me/bind?nonce=s3cret', 'http://web.fixture.invalid/me/bind', 'https://u:p@web.fixture.invalid/me/bind', 'javascript:alert(1)', 'not a url'].map(url => () => Response.json({url}))]) {
    const browser = browserTabs();
    const f = await fixture({state: unbound(), connection: {isLoopback: false}, open: browser.open, routes: path => path === '/api/hanamesh/core/bind-link' ? answer() : undefined});
    try {
      await f.select('账号与设备');await f.click('去网站绑定');
      assert.equal(browser.tabs.length, 1);assert.equal(browser.tabs[0].closed, true);assert.deepEqual(browser.tabs[0].went, []);
      assert.match(f.text(), /连不上电脑上的 HanaMesh|不是已设置的 HanaMesh 网站地址/);assert.doesNotMatch(f.text(), /evil|s3cret|CORE_/);assert.equal(websiteLink(f), undefined);
    } finally {f.unmount();}
  }
});
test('MBL1 a bind link that never comes: the new tab says what it waits for, then closes with a message; a late link goes nowhere', async () => {
  let answer, signal;const browser = browserTabs();
  const f = await fixture({state: unbound(), connection: {isLoopback: false}, open: browser.open, routes: (path, options) => path === '/api/hanamesh/core/bind-link' ? new Promise(resolve => {signal = options.signal;answer = () => resolve(Response.json({url: bindUrl}));}) : undefined});
  try {
    await f.select('账号与设备');await f.click('去网站绑定');const tab = browser.tabs[0];
    assert.match(tab.document.body.textContent, /正在打开 HanaMesh 网站.*回到/);assert.equal(tab.closed, false);
    await f.click('去网站绑定');assert.equal(browser.tabs.length, 1, 'pressing again while waiting opens no second tab');
    await f.tick(15000);
    assert.equal(tab.closed, true);assert.equal(signal.aborted, true);assert.match(f.text(), /还没拿到网站地址.*再点一次/);assert.doesNotMatch(f.text(), /已在浏览器打开绑定页|CORE_/);
    answer();await settle();assert.deepEqual(tab.went, []);assert.equal(websiteLink(f), undefined);
    await f.click('去网站绑定');answer();await settle();
    assert.deepEqual(browser.tabs[1].went, [[bindUrl, 'noreferrer']], 'pressing again works');assert.doesNotMatch(f.text(), /还没拿到网站地址/);
    assert.equal([...f.timers.values()].some(timer => timer.ms === 15000), false, 'no timer left behind');
  } finally {f.unmount();}
});
test('MBL1 the server is out of reach, or fails: plain words, no code', async () => {
  for (const [answer, words] of [[{code: 'CORE_UPSTREAM_UNAVAILABLE'}, /电脑连不上 HanaMesh 服务器/], [{code: 'CORE_UPSTREAM_RESPONSE_INVALID', upstreamStatus: 500}, /没拿到网站地址/], [{code: 'CORE_NOT_READY'}, /没拿到网站地址/]]) {
    for (const isLoopback of [false, true]) {
      const browser = browserTabs();
      const f = await fixture({state: unbound(), connection: {isLoopback}, open: browser.open, routes: path => path === '/api/hanamesh/core/bind-link' ? Response.json({error: answer}, {status: 503}) : undefined});
      try {await f.select('账号与设备');await f.click('去网站绑定');assert.ok(browser.tabs.every(tab => tab.closed));assert.match(f.text(), words);assert.doesNotMatch(f.text(), /CORE_|HTTP/);} finally {f.unmount();}
    }
  }
});
test('MBL1 a browser that hands back an unusable tab still leaves the link to press', async () => {
  let closed = 0;const f = await fixture({state: unbound(), connection: {isLoopback: false}, open: () => ({closed: false, close() {closed++;}})});
  try {await f.select('账号与设备');await f.click('去网站绑定');assert.equal(websiteLink(f)?.props.href, bindUrl);assert.equal(closed, 1);} finally {f.unmount();}
});
test('MBL1 a dropped connection closes the blank tab and speaks plainly, not in the browser\'s words', async () => {
  const browser = browserTabs();
  const f = await fixture({state: unbound(), connection: {isLoopback: false}, open: browser.open, routes: path => {if (path === '/api/hanamesh/core/bind-link') throw new TypeError('Load failed');}});
  try {await f.select('账号与设备');await f.click('去网站绑定');assert.equal(browser.tabs[0].closed, true);assert.match(f.text(), /连不上电脑上的 HanaMesh/);assert.doesNotMatch(f.text(), /Load failed/);} finally {f.unmount();}
});
test('MBL1 on the DSH machine, or on a DSH that does not say, the website still opens the way it did', async () => {
  for (const connection of [{isLoopback: true}, {}, undefined]) {
    const browser = browserTabs(), f = await fixture({state: unbound(), connection, open: browser.open});
    try {await f.select('账号与设备');await f.click('去网站绑定');assert.deepEqual(browser.log, []);assert.equal(externalCalls(f), 1);} finally {f.unmount();}
  }
});

test('remote Settings displays effective addresses without any editor or reset', async t => {
  const state = {...unboundState(), serverOrigin: 'https://custom.example', serverOriginSource: 'setting', websiteBinding: {ready:false, reason:'CORE_WEBSITE_CONFIGURATION_REQUIRED'}};
  const connection = {isLoopback:false};
  const f = await fixture({settings:true, state, connection}); t.after(() => f.unmount());
  for (const kind of ['server','website']) {
    const field = f.find(n => n.props?.[`data-hanamesh-core-${kind}`]);
    assert.equal(nodes(field).find(n => n.type === 'input').props.value, state[kind+'Origin']);
    assert.equal(nodes(field).find(n => n.type === 'input').props.readOnly, true);
    assert.equal(nodes(field).some(n => ['select','button'].includes(n.type)), false);
  }
  assert.match(f.text(), /请在电脑上修改/);
  const shell = await fixture({state, connection}); t.after(() => shell.unmount());
  assert.ok(shell.find(n => n.props?.['data-hanamesh-banner'] === 'mismatch'));
  assert.doesNotMatch(shell.text(), /恢复默认地址/);
});

test('website unlink exposes an explicit restart with the displayed identity, never auto-grants',async t=>{
 const state={...unboundState(),consent:{state:'withheld'},registration:{status:'failed',lastError:'CORE_DEVICE_REVOKED'}};
 const f=await fixture({state,routes:path=>path==='/api/hanamesh/core/device/rebind'?Response.json({}):undefined});
 t.after(()=>f.unmount());assert.match(f.text(),/已在网站解绑/);
 await f.click('重新绑定');
 assert.deepEqual(f.calls.filter(c=>c.method==='POST').map(c=>[c.path,c.body]),[['/api/hanamesh/core/device/rebind',{deviceId:state.deviceId}]]);
});
