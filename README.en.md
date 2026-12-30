# Upgrade Guard (dsh-upgrade-guard)

[![Test](https://github.com/dpz945/dsh-upgrade-guard/actions/workflows/test.yml/badge.svg)](https://github.com/dpz945/dsh-upgrade-guard/actions/workflows/test.yml)
[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

English | [简体中文](README.md)

Upgrade Guard is a pre-upgrade inspection and plugin-stop tool for DeepSeek Harness (DSH). Open **Upgrade Guard** from the left sidebar: it scans installed plugins, produces a local compatibility report, can stop third-party plugins with one click before handing the upgrade to DSH Desktop's official updater, and can reopen closed local plugins from a dedicated window.

> The current version has been loaded and verified on DSH Desktop **v0.4.0-rc.1 and v0.4.0-rc.2**. A compatibility verdict is based only on the version ranges declared by a plugin; it does not prove that every runtime API is compatible.

## Features

- **Automatic inspection**: opening the page scans the plugins installed in the current profile. For each plugin it reads `package.json` and checks the running DSH version and, when available, the target version reported by the official updater, using `engines.dsh` when present or DSH `peerDependencies` otherwise.
- **Local reports**: the page shows the verdict, summary metrics and per-plugin status. Reports are also written to `latest.md` and `latest.json`; stop, restore and open actions archive timestamped reports and list unfinished, skipped or failed plugins with their reasons in the last action result. Reports are generated locally and are never uploaded.
- **One-click stop**: stops every third-party plugin in the current profile that is loading or still has a running row, while keeping Upgrade Guard itself running. After stopping, it re-reads the runtime inventory to verify that the stop took effect; on hosts without HMR it marks the change as taking effect after a restart.
- **Stop plugins and upgrade**: first stops and verifies plugins as described above. Only after every third-party plugin is confirmed to be saved as stopped does it call `window.dshDesktop.updates.open()` to open the official DSH updater. Downloading, signature/hash verification, installation confirmation and restarting are owned by the official updater; this plugin never downloads or runs an installer.
- **Restore declared-compatible plugins**: the batch of plugins stopped by Upgrade Guard is recorded before stopping. After upgrading, **Restore declared-compatible plugins** re-enables only plugins whose declarations still accept the running DSH version; incompatible or unverifiable plugins stay stopped until they are updated.
- **Closed plugins window**: the **Closed plugins (N)** button at the top right of the panel opens a management window listing local third-party plugins that are currently closed. Each row has an **Open** action, and the window has an **Open all (N)** action (labelled with the number of risky entries when any are incompatible or unverifiable). Results are written back to the plugin list and report; failed entries stay in the window with their reasons.
- **Official update status**: the page reflects the official updater's `idle / checking / available / downloading / verifying / ready / installing / error` state and download progress. Once the updater reports an available version, the report is regenerated against that target automatically.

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
2. Review the pre-upgrade report. You may first click **Check for updates** under Official update channel (it becomes **Open updater** when a version is already available) so the official updater reports a target version. Alternatively, continue to the next step and let the updater check during the upgrade flow.
3. Click **Stop plugins and upgrade**. Upgrade Guard first stops every third-party plugin (without uninstalling it or deleting its data) and verifies the result, then opens the official DSH update window. Confirm the upgrade there; final confirmation always belongs to the official updater.
4. After the upgrade and restarting DSH, if any plugins were stopped by Upgrade Guard, the page makes **Restore declared-compatible plugins (N)** the primary action. It re-enables only plugins whose declarations accept the running version; the rest stay stopped with an explanation. Fewer than N plugins may actually be restored.

Use **Stop plugins only** if you do not want to upgrade yet. Outside DSH Desktop (or when no desktop updater is detected), inspection and stopping still work, but **Stop plugins and upgrade** is disabled with an explanation.

If you cancel the upgrade or the official updater has no available update, third-party plugins that were already stopped remain stopped until you restore them on this page or re-enable them elsewhere. The page states this next to the enable actions. The "stopped" metric covers both "stopped by Upgrade Guard (restorable)" and "already stopped before (not in the recovery batch)", and shows the split below the metrics. Plugin rows are labelled accordingly.

Opening a closed plugin enables it in the current profile immediately and attempts to load it. On hosts with HMR the plugin may start running right away, so only open plugins you trust and intend to run. Plugins that are declared incompatible, hit a manager error or cannot be verified show **Open anyway** with a risk explanation. **Open all** tries such entries individually as well, but the plugin manager may reject them or loading may fail; failure reasons remain in the window, the action result and the report. If a plugin stopped by Upgrade Guard is opened here, it is removed from the recovery batch automatically. On hosts without HMR, an open that needs a restart is marked as taking effect after restart and remains so until inspection observes that the plugin is loaded. This window lists only local third-party plugins; use DSH's **Plugins** page to toggle official built-in components.

## Compatibility rules

- When `engines.dsh` is present, it alone is checked and DSH peer dependencies are ignored, matching DSH's own precedence. An empty, invalid or `workspace:` range is treated as incompatible.
- Without `engines.dsh`, every `@deepseek-ai/dsh` and `@deepseek-ai/dsh-*` constraint in `peerDependencies` is checked.
- The target version comes from the official updater and must be newer than the running version. Invalid, equal or older versions are ignored and never presented as an upgrade target.
- "Declared compatible" on the page and in reports means only that the version declarations accept this DSH version; it does not mean the plugin has been tested against every runtime API. A persistent notice says so in the verdict area. Upgrade Guard therefore stops third-party plugins before an upgrade to isolate risk, and restores only declared-compatible plugins afterwards.
- On hosts without HMR, stop or restore may return `restart-required`: the choice is saved and takes effect after DSH restarts. The upgrade itself triggers that restart.
- Stop or restore actions that need a restart are shown as "takes effect after restart" on the plugin row and persisted. The marker stays until a later inspection observes that the plugin is loaded or stopped, so ordinary "already stopped" or "to be stopped" labels cannot mask it.
- If the plugin manager already marked a plugin as incompatible while its declarations are missing or unreadable, Upgrade Guard cannot verify it and will not restore it automatically.

## Reports and state files

Data lives under `DSH_HOME/upgrade-guard/<profile>/`:

- `reports/latest.md`, `reports/latest.json`: the most recent report.
- `reports/guard-<time>.md`, `.json`: snapshots saved for stop/restore actions or manual archiving, keeping the latest 20 pairs.
- `state.json`: recovery batch, restore state and restart-pending markers. If `state.json` is corrupt, it is backed up as `state.corrupt-<time>.json`; read-only inspection still works.

The page footer shows the absolute path of the latest report; **Copy report** copies its Markdown.

## Security and boundaries

- The host registers exactly one route, `/dsh-upgrade-guard/api`, with the WebServer `auth: 'required'` policy, accepting only POST JSON requests. Every mutation must come from an authenticated DSH browser window.
- Plugins are stopped or enabled only through DSH's plugin manager service; Upgrade Guard never rewrites the profile's `cordis.patch.yml` or `package.json` directly.
- Opening closed plugins goes through the plugin manager as well. It does not bypass compatibility checks and does not modify or uninstall plugin files; a refused or failed load is never reported as success.
- The plugin makes no external network requests and uploads no reports. The upgrade entry point is delegated entirely to the DSH Desktop shell's official updater; the button is disabled when no desktop updater is detected.
- Official built-in components, the desktop host and packages not declared in the profile are never included in the stop set; components supplied automatically by DSH only contribute to the "supplied with DSH" count.
- If any plugin fails to stop, or a rescan after stopping still finds an unsafe third-party plugin running, Upgrade Guard does not open the official updater; it reports the failure on the page and in the report.
- Please do not disclose exploitable security details in a public issue; use the private reporting process in [SECURITY.md](SECURITY.md).

## Development and testing

Layout:

- `index.js`: host entry point; registers the authenticated HTTP route.
- `lib/host.js`: inspection, compatibility calculation, stop/open/restore actions, report generation and state persistence.
- `client.js`: web client module; registers `sidebar.panellist` and `main` and implements the panel and the Closed plugins window.
- `vendor/semver/`: vendored `semver` 7.8.6 (ISC License, license included) for version-range semantics that match DSH.
- `tests/host.test.mjs`: host unit tests that never touch a real profile; 15 tests are included.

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

> MITNC-1.0 is a **source-available** license, not an OSI-approved open source license and not FSF Free Software; because it excludes a specific organization from the grant, GitHub may classify it as `Other` / a custom license. The previously published **v1.0.0** tag and release remain available under the MIT License, and rights already granted under MIT are not revoked by this change. For non-excluded parties, copying, modification, redistribution and commercial use are still permitted under the license terms. This is not legal advice.

The vendored `semver` package remains under the ISC License and is not relicensed by this change; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [vendor/semver/LICENSE](vendor/semver/LICENSE).
