# Security policy

## Reporting a vulnerability

Please do not open a public issue for a vulnerability that could be exploited
against users. Use GitHub's private vulnerability reporting for this repository
(**Security → Advisories → Report a vulnerability**) and include:

- the affected version and DSH version,
- steps to reproduce,
- the expected and actual behavior,
- any suggested mitigation.

You will receive a response as soon as reasonably possible. Please allow time
for a fix and release before public disclosure.

## Scope and design boundaries

Upgrade Guard executes only in the local DSH host and browser. The plugin's own
code does not make outbound network requests, download packages, or run
installers. Plugin state changes, version checks and updates are delegated to
DSH's plugin manager through its authenticated HTTP route. When the user opens
the repair window and checks for updates or starts an update, the plugin manager
may contact the registries or sources configured for those plugins; the official
DSH updater may download and install DSH updates after the user confirms them.
Reports and state are written under `DSH_HOME/upgrade-guard/`.

Reports, exported Markdown and screenshots may contain plugin names, versions
and local paths. Review them before sharing publicly.
