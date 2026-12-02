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

test('account row is state-aware: bound hides the bind button and names the account, unbound keeps it (user 2026-09-20)', async () => {
  const source = await readFile('src/client/index.ts', 'utf8');
  assert.match(source, /const bound = state\.session\?\.bound \?\? null;/); // J1.S4: session is null while the shared identity is unavailable
  assert.match(source, /\bbound === true\s*\?\s*createElement\('button'[^\n]*visit\('\/me'\)[^\n]*t\('accountViewOnWebsite'\)/);
  assert.match(source, /t\('accountBind'\)/);
  assert.match(source, /accountViewOnWebsite: "在网站查看账号与设备"/);assert.match(source, /accountBind: "去网站绑定"/);
  assert.match(source, /accountBoundWebsite: "已绑定到网站账号/);
  // Return-triggered POST refresh and its rendered result are exercised in settings-page.test.mjs.
  // Owner 11-09: asset detail now belongs to the website.
  assert.match(source, /id: 'assets', label: t\('rowAssets'\)/);assert.match(source, /rowAssets: "市场与资产"/);
});

test('B7: bound account row names the GitHub account from state.account and falls back to the rc.19 wording when the server omits it', async () => {
  const source = await readFile('src/client/index.ts', 'utf8');
  assert.match(source, /account: \{provider: 'github'; displayName: string\} \| null;/); // CoreState mirrors GET state
  assert.match(source, /state\.account\?\.provider === 'github'\s*\?\s*t\('accountBoundGithub', \{p0: state\.account\.displayName/);
  assert.match(source, /:\s*t\('accountBoundWebsite', \{p0: short\(state\.deviceId \?\? ''\)\}\)/); // fallback for usage <= rc.2
  assert.match(source, /accountBoundGithub: "已绑定到 GitHub 账号 \{p0\}（设备 \{p1\}）"/);assert.match(source, /accountBoundGithub: "Bound to GitHub account \{p0\} \(device \{p1\}\)"/);
  assert.match(source, /accountBoundWebsite: "已绑定到网站账号（设备 \{p0\} 已关联你的 GitHub 登录）"/);
  assert.match(source, /'data-hanamesh-core-account': state\.account\.displayName/); // hook for the AX/headless acceptance read
  const bundle = await readFile('lib/client.js', 'utf8');
  assert.match(bundle, /已绑定到 GitHub 账号/);
});

test('CL1: asset details remain on the website while Core keeps its original identity boundary', async () => {
  const source = await readFile('src/client/index.ts', 'utf8');
  const section = source.slice(source.indexOf('function HanaMeshSection'), source.indexOf('/** A homepage banner'));
  assert.match(section, /id: 'assets', label: t\('rowAssets'\)/);assert.match(section, /t\('viewOnWebsite'\)/);
  assert.doesNotMatch(section, /loadPoints|setPoints|data-hanamesh-core-points|\/core\/points/);
  assert.doesNotMatch(source, /ctx\.get\(/);
  assert.doesNotMatch(source, /api\.hanamesh\.com|\/v1\/custody/);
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
  assert.match(source, /if \(cancelled\) return;/);
  assert.match(source, /if \(!next\.prompt\.show\) return;/);
  assert.match(source, /jsonRequest\('\/api\/hanamesh\/core\/points\/prompt-shown', \{method: 'POST'\}\)/);
  assert.match(source, /'data-hanamesh-core-prompt': 'bind'/);
  assert.match(source, /t\('pointsPromptBody', \{p0: fen\(pending\)\}\)/);assert.match(source, /pointsPromptBody: \"你已累计 \{p0\}（待绑定）/);
  assert.match(source, /createElement\(PointsBindBanner/);
  assert.match(source, /entry\.isIntersecting/);
  assert.match(source, /!hostPrimitives\(\)\.isBehindModal\(node\)/);
  assert.doesNotMatch(source, /PointsBindPrompt|sidebar\.footer\.action/);
  assert.match(await readFile('lib/client.js', 'utf8'), /points\/prompt-shown/);
});

test('T9: the 账号 row carries an email-binding entry that opens the website, and no email form lives in core', async () => {
  const source = await readFile('src/client/index.ts', 'utf8');
  assert.match(source, /'data-hanamesh-core-email': 'entry', onClick: \(\) => visit\('\/me'\)\}, t\('accountEmail'\)/);assert.match(source, /accountEmail: "邮箱绑定"/);
  assert.doesNotMatch(source, /type: 'email'|输入邮箱|验证码/); // the form and verification stay on the website (T8/T9)
  const bundle = await readFile('lib/client.js', 'utf8');
  assert.match(bundle, /邮箱绑定/);
});

test('Core explains required suite components without instructing duplicate removal', async () => {
  const bundle = await readFile('lib/client.js', 'utf8');
  assert.doesNotMatch(bundle, /套件与单包互斥|duplicate loader entry id|@hanamesh\/lib-provision/);
  assert.match(bundle, /套件不完整，缺/);
  assert.doesNotMatch(bundle, /可分别安装/);
});

test('the consent switch says which server it will register with and send to, and how to change it first', async () => {
  const source = await readFile('src/client/index.ts', 'utf8');
  assert.match(source, /t\('consentDestination', \{p0: state\.serverOrigin/);assert.match(source, /consentDestination: "开启后会立即向 \{p0\}/);
  assert.match(source, /要换服务端，请先在 DSH 插件页的 HanaMesh 包配置中改好再开启/);
  assert.match(source, /没有设置服务端：开启后只在本机记录，不发送/);
});
