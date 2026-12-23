import { spawnSync } from 'node:child_process';
import {nodeToolSync} from './node-tool.mjs';
import { cp, rm, mkdir, readFile, writeFile } from 'node:fs/promises';
import {generateSuiteManifest} from './suite-manifest.mjs';
import ts from 'typescript';
const compile=(args,options)=>process.env.HM_TSC?spawnSync(process.env.HM_TSC,args,options):nodeToolSync('tsc',args,options);
const version = compile( ['--version'], {encoding: 'utf8'});
const pnpm = nodeToolSync('pnpm', ['--version'], {encoding: 'utf8'});
console.log(JSON.stringify({node: process.version, platform: process.platform, arch: process.arch,
  typescript: version.stdout?.trim() || null, pnpm: pnpm.stdout?.trim() || null, mode: process.argv[2]}));
if (process.argv.includes('--target') && (process.version !== 'v24.13.1' || version.stdout?.trim() !== 'Version 5.9.3' || pnpm.stdout?.trim() !== '10.33.0')) {
  console.error('TARGET_TOOLCHAIN_MISMATCH: Node 24.13.1, TypeScript 5.9.3 and pnpm 10.33.0 are required.'); process.exit(2);
}
if (version.error || version.status !== 0) { console.error('TYPESCRIPT_EXECUTABLE_MISSING'); process.exit(2); }
await generateSuiteManifest();
await rm('lib', {recursive: true, force: true});
const result = compile( ['-p', 'tsconfig.json'], {stdio: 'inherit'});
if (result.status !== 0) process.exit(result.status ?? 1);
await cp('src/dsh.mjs', 'lib/dsh.mjs');
await rm('.build/client', {recursive: true, force: true});
const clientResult = compile( ['-p', 'tsconfig.client.json'], {stdio: 'inherit'});
if (clientResult.status !== 0) process.exit(clientResult.status ?? 1);
// Check the host's export-map types with NodeNext, then emit the existing lazy-CJS format.
const clientModules = ['index', 'account-view', 'points-view', 'host-path', 'website-tab'];
const clientEntries = await Promise.all(clientModules.map(async name => {
  const checked = await readFile(`.build/client/client/${name}.js`, 'utf8');
  const code = ts.transpileModule(checked, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS}}).outputText;
  return `${JSON.stringify('./'+name+'.js')}:function(module,exports,require){\n${code}\n}`;
}));
const packageInfo = JSON.parse(await readFile('package.json', 'utf8'));
const clientBundle = `/* Generated from strictly checked HanaMesh core client source. React is host-supplied. */
window.__ModuleLoader__.load({id:${JSON.stringify(packageInfo.name)},factory:function(hostRequire){
  const modules={${clientEntries.join(',\n')}},loaded=new Map();
  function require(id){
    if(!Object.hasOwn(modules,id))return hostRequire(id);
    if(loaded.has(id))return loaded.get(id).exports;
    const module={exports:{}};loaded.set(id,module);
    modules[id](module,module.exports,require);
    return module.exports;
  }
  return require('./index.js');
}});
`;
await mkdir('lib/client', {recursive: true});
await writeFile('lib/client.js', clientBundle);
for (const file of ['lib/dsh.mjs', 'lib/client.js']) {
  const syntax = spawnSync(process.execPath, ['--check', file], {stdio: 'inherit'});
  if (syntax.status !== 0) process.exit(syntax.status ?? 1);
}
if (process.argv.includes('--target')) {
  const host = compile( ['-p', 'tsconfig.host.json'], {stdio: 'inherit'});
  if (host.status !== 0) process.exit(host.status ?? 1);
}
console.log('Compiled portable TypeScript; checked adapter JavaScript syntax. Host type gate is separate from offline compilation.');
