# Roadmap

What is done, what is being built, and what comes next. This file is the current plan; the foundation spec's original M0–M7 list is history.

**Milestones are the big, general stages of the app.** The finished ones are M0–M2 and M5 (see Done); the remaining ones are Editing, Media and export, AI, Plugins and Performance. Each milestone ends with something the owner can see and react to. Their old numbers stay as labels ("M3 Editing") because commits, issues and handoffs use them; the numbers no longer give the order. Tooling, tests, releases, single features and follow-ups are not milestones: they are listed as smaller work, with their issues.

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
| v0.6.0 | **M5 Packaging**: Windows installer, AppImage and `.deb` with every release (#32, #33). |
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

## Now: M3 Editing

Started 2026-12-03, the moment v0.8.0 (settings and strings) merged; the side stream takes no new item during M3 (owner, 2026-12-02). The visible small wins (#67, #63, #47, #48, #50, #53) fold into M3 where they fit, or wait; #53 (the time format setting) came in with the kit's `Scrubber` (stream K).

**M3 Editing.** You can edit a video in the app by hand, and undo any change, whoever made it.
   - **Approved scope (owner, 2026-12-03):** `docs/superpowers/specs/2026-12-03-m3-scope.md`: every item with its status, a rough release grouping (the number is set by the plan), and the owner's decisions (all optional items in, Code panel with full editing, save on every edit, handles on the Preview).
   - Operations and one shared history behind the Timeline and the Inspector; keyframes in the UI; every edit saved at once; the `apply` CLI command.
   - Also from the spec and issues: project settings become editable (video size, fps), the Inspector is built on the extension API, choice and image props get discrete keyframes (#2), and [#11](https://github.com/cascadingdynamo/kinetic/issues/11) and [#15](https://github.com/cascadingdynamo/kinetic/issues/15) are designed with the Timeline and Inspector.
   - The Inspector's design ([#71](https://github.com/cascadingdynamo/kinetic/issues/71)) is done with the first Inspector work: one Unity-style panel of stacked, collapsible sections for whatever is selected; plugins add Inspector sections before they add panels.
   - **Design (approved 2026-12-03):** `docs/superpowers/specs/2026-12-03-m3-editing-design.md`: architecture, dependency map, release grouping. The first stage includes [#113](https://github.com/cascadingdynamo/kinetic/issues/113) (tests that race real disk work: a slow-disk CI mode and one shared settle helper), so every M3 test is written the right way from the start. #113 is done: the `FileIo` seam with its slow-disk mode (`KINETIC_SLOW_IO`), the shared helpers (`fakeTimeIo`, `samePath`, `layoutSettled`), the disk-race and store file-step guards, store writes that fold while one is in flight, a quit that waits (bounded) for the last settings writes, and the slow-disk entries of the `integration` CI job (two shards).
   - **Release 1, format v2 and safe upgrade (plan Tasks 4–7), shipped (#169):** project format v2 (keyframe ids, clip names, labels, on/off, groups, modifiers, track flags, muted checks), the text-preserving v1 → v2 upgrade, written on the first change after a backup (`project.json.backup`), newer files open read-only, and the engine skips disabled clips and hidden tracks and holds `select`/`asset` keyframes. The UI for the new members comes with the Timeline and Inspector releases.
   - **Release 2, modifiers and component bounds (plan Task 8), in review:** the modifier registry with the first two modifiers, Shadow and Blur, usable from `project.json` and from code; modifiers stack in list order through offscreen layers, and a component can declare its bounds so a modifier's effect is never clipped. The Inspector UI for modifiers comes in Window 3.
   - **Plan:** `docs/superpowers/plans/2026-12-03-m3-editing.md`: 43 tasks in four windows of parallel streams, ten proposed releases (format v2 first and alone), and the redo-better candidates for the owner to pick from.

**Alongside M3, its own release: value homes** ([#126](https://github.com/cascadingdynamo/kinetic/issues/126), smaller work). A command that asks for a value edits it in the value's one home field when that panel is on screen, and otherwise in a quick box in the palette's place; no command opens a panel. G (Go to frame) is the first, so it works with the Preview closed. Branch `feat/value-homes`; M3's Timeline, Inspector and time-format tasks build on it.

**Alongside M3, a patch release: English (UK)** ([#139](https://github.com/cascadingdynamo/kinetic/issues/139), side stream). The built-in English is US spelling, English (US) and English (UK) are two languages in the Language setting, and `en-GB` is the first real language file through the pipeline. A new `lang` commit type makes adding a language a patch release (owner, 2026-12-04).

**Alongside M3, groundwork for the palette asks: machine facts** ([#175](https://github.com/cascadingdynamo/kinetic/issues/175), part of [#174](https://github.com/cascadingdynamo/kinetic/issues/174)). What differs by OS or install (OS, install kind, sandbox) is read once at startup and given to the UI as typed values; UI code may not check the platform itself (a guard), and `docs/generated/machine-facts.md` lists the facts. Why: ADR 0012. Ordered before #174 because #174's `requires` on commands (Sandbox Guide hidden where it can't apply) and its per-OS command-list test are built on these facts. Branch `feat/machine-facts`.

**Alongside M3, a patch fix: the Compact suggestion waits for a project** ([#173](https://github.com/cascadingdynamo/kinetic/issues/173), side stream). The "Compact layout fits this window better" toast is held until a project is open and the dock is on screen, then shown once per run; it goes away with the project and is not asked again (owner, 2026-12-04).

## Next, in this order

1. **New project in the app** ([#59](https://github.com/cascadingdynamo/kinetic/issues/59)), just before the MCP server: with it, testing and feedback get easier (owner, 2026-12-03).
2. **M7 AI, part 1: the MCP server.** An agent can read, edit, check and render a project through the same operations the UI uses, with the app open or not. The AI milestone is split and this half is pulled forward, because it is also the best way for an agent to test the app. Agent permissions are decided in its design (#22 comments; approvals as inline cards, [#23](https://github.com/cascadingdynamo/kinetic/issues/23)).
   - Designed with it: agent feedback built into the server ([#74](https://github.com/cascadingdynamo/kinetic/issues/74): passive friction signals, a `report_friction` tool, a local friction report), and moving the safe-zone core to `packages/project` so an agent can check against safe zones ([#88](https://github.com/cascadingdynamo/kinetic/issues/88)).
   - Right after it: an app-wide "try to break it" review ([#78](https://github.com/cascadingdynamo/kinetic/issues/78)), MCP prompting and tool use included; any fuzz it finds stays as a seeded test.
3. **Finish half-done work and small follow-ups** (smaller work):
   - Half done, with parts shipped:
     - [#26](https://github.com/cascadingdynamo/kinetic/issues/26) Test reliability: the vitest-poll guard, the crash and render-host sleep debts and the first-frame launch wait ([#77](https://github.com/cascadingdynamo/kinetic/issues/77)) are done in PR #92; hermetic tests are left.
     - [#8](https://github.com/cascadingdynamo/kinetic/issues/8) User-made safe zones: the built-in library and hand-written user sets ship with drag and dock; the in-app editor and fit vs cover are left. Related: [#85](https://github.com/cascadingdynamo/kinetic/issues/85), a Preview zoom that crops to the chosen set's screen.
   - Small follow-ups, nothing shipped yet:
     - [#177](https://github.com/cascadingdynamo/kinetic/issues/177) Language has no per-row reset (`rowReset: false`): the default is not neutral for an individual choice; Reset All and Reset Section still reset it (done in the side stream).
     - [#24](https://github.com/cascadingdynamo/kinetic/issues/24) Look guard hardening, including the `linux-ci` kit baselines. (In the side stream now.)
     - [#72](https://github.com/cascadingdynamo/kinetic/issues/72) Accessible names: one app-wide rule and a guard. (Last in the side stream.)
     - [#81](https://github.com/cascadingdynamo/kinetic/issues/81) Menus: should toggling a checkbox item keep the menu open?
4. **Themes and the theme store** (a feature, after the half-done work and before M4, because themes are a visible change). Themes are data: a validated block of base colour tokens, chosen in the settings registry (#22), with a contrast check at install.
   - **Built in:** three themes ship with the app, Light and two dark ones, Dark and Black (working names). They are bundled, not downloaded.
   - **Store:** the app ships with no source set up. Users add GitHub or GitLab sources (any git host with HTTPS release downloads; no git install needed). More themes live in a separate repo, Kinetic-Official-Themes, which users add like any other source; it is also the real test that installing from a repo works. Themes run no code, so the store needs no isolation; it proves the source, index, install and update parts.
   - Issue: [#42](https://github.com/cascadingdynamo/kinetic/issues/42); background in the [#18](https://github.com/cascadingdynamo/kinetic/issues/18) comments. This reverses the M2 spec's "Not wanted: … a light theme" (owner, 2026-12-02).
5. **A proper update process** ([#27](https://github.com/cascadingdynamo/kinetic/issues/27), owner: "sometime after M3"; #44 was its duplicate). Update metadata already ships with releases; the updater needs a design talk, then a build. Right after themes, before M4.

## After that

6. **M4 Media and export.** You can bring in images, audio and fonts, mix audio, and export from a dialog with progress and cancel. Includes the Assets panel (find, sort and reuse across projects; [#4](https://github.com/cascadingdynamo/kinetic/issues/4) comments) and a minimal hardware probe in the export dialog.
7. **Plugins** (owner: after M4, "depending on how it works out"). Features can be built and installed as plugins, so parallel work can focus on one piece, such as the puppet system ([#2](https://github.com/cascadingdynamo/kinetic/issues/2)) in its own branch. In order: a plugin format and loading, isolation so a plugin can't take the app down ([#16](https://github.com/cascadingdynamo/kinetic/issues/16)), a stable kineticApi 1.0, then code plugins in the store ([#18](https://github.com/cascadingdynamo/kinetic/issues/18)); whether it has a default source is to be decided with the plugin store. It comes after M4 because plugins need the operations from M3 and the media and assets from M4.
   - The chain: **theme store** (before M4, data only) → **isolation** (#16) and API 1.0 → **plugin store** (the same sources, index and install, now carrying code).
   - Ties in: [#70](https://github.com/cascadingdynamo/kinetic/issues/70), pop out any panel into its own window (owner OK, 2026-12-02; reverses the M2 spec's "no popouts").

## Later: not yet scheduled (owner to order)

In the spec's old order:
- **M6 Hardware-adaptive performance.** Kinetic measures what the machine can do and picks preview and export settings to match: real test encodes, encoder ranking, a Performance settings section. Issue: [#17](https://github.com/cascadingdynamo/kinetic/issues/17).
- **M7 AI, part 2.** Kinetic works with Claude from inside the app: generated agent docs in each project, example projects, then the in-app AI panel with choice cards and clickable references ([#23](https://github.com/cascadingdynamo/kinetic/issues/23)). The `inspect` command shipped in v0.1.0.
- **Smaller work, not ordered:** code signing ([#30](https://github.com/cascadingdynamo/kinetic/issues/30), once others download releases), an example under Recent on fresh installs ([#31](https://github.com/cascadingdynamo/kinetic/issues/31), once M3 makes it worth showing), click-to-type frame number ([#29](https://github.com/cascadingdynamo/kinetic/issues/29): the in-place editor ships; related: with value homes, #126, G works with the Preview closed), custom keyboard shortcuts ([#45](https://github.com/cascadingdynamo/kinetic/issues/45): rebind any command; needs the settings registry #22 and the strings file #21).
- **Show Time Ruler setting** ([#178](https://github.com/cascadingdynamo/kinetic/issues/178)): the Preview's scrub bar is hidden by default and shown by a setting (branch `feat/preview-scrub-setting`).

## Ideas inbox

The remaining `idea` issues, under the milestone they belong to. "Needs" is the chain recorded in the issue.

- **M3 Editing:** [#11](https://github.com/cascadingdynamo/kinetic/issues/11) timeline details (ripple, magnet, linked audio); [#15](https://github.com/cascadingdynamo/kinetic/issues/15) Live Checks filters and an edit grace period. Owner-approved quality of life: [#51](https://github.com/cascadingdynamo/kinetic/issues/51) next or previous edit point, [#52](https://github.com/cascadingdynamo/kinetic/issues/52) next or previous keyframe, [#54](https://github.com/cascadingdynamo/kinetic/issues/54) easing presets then a curve editor, [#55](https://github.com/cascadingdynamo/kinetic/issues/55) lock, hide, mute and solo tracks, [#56](https://github.com/cascadingdynamo/kinetic/issues/56) turn a clip off, [#57](https://github.com/cascadingdynamo/kinetic/issues/57) clip names and colour labels, [#58](https://github.com/cascadingdynamo/kinetic/issues/58) waveforms on clips, [#61](https://github.com/cascadingdynamo/kinetic/issues/61) autosave snapshots. From the settings build: [#107](https://github.com/cascadingdynamo/kinetic/issues/107) Video rows in Settings become editable. Needs M3's `updateSettings`.
- **Preview and shell, any time** (owner-approved quality of life, 2026-12-02): [#46](https://github.com/cascadingdynamo/kinetic/issues/46) in/out points (kit part ready, stream K), [#47](https://github.com/cascadingdynamo/kinetic/issues/47) save or copy the frame, [#48](https://github.com/cascadingdynamo/kinetic/issues/48) slower playback speeds, [#49](https://github.com/cascadingdynamo/kinetic/issues/49) grid and guides, [#50](https://github.com/cascadingdynamo/kinetic/issues/50) transparency checkerboard, [#60](https://github.com/cascadingdynamo/kinetic/issues/60) save a copy, [#63](https://github.com/cascadingdynamo/kinetic/issues/63) recent projects clean-up, [#67](https://github.com/cascadingdynamo/kinetic/issues/67) shortcuts for interface size, [#69](https://github.com/cascadingdynamo/kinetic/issues/69) About and Report a problem. Not before M3 (the goalpost above). From the settings build, also any time: [#106](https://github.com/cascadingdynamo/kinetic/issues/106) customizable shortcuts on the settings and command registries (needs only the registry); [#105](https://github.com/cascadingdynamo/kinetic/issues/105) the safe zones library location as a setting, with #8's editor. [#68](https://github.com/cascadingdynamo/kinetic/issues/68) a clean preview on a second display needs an owner design decision first: it reverses the M2 spec's "no popouts".
- **M4 Media and export:** quality of life: [#62](https://github.com/cascadingdynamo/kinetic/issues/62) relink missing media, [#64](https://github.com/cascadingdynamo/kinetic/issues/64) notify when an export finishes, [#65](https://github.com/cascadingdynamo/kinetic/issues/65) keep editing while exporting, [#66](https://github.com/cascadingdynamo/kinetic/issues/66) a render queue.
  - [#14](https://github.com/cascadingdynamo/kinetic/issues/14) Audio for shorts: fades, ducking, loudness.
  - [#3](https://github.com/cascadingdynamo/kinetic/issues/3) Voice scripts. Recording is M4 audio work; text-to-speech is a provider.
  - [#4](https://github.com/cascadingdynamo/kinetic/issues/4) Series with shared assets. Needs the M4 asset browser.
  - [#10](https://github.com/cascadingdynamo/kinetic/issues/10) Caption extras. Needs word-timed captions, which need a transcriber and M4 audio.
  - [#9](https://github.com/cascadingdynamo/kinetic/issues/9) Video footage as a clip source. Undecided: decide on purpose first.
- **Plugins:**
  - [#2](https://github.com/cascadingdynamo/kinetic/issues/2) Puppet and rig animation. Needs M3 keyframes, then the plugin format.
  - [#12](https://github.com/cascadingdynamo/kinetic/issues/12) Colour, LUTs and shader effects: likely component packs. Needs a shader extension point. (Placed here by judgement from the issue text.)
  - [#108](https://github.com/cascadingdynamo/kinetic/issues/108) Translate in-tree extension module titles. Needs a `kineticApi` change; fold it into the next one, before API 1.0.
- **M6 Performance:** [#13](https://github.com/cascadingdynamo/kinetic/issues/13) more export formats. Needs the encoder probe. (Placed here rather than M4 by judgement.) [#17](https://github.com/cascadingdynamo/kinetic/issues/17) storage errors start in M3 (atomic save) and M4 (export).
- **M7 AI:** [#23](https://github.com/cascadingdynamo/kinetic/issues/23) choice cards and references. Needs M3 operations, then MCP, then agent access ([#103](https://github.com/cascadingdynamo/kinetic/issues/103), with the CLI and MCP setting tools, [#104](https://github.com/cascadingdynamo/kinetic/issues/104)), then the AI panel. [#103](https://github.com/cascadingdynamo/kinetic/issues/103) and [#104](https://github.com/cascadingdynamo/kinetic/issues/104) come after the MCP design and before the MCP server. Also the spec's agreed directions (§12): templates, a style guide, edit linting, variants and providers.
