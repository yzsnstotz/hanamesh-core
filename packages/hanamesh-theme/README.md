# HanaMesh A theme

Independent theme child package, owned and released from hanamesh-core. Brand stays read-only. The host metadata entry has no services, network requests or storage. The client contributes one `theme.overrideTokens('@hanamesh/theme', tokens)` layer with paired light/dark values derived from DS1's approved website design tokens.

Shared market look (owner 12-02, 功能归属表 §3.1): `tokens.json` is the one token table (website design-token values, light and dark). The build turns it into `tokens.css` (website selectors: `.hm-design`, light by `prefers-color-scheme` or `:root[data-theme]`) and the DSH stylesheet (`body[data-ds-dark-theme]` marks dark). `components.css` is the class-only component layer of the unified market (cards, masonry, tags, filter menu, pills, screenshots, score bar, empty state, install confirmation, lightbox; source: MKD1 design, patterns from dsh-market). The website imports `@hanamesh/theme/tokens.css` and `@hanamesh/theme/components.css`; in DSH the client mounts both under one owning effect, so Market, Core and Usage render the same class names and write no colors.

Install `@hanamesh/theme` as a DSH bundle after the official web bundle. It is enabled by the bundle patch. Disabling/removing its profile entry retracts its layer through the owning Cordis effect. It does not persist a custom theme id or change the user's light/dark/system preference. User font choices take precedence over A's default system sans/mono stacks. Uninstall through DSH plugin management as usual.

Compatibility: DSH 0.2.2-rc.1 and subsequent 0.2.x versions that retain the public override API; peers use a range, not an exact host pin. Older hosts without that API are not claimed. Tests use exact 0.2.2-rc.1 as a validation baseline only. No Core trust allowlist changes.

The theme maps consumed background/text/border/accent/status/code/card/font/radius variables. Apart from that one stylesheet it never changes host DOM, layout, slots, feature state, model credentials, or third-party iframe contents. Components with hardcoded styles remain the host's responsibility; report observed gaps rather than patching them here. Both product scenarios use the same tarball. Distribution/suite adoption follows review and publication of this package; no unpublished registry dependency is inserted into the existing suite.

Build: `npm run build`; unit/lifecycle/bundle validation: `npm test`; package: `npm pack`. No build dependencies are needed.

PK4 首版候选固定为 0.1.0；总包精确采用此包并默认插入主题层。`npm run test:mutations` 检查配色双态、所属层撤回和缺 API 拒绝均被真实断言捕获。未执行 npm 发布。
