/** Node-side assembly of the DSH stylesheet; the build inlines its value into lib/client.js (no fs in the browser). */
import {readFileSync} from 'node:fs';
import {dshTokensCss} from './styles.js';
const tokens=JSON.parse(readFileSync(new URL('./tokens.json',import.meta.url),'utf8'));
export const stylesheet=dshTokensCss(tokens)+readFileSync(new URL('./components.css',import.meta.url),'utf8');
