import {readFile,writeFile,mkdir,copyFile,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('..',import.meta.url)));
await rm('lib',{recursive:true,force:true});await mkdir('lib',{recursive:true});
const {siteTokensCss}=await import('../src/styles.js');
const {stylesheet}=await import('../src/stylesheet.js');
const tokens=JSON.parse(await readFile('src/tokens.json','utf8'));
// Website: import '@hanamesh/theme/tokens.css' and '@hanamesh/theme/components.css'.
await writeFile('lib/tokens.css',siteTokensCss(tokens));
await copyFile('src/components.css','lib/components.css');
await copyFile('src/tokens.json','lib/tokens.json');
const source=(await readFile('src/client.js','utf8')).replace(/^import \{stylesheet\} from '\.\/stylesheet\.js';$/m,`const stylesheet=${JSON.stringify(stylesheet)};`);
if(source.includes("from './stylesheet.js'"))throw new Error('STYLESHEET_IMPORT_NOT_INLINED');
// This dependency-free ESM face is also checked directly by Node. DSH loads its
// lazy factory, without bundling another copy of any host service or React.
const body=source.replaceAll('export const ','const ').replaceAll('export function ','function ');
await writeFile('lib/client.js',`window.__ModuleLoader__.load({id:'@hanamesh/theme',factory:function(require){'use strict';\n${body}\nreturn {name,inject,tokens,apply};}});\n`);
await copyFile('src/index.js','lib/index.js');
