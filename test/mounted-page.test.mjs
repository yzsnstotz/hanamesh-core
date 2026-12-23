import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {PAGES, mountedFetch} from './fixtures/mounted-page.mjs';
import {checkHostPath} from './fixtures/host-path-cases.mjs';
import {hostPath} from '../lib/client/host-path.js';

const STATE = '/api/hanamesh/core/state', POINTS = '/api/hanamesh/core/points', LEASE = '/api/hanamesh/core/client-peer-lease', PANEL = '/api/hanamesh/usage/panel';
const panel = {total: 3, outbox: {pending: 1, sent: 2, duplicate: 0, rejected: 0, lastUploadAt: null}};
async function client(page, fetch) {
  let plugin;
  vm.runInNewContext(await readFile('lib/client.js', 'utf8'), {URL, URLSearchParams, AbortController, TextEncoder, crypto, console: {error() {}}, fetch,
    document: {URL: page.URL, baseURI: page.baseURI, visibilityState: 'visible', addEventListener() {}, removeEventListener() {}},
    window: {__ModuleLoader__: {load: spec => {plugin = spec.factory(() => ({createElement() {}, version: '18.3.1'}));}}}});
  return plugin;
}
const host = {addEventListener() {}, removeEventListener() {}, setInterval: () => 1, clearInterval() {}};
const settle = () => new Promise(resolve => setImmediate(resolve));

for (const [name, page] of PAGES) test(`Core reads its own Host routes from the page's directory: ${name}`, async () => {
  const {fetch, calls} = mountedFetch(page, {[STATE]: {deviceId: 'd'}, [POINTS]: {status: 'ready'}, [PANEL]: panel});
  const plugin = await client(page, fetch), store = plugin.createCoreStore(host);
  const stop = store.start();await settle();await settle();
  assert.equal(store.view().error, null);assert.equal(store.view().state?.deviceId, 'd');
  assert.equal(store.view().pointsError, null);assert.equal(store.view().localUsage.status, 'ready');
  stop();
  const release = plugin.startClientPeerLease({generation: {getSnapshot: () => ({id: 1}), subscribe: () => () => {}}}, host);
  await settle();release();
  assert.deepEqual([...new Set(calls.map(call => call.path))].sort(), [LEASE, POINTS, STATE, PANEL].sort());
  for (const call of calls) assert.ok(call.url.startsWith(page.mount), call.url);
});

test('a page whose base names another site sends nothing', async () => {
  for (const baseURI of ['https://evil.example/m/', 'http://bench.example/m/', 'https://bench.example:8443/m/']) {
    const page = {URL: 'https://bench.example/m/', baseURI, mount: baseURI}, {fetch, calls} = mountedFetch(page, {[STATE]: {}, [POINTS]: {}, [PANEL]: panel});
    const store = (await client(page, fetch)).createCoreStore(host);
    await store.load();await settle();
    assert.deepEqual(calls, [], baseURI);assert.ok(store.view().error);
  }
});

test('an unreachable Host reads as plain words, without codes or protocol terms', async () => {
  const page = PAGES[1][1], {fetch} = mountedFetch(page, {}), store = (await client(page, fetch)).createCoreStore(host);
  await store.load();
  assert.equal(store.view().error, '连不上电脑上的 HanaMesh。请刷新页面；还不行就在电脑上重新打开 DSH。');
  assert.doesNotMatch(store.view().error, /CORE_|HTTP|404|协议/);
});

test('hostPath stays on this site and inside the page directory, whatever the encoding', () => checkHostPath(assert, hostPath));
