# HanaMesh client composition (Core shell B)

Core contributes one `main` key `hanamesh-home` and one sidebar panel with the
same id, label **HanaMesh**. It does not replace DSH root/sidebar/conversation.
The main entry declares a root/list child slot `hanamesh.tab`. Core registers only
its own `home` (概览 / Overview, order 0) and `account` (账号与设备 / Account & device,
order 100) entries; Market registers `market` (order 10) and Usage `usage` (order 20), so the
person sees one HanaMesh entry with four tabs (CXD1 design, owner 12-02). Modules own
their contributions and disposal; the shell derives labels/order from the public
DSH slot ledger and renders the selected id with `renderSlot(..., {only:id})`.
Removing a selected module returns to home with a visible explanation.
Arrow keys, Home and End move the selected tab and its keyboard focus.

## Module contract

A module compiles this structural owner contract locally (also exported as a type
from `@hanamesh/core/client`), and registers via DSH's public slots API:

```ts
interface HanaMeshTabProps {
  readonly version: 1;
  readonly navigateTab: (id: string) => void;
  readonly openPlugins: () => void;
  /** Core asks in its own review dialog, saves, reads back; true only when the saved state equals the request. */
  readonly requestConsent: (state: 'granted' | 'withheld') => Promise<boolean>;
}
// After the hanamesh.tab declaration becomes available:
ctx.slots.inject('hanamesh.tab', () => ctx.slots.register({
  name: 'hanamesh.tab', id: 'usage', label: '使用记录', order: 50,
}, UsagePage));
```

Register id/label/order belongs to the module; Core has no module tab list.
Modules using DSH declaration merging declare `hanamesh.tab` as
`{kind:'list'; scope:'root'; owner:HanaMeshTabProps}` in their own client build.
The callbacks never install a package or create a Session; consent changes only through
Core's own review dialog behind `requestConsent`.

The Core tabs declare no child slots. One shared read (state, points, local Usage
projection, browser online signal) feeds the shell and both Core tabs: the page header
shows connected / can't reach server / offline, and a failed registration shows the
address in use with "restore default address" on every tab. Points follow the host's
`pointsRefreshMs`; state and local usage the page poll; focus/visible/online refresh.

## Market and host compatibility

The independent Market provides its tab through DSH `plugins.tab`.
`openPlugins()` selects the public host panel `plugins`; the user then chooses the
HanaMesh tab. The navigation uses the host’s public panel API.
Core observes the public declaration snapshot/subscription for `plugins.tab`.
When unavailable it shows a message and keeps the HanaMesh tabs usable instead of
selecting a missing host page or restoring retired entries.

The public capability helper `corePluginCapabilities(owner)` tests actual function
presence for install/openPackage/update. rc.1 exposes install/openPackage;
rc.3/rc.4 are checked against their real owner during the compatibility gate.
An absent update is unavailable, never called as though it succeeded. This is a
structural probe, not a version string guess or a custom installation pipeline.
Core itself does not register a market tab or perform installs.

## Native technical configuration

| DSH slot/key | Core content |
| --- | --- |
| `plugins.bundle.config` / `@hanamesh/hanamesh` or `@hanamesh/core` | Named runtime budgets, local suite source |
| `plugins.row.config` / `@hanamesh/hanamesh#hanamesh-core` or `@hanamesh/core#hanamesh-core` | Diagnostics, contribution events/cumulative facts, components/about |
| `plugins.detail.section` | Backlink only for Core or the HanaMesh suite that declares its Core row |

Both standalone and suite installation forms are supported. The configuration
entries honor DSH `view: summary/page`; the DSH page owns its chrome and package
management. Bounded contribution history and the exact manual repair command remain; addresses live in Settings → HanaMesh.
The backlink uses the navigation callback captured by the layout-injected page fiber; configuration fibers never read an unadmitted layout service. A missing page or navigation failure is visible. No configuration store is duplicated. `HanaMeshSection` is the shared composition
component; its optional page filter is used by the native wrappers and portable
business tests. It is not registered in the host settings or footer (Settings → HanaMesh is `HanaMeshSettings`).

Overview: four status cards (account, points, this device, usage), then the three-step start (turn on usage
recording → link on website → first plugin from the Market tab) until all are done, then points per plugin with the
website ledger and what to do next. Account & device: the bound GitHub account (everything else on the website), this
device (id with copy, registration time, server in use — changed in Settings → HanaMesh) and other devices on the
website. Errors are banners on every tab with only the address/location and the action (restore default address,
retry, reload identity). Cancel/Escape never write consent.

## Settings → HanaMesh

Core registers one DSH `settings.section` (`id: 'hanamesh'`; slot declared by `@deepseek-ai/dsh-client-ui-settings`
`src/client/contract/slots.ts:46-57`): server address and website address (default / custom, Enter or leaving the
field saves, restore default address) and the HanaMesh component versions with "check for updates", which reads the
suite declaration only when asked. DSH gives pages no call that opens Settings at a section (only its launcher seat,
`slots.ts:160-169`), so the device card names the place instead of linking to it.

### CLX1 account data

Overview links to the local **Points and tokens** tab. The tab follows Market
and shows Custody's source split, a ledger for each plugin, pending records,
airdrop allocations, boosts, claim schedules, holdings, creator and issuer
views. Account & device shows the bound account, sign-in methods, wallets,
devices, agents, saved plugins and follows. Browser actions include their
reason beside the control. The two device-authenticated in-client mutations
are boost claim and Agent revoke. The local usage withdrawal control opens
Core's existing consent confirmation, which lets Usage withdraw that device's
raw server records and stops further reporting on it.

The authenticated local route is
`GET /api/hanamesh/core/account-view?section=<name>[&cursor=<cursor>]`.
Core owns a closed set of projections over module-owned APIs. It signs each
private request over the exact upstream pathname. The pending-events reader
also works on a registered unbound device. Public market figures have an
independent read. Missing or refused data renders as unavailable; a verified
empty collection renders as such. No caller-specified origin, path, account
or other device identifier is accepted. `POST /api/hanamesh/core/account-view`
uses the established same-origin admission and a JSON object `{action,id}`.
Supported actions are `claimBoost` and `revokeAgent`. The issuer, release claim
and portfolio projections use the configured server's canonical target and
wallet facts. Prospective Registry device reads reuse the website saved and
following shapes.
