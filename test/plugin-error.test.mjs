import test from 'node:test';
import assert from 'node:assert/strict';
import {createRouteHandler, ROUTES} from '../lib/routes.js';
import {CoreError} from '../lib/errors.js';
import {reportLinkFailure} from '../lib/plugin-error.js';

async function link(error, service) {
  const reports = [], usage = service ?? {reportPluginError: async input => {reports.push(input);}};
  const handler = createRouteHandler({bindLink: async () => {throw error;}}, true, undefined, undefined, undefined, cause => reportLinkFailure(() => usage, cause));
  const response = await handler(new Request('http://127.0.0.1' + ROUTES.bindLink, {method: 'POST'}));
  return {reports, status: response.status, code: (await response.json()).error.code};
}
test('a failed website link hands Usage one listed code and nothing else', async () => {
  for (const [error, errorCode] of [
    [new CoreError('CORE_UPSTREAM_UNAVAILABLE', 503), 'NETWORK'], [new CoreError('CORE_UPSTREAM_HTTP_ERROR', 502, 502), 'NETWORK'],
    [new CoreError('IDENTITY_ORIGIN_REJECTED', 403, 403), 'PERMISSION'], [new CoreError('CORE_UPSTREAM_HTTP_ERROR', 500, 500), 'UNKNOWN'],
    [Object.assign(new Error('/Users/someone/secret'), {path: '/Users/someone'}), 'UNKNOWN'],
  ]) assert.deepEqual((await link(error)).reports, [{errorCode, stage: 'bind'}], errorCode);
});
test('consent, settings and shutdown are not plugin errors', async () => {
  for (const code of ['CORE_CONSENT_REQUIRED', 'CORE_CONFIGURATION_CHANGED', 'CORE_WEBSITE_CONFIGURATION_REQUIRED', 'CORE_URL_NOT_ALLOWED', 'CORE_DISPOSED'])
    assert.deepEqual((await link(new CoreError(code, 409))).reports, [], code);
});
test('a missing, older or failing Usage never changes the answer', async () => {
  for (const service of [{}, {reportPluginError() {throw Error('x');}}, {reportPluginError: async () => {throw Error('x');}}])
    assert.deepEqual(await link(new CoreError('CORE_UPSTREAM_UNAVAILABLE', 503), service).then(({status, code}) => [status, code]), [503, 'CORE_UPSTREAM_UNAVAILABLE']);
  reportLinkFailure(() => {throw Error('unreadable');}, new CoreError('CORE_UPSTREAM_UNAVAILABLE', 503));
});
