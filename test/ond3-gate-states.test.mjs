import {runOnPage} from './fixtures/page.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
// OND1 state matrix (S1–S7) → bind card phase and blocking reason; one assertion per state.
let api;
runOnPage(await readFile('lib/client.js', 'utf8'), {window: {__ModuleLoader__: {load: spec => {api = spec.factory(() => ({}));}}}});
const state = (patch = {}) => ({deviceId: 'device-1', identity: {status: 'shared'}, consent: {state: 'granted'}, registration: {status: 'registered', lastError: null},
  registrationFailure: null, session: {bound: false}, serverOrigin: 'https://api.fixture.invalid', websiteOrigin: 'https://web.fixture.invalid',
  websiteBinding: {ready: true, reason: null, message: null}, ...patch});
const gate = (patch, view = {}) => {const value = api.gateOf({state: state(patch), online: true, bindWaiting: false, ...view});return value && {phase: value.phase, blocked: value.blocked};};
test('S1 recording off: turn it on first', () => assert.deepEqual(gate({consent: {state: 'withheld'}, registration: {status: 'unregistered', lastError: null}}), {phase: 'consent', blocked: 'registering'}));
test('S2 registered, not bound: bind on the website', () => assert.deepEqual(gate({}), {phase: 'bind', blocked: null}));
test('S2 while the default-on registration is still under way', () => assert.deepEqual(gate({registration: {status: 'unregistered', lastError: null}}), {phase: 'bind', blocked: 'registering'}));
test('S3 bind page opened: wait for the website', () => assert.deepEqual(gate({}, {bindWaiting: true}), {phase: 'waiting', blocked: null}));
test('S4 bound: no bind card at all', () => assert.equal(gate({session: {bound: true}}), null));
test('S5 offline', () => assert.deepEqual(gate({}, {online: false}), {phase: 'bind', blocked: 'offline'}));
test('S6 server unreachable', () => assert.deepEqual(gate({registration: {status: 'failed', lastError: 'x'}}), {phase: 'bind', blocked: 'unreachable'}));
test('S7 server and website do not match', () => assert.deepEqual(gate({websiteBinding: {ready: false, reason: 'CORE_WEBSITE_CONFIGURATION_REQUIRED', message: null}}), {phase: 'bind', blocked: 'mismatch'}));
test('no server or no identity keeps its own text instead of a bind card', () => {
  assert.equal(gate({serverOrigin: null}), null);assert.equal(gate({identity: {status: 'failed'}}), null);assert.equal(api.gateOf({state: null, online: true, bindWaiting: false}), null);
});
