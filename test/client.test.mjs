import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('client distribution declares native slots and avoids forbidden layout/link fallbacks', async () => {
  const pkg = JSON.parse(await readFile('package.json', 'utf8'));
  assert.deepEqual(pkg.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-settings', '@deepseek-ai/dsh-client-ui-sidebar', '@deepseek-ai/dsh-client-ui-primitives']);
  assert.ok(pkg.exports['./client']);
  const source = await readFile('src/client/index.ts', 'utf8');
  assert.match(source, /plugins\.bundle\.config/);
  assert.match(source, /shell\.overlay/);
  assert.match(source, /已安装.*服务未就绪/);
  assert.match(source, /检查未完成/);
  assert.match(source, /row\.requiredRange/);
  assert.doesNotMatch(source, /position\s*:\s*fixed|target=["']_blank/);
  const bundle = await readFile('lib/client.js', 'utf8');
  assert.match(bundle, /window\.__ModuleLoader__\.load/);
});

test('P01-U04: device event history retains bounded latest-page semantics', async () => {
  const source = await readFile('src/client/index.ts', 'utf8');
  assert.match(source, /\/api\/hanamesh\/core\/activity/);
  assert.match(source, /t\('activityTitle', \{p0: windowDays\}\)/);assert.match(source, /activityTitle: "本设备近 \{p0\} 天贡献事件"/);
  assert.match(source, /activityLatest: "最新事件（新到旧）"/);
  assert.match(source, /事件不等于逐笔积分/);
  assert.match(source, /尚未抵达最新/);
  assert.match(source, /activityMore: "继续读取到最新"/);
  assert.match(source, /page < limits\.activityPageBudget/);
  assert.match(source, /activityPageBudget: 5/);
  assert.match(source, /slice\(-limits\.activityDisplayRows\)/);
  assert.match(source, /activityDisplayRows: 25/);
});

test('use is a successful plugin command and open a presented plugin page; copy carries no hardcoded server settings', async () => {
  const source = await readFile('src/client/index.ts', 'utf8');
  assert.match(source, /use: 'actionUse'/);assert.match(source, /actionUse: "使用"/);
  assert.match(source, /「打开」记插件页面被打开，「使用」记插件命令成功执行；聊天回合不计/);
  assert.doesNotMatch(source, /5%|保留 90 天。/, 'no hardcoded server settings in copy');
});

test('T2: bind reminder moves to the home banner and stamps only on actual visible display', async () => {
  const source = await readFile('src/client/index.ts', 'utf8');
  assert.match(source, /const offer = view\.points\?\.prompt\.show \? view\.points\.pendingTotal : null;/);
  assert.match(source, /jsonRequest\('\/api\/hanamesh\/core\/points\/prompt-shown', \{method: 'POST'\}\)/);
  assert.match(source, /'data-hanamesh-core-prompt': 'bind'/);
  assert.match(source, /t\('pointsPromptBody', \{p0: fen\(pending\)\}\)/);assert.match(source, /pointsPromptBody: \"你已累计 \{p0\}（待绑定）/);
  assert.match(source, /createElement\(PointsBindBanner/);
  assert.match(source, /entry\.isIntersecting/);
  assert.match(source, /!hostPrimitives\(\)\.isBehindModal\(node\)/);
  assert.doesNotMatch(source, /PointsBindPrompt|sidebar\.footer\.action/);
  assert.match(await readFile('lib/client.js', 'utf8'), /points\/prompt-shown/);
});

test('Core explains required suite components without instructing duplicate removal', async () => {
  const bundle = await readFile('lib/client.js', 'utf8');
  assert.doesNotMatch(bundle, /套件与单包互斥|duplicate loader entry id|@hanamesh\/lib-provision/);
  assert.match(bundle, /套件不完整，缺/);
  assert.doesNotMatch(bundle, /可分别安装/);
});

