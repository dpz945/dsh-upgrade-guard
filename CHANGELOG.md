# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [2.0.0] - 2026-12-30

### Changed

- Changed the project license from MIT to the **MIT + NO CLAUDE License (MITNC-1.0, `LicenseRef-MITNC-1.0`)** for v2.0.0 and later. The previously published v1.0.0 tag and release remain under the MIT License.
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

[1.0.0]: https://github.com/dpz945/dsh-upgrade-guard/releases/tag/v1.0.0
[2.0.0]: https://github.com/dpz945/dsh-upgrade-guard/releases/tag/v2.0.0
