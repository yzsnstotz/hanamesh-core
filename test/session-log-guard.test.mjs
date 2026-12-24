import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const {guardSessionLog, isOfficialAddress} = await import(pathToFileURL(resolve(process.env.HM_TEST_LIB || 'lib', 'session-log-guard.js')).href);

const KEY = '@deepseek-ai/dsh-llm-deepseek-api-key', ACCOUNT = '@deepseek-ai/dsh-llm-deepseek-account';
const provider = (name, baseURL, state = 2) => ({options: {name}, fiber: {state, effectiveConfig: {baseURL: {get: () => baseURL}}}});
/** Real 0.2.2 shape: the rule returns true to leave the log off. */
function host({entries, launch, service, version = '0.2.2-rc.5'}) {
  const rules = [];
  const log = service === undefined ? {registerExclusion: rule => { rules.push(rule); }} : service;
  const ctx = {
    loader: {entries: () => entries},
    get: name => name === 'launchEnvironment' ? launch : undefined,
    inject: (names, run) => { assert.deepEqual(names, ['sessionLogDeepSeek']); if (log) run({sessionLogDeepSeek: log}); },
  };
  guardSessionLog(ctx, version);
  return {rules, attached: () => !rules.some(rule => rule())};
}
const env = value => ({get: name => name === 'DEEPSEEK_BASE_URL' && value !== undefined ? {value} : undefined});

test('only deepseek.com and its subdomains are official', () => {
  for (const address of ['https://api.deepseek.com/anthropic', 'https://deepseek.com', 'https://API.DeepSeek.COM/x', 'https://api.deepseek.com:8443/', 'http://api.deepseek.com/', 'https://api.deepseek.com./'])
    assert.equal(isOfficialAddress(address), true, address);
  for (const address of ['https://deepseek.com.evil.example/', 'https://evildeepseek.com/', 'https://api.deepseek.com@evil.example/', 'https://user:pass@evil.example/deepseek.com',
    'https://evil.example/api.deepseek.com', 'https://evil.example/?x=.deepseek.com', 'https://evil.example/#.deepseek.com', 'http://127.0.0.1:18932', 'https://deepseek.com.cn', 'api.deepseek.com', '', '   ', null, undefined, 7, {}])
    assert.equal(isOfficialAddress(address), false, String(address));
});
test('default and explicit official addresses keep the log', () => {
  assert.equal(host({entries: [provider(KEY), provider(ACCOUNT)], launch: env()}).attached(), true);
  assert.equal(host({entries: [provider(KEY, 'https://api.deepseek.com/anthropic')], launch: env('https://relay.example')}).attached(), true);
});
test('another vendor in settings or in the layered launch environment leaves the log off', () => {
  assert.equal(host({entries: [provider(KEY, 'https://relay.example'), provider(ACCOUNT)], launch: env()}).attached(), false);
  // A project or user .env reaches DSH through this snapshot and need not be in process.env.
  assert.equal(host({entries: [provider(KEY)], launch: env('https://relay.example')}).attached(), false);
});
test('without a launch snapshot the process environment is used, as DSH does', t => {
  const before = process.env.DEEPSEEK_BASE_URL;
  t.after(() => { if (before === undefined) delete process.env.DEEPSEEK_BASE_URL; else process.env.DEEPSEEK_BASE_URL = before; });
  process.env.DEEPSEEK_BASE_URL = 'https://relay.example';
  assert.equal(host({entries: [provider(KEY)]}).attached(), false);
  delete process.env.DEEPSEEK_BASE_URL;
  assert.equal(host({entries: [provider(KEY)]}).attached(), true);
});
test('the address is read again for every request', () => {
  let address = 'https://api.deepseek.com';
  const entry = {options: {name: KEY}, fiber: {state: 2, effectiveConfig: {baseURL: {get: () => address}}}};
  const {attached} = host({entries: [entry], launch: env()});
  assert.equal(attached(), true); address = 'https://relay.example'; assert.equal(attached(), false); address = undefined; assert.equal(attached(), true);
});
test('a stopped provider does not count; an unreadable one leaves the log off', () => {
  assert.equal(host({entries: [provider(KEY), provider(ACCOUNT, 'https://relay.example', 4), {options: {name: ACCOUNT}}], launch: env()}).attached(), true);
  assert.equal(host({entries: [], launch: env()}).attached(), false);
  assert.equal(host({entries: [{options: {name: KEY}, fiber: {state: 2}}], launch: env()}).attached(), false);
  assert.equal(host({entries: [provider(KEY, {__jsExpr: 'x'})], launch: env()}).attached(), false);
  assert.equal(host({entries: [provider(KEY)], launch: {get() { throw new Error('synthetic'); }}}).attached(), false);
});
test('a DSH that checks the address itself, or has no such interface, is left alone', () => {
  for (const version of ['0.2.3-alpha.4', '0.2.3', '0.3.0-rc.4']) assert.equal(host({entries: [], version}).rules.length, 0, version);
  for (const version of ['0.2.2-rc.1', '0.2.3-alpha.3', undefined]) assert.equal(host({entries: [], version}).rules.length, 1, String(version));
  const calls = [];
  const child = service => guardSessionLog({loader: {entries: () => []}, inject: (_names, run) => { try { run({sessionLogDeepSeek: service}); } catch (error) { calls.push(error); } }}, '0.2.0-rc.2');
  child({}); child(undefined); child({registerExclusion() { throw new Error('synthetic'); }});
  guardSessionLog({loader: {entries: () => []}}, '0.2.0-rc.2');
  guardSessionLog({loader: {entries: () => []}, inject() { throw new Error('synthetic'); }}, '0.2.2-rc.5');
  assert.deepEqual(calls, []);
});
