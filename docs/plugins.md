# Planned plugins

An index of the plugin ideas, so none are lost. The issues stay the record: every plugin idea is an issue with the [`plugin` label](https://github.com/cascadingdynamo/kinetic/labels/plugin), and this page lists them with what each waits on.

**What counts as a plugin.** An idea is a plugin when the idea itself is optional: specific to some users, or needing heavy outside tools not everyone wants. Base features stay core even when plugins build on them: the theme and plugin stores, provider slots (text-to-speech, transcription and the like, where Kinetic ships the feature and a provider does one job inside it), and anything most users need. What an agent does on its own side, such as generating images, is not a Kinetic plugin. Plugins reach the app only through the extension API ([ADR 0007](decisions/0007-extension-api.md)); until the plugin format exists, "extension" means in-tree code behind that API.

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

## Packs (components)
Components, no outside tools.
- [#12](https://github.com/cascadingdynamo/kinetic/issues/12) Colour: shader effects and transitions as component packs, each with real settings. Core: `.cube` LUTs and the colour controls. Waits on: shader rendering (rendering is Canvas 2D today) and component packs.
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
