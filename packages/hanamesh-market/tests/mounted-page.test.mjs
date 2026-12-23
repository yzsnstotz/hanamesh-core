import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PAGES, mountedFetch} from '../../../test/fixtures/mounted-page.mjs';
import {hostPath} from '../src/host-path.js';
import {checkHostPath} from '../../../test/fixtures/host-path-cases.mjs';
import {marketMessages} from '../src/client-locale.js';

// The bundle keeps `request` and `coreAccount` private: evaluate it with one line that hands them out.
async function client(page, fetch, language) {
  let loaded;const source = (await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')).replace('return module.exports;}});', `${language ? `locale={getSnapshot:()=>({active:${JSON.stringify(language)}}),bind:()=>key=>module.exports.marketMessages[${JSON.stringify(language)}][key]};` : ''}return {request,coreAccount};}});`);
  new Function('window', 'globalThis', 'document', source)({__ModuleLoader__: {load: value => {loaded = value;}}}, {fetch}, {URL: page.URL, baseURI: page.baseURI});
  return loaded.factory(() => ({createElement() {}, createContext: () => ({})}));
}
const routes = {'/api/hanamesh/market/settings': {settings: {}}, '/api/hanamesh/core/state': {deviceId: 'd'}};

for (const [name, page] of PAGES) test(`Market reads its own Host routes from the page's directory: ${name}`, async () => {
  const {fetch, calls} = mountedFetch(page, routes), market = await client(page, fetch);
  assert.deepEqual(await market.request('settings'), {settings: {}});
  assert.deepEqual(await market.coreAccount('state'), {deviceId: 'd'});
  assert.deepEqual(calls.map(call => call.path), ['/api/hanamesh/market/settings', '/api/hanamesh/core/state']);
});

test('a page whose base names another site sends nothing', async () => {
  const page = {URL: 'https://bench.example/m/', baseURI: 'https://evil.example/m/', mount: 'https://evil.example/m/'};
  const {fetch, calls} = mountedFetch(page, routes), market = await client(page, fetch);
  await assert.rejects(market.request('settings'));await assert.rejects(market.coreAccount('state'));
  assert.deepEqual(calls, []);
});

test('an unreachable Host reads as plain words in all nine languages', async () => {
  const page = PAGES[1][1], seen = new Set();
  for (const language of Object.keys(marketMessages)) {
    const market = await client(page, mountedFetch(page, {}).fetch, language);
    const error = await market.request('settings').then(() => assert.fail('resolved'), cause => cause);
    assert.equal(error.message, marketMessages[language].hostUnreachable, language);
    assert.match(error.message, /DSH/);assert.doesNotMatch(error.message, /[A-Z]+_[A-Z]|HTTP|404|JSON/);
    seen.add(error.message);
  }
  assert.equal(seen.size, 9);
});

test('no answer at all, or the computer cannot reach the server: plain words in nine languages; a cancelled read stays cancelled', async () => {
  const page = PAGES[1][1], failures = [
    ['hostUnreachable', () => {throw new TypeError('Load failed');}],
    ['serverUnreachable', () => Response.json({error: {code: 'MARKET_READ_FAILED'}}, {status: 500})],
    ['serverUnreachable', () => Response.json({error: {code: 'UPSTREAM_UNAVAILABLE'}}, {status: 502})],
  ];
  for (const [key, answer] of failures) {
    const seen = new Set();
    for (const language of Object.keys(marketMessages)) {
      const market = await client(page, async () => answer(), language);
      const error = await market.request('prepare', {}).then(() => assert.fail('resolved'), cause => cause);
      assert.ok(marketMessages[language][key], language + ' ' + key);assert.equal(error.message, marketMessages[language][key]);
      assert.doesNotMatch(error.message, /[A-Z]+_[A-Z]|Load failed/);seen.add(error.message);
    }
    assert.equal(seen.size, 9);
  }
  const cancelled = new DOMException('stop', 'AbortError'), market = await client(page, async () => {throw cancelled;});
  assert.equal(await market.request('settings').catch(cause => cause), cancelled);
});

test('hostPath stays on this site and inside the page directory, whatever the encoding', () => checkHostPath(assert, hostPath));
