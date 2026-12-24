# Docs index

The hub for every doc. A doc that is not linked from here (or from [README.md](../README.md) or [CLAUDE.md](../CLAUDE.md)) and mapped in `doc-map.json` fails `npm run docs:check`.

## Current docs
- [Development](development/README.md) routes a change to existing code, worked examples and verification.
- [ROADMAP.md](../ROADMAP.md): what is done, what is being built, and what comes next.
- [CLAUDE.md](../CLAUDE.md): rules for every session (architecture, hard rules, extension points, commands, docs rules).
- [VERSIONING.md](VERSIONING.md): commit labels, computed versions, releases.
- [Foundation design](superpowers/specs/2026-11-30-video-app-foundation-design.md): the approved design for milestone 1 (written under the earlier working name; the app is now Kinetic).
- [plugins.md](plugins.md): planned plugins: every plugin idea, what is plugin and what is core, and what each waits on.
- [infrastructure.md](infrastructure.md): ideas for long-term stability, diagnostics and testing: what exists, what is planned, what is missing and what would justify more. A reference, not a plan.
- [generated/components.md](generated/components.md): props of every built-in component (generated).
- [generated/guides.md](generated/guides.md): how to write a component, place a clip and get a font, and what Kinetic can't do yet: what agents get from `learn` (generated).
- [generated/cli.md](generated/cli.md): every CLI command, its options and exit codes (generated).
- [generated/operations.md](generated/operations.md): every operation (a kind of edit) `kinetic apply` runs: its payload, an example and its refusals (generated).
- [generated/settings.md](generated/settings.md): every setting, its scope, type, default and agent access (generated).
- [generated/machine-facts.md](generated/machine-facts.md): what differs by OS and install: the machine facts, the machines tested, and what declares `requires` (generated).
- [guide/](guide/): topic guides, one file per topic, added as the app grows.
  - [app-shell](guide/app-shell.md): the window, panel and command registries, the extension API, layout and drag model, preview, settings, crash dialog; how to add a panel or command.
  - [look](guide/look.md): design tokens, the component kit, how to add a token, and the guards that keep the UI on them.
  - [copy](guide/copy.md): how the UI is worded: voice, case, each text slot, ellipsis, frames and units, ICU plurals, banned patterns, what goes unsaid.
  - [settings](guide/settings.md): the settings registry: scopes and files, the v1 migration, the Settings dialog, project prefs and Undo, import and export, extension settings, settings vs state, how to add a setting.
  - [strings](guide/strings.md): the strings file: keys, slots, translator notes, placeholders and plurals, extension text, how to add a key or a language.
  - [mcp](guide/mcp.md): for users: connect an AI app to a project, what agents may do, Ask First, Undo, what Kinetic doesn't control, when it doesn't work.
  - [ax](guide/ax.md): what agents see: refusals, change results, verifying a change, the AX checks.
  - [components](guide/components.md): more on draw() and the sandbox limits, for people who work on Kinetic.
  - [project-format](guide/project-format.md): the project.json file format and its validation rules.
  - [diagnostics](guide/diagnostics.md): where logs and crash reports go, what is in them, privacy.
  - [rendering](guide/rendering.md): render host, worker, watchdog, MP4 export and how component code is contained.
  - [parallel-work](guide/parallel-work.md): rules for running several worktrees and agents on one machine at once (heavy-job lock, memory floor, git-config guard).
  - [packaging](guide/packaging.md): installing on Windows, Ubuntu-based and Arch-based Linux; building the packages; how a release is made.

## Other folders
- `decisions/`: numbered decision records (why, not how). Newest is [0021](decisions/0021-markers.md): markers are the project's own, named points in time. [0020](decisions/0020-one-sound-mix-in-the-engine.md): one sound mix in the engine, for the Preview and the export. [0018](decisions/0018-section-actions.md) (a settings section can offer commands). [0017](decisions/0017-agent-tool-registry.md): one registry for agent tools, with its guards. [0016](decisions/0016-windows.md) (one page, many windows: Settings, pop-outs and the clean preview are windows of the one page, through the window registry). [0015](decisions/0015-clip-sources.md): clip sources (what a clip's content is, chosen by `type`; the Inspector and agents ask the source, not the component). [0014](decisions/0014-clip-content-time.md): clip content time (`offset`, `contentLength` and `seed` keep code animation through split and trim; format 3). [0013](decisions/0013-templates-registry.md): the templates registry, where a new project starts from. [0012](decisions/0012-machine-facts.md): machine facts, what differs by OS and install, hidden through `requires`. [0011](decisions/0011-value-homes.md): value homes. [0009](decisions/0009-settings-registry.md): the settings registry, and why `prefs` needs no format bump. [0008](decisions/0008-packaging-and-release.md): packaging and the draft-first release. [0007](decisions/0007-extension-api.md): the extension API and roadmap. The app shell: [0004](decisions/0004-docking-drag-model.md), [0005](decisions/0005-commands-extension-point.md), [0006](decisions/0006-preview-in-ui-worker-and-app-test-harness.md).
- `research/` records what each experiment tried, what it showed and what it can't show. The records approve no work.
  - [Technique guidance](research/2026-12-17-technique-guidance.md) asks whether written guidance helps an agent animate and review better.
  - [Fast flicker](research/2026-12-18-flicker.md) tests whether comparing nearby frames can locate a brief change.
  - [Frames that flicker](research/2026-12-21-flicker-frames.md) tries a prototype on planted faults and on movement that only looks like one, and proposes a design.
  - [Creative identity](research/2026-12-20-creative-identity.md) collects research on why agent-made work can look generic and on checking motion, with possible later experiments.
  - [Save timing](research/2026-12-21-save-timing.md) measures how long a save takes, on a normal disk and with added delays, and whether speeding it up is worth it.
  - ["Try to break it" review](research/2026-12-21-break-it-review.md) lists what the app-wide review tried, found and didn't cover, with the verdict on the risk tiers.
- `generated/`: files written by `npm run docs:gen`. Never edit by hand.
- `archive/`: docs for shipped releases, see [archive/README.md](archive/README.md).
- `superpowers/`: working specs and plans for the current milestone.
- `doc-map.json`: which docs describe which code (checked by `npm run docs:check`).
