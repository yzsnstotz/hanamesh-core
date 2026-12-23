import {runOnPage} from './fixtures/page.mjs';
import test from 'node:test';import assert from 'node:assert/strict';import {readFile}from'node:fs/promises';test('visible upstream errors name the refusal/status and never call HTTP rejection unreachable',async()=>{
 let client;
 runOnPage(await readFile('lib/client.js','utf8'),{window:{__ModuleLoader__:{load(spec){client=spec.factory(name=>{assert.equal(name,'react');return{};});}}}});
 assert.equal(typeof client.coreErrorText,'function');const message=client.coreErrorText('IDENTITY_ORIGIN_REJECTED',403);assert.match(message,/服务端拒绝.*来源未被信任.*IDENTITY_ORIGIN_REJECTED.*403/);assert.doesNotMatch(message,/不可达/);
 assert.match(client.coreErrorText('CORE_UPSTREAM_HTTP_ERROR',502),/502/);assert.doesNotMatch(client.coreErrorText('CORE_UPSTREAM_HTTP_ERROR',502),/不可达/);
 assert.match(client.coreErrorText('CORE_UPSTREAM_UNAVAILABLE'),/不可达/);assert.match(client.coreErrorText('CORE_UPSTREAM_RESPONSE_INVALID',200),/响应.*格式/);
});
