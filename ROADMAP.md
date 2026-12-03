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

## Now: the release before M3

Smaller work, built in parallel, shipped as one release.
- **Drag and dock** from the approved prototype, with the built-in safe-zone library. Branch `drag-dock`; Part of [#8](https://github.com/cascadingdynamo/kinetic/issues/8).
- **Settings registry** ([#22](https://github.com/cascadingdynamo/kinetic/issues/22)) and **strings file** ([#21](https://github.com/cascadingdynamo/kinetic/issues/21)) with the approved copy guide. Branch `settings-strings`, which brings in the copy guide (branch docs/copy-guide). Its later tasks wait for drag and dock to merge.
- **Windows CI for the dev tooling** ([#39](https://github.com/cascadingdynamo/kinetic/issues/39)): a `windows-latest` job when tooling files change, and the Windows bugs it found (hooks never installed, CRLF checkouts, the lock CLI's arguments, a renamed project folder going unnoticed). Branch `ci/windows-tooling`, PR [#80](https://github.com/cascadingdynamo/kinetic/pull/80) (merged).
- **Windows-parity fixes** found by the PR #80 review ([#82](https://github.com/cascadingdynamo/kinetic/issues/82), [#83](https://github.com/cascadingdynamo/kinetic/issues/83), [#84](https://github.com/cascadingdynamo/kinetic/issues/84)): done, shipped in v0.6.6.
- **Test reliability, part 2** (side stream): the integration failure on main CI for a tree that passed on its PR ([#77](https://github.com/cascadingdynamo/kinetic/issues/77)), and the rest of [#26](https://github.com/cascadingdynamo/kinetic/issues/26): no vitest poll on its 1 s default, the crash-test and render-host sleeps replaced by real barriers, the Space-toggle test checked under stress. Branch `fix/test-reliability-2`; plan `docs/superpowers/plans/2026-12-03-test-reliability-2.md`.

## Next, in this order

1. **M3 Editing.** You can edit a video in the app by hand, and undo any change, whoever made it.
   - Operations and one shared history behind the Timeline and the Inspector; keyframes in the UI; atomic autosave; the `apply` CLI command.
   - Also from the spec and issues: project settings become editable (video size, fps), the Inspector is built on the extension API, choice and image props get discrete keyframes (#2), and [#11](https://github.com/cascadingdynamo/kinetic/issues/11) and [#15](https://github.com/cascadingdynamo/kinetic/issues/15) are designed with the Timeline and Inspector.
2. **M7 AI, part 1: the MCP server.** An agent can read, edit, check and render a project through the same operations the UI uses, with the app open or not. The AI milestone is split and this half is pulled forward, because it is also the best way for an agent to test the app. Agent permissions are decided in its design (#22 comments; approvals as inline cards, [#23](https://github.com/cascadingdynamo/kinetic/issues/23)).
3. **Finish half-done work and small follow-ups** (smaller work):
   - Half done, with parts shipped:
     - [#26](https://github.com/cascadingdynamo/kinetic/issues/26) Test reliability: the `vi.waitFor` guard and the opt-out debts are in part 2 (Now); hermetic tests are left.
     - [#27](https://github.com/cascadingdynamo/kinetic/issues/27) Updater: update metadata ships with releases; the updater needs a design talk, then a build.
     - [#8](https://github.com/cascadingdynamo/kinetic/issues/8) User-made safe zones: the built-in library ships with drag and dock; the editor and fit vs cover are left.
   - Small follow-ups, nothing shipped yet:
     - [#24](https://github.com/cascadingdynamo/kinetic/issues/24) Look guard hardening, including the `linux-ci` kit baselines.
4. **Themes and the theme store** (a feature, after the half-done work and before M4, because themes are a visible change). Themes are data: a validated block of base colour tokens, chosen in the settings registry (#22), with a contrast check at install.
   - **Built in:** three themes ship with the app, Light and two dark ones, Dark and Black (working names). They are bundled, not downloaded.
   - **Store:** the app ships with no source set up. Users add GitHub or GitLab sources (any git host with HTTPS release downloads; no git install needed). More themes live in a separate repo, Kinetic-Official-Themes, which users add like any other source; it is also the real test that installing from a repo works. Themes run no code, so the store needs no isolation; it proves the source, index, install and update parts.
   - Issue: [#42](https://github.com/cascadingdynamo/kinetic/issues/42); background in the [#18](https://github.com/cascadingdynamo/kinetic/issues/18) comments. This reverses the M2 spec's "Not wanted: … a light theme" (owner, 2026-12-02).

## After that

5. **M4 Media and export.** You can bring in images, audio and fonts, mix audio, and export from a dialog with progress and cancel. Includes the Assets panel (find, sort and reuse across projects; [#4](https://github.com/cascadingdynamo/kinetic/issues/4) comments) and a minimal hardware probe in the export dialog.
6. **Plugins** (owner: after M4, "depending on how it works out"). Features can be built and installed as plugins, so parallel work can focus on one piece, such as the puppet system ([#2](https://github.com/cascadingdynamo/kinetic/issues/2)) in its own branch. In order: a plugin format and loading, isolation so a plugin can't take the app down ([#16](https://github.com/cascadingdynamo/kinetic/issues/16)), a stable kineticApi 1.0, then code plugins in the store ([#18](https://github.com/cascadingdynamo/kinetic/issues/18)); whether it has a default source is to be decided with the plugin store. It comes after M4 because plugins need the operations from M3 and the media and assets from M4.
   - The chain: **theme store** (before M4, data only) → **isolation** (#16) and API 1.0 → **plugin store** (the same sources, index and install, now carrying code).

## Later: not yet scheduled (owner to order)

In the spec's old order:
- **M6 Hardware-adaptive performance.** Kinetic measures what the machine can do and picks preview and export settings to match: real test encodes, encoder ranking, a Performance settings section. Issue: [#17](https://github.com/cascadingdynamo/kinetic/issues/17).
- **M7 AI, part 2.** Kinetic works with Claude from inside the app: generated agent docs in each project, example projects, then the in-app AI panel with choice cards and clickable references ([#23](https://github.com/cascadingdynamo/kinetic/issues/23)). The `inspect` command shipped in v0.1.0.
- **Smaller work, not ordered:** code signing ([#30](https://github.com/cascadingdynamo/kinetic/issues/30), once others download releases), an example under Recent on fresh installs ([#31](https://github.com/cascadingdynamo/kinetic/issues/31), once M3 makes it worth showing), click-to-type frame number ([#29](https://github.com/cascadingdynamo/kinetic/issues/29), after drag and dock).

## Ideas inbox

The remaining `idea` issues, under the milestone they belong to. "Needs" is the chain recorded in the issue.

- **M3 Editing:** [#11](https://github.com/cascadingdynamo/kinetic/issues/11) timeline details (ripple, magnet, linked audio); [#15](https://github.com/cascadingdynamo/kinetic/issues/15) Live Checks filters and an edit grace period.
- **M4 Media and export:**
  - [#14](https://github.com/cascadingdynamo/kinetic/issues/14) Audio for shorts: fades, ducking, loudness.
  - [#3](https://github.com/cascadingdynamo/kinetic/issues/3) Voice scripts. Recording is M4 audio work; text-to-speech is a provider.
  - [#4](https://github.com/cascadingdynamo/kinetic/issues/4) Series with shared assets. Needs the M4 asset browser.
  - [#10](https://github.com/cascadingdynamo/kinetic/issues/10) Caption extras. Needs word-timed captions, which need a transcriber and M4 audio.
  - [#9](https://github.com/cascadingdynamo/kinetic/issues/9) Video footage as a clip source. Undecided: decide on purpose first.
- **Plugins:**
  - [#2](https://github.com/cascadingdynamo/kinetic/issues/2) Puppet and rig animation. Needs M3 keyframes, then the plugin format.
  - [#12](https://github.com/cascadingdynamo/kinetic/issues/12) Colour, LUTs and shader effects: likely component packs. Needs a shader extension point. (Placed here by judgement from the issue text.)
- **M6 Performance:** [#13](https://github.com/cascadingdynamo/kinetic/issues/13) more export formats. Needs the encoder probe. (Placed here rather than M4 by judgement.) [#17](https://github.com/cascadingdynamo/kinetic/issues/17) storage errors start in M3 (atomic save) and M4 (export).
- **M7 AI:** [#23](https://github.com/cascadingdynamo/kinetic/issues/23) choice cards and references. Needs M3 operations, then MCP, then agent access (#22), then the AI panel. Also the spec's agreed directions (§12): templates, a style guide, edit linting, variants and providers.
