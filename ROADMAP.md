# Roadmap

What is done, what is being built, and what comes next. This file is the current plan; the foundation spec's original M0–M7 list is history.

**Milestones are the big, general stages of the app.** Each milestone ends with something the owner can see and react to. The ones to come are numbered in the order they are built (owner, 2026-12-16): M4 Media and export, M5 Plugins and themes, M6 Performance, M7 AI inside the app. The MCP server milestone before them is done (owner, 2026-12-17). Older commits, issues and handoffs use the numbers before that: there M5 is Packaging (done in v0.6.0), M7 is all of the AI work with the MCP server as its part 1, and plugins and themes have no number. Tooling, tests, releases, single features and follow-ups are not milestones: they are listed as smaller work, with their issues.

**Keeping it current:** a PR that finishes, adds or reorders work updates this file in the same PR. Handoffs point here instead of repeating the list.

## Done

Milestones in bold; the other releases are smaller work.

| Release | What shipped |
|---|---|
| v0.1.0 | **M0 Spikes** and **M1 Engine and project format**: an agent can make a real MP4 from a project folder with the CLI. |
| v0.2.0 | **M2 App shell**: a window with docking panels, Preview with playback, file watching and hot reload. |
| v0.3.0 | Named video formats and sizes (#7). |
| v0.4.0 | Extension API 0.1, the Output panel and Live Checks (#19). |
| v0.5.0 | UI drift guard: the kit and design tokens enforced in the build (#25). |
| v0.6.0 | **Packaging** (M5 then): Windows installer, AppImage and `.deb` with every release (#32, #33). |
| v0.6.1 | Test reliability and the release gate (#34, #36). |
| v0.6.2 | Parallel-work tooling: the heavy-job lock and the git-config guard (#38). |
| v0.6.3 | Packaging follow-ups: the package runs React's production build, checked by verify.mjs; a render-host start retry keeps the cold-GPU grace (#40, #37). |
| v0.6.4 | Quick fixes: the dev launcher and the CLI rebuild after `npm run package` left a production build (#75); golden frames compare exactly against local references (part of #43, whose kit-snapshot half ships with drag and dock). |
| v0.6.5 | Windows CI for the dev tooling: a `windows-latest` job when tooling files change, LF checkouts everywhere, the git hooks installed on Windows, and a renamed project folder noticed on Windows (#39). |
| v0.6.6 | Windows parity: "Open in editor" starts `.cmd` editors such as VS Code's `code.cmd`, a Windows logoff or shutdown is a normal quit, and an export removes the `.partial` a killed export left (#82, #83, #84). |
| v0.7.0 | Drag and dock: the track grammar for dragging panels, the keyboard Move chooser, the Quiet look, per-panel minimum sizes, and safe zones from the built-in and user library in the Preview (the kit-snapshot half of #43; part of #8). |
| v0.7.1 | An export's `.partial` file is safe from races: a second export, a crash or a copy tool never deletes or publishes another export's half-written file (#90). |
| v0.7.2 | Docking polish: reorder tabs in their own group by drag, by "In This Group…" in the Move chooser and with Ctrl+Shift+Page Up / Page Down (#87); a narrow strip shows whole tabs and a button over its end whose list, fixed under the strip, holds only the hidden tabs, each with an X (#93); a taller hit lane for the dock's outer span line, one token (#94). |
| v0.7.3 | Layout fixes: a split chosen in the Move chooser (or a drag) after a shown tab changed keeps the tab shown now (#91); Dockview's own transitions (drop targets, split and pane slides, the sash's hover fade) are on our motion tokens, so reduced motion stops them; in a strip too narrow for the shown tab's X, the More list holds that tab too, first and checked, with its X (part of #93); a group's only tab keeps its title and X in a narrow column (v0.7.2 made it give them up for a More button that never shows). |
| v0.7.4 | The Safe Zones chooser shows your sets on its first open: the launch's read of the library is no longer thrown away by the chooser's own read, and the first open waits up to 1.5 s for the first result (button busy) instead of opening with the built-ins alone. Under the hood (#26): `whenSettled()` for integration tests, and an integration run holds its build so another job can't rebuild it mid-run. |
| v0.7.5 | Under the hood (#26): a test quit waits for all of the app's processes before its profile is removed (Windows EPERM), the Safe Zones chooser tests don't race the first open's 1.5 s wait, and the Windows CI job runs when the integration harness changes. |
| v0.8.0 | Settings and strings: one settings registry (user, machine, project and project-local scopes; the v1 file migrated once, its original kept) behind a fixed-size Settings dialog with App and Project tabs, search, reset with Undo, import and export, and the extension door (kineticApi 0.4.0); project prefs as the first undoable operation (Ctrl+Z, Ctrl+Shift+Z); every word of the window in one strings file with the approved copy guide, its lint and language files; the Kinetic menu (#21, #22). |
| v0.31.0 (#388) | macOS: develop, test and package Kinetic on a Mac (a local, ad-hoc signed `.app`; no release asset yet), the macOS menu, ⌘ ⌥ ⇧ key names, Cmd for Ctrl, and a macOS CI workflow with the integration tests |

### M3 Editing

Edit a project in the app or through the CLI. The Timeline, Inspector, Preview and Code Editor share the project operations and History. Undo keeps track of who made each change. See [Editing and History](docs/guide/app-shell.md), the [project format](docs/guide/project-format.md), the [design](docs/superpowers/specs/2026-12-03-m3-editing-design.md) and the [49-task plan](docs/archive/v0.30.0/2026-12-03-m3-editing.md).

| First release | What became available |
| --- | --- |
| v0.11.0 (#148) | Scrubber and time format setting (#53) |
| v0.13.0 (#169) | Project format for editing, including discrete animation for choice and image props |
| v0.16.0 (#192) | Shadow, Blur and component bounds |
| v0.21.0 (#279) | Operations, History, CLI edits and editable video settings (#107) |
| v0.22.0 (#290) | Timeline selection, snapping, moving and trimming |
| v0.23.0 (#304) | Inspector sections for clips and extensions (#71), followed by Undo across a whole-clip move (#282, v0.23.1) |
| v0.24.0 (#311) | Live Checks filters, mutes and hints for component authors (#15) |
| v0.25.0 (#291) | Settings in its own window (#120), shared window handling for the editor |
| v0.26.0 (#309) | Lock, hide, mute and solo tracks (#55) |
| v0.27.0 (#358) | Clip names, labels, groups, disabling, ripple edits, edit navigation, in/out range and waveforms (#46, #51, #56–58) |
| v0.28.0 (#361, #365) | Inspector keys, Timeline easing and keyframe navigation, direct Preview transforms and pivot editing (#52, #54, #364) |
| v0.29.0 (#363) | Code viewer, Code Editor, diagnostics, outside edits and top or left tabs |
| v0.30.0 (#368) | Browse, preview and restore snapshots with Undo (#61), locate missing recent folders and read Output on Start (#63, #369) |

See also the [approved scope](docs/superpowers/specs/2026-12-03-m3-scope.md). The app gained New Project in v0.20.0 (#59). CLI templates remain open (#229).

Other releases during M3 covered value homes (#126), English (UK) (#139), the Preview ruler setting (#178), machine facts (#175), the Compact suggestion (#173), shared test locking (#176), palette entries (#132), and reliability work (#113, #245, #268, #348, #326). See the [release history](https://github.com/cascadingdynamo/kinetic/releases) for patches.

The [pop-out plan](docs/superpowers/plans/2026-12-06-popout.md) remains open for arbitrary panels (#70, #316) and a separate Preview display (#68).

### The MCP server

Done as is (owner, 2026-12-17; summary in [#414](https://github.com/cascadingdynamo/kinetic/issues/414)), shipped from v0.35.0 to v0.45.0. `kinetic mcp` lets an AI app that speaks MCP work on a project through Kinetic's own tools, with the app open or not: `learn`, `find`, `edit` (dry runs, all-or-nothing batches, a read chain that won't overwrite a change the agent hasn't seen), `look`, `check`, export and settings. Every edit goes through the project's operations and can be undone, and the agent permissions in Settings > Agents hold (#103, #406). Settings > Agents copies the setup for an AI app; the [user guide](docs/guide/mcp.md) says how to connect one. Built for it: overlapping edits (#248, #289, #398, #399, #402), `kinetic settings` (#104), the safe-zone core in `packages/project` (#88) and agent feedback (#74's own part; the rest moved to M5). The tools are measured: a baseline of agent evaluations, kept with the version, model, AI app and cost, and one round before each release that changes them ([Measured](docs/guide/ax.md#measured)). Not tried: a second AI app, and the form of Ask First on Windows and Linux. See the [design](docs/superpowers/specs/2026-12-15-mcp-server-design.md) and the [plan](docs/superpowers/plans/2026-12-15-mcp-server.md).

## Next, in this order

1. **Pre-M4** (now; the GitHub milestone of that name, which also holds items 2 and 3): what is left before M4.
   - First: the app-wide "try to break it" review ([#78](https://github.com/cascadingdynamo/kinetic/issues/78)), MCP prompting and tool use included; any fuzz it finds stays as a seeded test.
   - Agent work after the server: agent drafts, review and merge an agent's work, driven by the evals ([#401](https://github.com/cascadingdynamo/kinetic/issues/401)); agents can't see motion written in a component's code ([#416](https://github.com/cascadingdynamo/kinetic/issues/416)); agent reads don't notice changed component code or assets ([#417](https://github.com/cascadingdynamo/kinetic/issues/417)); comparing a finished export with what the agent saw ([#418](https://github.com/cascadingdynamo/kinetic/issues/418)); where personal direction for agents lives ([#419](https://github.com/cascadingdynamo/kinetic/issues/419)); checking agent-facing wording and unprotected decisions automatically ([#551](https://github.com/cascadingdynamo/kinetic/issues/551)).
   - Whether technique folders help agents ([#415](https://github.com/cascadingdynamo/kinetic/issues/415)): the trial is recorded in [the research note](docs/research/2026-12-17-technique-guidance.md); the owner is still researching, and the listing in `learn` stays as it is until then.
   - Also: point out frames that flicker ([#491](https://github.com/cascadingdynamo/kinetic/issues/491)), a read-only look at CI efficiency ([#547](https://github.com/cascadingdynamo/kinetic/issues/547)), faster saving on slow disks, measured first ([#550](https://github.com/cascadingdynamo/kinetic/issues/550)), and History naming an unnamed clip as the Timeline does ([#552](https://github.com/cascadingdynamo/kinetic/issues/552)).
2. **Finish half-done work and small follow-ups** (smaller work):
   - First, right after the MCP server (owner, 2026-12-16): [#462](https://github.com/cascadingdynamo/kinetic/issues/462) on a Mac, every menu moves from the window to the Mac menu bar, with Settings, Window and Help in their usual places. Windows and Linux stay as they are.
   - Done with it, for the next release: Live Checks shows and counts errors and warnings only, with suggestions behind the filter, one line per component file ([#467](https://github.com/cascadingdynamo/kinetic/issues/467)), and a suggestion where one long clip hides several shots ([#497](https://github.com/cascadingdynamo/kinetic/issues/497)). Splitting such a clip at its cuts in one step is an idea for later.
   - Half done, with parts shipped:
     - [#26](https://github.com/cascadingdynamo/kinetic/issues/26) Test reliability: the vitest-poll guard, the crash and render-host sleep debts and the first-frame launch wait ([#77](https://github.com/cascadingdynamo/kinetic/issues/77)) are done in PR #92; hermetic tests are left.
     - [#8](https://github.com/cascadingdynamo/kinetic/issues/8) User-made safe zones: the built-in library and hand-written user sets ship with drag and dock; the in-app editor and fit vs cover are left. Related: [#85](https://github.com/cascadingdynamo/kinetic/issues/85), a Preview zoom that crops to the chosen set's screen.
   - Small follow-ups, nothing shipped yet:
     - [#24](https://github.com/cascadingdynamo/kinetic/issues/24) Remaining look guard hardening. The Linux CI kit references are in place.
     - [#72](https://github.com/cascadingdynamo/kinetic/issues/72) Accessible names: one app-wide rule and a guard.
     - [#81](https://github.com/cascadingdynamo/kinetic/issues/81) Menus: should toggling a checkbox item keep the menu open?
     - Release checks ([infrastructure reference](docs/infrastructure.md), 17): correct the third-party licence list, which misses the CodeMirror packages, and check it against the lockfile; a scheduled check for known vulnerabilities.
3. **A proper update process** ([#27](https://github.com/cascadingdynamo/kinetic/issues/27), owner: "sometime after M3"; #44 was its duplicate). Update metadata already ships with releases; the updater needs a design talk, then a build. Before M4. Signing, upgrade tests and proof of where a build came from are looked at in its design ([infrastructure reference](docs/infrastructure.md), 17).

## After that

4. **M4 Media and export.** You can bring in images, audio and fonts, mix audio, and export from a dialog with progress and cancel. Includes the Assets panel (find, sort and reuse across projects; [#4](https://github.com/cascadingdynamo/kinetic/issues/4) comments) and a minimal hardware probe in the export dialog. The [scope](docs/superpowers/specs/2026-12-16-m4-scope.md) is approved (owner, 2026-12-16): first sound (#434, #435), then bringing things in (#436–#439, #62), then export from the app (#440–#442, #65, #308), video footage (#9), better sound (#14), captions from a file (#443) and a library folder shared across projects (#444).
   - How it is built (owner, 2026-12-16; [infrastructure reference](docs/infrastructure.md), 1 to 3, 5 and 13): long work uses the one job list and the one ending sequence, new import and export code is tested against disk failures from its first commit, a large file is split when a feature has to change it, and one real project from the last release is kept at each format change.
5. **M5 Plugins and themes.** The look of the app and its features can be extended and shared. Themes come first: they are data and run no code, so their store proves the sources, index, install and updates that plugins then use.
   - **Themes and the theme store, first.** Themes are data: a validated block of base colour tokens, chosen in the settings registry (#22), with a contrast check at install.
     - **Built in:** three themes ship with the app, Light and two dark ones, Dark and Black (working names). They are bundled, not downloaded.
     - **Store:** the app ships with no source set up. Users add GitHub or GitLab sources (any git host with HTTPS release downloads; no git install needed). More themes live in a separate repo, Kinetic-Official-Themes, which users add like any other source; it is also the real test that installing from a repo works. Themes run no code, so the store needs no isolation; it proves the source, index, install and update parts.
     - Issue: [#42](https://github.com/cascadingdynamo/kinetic/issues/42); background in the [#18](https://github.com/cascadingdynamo/kinetic/issues/18) comments. This reverses the M2 spec's "Not wanted: … a light theme" (owner, 2026-12-02).
   - **Plugins.** Features can be built and installed as plugins, so parallel work can focus on one piece, such as the puppet system ([#2](https://github.com/cascadingdynamo/kinetic/issues/2)) in its own branch. In order: a plugin format and loading, isolation so a plugin can't take the app down ([#16](https://github.com/cascadingdynamo/kinetic/issues/16)), a stable kineticApi 1.0, then code plugins in the store ([#18](https://github.com/cascadingdynamo/kinetic/issues/18)); whether it has a default source is to be decided with the plugin store. It comes after M4 because plugins need the operations from M3 and the media and assets from M4.
     - The chain: **theme store** (data only) → **isolation** (#16) and API 1.0 → **plugin store** (the same sources, index and install, now carrying code).
     - Prerequisite (owner, 2026-12-05): [#218](https://github.com/cascadingdynamo/kinetic/issues/218) frames render the same in any order; it must land before plugins.
     - Prerequisite (owner, 2026-12-05): [#226](https://github.com/cascadingdynamo/kinetic/issues/226) what a component draws stays inside its bounds; it must land before plugins.
     - Ties in: [#70](https://github.com/cascadingdynamo/kinetic/issues/70), pop out any panel into its own window (owner OK, 2026-12-02; reverses the M2 spec's "no popouts").
   - With them (owner, 2026-12-16; [infrastructure reference](docs/infrastructure.md), 2, 4, 12 and 14): panel and extension lifecycle (#135, #136, #138), deliberately faulty test plugins, and the look tests run once for each built-in theme.
6. **M6 Performance.** Kinetic measures what the machine can do and picks preview and export settings to match: real test encodes, encoder ranking, a Performance settings section. Issue: [#17](https://github.com/cascadingdynamo/kinetic/issues/17). With it (owner, 2026-12-16; [infrastructure reference](docs/infrastructure.md), 6, 7 and 11): one request id in the logs, the task view ([#137](https://github.com/cascadingdynamo/kinetic/issues/137)) with the same facts in `kinetic diagnostics`, and performance numbers kept for each release.
7. **M7 AI inside the app.** Kinetic works with ChatGPT or Claude from inside the app: generated agent docs in each project, example projects, then the in-app AI panel with choice cards and clickable references ([#23](https://github.com/cascadingdynamo/kinetic/issues/23)). The `inspect` command shipped in v0.1.0.

## Later: not yet scheduled (owner to order)

- **After the milestones** (owner, 2026-12-16; [infrastructure reference](docs/infrastructure.md), 5, 8 to 10 and 15): a test helper that replays saved edits (with M7 or after it), one command for longer fuzz runs, one trial of mutation testing, a wider fault-injection campaign, and marking single API members as experimental after API 1.0 if a real case needs it.
- **Smaller work, not ordered:** code signing ([#30](https://github.com/cascadingdynamo/kinetic/issues/30), once others download releases), an example under Recent on fresh installs ([#31](https://github.com/cascadingdynamo/kinetic/issues/31), once M3 makes it worth showing), click-to-type frame number ([#29](https://github.com/cascadingdynamo/kinetic/issues/29): the in-place editor ships; related: with value homes, #126, G works with the Preview closed), custom keyboard shortcuts ([#45](https://github.com/cascadingdynamo/kinetic/issues/45): rebind any command; needs the settings registry #22 and the strings file #21).

## Ideas inbox

The remaining `idea` issues, under the milestone they belong to. "Needs" is the chain recorded in the issue.

- **Editing follow-ups** include linked audio (#11), curve editing (#54), other Inspector selections (#71) and broader component bounds checks (#226). See also #277 and #296 for Inspector follow-ups.
- **Preview and shell, any time** (owner-approved quality of life, 2026-12-02): [#47](https://github.com/cascadingdynamo/kinetic/issues/47) save or copy the frame, [#48](https://github.com/cascadingdynamo/kinetic/issues/48) slower playback speeds, [#49](https://github.com/cascadingdynamo/kinetic/issues/49) grid and guides, [#50](https://github.com/cascadingdynamo/kinetic/issues/50) transparency checkerboard, [#60](https://github.com/cascadingdynamo/kinetic/issues/60) save a copy, [#67](https://github.com/cascadingdynamo/kinetic/issues/67) shortcuts for interface size, [#69](https://github.com/cascadingdynamo/kinetic/issues/69) About and Report a problem. From the settings build, also any time: [#106](https://github.com/cascadingdynamo/kinetic/issues/106) customizable shortcuts on the settings and command registries (needs only the registry); [#105](https://github.com/cascadingdynamo/kinetic/issues/105) the safe zones library location as a setting, with #8's editor.
- **M4 Media and export:** quality of life: [#62](https://github.com/cascadingdynamo/kinetic/issues/62) relink missing media, [#64](https://github.com/cascadingdynamo/kinetic/issues/64) notify when an export finishes, [#65](https://github.com/cascadingdynamo/kinetic/issues/65) keep editing while exporting, [#66](https://github.com/cascadingdynamo/kinetic/issues/66) a render queue.
  - [#14](https://github.com/cascadingdynamo/kinetic/issues/14) Audio for shorts: fades, ducking, loudness.
  - [#3](https://github.com/cascadingdynamo/kinetic/issues/3) Voice scripts. Recording in the app is a plugin (M5; owner, 2026-12-16); text-to-speech is a provider.
  - [#4](https://github.com/cascadingdynamo/kinetic/issues/4) Series with shared assets. Needs the M4 asset browser.
  - [#10](https://github.com/cascadingdynamo/kinetic/issues/10) Caption extras. Needs word-timed captions, which need a transcriber and M4 audio.
  - [#9](https://github.com/cascadingdynamo/kinetic/issues/9) Video footage as a clip source: place, trim and hear a video, after export from the app (owner, 2026-12-16).
- **M5 Plugins and themes:**
  - [#2](https://github.com/cascadingdynamo/kinetic/issues/2) Puppet and rig animation. Needs M3 keyframes, then the plugin format.
  - [#12](https://github.com/cascadingdynamo/kinetic/issues/12) Colour, LUTs and shader effects: likely component packs. Needs a shader extension point. (Placed here by judgement from the issue text.)
  - [#108](https://github.com/cascadingdynamo/kinetic/issues/108) Translate in-tree extension module titles. Needs a `kineticApi` change; fold it into the next one, before API 1.0.
- **M6 Performance:** [#13](https://github.com/cascadingdynamo/kinetic/issues/13) more export formats. Needs the encoder probe. (Placed here rather than M4 by judgement.) [#17](https://github.com/cascadingdynamo/kinetic/issues/17) storage errors start in M3 (atomic save) and M4 (export).
- **M7 AI inside the app:** Choice cards and references (#23) belong with the AI panel after the server. The design also covers templates, a style guide, edit linting, variants and providers.
