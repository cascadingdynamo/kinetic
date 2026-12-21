# Planned plugins

An index of the plugin ideas, so none are lost. The issues stay the record: every plugin idea is an issue with the [`plugin` label](https://github.com/cascadingdynamo/kinetic/labels/plugin), and this page lists them with what each waits on.

**What counts as a plugin.** An idea is a plugin when the idea itself is optional: specific to some users, or needing heavy outside tools not everyone wants. Base features stay core even when plugins build on them: the theme and plugin stores, provider slots (text-to-speech, transcription and the like, where Kinetic ships the feature and a provider does one job inside it), and anything most users need. What an agent does on its own side, such as generating images, is not a Kinetic plugin. Plugins reach the app only through the extension API ([ADR 0007](decisions/0007-extension-api.md)); until the plugin format exists, "extension" means in-tree code behind that API. The layers, and what a plugin may leave behind in a project, are under [Design direction](#design-direction-core-plugins-and-what-they-leave).

**Where this page goes.** It moves to the official plugin-library repo once that repo exists. That needs all three: the API is at 1.0, a plugin format and manifest exist, and there are plugins with their own release cadence or for other users (ADR 0007).

## How to add one
1. File an issue with the labels `idea` and `plugin`. Say what it does, which part is plugin and which (if any) is core, and what it waits on.
2. Add a line for it below, under what it waits on.

## Needs the plugin format and isolation (#16, #18)
These run outside tools or heavy code that not everyone wants in core, so they wait for plugins that can be installed and kept from taking the app down.
- [#2](https://github.com/cascadingdynamo/kinetic/issues/2) Puppet and rig animation: a character with several poses, moved and swapped like a puppet. Plugin: the rig component and the rigging and pose-picking panel. Core: keyframes in the UI. Waits on: M3 (keyframes), reusing components across projects (#18), and the open question of how it plugs in.
- [#250](https://github.com/cascadingdynamo/kinetic/issues/250) Whisper: auto captions from audio (timed text clips), built-in local dictation, later transcript-based cuts. Plugin: the model, its download and the caption maker. Core: dictation in every text field (#249), the extension API to add clips (Task 30, MCP), background jobs with progress (#136). Waits on: #16, #18, audio assets.
- [#207](https://github.com/cascadingdynamo/kinetic/issues/207) Template from an existing short: finds the cuts, reads the on-screen text and keeps the sound, so you can drop clips into the same timing. Plugin: cut detection, text reading and the template maker. Core: the template picker from #59. Waits on: #9 (footage as a clip source), #16, #18, #59, and the MCP server for agent tools.
- [#238](https://github.com/cascadingdynamo/kinetic/issues/238) Code animator: source code or Git diffs as animated explanations (highlighting, line emphasis, typing, diff morphs, terminal simulation). Plugin: code and terminal components with a highlighter (a grammar library is a large dependency not everyone wants), diff import, line-focus keyframes. Core: text layout and wrapping (#221), animation helpers (#225). Waits on: #16, #18 and #221.
- [#239](https://github.com/cascadingdynamo/kinetic/issues/239) Map animator: routes drawn over time, markers, camera fly-overs, changing borders. Plugin: map components, projections, route and camera animation, map data (heavy, licensing checked per source, cached in the project so renders work offline). Core: camera and transform maths (Task 35's shared transform), animation helpers (#225). Waits on: #16, #18; likely GPU rendering (#222) for large maps.
- [#563](https://github.com/cascadingdynamo/kinetic/issues/563) Sound effects made from parameters: mechanical, impact, cartoon, environment, electronic and liquid sounds, written out as ordinary WAV assets with the settings that made them. Plugin: the generator and its sample libraries. Core: audio clips and the mix (#434, #435). Waits on: a standalone listening test that finds the sounds good enough for a finished production (nothing is built before it), then #16, #18.
- [#564](https://github.com/cascadingdynamo/kinetic/issues/564) Mechanical assemblies: joints, limits, linked rotations, assembly sequences and exploded views. Plugin: assembly authoring and clearance inspection. Core: parents (#477), named points (#508), keyframes. Waits on: #477, #508, #16, #18.
- [#565](https://github.com/cascadingdynamo/kinetic/issues/565) Motion tracking in footage: points, regions and camera movement, written out as keys. Plugin: the tracker and its interface. Core: keys, transforms and attachments (#477), so the result plays without the plugin. Waits on: footage (#9), #16, #18.

## Packs (components)
Components, no outside tools.
- [#12](https://github.com/cascadingdynamo/kinetic/issues/12) Color: shader effects and transitions as component packs, each with real settings. Core: `.cube` LUTs and the color controls, in M5. Waits on: component packs; the shader effects also on the shader investigation (#222) in M6 (rendering is Canvas 2D today).
- [#237](https://github.com/cascadingdynamo/kinetic/issues/237) Data-to-video: animated charts, rankings (bar-chart races) and infographics from CSV, JSON or API data. Plugin: a chart component pack and an API fetcher (snapshotted into the project, so a render is reproducible offline). Core: dataset reading and column mapping shared with #236, graphics and animation helpers (#220, #225). Waits on: component packs and the plugin format (#16, #18), and #236's dataset import.
- [#240](https://github.com/cascadingdynamo/kinetic/issues/240) Procedural animation lab: particles, noise motion, fractals and seamless loops from parameters and seeds. Plugin: the generator pack and its presets. Core: deterministic seeds (M3's per-clip seed and `time.random`), noise, graphics and physics helpers (#220, #223), the frame-independence check (#218). Waits on: the plugin format (#16, #18); GPU rendering (#222) for large particle counts.
- [#241](https://github.com/cascadingdynamo/kinetic/issues/241) Audio-reactive animation: beats, bands and loudness as animation data. Core, not plugin: the analysis and the data channel components read through the time object, computed ahead and stored with the project (related: #233's audio analysis, #14). Plugin: packs of audio-reactive components on that channel. Waits on: #233's analysis, and the plugin format for the packs.

## Can start in-tree (extension API)
No outside tools: these can start as in-tree extensions behind the extension API and move out with the plugin format.
- [#234](https://github.com/cascadingdynamo/kinetic/issues/234) Thumbnail generator: thumbnail variations from a project (picked frames, a title, highlight or face crop over them) exported at each platform's sizes, A/B versions sharing one config. Plugin: the thumbnail panel, layout presets, the variation config, batch PNG export. Core: frame rendering, title and overlay components, frame picking from the contact sheet (#233). Waits on: an extension API way to render a frame at a size (Task 30 era); the plugin format (#16, #18) to ship outside the tree.

## Groundwork
The infrastructure these plugins depend on.
- [#16](https://github.com/cascadingdynamo/kinetic/issues/16) Isolation: an extension can't take the app down.
- [#18](https://github.com/cascadingdynamo/kinetic/issues/18) Plugin store: user-added git sources, our library as the default. A built-in feature.
- [#42](https://github.com/cascadingdynamo/kinetic/issues/42) Theme store: built in, not a plugin; themes are content installed through it. Its sources, index, install and update machinery is reused by the plugin store.
- [#138](https://github.com/cascadingdynamo/kinetic/issues/138) Lazy activation from a static manifest, so start-up doesn't slow with each plugin.
- [#136](https://github.com/cascadingdynamo/kinetic/issues/136) Background work runs only while something shows its result.
- [#114](https://github.com/cascadingdynamo/kinetic/issues/114) A shared, translated vocabulary of everyday words (Cancel, Close, Delete).
- [#155](https://github.com/cascadingdynamo/kinetic/issues/155) `keepSpelling` on an extension's strings, to keep a proper noun past the US-spelling rule.
- [#70](https://github.com/cascadingdynamo/kinetic/issues/70) Pop out any panel into its own window.
- [#71](https://github.com/cascadingdynamo/kinetic/issues/71) Inspector sections for plugins: plugins add Inspector sections before panels.

## Design direction: core, plugins and what they leave

Accepted as direction on 2026-12-17, from an agent's feedback after four real productions. It approves no feature, API or milestone: each idea still needs its issue and its own design.

**My principle:** you install a plugin to gain a specialized creative ability, not to finish an ordinary piece of work. A user should not need a plugin merely to understand what an agent changed visually.

| Layer | What | Where |
|---|---|---|
| Creative primitives | Assets, clips, keyframes, relationships, measurements, events, rendering, history | Core |
| Creative workflows | Planning, composing, animating, editing, comparing, reviewing, exporting | Core |
| Specialized extensions | Domain-specific ways to create, change, render and inspect content | Plugins |

Many ideas are hybrids: the shared primitive is core, the discipline's tools are a plugin. Examples: rigging ([#2](https://github.com/cascadingdynamo/kinetic/issues/2) on parents [#477](https://github.com/cascadingdynamo/kinetic/issues/477) and named points [#508](https://github.com/cascadingdynamo/kinetic/issues/508)), motion diagnostics ([#498](https://github.com/cascadingdynamo/kinetic/issues/498)), dialogue ([#250](https://github.com/cascadingdynamo/kinetic/issues/250)). Basic storyboarding ([#566](https://github.com/cascadingdynamo/kinetic/issues/566)) and before-and-after comparison ([#518](https://github.com/cascadingdynamo/kinetic/issues/518)) are core-first.

### What a capability leaves in a project

Categories of what one contribution does, not plugin types: one plugin may have all three. The question is whether it adds ordinary project data, is needed to draw the project, or is only used while looking at it.

| Category | What it does | Without the plugin | Examples |
|---|---|---|---|
| Authoring | Makes ordinary assets, clips, keys or other native data | Where practical the project still opens, plays, edits and exports; it keeps enough provenance and settings to make the result again | Sound effects from parameters, motion tracking, data import |
| Runtime | Is needed to evaluate or draw content | A project dependency: version pinning and naming what's missing ([#18, owner decision 2026-12-06](https://github.com/cascadingdynamo/kinetic/issues/18#issuecomment-7463873472)), clip sources ([ADR 0015](decisions/0015-clip-sources.md)), the frame rules before plugins ([#218](https://github.com/cascadingdynamo/kinetic/issues/218), [#226](https://github.com/cascadingdynamo/kinetic/issues/226)) | Custom clip sources and renderers, procedural effects, particles |
| Inspection | Measures or shows what a project does | Never needed for playback or export | Motion diagnostics, screening of versions |

So a plugin that once contributed to a project doesn't automatically become a permanent dependency of it.

### What agents get from extensions

Within the one tool registry ([ADR 0017](decisions/0017-agent-tool-registry.md)) and the [MCP design, section 10](superpowers/specs/2026-12-15-mcp-server-design.md), not a separate server per plugin, an agent should eventually be able to: find installed extensions by what they can do, learn them the way it learns Kinetic, read their data with `find`, change it through validated operations that can be undone, see the result with `look`, get diagnostics from `check`, and be told what is missing or incompatible and what limits performance or export. Permissions, isolation, determinism, validation, History and who may decide what stay as they are. These are goals, not API: nothing is added to the API for a plugin that doesn't exist yet.

### Why plugins at all

Agents now write synthesizers, rigging maths, comparison players, inspection scripts and effects inside single project folders. Where one proves useful beyond its project, a plugin makes it available to other projects and agents without writing it again. That is ordinary software reuse; it doesn't depend on model training, memory or smarter models. Not every project-specific piece deserves to become a plugin. The core is the common language that keeps a project understandable, editable, inspectable and portable; extensions add specialized ways to create, change, render and inspect within it.

### Open questions

Tensions with what is already decided, recorded and not resolved here:
- **Provider or plugin for speech.** Above, provider slots (text-to-speech, transcription) are core. [#3](https://github.com/cascadingdynamo/kinetic/issues/3#issuecomment-7794006434) says generating voices comes through plugins, the [M4 scope](superpowers/specs/2026-12-16-m4-scope.md) puts captions from speech in a plugin, and the [roadmap](../ROADMAP.md) calls text-to-speech a provider.
- **Which plugins a project records.** The pinning decision has each project record the extensions it uses. Does a plugin that only made a sound file or keys count?
- **Where provenance lives.** Generation settings in the project file change its format; [#518](https://github.com/cascadingdynamo/kinetic/issues/518) keeps its pictures out of it.
- **Exact frames from runtime plugins.** Golden frames compare exactly ([rendering guide](guide/rendering.md)); WebGL inside a component is allowed with pixels that may differ between machines ([#496](https://github.com/cascadingdynamo/kinetic/issues/496#issuecomment-7794006159)). 3D and GPU particles would be the first plugin dependencies like that.
- **Simulation: helper or plugin.** [#240](https://github.com/cascadingdynamo/kinetic/issues/240) keeps physics helpers ([#223](https://github.com/cascadingdynamo/kinetic/issues/223)) in core; simulations themselves are plugin work. Where one ends is open.
- **Comparing revisions with their code.** Comparing before and after in core needs earlier component code and assets; snapshots keep only the project file ([#518](https://github.com/cascadingdynamo/kinetic/issues/518), [#417](https://github.com/cascadingdynamo/kinetic/issues/417)).
- **Finding extensions by capability.** Tool entries carry an owner and a purpose but no capability, and every listed tool is carried in every conversation (ADR 0017, Alternatives).
