import {readFile,rm,cp,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import ts from 'typescript';
process.chdir(fileURLToPath(new URL('..',import.meta.url)));
await rm('lib',{recursive:true,force:true});await cp('src','lib',{recursive:true});
const bundled=['client-locale','client-state','client-visual','market-facts','client-facts'];
const sources=await Promise.all([...bundled,'client'].map(name=>readFile(`src/${name}.js`,'utf8')));
const bundledImports=new RegExp(`^import .*from ['"]\\./(?:${bundled.join('|')})\\.js['"];?[ \\t]*$`,'gm');
const source=sources.map(source=>source.replace(bundledImports,'')).join('\n');
const code=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
await writeFile('lib/client.js',`window.__ModuleLoader__.load({id:'@hanamesh/market',factory:function(require){'use strict';const module={exports:{}};const exports=module.exports;\n${code}\nreturn module.exports;}});\n`);
for(const file of ['lib/index.js','lib/client.js']){const check=spawnSync(process.execPath,['--check',file],{stdio:'inherit'});if(check.status!==0)process.exit(check.status??1);}
