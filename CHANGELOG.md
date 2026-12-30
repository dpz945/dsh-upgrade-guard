# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [2.1.0] - 2026-12-30

### Added

- **Stop policies and trust list**: configure `strict` (default: all third-party plugins), `conflicts` (declared conflicts and runtime failures only), or `conflicts-and-undeclared` (keep only explicitly declared-compatible plugins), plus trusted bundles that automatic stops keep running. Settings persist in `settings.json`; single-plugin stops override the policy and trust list.
- **Post-upgrade repair center**: check closed third-party plugins for newer compatible versions through `pluginManager.listVersions()`, skipping incompatible and deprecated releases and preferring stable releases, then update through `pluginManager.updateBundle()` and open only successfully updated plugins. Failures stay closed and are reported with reasons.
- **Sidebar badge and background reminder**: register `sidebar.panellist.trailing`, share the latest report between the badge and panel, perform a lightweight background preflight, follow official updater events, and refresh status periodically.
- **Single-plugin stop, report filters and redacted copy**: stop one plugin even when it is kept by policy or trust, filter by all/conflicts/pending/closed, and copy Markdown with local paths replaced by `<local-path>`.

### Changed

- Upgrade handoff readiness now treats plugins deliberately kept by the configured policy or trust list as a disclosed risk instead of a stop failure. Reports, Markdown and the UI keep those labels and warnings explicit.
- The plugin description and metadata now cover policies, repair and background attention. README, English README and security notes describe the user-initiated delegate network behavior of version checks and updates.

### Fixed

- An explicit single-plugin stop no longer labels other untouched active plugins as failed stops in the report and last action. `upgradeReady` stays false while those plugins remain active.

## [2.0.0] - 2026-12-30

### Changed

- Changed the project license from MIT to the **MIT + NO CLAUDE License (MITNC-1.0, `LicenseRef-MITNC-1.0`)** for v2.0.0 and later. The v1.0.0 tag and its commit remain under the MIT License. The v1.0.0 and v2.0.0 GitHub Releases were later moved to draft; their tags remain available.
- Bumped the package version to 2.0.0 and changed npm license metadata to `SEE LICENSE IN LICENSE`.
- Updated the Chinese and English README license sections and the third-party notice to distinguish the project license from the unchanged ISC-licensed vendored `semver`.

## [1.0.0] - 2026-12-30

### Added

- Left-sidebar **Upgrade Guard** entry and main panel for DSH Desktop and compatible web profiles.
- Automatic inspection of local installed plugins against the running DSH version and the target version reported by the official updater, using `engines.dsh` or DSH peer dependencies.
- Local Markdown and JSON reports plus archived snapshots for mutating actions.
- One-click stop of third-party plugins, runtime re-verification, persisted restart-pending markers and a recovery batch.
- **Stop plugins and upgrade** flow that hands off to the official DSH updater only after plugin shutdown is verified.
- Restore of declared-compatible plugins after an upgrade, with incompatible or unverifiable plugins kept stopped.
- **Closed plugins** window with per-plugin open, open-all, risk labels, failure reasons and automatic removal from the recovery batch when a plugin is reopened.
- English and Simplified Chinese interface and report text, MIT license and vendored `semver` 7.8.6 under its ISC license.
- Host unit tests and GitHub Actions CI on Node.js 22 and 24.

[1.0.0]: https://github.com/dpz945/dsh-upgrade-guard/tree/v1.0.0
[2.0.0]: https://github.com/dpz945/dsh-upgrade-guard/tree/v2.0.0
[2.1.0]: https://github.com/dpz945/dsh-upgrade-guard/releases/tag/v2.1.0
