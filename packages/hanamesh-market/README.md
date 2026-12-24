# @hanamesh/market

Independent HanaMesh market plugin. It follows the Core repository's Theme subpackage convention; Core does not import it. The `@hanamesh/hanamesh` distribution composes its original Cordis patch.

The client contributes **Plugins → HanaMesh** using `plugins.tab` and the **Market** tab of Core's HanaMesh page using `hanamesh.tab` (installs there confirm on the Host plugin manager; see CONTRACT.md), and probes the public slot before advertising the entry. It is one market page (unified market design, owner 12-02): search with a Filter menu (sort, subdivision, official only), domain pills, the one-click note, the domain's starter row, a masonry of dsh-market style cards (screenshots when present, HanaMesh score: rating card, else initial score, else not rated; 30-day usage trend when used), load more, and the install confirmation. Details embed the website's public `/hana/:id?embed=dsh` page under a native head with Install and Open in browser. Styles come only from `@hanamesh/theme` (`.hm-design` component layer); favorites, packs, market settings and recommendation placeholders are gone.

Review the exact version, author, source and trust notice before confirming a new installation. Ordinary DSH bundles use the native tab owner's `install()` callback. For AppHost applications, Market calls the Cordis service `hanameshApps.installApplication` when available and displays its result. Applications use the native `install()` callback when the AppHost installation service is absent. AppHost verifies the installed version and application definition, provisions the runtime in the same transaction, and handles recovery on failure.

### Install scripts the user allowed

When DSH stops an install because packages want to run scripts, Market lists the names DSH reported and continues only after **Allow and install**. DSH writes the allowed names to `allowBuilds` in the profile's `pnpm-workspace.yaml` (`~/.dsh/profiles/<profile>/pnpm-workspace.yaml`, or under `$DSH_HOME`) and keeps them when the install fails or the plugin is uninstalled later. DSH has no interface to withdraw one, so Market has no button for it yet. To withdraw by hand: quit DSH, delete the name's line under `allowBuilds` in that file, and start DSH again. DSH asks again when a later install needs that name; scripts that already ran are not undone.

When you install a plugin and one with the same name is already there from another repository, Market asks GitHub (`api.github.com`) whether that repository was renamed. It sends only the installed plugin's repository name, without credentials.

A plugin is its repository and folder. When a card shares its package name with a plugin installed from npm, Market reads the public table `/v1/indexer/dsh-catalog` from the HanaMesh server and treats the install as the one card named there as the package owner. The request carries no parameters or credentials. If DSH gives no origin for the installed plugin, or the table cannot be read or names no owner, Market says it cannot tell and claims no card.

Installed facts come from the live plugin manager's `listBundles()`. Compatibility uses the host SDK's `evaluatePluginCompatibility()` with current version exemptions. The native tab owner's `openPackage()` opens package management. The client lists only entries DSH can install in one click (owner 12-02): each card is checked against `oneClickInstall` and a dsh/hanamesh install target (the provider `installable` filter is not sent: it is not authoritative and fails with 503 on staging as of 12-02); there are no copy-command actions.

Application execution, runtime provisioning, processes, leases and model routes remain in `@hanamesh/dsh-app-host`. Suite completeness and compatible upgrade tuples remain Core public protocol-1 facts. Native package details own suite updates.

Read [CONTRACT.md](CONTRACT.md) for endpoints, source binding and suite status. Use Node 24.13.1, `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm test`, `pnpm test:contract`, `pnpm test:mutations`, `pnpm pack`, then `pnpm verify:pack <archive>` in an isolated environment. The package's own lockfile declares its complete dependencies; it is not part of the root pnpm workspace.

Version 0.1.4 refreshes the install button in an open detail when DSH reports an installation change, using the host's current installed state instead of polling.

Version 0.1.3 uses the public npm ^0.27.0 API contracts range. Publication is coordinated after review and merge; Git/SHA dependency specifications are not distribution inputs.

Version 0.1.2 fixes the official catalog choice to use `official=true`, matching the website. Literal source-ID filters and the existing 50-item pagination remain unchanged.


