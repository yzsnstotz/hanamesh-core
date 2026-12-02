/** Stylesheet text generated from the one token table (tokens.json) and the shared component layer (components.css).
 * Two selector sets for the same values: the website (light by prefers-color-scheme or :root[data-theme]) and DSH
 * (body[data-ds-dark-theme] marks dark, the attribute the DSH theme bootstrap sets; dsh-client-ui-theme README). */
const decls=(group)=>Object.entries(group).filter(([key])=>!key.startsWith('$')).map(([key,value])=>`--${key}:${value}`).join(';');
/** Site base rules, verbatim from hanamesh-web-market web/src/styles/design-tokens.css. */
const SITE_BASE=`.hm-design{font-family:var(--sans);color:var(--text);font-size:14px;line-height:1.55;background:var(--hero-grad),var(--bg);-webkit-font-smoothing:antialiased}
.hm-design *{box-sizing:border-box}
.hm-design .num{font-family:var(--mono);font-variant-numeric:tabular-nums;letter-spacing:-.01em}
.hm-design :focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@media(prefers-reduced-motion:reduce){.hm-design *{transition:none!important;animation:none!important}}
`;
export function siteTokensCss(tokens){
 const dark=`color-scheme:dark;${decls(tokens.dark)};${decls(tokens.modeless)};${decls(tokens.component)}`,light=`color-scheme:light;${decls(tokens.light)}`;
 return `/* @hanamesh/theme tokens (generated from tokens.json). ${tokens.$source} */
.hm-design{${dark}}
@media (prefers-color-scheme:light){:root:not([data-theme="dark"]) .hm-design,:root:not([data-theme="dark"]).hm-design{${light}}}
:root[data-theme="light"] .hm-design,:root[data-theme="light"].hm-design{${light}}
:root[data-theme="dark"] .hm-design{color-scheme:dark}
${SITE_BASE}`;
}
/** DSH: the market page sits on DSH's own canvas (already re-colored by this package's token layer), so the
 * base rule carries no page background, as in the design's client shell. */
export function dshTokensCss(tokens){
 return `.hm-design{color-scheme:light;${decls(tokens.light)};${decls(tokens.modeless)};${decls(tokens.component)}}
body[data-ds-dark-theme] .hm-design{color-scheme:dark;${decls(tokens.dark)}}
.hm-design{font-family:var(--sans);color:var(--text);font-size:14px;line-height:1.55;-webkit-font-smoothing:antialiased}
.hm-design *{box-sizing:border-box}
.hm-design .num{font-family:var(--mono);font-variant-numeric:tabular-nums;letter-spacing:-.01em}
.hm-design :focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@media(prefers-reduced-motion:reduce){.hm-design *{transition:none!important;animation:none!important}}
`;
}
