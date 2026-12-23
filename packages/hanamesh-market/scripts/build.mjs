import {readFile,rm,cp,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import ts from 'typescript';
process.chdir(fileURLToPath(new URL('..',import.meta.url)));
const bundled=['host-path','client-locale','client-state','client-visual','market-facts','client-facts'];
const sources=await Promise.all([...bundled,'client'].map(name=>readFile(`src/${name}.js`,'utf8')));
const bundledImports=new RegExp(`^import .*from ['"]\\./(?:${bundled.join('|')})\\.js['"];?[ \\t]*$`,'gm');
const installContract='@hanamesh/api-contracts/host/install-confirmation';
const fixture=process.env.HM_MARKET_INSTALL_CONTRACT_FIXTURE;
let contractPath=fixture;
if(!contractPath){
 try{contractPath=fileURLToPath(import.meta.resolve(installContract));}
 catch(cause){throw new Error('Market build requires the published API Contracts install-confirmation export',{cause});}
}
const contractSource=await readFile(contractPath,'utf8');
if(fixture&&createHash('sha256').update(contractSource).digest('hex')!=='3b15c49409a68c729b6280a55d2134ca14d79dc8db03a67f46c1ac0779148ac7')
 throw new Error('Market install contract fixture differs from the frozen SRX1 source');
const shared=contractSource.replace(/^export /gm,'');
const externalImport=/^import .*from ['"]@hanamesh\/api-contracts\/host\/install-confirmation['"];?[ \t]*$/gm;
const source=[shared,...sources.map(source=>source.replace(bundledImports,'').replace(externalImport,''))].join('\n');
const code=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
await rm('lib',{recursive:true,force:true});
await cp('src','lib',{recursive:true});
await writeFile('lib/client.js',`${fixture?'/* SRX1 contract fixture for pre-release validation */\n':''}window.__ModuleLoader__.load({id:'@hanamesh/market',factory:function(require){'use strict';const module={exports:{}};const exports=module.exports;\n${code}\nreturn module.exports;}});\n`);
for(const file of ['lib/index.js','lib/client.js']){const check=spawnSync(process.execPath,['--check',file],{stdio:'inherit'});if(check.status!==0)process.exit(check.status??1);}
