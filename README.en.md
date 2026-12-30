# Upgrade Guard (dsh-upgrade-guard)

[![Test](https://github.com/dpz945/dsh-upgrade-guard/actions/workflows/test.yml/badge.svg)](https://github.com/dpz945/dsh-upgrade-guard/actions/workflows/test.yml)
[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

English | [简体中文](README.md)

Upgrade Guard is a pre-upgrade plugin inspection and stop tool with post-upgrade repair for DeepSeek Harness (DSH). Open **Upgrade Guard** from the left sidebar: it scans installed plugins during a background preflight or when opened, produces a local compatibility report, can stop third-party plugins according to a configurable stop policy and trust list before handing the upgrade to DSH Desktop's official updater, and after upgrading can check closed plugins for compatible updates, reopen closed local plugins, or restore declared-compatible ones. A sidebar badge summarizes items that need attention from the background.

> The v2.1.0 stop policies, trust list, sidebar badge, single-plugin stop, and the repair window's version-check and "cannot update online" fallback paths were exercised against DSH Core **v0.4.0-rc.2** in an isolated Web profile with the real plugin manager. The Host version-update and open flow is covered by unit tests with a simulated plugin manager. The v2.0 baseline flow was previously loaded and verified on DSH Desktop **v0.4.0-rc.1 and v0.4.0-rc.2**; the v2.1 **Stop plugins and upgrade** entry reuses that verified desktop updater bridge, and plain browsers or hosts without the desktop updater show an explanation and disable it. A compatibility verdict is based only on the version ranges declared by a plugin; it does not prove that every runtime API is compatible.

## Features

- **Automatic inspection and background attention**: opening the page scans the plugins installed in the current profile. For each plugin it reads `package.json` and checks the running DSH version and, when available, the target version reported by the official updater, using `engines.dsh` when present or DSH `peerDependencies` otherwise. A lightweight background preflight also runs at plugin scope: it produces a full inspection on startup or when the target changes, refreshes status every 60 seconds, and subscribes to desktop updater events without requiring you to stay on the Upgrade Guard page. The sidebar entry uses `sidebar.panellist.trailing` for an attention count and shares the latest report with the panel.
- **Stop policies and trust list**: use the **Stop policy** window to choose the automatic stop scope, persisted in `settings.json`: `strict` (default: stop all active third-party plugins), `conflicts` (only current or target declared conflicts, unknowns, management errors or runtime failures; keep declared-compatible and undeclared plugins), or `conflicts-and-undeclared` (stop conflicts, runtime failures and undeclared plugins; keep only plugins explicitly declared compatible with both the current and target versions). Trusted local third-party plugins are kept running by automatic stops and take precedence over the policy; Upgrade Guard itself is always kept.
- **Local reports, filters and redacted copy**: the page shows the verdict, summary metrics and per-plugin status, with filters for all, conflicts, pending restore and closed plugins. Reports are written to `latest.md` and `latest.json`; stop, repair, restore and open actions archive timestamped reports and list unfinished, skipped or failed plugins with their reasons in the last action result. **Copy redacted report** replaces local absolute paths with `<local-path>` before writing Markdown to the clipboard for issues; local report files retain actual paths. Reports are never uploaded.
- **One-click and single-plugin stop**: automatic stops follow the current policy and trust list, then re-read the runtime inventory to verify the requested stops. On hosts without HMR the change is marked as taking effect after a restart. A plugin planned to stop also has a per-row **Stop only** action; one kept by policy or trust has **Stop anyway**, which explicitly overrides both for that item. A single-plugin stop never labels other untouched active plugins as failed stops, but keeps the one-click upgrade path unavailable until the remaining running plugins are handled.
- **Stop plugins and upgrade**: after stopping and verifying the selected plugins, it calls `window.dshDesktop.updates.open()` only when no requested stop failed and no plugin remains active unexpectedly. Plugins deliberately kept by the policy or trust list keep running and are continuously flagged as an upgrade risk in the page and report. Downloading, signature/hash verification, installation confirmation and restarting are owned by the official updater; this plugin never downloads or runs an installer.
- **Post-upgrade repair center**: the **Repair after upgrade (N)** window checks currently closed local third-party plugins through the plugin manager's `listVersions()`. It considers only versions newer than the installed one that are not flagged incompatible or deprecated, preferring stable releases; it updates through `updateBundle()` and opens successfully updated plugins through the plugin manager's enable APIs while updating the recovery batch and restart markers. Refused, incompatible or failed updates stay closed with reasons. Version queries and updates may let the DSH plugin manager contact registries or sources configured for that plugin; they are triggered only when the user opens the repair window and checks or updates.
- **Restore declared-compatible plugins**: the batch of plugins stopped by Upgrade Guard is recorded before stopping. After upgrading, **Restore declared-compatible plugins** re-enables only plugins whose declarations still accept the running DSH version; incompatible or unverifiable plugins stay stopped and can be updated through the repair center first.
- **Closed plugins window**: the **Closed plugins (N)** button at the top right of the panel opens a management window listing local third-party plugins that are currently closed. Each row has an **Open** action, and the window has an **Open all (N)** action (labelled with the number of risky entries when any are incompatible or unverifiable). Results are written back to the plugin list and report; failed entries stay in the window with their reasons.
- **Official update status**: the page and background monitor reflect the official updater's `idle / checking / available / downloading / verifying / ready / installing / error` state and download progress. Once the updater reports an available version, the report is regenerated against that target automatically.

## Installation

Requirements:

- DeepSeek Harness installed. Inspecting, stopping, opening and restoring plugins require DSH `>=0.4.0-rc.1 <1.0.0`.
- One-click upgrade requires DSH Desktop with the official update channel available. Inspection, reports and plugin toggles work without a desktop updater.

**Install from GitHub** (replace `desktop` with the profile you use):

```bash
dsh plugin --profile desktop add github:dpz945/dsh-upgrade-guard
```

**Install from a local clone**:

```bash
git clone https://github.com/dpz945/dsh-upgrade-guard.git
dsh plugin --profile desktop add <absolute-path-to-your-clone>
```

You can also choose the cloned directory through **Plugins → Add plugin → Local directory** in DSH. If the plugin is not enabled automatically after installation, enable it on DSH's **Plugins** page; **Upgrade Guard** will then appear in the left sidebar.

## Usage

1. Open **Upgrade Guard** from the left sidebar.
2. Review the pre-upgrade report. By default the strict policy plans to stop every active third-party plugin; to keep explicitly compatible or undeclared plugins, adjust the rules or select trusted plugins in **Stop policy** and save first. You may also click **Check for updates** under Official update channel (it becomes **Open updater** when a version is already available) so the official updater reports a target version, or continue to the next step and let the updater check during the upgrade flow.
3. Click **Stop plugins and upgrade**. Upgrade Guard stops and verifies the third-party plugins selected by the current policy and trust list (without uninstalling them or deleting their data), then opens the official DSH update window. Confirm the upgrade there; final confirmation always belongs to the official updater. Running plugins deliberately kept by policy or trust remain active with prominent risk warnings.
4. After the upgrade and restarting DSH, if third-party plugins remain closed, click **Repair after upgrade (N)** to check for compatible updates; a newer compatible, non-deprecated version can be updated and opened from that window, while failed updates stay closed with reasons. Then click **Restore declared-compatible plugins (N)** to restore only plugins still in Upgrade Guard's recovery batch whose declarations accept the running version. The rest stay stopped with an explanation. Fewer than N plugins may actually be restored.

Use **Stop plugins only** if you do not want to upgrade yet. You can also stop a single plugin from the report: planned entries offer **Stop only**, while entries kept by policy or trust offer **Stop anyway**, which overrides both for that item. Outside DSH Desktop (or when no desktop updater is detected), inspection, stopping and repair operations supported by the plugin manager still work, but **Stop plugins and upgrade** is disabled with an explanation.

The number after **Upgrade Guard** in the sidebar counts local plugins that need attention: pending restore, waiting for a restart, or a declared conflict that is still planned or allowed to keep running. It is hidden at zero; in the collapsed icon rail a dot and an accessible description are shown instead. Background preflight and official updater events keep it current, and panel actions write their updated report into the shared state.

If you cancel the upgrade or the official updater has no available update, third-party plugins that were already stopped remain stopped until you restore them on this page or re-enable them elsewhere. The page states this next to the enable actions. The "stopped" metric covers both "stopped by Upgrade Guard (restorable)" and "already stopped before (not in the recovery batch)", and shows the split below the metrics. Plugin rows are labelled accordingly.

Opening a closed plugin enables it in the current profile immediately and attempts to load it. On hosts with HMR the plugin may start running right away, so only open plugins you trust and intend to run. Plugins that are declared incompatible, hit a manager error or cannot be verified show **Open anyway** with a risk explanation. **Open all** tries such entries individually as well, but the plugin manager may reject them or loading may fail; failure reasons remain in the window, the action result and the report. If a plugin stopped by Upgrade Guard is opened here, it is removed from the recovery batch automatically. On hosts without HMR, an open that needs a restart is marked as taking effect after restart and remains so until inspection observes that the plugin is loaded. This window lists only local third-party plugins; use DSH's **Plugins** page to toggle official built-in components.

## Compatibility rules

- When `engines.dsh` is present, it alone is checked and DSH peer dependencies are ignored, matching DSH's own precedence. An empty, invalid or `workspace:` range is treated as incompatible.
- Without `engines.dsh`, every `@deepseek-ai/dsh` and `@deepseek-ai/dsh-*` constraint in `peerDependencies` is checked.
- The target version comes from the official updater and must be newer than the running version. Invalid, equal or older versions are ignored and never presented as an upgrade target.
- "Declared compatible" on the page and in reports means only that the version declarations accept this DSH version; it does not mean the plugin has been tested against every runtime API. A persistent notice says so in the verdict area. The default strict policy therefore stops all third-party plugins before an upgrade to isolate risk, and restores only declared-compatible plugins afterwards.
- `conflicts` and `conflicts-and-undeclared` are opt-in permissive policies for users making an explicit tradeoff: the first keeps declared-compatible and undeclared plugins, the second keeps only those explicitly declared compatible with both current and target versions. Trusted plugins are kept by automatic stops. Kept running items with declared conflicts are flagged in the plan, verdict and report rather than disguised as stopped or failed. An explicit per-plugin **Stop anyway** ignores policy and trust.
- On hosts without HMR, stop or restore may return `restart-required`: the choice is saved and takes effect after DSH restarts. The upgrade itself triggers that restart.
- Stop or restore actions that need a restart are shown as "takes effect after restart" on the plugin row and persisted. The marker stays until a later inspection observes that the plugin is loaded or stopped, so ordinary "already stopped" or "to be stopped" labels cannot mask it.
- If the plugin manager already marked a plugin as incompatible while its declarations are missing or unreadable, Upgrade Guard cannot verify it and will not restore it automatically.

## Reports and state files

Data lives under `DSH_HOME/upgrade-guard/<profile>/`:

- `reports/latest.md`, `reports/latest.json`: the most recent report.
- `reports/guard-<time>.md`, `.json`: snapshots saved for stop/repair/restore/open actions or manual archiving, keeping the latest 20 pairs.
- `state.json`: recovery batch, restore state and restart-pending markers. If `state.json` is corrupt, it is backed up as `state.corrupt-<time>.json`; read-only inspection still works.
- `settings.json`: stop policy and trust list. On corrupt or invalid content it is backed up where readable and falls back to `strict` with an empty trust list; policy values and plugin names are validated before saving.

The page footer shows the absolute path of the latest report; **Copy redacted report** copies its Markdown with local absolute paths replaced by `<local-path>`. Report files stay local and are never uploaded. `latest.json` omits the full Markdown text; the redacted copy is generated by the host when it returns the report.

## Security and boundaries

- The host registers exactly one route, `/dsh-upgrade-guard/api`, with the WebServer `auth: 'required'` policy, accepting only POST JSON requests. Every mutation must come from an authenticated DSH browser window.
- Plugins are stopped, enabled, version-checked or updated only through DSH's plugin manager service; Upgrade Guard never rewrites the profile's `cordis.patch.yml` or `package.json` directly.
- Opening closed plugins and post-upgrade repair go through the plugin manager as well. They do not bypass its compatibility, build or source checks, and never directly modify or uninstall plugin files; a refused load or failed update is never reported as success.
- The plugin's own code makes no direct outbound HTTP requests and uploads no reports. Version checks and updates are triggered by the user in the repair window and delegated entirely to `pluginManager.listVersions()` and `updateBundle()`; the plugin manager may contact the registries or plugin sources configured for those plugins. Upgrading DSH itself remains delegated entirely to the desktop shell's official updater; the button is disabled when no desktop updater is detected.
- Official built-in components, the desktop host and packages not declared in the profile are never included in the stop set; components supplied automatically by DSH only contribute to the "supplied with DSH" count.
- If any plugin selected to stop fails, or a rescan still finds an active third-party plugin that the policy or trust list did not deliberately keep, Upgrade Guard does not open the official updater; it reports the failure on the page and in the report. Running items deliberately kept by policy or trust are a risk the user explicitly accepted: they are not recorded as stop failures, but keep prominent risk warnings.
- Please do not disclose exploitable security details in a public issue; use the private reporting process in [SECURITY.md](SECURITY.md).

## Development and testing

Layout:

- `index.js`: host entry point; registers the authenticated HTTP route.
- `lib/host.js`: inspection, compatibility calculation, stop policy and trust list, stop/open/restore actions, version checks and post-upgrade repair, report generation with a redacted copy, and state persistence.
- `client.js`: web client module; registers `sidebar.panellist`, `sidebar.panellist.trailing` and `main`, and implements the panel, stop policy window, repair center, Closed plugins window, report filters and background badge synchronization.
- `vendor/semver/`: vendored `semver` 7.8.6 (ISC License, license included) for version-range semantics that match DSH.
- `tests/host.test.mjs`: host unit tests that never touch a real profile; 22 tests cover policy and trust retention, single-plugin stop, redaction, HTTP input validation, version selection, repair success and refused updates, among other flows.

Run the tests (Node.js 22+ is required; Node.js 24 is recommended):

```bash
node --test tests/host.test.mjs
```

The package has no remote assets, build step or runtime npm dependencies. GitHub Actions runs the same tests on Node.js 22 and 24.

After installation, this plugin's title, description and icon can be seen on DSH's **Plugins** page.

## Contributing

Issues and pull requests are welcome. Please run the test command above before submitting and make sure no local paths, account information, credentials or real session data are included in a contribution.

## License

Starting with **v2.0.0**, this project is licensed under the **MIT + NO CLAUDE License (MITNC-1.0, `SPDX-License-Identifier: LicenseRef-MITNC-1.0`)**. The full text is in [LICENSE](LICENSE). It keeps MIT-style terms while explicitly excluding **Anthropic, PBC** and its affiliates, personnel and contractors acting on its behalf, and crawlers, models, products and services it operates; it also reserves the corresponding text and data mining rights. The license text is taken from the frozen `v1.0` release of [the-shop/mitnc](https://github.com/the-shop/mitnc), with only the copyright line changed.

> MITNC-1.0 is a **source-available** license, not an OSI-approved open source license and not FSF Free Software; because it excludes a specific organization from the grant, GitHub may classify it as `Other` / a custom license. The historical **v1.0.0** tag and its commit remain available under the MIT License; the **v2.0.0** tag remains available under MITNC-1.0; both old GitHub Releases are now drafts. Rights already granted under MIT are not revoked by this change. For non-excluded parties, copying, modification, redistribution and commercial use are still permitted under the license terms. This is not legal advice.

The vendored `semver` package remains under the ISC License and is not relicensed by this change; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [vendor/semver/LICENSE](vendor/semver/LICENSE).
