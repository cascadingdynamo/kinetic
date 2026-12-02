# Video App — Foundation Design

*Date: 2026-11-30 · Status: approved · Working name: "video-app" (placeholder)*

## 1. Intent

A desktop app for making **vertical short-form videos** (TikTok / Shorts / Reels) **from code**, in the spirit of Remotion, but built from scratch and owned end to end so it can be modified and grown over time.

The primary author is an **AI agent** (e.g. Claude Code). A human must be able to step in at any time through a **polished, video-editor-style UI**: a dockable panel layout, a live preview, a timeline and an inspector. Human edits and AI edits change the same project, so neither one breaks the other's work.

The owner is learning as they build. They're very particular about UI/UX, prefer not to work in a terminal, and care most about **a solid foundation over a fast hack**: "building the floor right is very important." They've had good results with **data-driven projects** (values and keyframes in data, not ad-hoc math) and want that principle here.

## 2. Goals

1. **Code-first for flexibility, data-first for control.** The AI writes visual **components** as code. **Timing, placement, settings and animation live in a project data file** that both the UI and the AI edit (approach B below).
2. **Timeline and inspector edits really change the project.** Dragging a clip or changing a value updates the project file, with reliable undo/redo.
3. **What you preview is what you export.** One engine renders both. A given frame renders identically every time.
4. **Robust panel system.** Dock, split, resize, tab, close, add and restore panels, plus saved layouts. Treated as core infrastructure with its own tests.
5. **AI-ready from day one.** Every change goes through one validated set of edit operations, exposed to outside agents through a command-line tool and documentation. A bad AI edit is rejected with a clear error and never corrupts the project.
6. **Cross-platform.** Linux (Steam Deck / SteamOS) first. Windows and macOS from the same codebase.
7. **Launchable without a terminal** (app icon / AppImage, addable to Steam).

## 3. Non-goals (for this foundation)

- Calling the Anthropic API directly, or API-key management. The in-app AI uses the owner's installed Claude Code instead (see §7.5). An API-key backend may be added later behind the same interface.
- Real video footage as clip sources, i.e. decoding and compositing video files. Later; must not be blocked.
- Formats other than vertical 1080×1920. The engine is resolution-agnostic, but the UI and presets only target 9:16 for now.
- Local AI models.
- Cloud/sharing features, accounts, collaboration.
- A browser-hosted version. It must stay possible (the engine has no Electron dependencies) but isn't built now.

## 4. Anti-goals (failure even if it "works")

- **Desync.** Panels showing different truths (e.g. the inspector says 0.3s, the preview animates at 0.6s).
- **Preview ≠ export.**
- **Flaky panels.** Panels landing in the wrong place, vanishing, or a layout that can't be restored.
- **AI code takes down the app.** A broken or throwing component must show an error in place, not crash or freeze the app.
- **Silent corruption.** A project file the app half-understands and quietly mangles.
- **A pile of special cases.** Features bolted on without going through the edit operations or the engine contract.

## 5. Constraints

- Dev machine: Steam Deck, SteamOS (read-only root, no sudo installs). Node 26 LTS via nvm in `$HOME`. Git present; GitHub not set up yet (not required to start).
- No system FFmpeg or Chrome dependencies at runtime. Anything needed must ship with the app.
- Owner prefers GUI over terminal. Anything they're expected to do routinely must be doable from the app.

## 6. Approaches considered

| | Approach | Trade-off | Decision |
|---|---|---|---|
| A | **All code**, and the timeline rewrites literals in source (AST edits) | Purest code-first, but only works when code is written in a shape the timeline understands. Fragile, with "can't drag this" moments and risky rewrites. | Rejected |
| **B** | **Components in code; composition, timing, settings and keyframes in a data file** | Code stays fully flexible for *what things look like*; data makes *when/where/how much* trivially editable, undoable and validated. Same pattern as Theatre.js. | **Chosen by owner** |
| C | Data only, fixed built-in element set | Most robust and simple, but the AI can't invent new visuals, so it isn't code-first. | Rejected |

Authoring models also considered: pure timeline editor, pure code, node graph, templates. The owner chose **code-first + timeline** (a mix). Node graph and templates may become additional panels later, editing the same data.

Platform: **Electron** chosen over a browser app (needs a background server; preview/export would depend on the installed browser) and Tauri (needs a Rust toolchain; awkward on SteamOS).

AI connection: **Remotion-style outside agent is the primary path** (Claude Code working in the project folder, using files, CLI and the app's MCP tools, with no API costs). **Plus an in-app AI panel that feels native.** It runs the owner's installed Claude Code in headless mode (`claude -p --output-format stream-json`, sessions resumed with `--resume`) with the app's MCP server attached. No API key; it uses the owner's existing Claude Code login. Both paths use the same tools.

## 7. Architecture

Three layers, each usable without the ones above it:

```
┌───────────────────────────── app (Electron + React) ─────────────────────────────┐
│ Dock layout │ Preview │ Timeline │ Inspector │ Code │ Assets │ (AI later)         │
│      ↕ subscribe to store              ↓ dispatch edit operations                │
├──────────────────────────── project (pure TypeScript) ───────────────────────────┤
│ schema + validation · edit operations · undo/redo history · migrations · CLI     │
├───────────────────────────── engine (pure TypeScript) ───────────────────────────┤
│ resolve(project, frame) → draw calls → canvas · audio mix · encode MP4           │
└──────────────────────────────────────────────────────────────────────────────────┘
        components/*.ts (user/AI code)  ←  loaded by engine via the component contract
```

Repository: a single repo with npm workspaces:

- `packages/engine`: no DOM framework, no Electron, no Node-only APIs in the render path. Runs anywhere with Canvas 2D (Electron renderer, browser, worker).
- `packages/project`: schema, edit operations, history, file I/O adapters, and the `CLI`.
- `apps/desktop`: the Electron app.
- `examples/`: sample projects, used as fixtures and docs.

### 7.1 The project file (source of truth for timing and settings)

A project is a folder:

```
my-short/
  project.json        ← composition data (the thing timeline/inspector/AI edit)
  components/*.ts     ← visual components (code, mostly AI-written)
  assets/             ← images, audio, fonts
  .video-app/         ← app-local state: layout, cache (gitignored)
```

`project.json` (shape, not final syntax):

```jsonc
{
  "schemaVersion": 1,
  "settings": { "width": 1080, "height": 1920, "fps": 30, "durationFrames": 450, "background": "#000000" },
  "assets": [{ "id": "a_music", "type": "audio", "path": "assets/synthwave.mp3" }],
  "tracks": [
    {
      "id": "t_main", "name": "Scenes", "kind": "visual",
      "clips": [
        {
          "id": "c_chart", "component": "BarChart",
          "from": 90, "duration": 270,            // integer frames, never seconds/floats
          "props": {
            "title": "Hours played",
            "accent": "#22d3a6",
            "barGrowFrames": 18
          },
          "transform": {
            "x": { "keyframes": [ { "frame": 90, "value": -200, "easing": "easeOutCubic" },
                                   { "frame": 105, "value": 0 } ] },   // absolute project frames
            "opacity": 1
          }
        }
      ]
    },
    { "id": "t_audio", "kind": "audio", "clips": [ { "id": "c_music", "asset": "a_music", "from": 0, "duration": 450, "volume": 0.8 } ] }
  ]
}
```

Rules:

- **Time is integer frames** everywhere in data. Seconds are display only.
- **Keyframes use absolute project frames** and stay attached to the content in time. Trimming a clip's start doesn't shift its animation. Splitting a clip gives each half the keyframes in its range, plus a computed keyframe at the cut so motion stays seamless. Moving a clip shifts its keyframes with it.
- **Every prop is either a static value or a keyframe track.** Easing comes from a named, finite list, plus cubic-bezier as data. "Data, not math": timing curves are data the UI can show and edit.
- **Track order = layer order** (later tracks draw on top). Clips on the same track don't overlap; the edit operations enforce it.
- Stable string IDs for every track/clip/asset/keyframe (needed for edits, undo and AI references).
- **Every visual clip has a standard transform** (`x`, `y`, `scale`, `rotation`, `opacity`, `anchor`), all animatable, applied by the engine around the component's `draw`. Components only declare their own *content* props. This gives every clip the same Inspector section and lets the Preview offer on-canvas move/scale/rotate handles. *(Builder's call; confirm with owner during M3 UI review.)*
- `schemaVersion` + migration functions from day one. Files from newer app versions are opened read-only with a warning.

### 7.2 Components (the code part)

A component is a TypeScript module that declares **its settings as a schema** and a **pure draw function**:

```ts
export default defineComponent({
  name: "BarChart",
  props: {                                   // schema → validation + auto-generated inspector UI
    title:        p.text({ default: "Title" }),
    accent:       p.color({ default: "#22d3a6" }),
    barGrowFrames:p.int({ default: 18, min: 1, max: 120 }),
    glow:         p.number({ default: 0, min: 0, max: 1, animatable: true }),
    items:        p.list(p.object({ label: p.text(), value: p.number({ min: 0 }) })),
  },
  draw(ctx, props, time) {                   // props already resolved for this frame
    // time = { frame, clipFrame, fps, progress }  — all the info it may use
  },
});
```

The contract (this is what keeps it deterministic and safe):

- `draw` is **pure**. Same props + time → same pixels. No `Date`, no `Math.random()` (a seeded `time.random(seed)` is provided), no network, no timers, no DOM, no reading state between frames.
- Components get a **wrapped Canvas 2D context** at a fixed logical resolution, plus helpers (text layout with wrapping, images by asset id, easing functions). They never see Electron, Node or the project store.
- Animatable props are **resolved by the engine** before `draw`. Components never interpolate keyframes themselves. The timeline can show and edit any animation because it lives in data.
- **Imports:** components may import other files in `components/` and a shared `components/lib/`, plus npm packages listed in the project's own `package.json` (bundled by esbuild). Node built-ins and Electron are blocked at bundle time.
- **Purity is enforced at runtime, not just documented:** inside the render worker, `Date`, `Math.random`, `performance.now`, timers, `fetch` and DOM globals are replaced with deterministic or throwing stand-ins.
- Components may nest other components (e.g. a "Card" that draws a "Caption") through a helper that keeps the same contract.
- The prop schema is the single source for validation (rejecting bad AI edits), inspector widgets, defaults and docs that agents read. Built with a schema library (e.g. Zod) or a small in-house one; builder's choice, but it must produce both a validator and UI metadata.
- **When component code changes its props** (renamed, removed, retyped), existing clip data is **never deleted or rewritten automatically**. Values that no longer match are kept in `project.json` as-is, the clip renders using defaults for those props, and each mismatch appears in the Problems panel (and via MCP `get_problems`) with one-click fixes: "reset to default", "remove", or, where a rename is obvious, "move value to `newName`". A project can therefore be *loaded with problems* but is never silently changed.
- **Built-in components** ship with the engine (Text, Rect, Image, Gradient background, Caption) so a project works before any custom code exists.

### 7.3 The engine

- `resolveFrame(project, components, frame) → DrawList`: picks the active clips, resolves keyframes, and orders layers. Pure and unit-testable without a canvas.
- `renderFrame(drawList, canvas)`: calls each component's `draw`, catching errors **per clip**. A throwing clip draws an error placeholder for that clip only and reports the error (component, clip id, frame, message).
- **Rendering runs in a dedicated worker** with OffscreenCanvas, for both preview and export. A watchdog kills and restarts the worker if a frame takes too long (e.g. an infinite loop in `draw`), marks the offending clip, and skips it until its code changes. The UI thread never runs component code.
- Rendering uses Canvas 2D. WebGL/shader effects are a later extension point, not part of the foundation.
- **Fonts:** only fonts bundled in the project/app are used. Rendering waits until fonts and images are loaded, so a frame never draws with a fallback font or a missing image.
- **Preview** renders frame-by-frame on demand (scrubbing = render that frame). Playback renders at project fps, skips frames if behind, and never changes *what* a frame looks like, only which frames get shown.
- **Export** renders every frame offline (not real time) → WebCodecs `VideoEncoder` (H.264) → MP4 muxer (e.g. Mediabunny). Audio is mixed with `OfflineAudioContext` → `AudioEncoder` (AAC) → muxed. Output: MP4, H.264 + AAC, 1080×1920, project fps. Export runs off the UI thread (worker or hidden window), shows progress, and can be cancelled.
- **Spike results (2026-11-30, Steam Deck, Electron 45):** H.264 at 1080×1920 works via WebCodecs (software OpenH264, ~90 fps). Native AAC is **not** available, so audio uses Mediabunny's official `@mediabunny/aac-encoder` extension (WASM libavcodec AAC, verified working in the render worker). This was the owner's decision. Hardware H.264 through VA-API probes as supported with Chromium flags, but real encodes fail on the Deck today. Details: `docs/superpowers/spikes/2026-11-30-export-webcodecs.md`.
- The encoder sits behind an interface, so encoders can be added or swapped (hardware encoders, FFmpeg, other formats) without touching the rest of the app.
- **Hardware-adaptive performance (future milestone, owner request):** a capability probe at startup and before each export ranks the available encoders (VA-API / NVENC / Quick Sync / Media Foundation / VideoToolbox hardware first, software fallback). An encoder counts as usable only after a real test encode succeeds, not just a "supported" answer, because on the Deck the probe said yes but encoding failed. The same probe tunes render parallelism and preview quality. Everything detected and chosen is shown, and can be overridden, in a Performance settings section.

### 7.4 Edit operations, history and the store

All changes, from timeline, inspector, CLI or AI, go through **edit operations**:

`addClip, removeClip, moveClip, trimClip, splitClip, setProp, setKeyframe, removeKeyframe, addTrack, reorderTracks, addAsset, updateSettings, …`

- Each operation is a plain data object (`{ op: "moveClip", clipId, from, trackId? }`). It's **validated** against the schema and the rules (no overlaps, frames ≥ 0, prop types match the component schema) and either applied whole or rejected with a human-readable error. Batches are atomic.
- **One shared, linear history.** Every entry is tagged with its source (`you`, `ai`, `external file edit`) and shown that way in a History list. Ctrl+Z steps back through all of them in order, whoever made them. The AI panel's "undo this turn" reverts that turn's operations only if nothing later touched the same objects. Otherwise it explains the conflict and offers "undo back to before this turn" (which also undoes the later edits). History lives in memory for the session. Project-level safety across sessions comes from autosaved snapshots in `.video-app/snapshots/` (and git, once set up).
- Each applied operation produces its inverse → **undo/redo**. Continuous gestures (dragging a clip, scrubbing a slider) coalesce into one undo step.
- The app holds the project in **one store**. Every panel reads from it, and nothing keeps its own copy of project data. This is the anti-desync rule.
- **Saving:** atomic writes (write temp → rename), autosave after changes, and the file is pretty-printed with stable key order so diffs are clean for git and for AI.

### 7.5 Outside agents (AI first-class)

- **File watching.** The app watches `project.json` and `components/`. External edits are validated. A valid change is applied as one history entry, so it can be undone in the UI. An invalid one is shown as a clear error banner while the last good state keeps running. The app never overwrites a newer external edit with stale in-memory state (detect the conflict, then reload).
- **CLI** (`video-app` command, from `packages/project` + engine) for agents and scripts:
  - `validate <project>`: full check with precise error paths.
  - `apply <project> <ops.json>`: apply edit operations exactly as the UI would.
  - `render-frame <project> --frame N --out f.png`: lets an agent *look* at its work.
  - `export <project> --out video.mp4`
  - `inspect <project>`: summary of tracks/clips/components and their prop schemas.
- **Agent docs** generated into each project (`AGENTS.md`/`CLAUDE.md`): the component contract, the prop schemas, operation formats and conventions. They're regenerated from the schemas so they never go stale.
- Component code is hot-reloaded: compiled with esbuild on save. A compile error is shown in the Code panel and on the affected clips, and the previous good version keeps rendering.
- **MCP server (core, not optional).** The app provides an MCP server exposing the same capabilities as tools: `get_project`, `list_components` (with prop schemas), `apply_operations`, `validate`, `render_frame` (returns an image so the agent can see its work), `export`, `get_problems`. When the app is running, operations go through the live store (instantly visible, undoable). When it isn't, the server works headless on the files. A project's agent config points Claude Code at it automatically.
- **In-app AI panel.** A chat panel that runs the owner's installed Claude Code headless (`claude -p`, `--output-format stream-json`, `--include-partial-messages`, `--resume <session>` for continuity), with the project folder as working directory and the app's MCP server attached. It streams replies and tool activity into the panel and shows every change it made as a list with an "undo this turn" action. Handled cases: Claude Code not installed or not logged in (clear setup message, rest of app unaffected), a turn that fails midway (applied operations stay atomic per batch), and cancelling a turn. The launcher sits behind an `AgentBackend` interface so an API-key backend can be added later without touching the panel.

### 7.6 The desktop app

- Electron with secure defaults: context isolation on, no Node in renderers, a narrow typed preload bridge (open/save project, watch files, export, dialogs). Component code runs only in renderer/worker contexts, never in the main process.
- UI: React + TypeScript. State in one store (e.g. Zustand) fed only by edit operations.
- **Panels** (each a self-contained module registered in a panel registry):
  - **Preview**: 9:16 canvas, play/pause, frame-step, loop, zoom-to-fit, safe-area overlay for TikTok/Shorts UI.
  - **Timeline**: tracks, clips, drag to move/trim, split, snapping (to frames, clip edges, playhead), zoom, playhead scrub, keyframe diamonds per animatable prop.
  - **Inspector**: auto-generated from the selected clip's prop schema. Values can be toggled static ↔ keyframed, and a keyframe can be set at the playhead.
  - **Code**: shows the selected clip's component source and errors. Editing is basic (it opens in a real editor too).
  - **Assets**: import images/audio/fonts by drag & drop or file dialog.
  - **Problems**: validation, compile and render errors in one list, each linking to the clip/file.
  - **AI**: native chat with Claude Code (see §7.5).
  - (Later: node graph, templates. These are just new panels on the same store.)
- **Docking layout:**
  - Built on a mature docking library (Dockview is the leading candidate; it was used in the throwaway prototype) **wrapped behind our own `layout` module**. Only that module knows the library, so it can be replaced.
  - Layouts are serialized to JSON, validated on load, and fall back to the default layout if invalid. Named presets (Edit, Focus, …) plus "reset layout." The current layout is saved per user and restored on launch.
  - Panels survive being moved: their state lives in the store, not in the panel instance, so re-mounting a panel never loses anything.
  - **What the owner hit in the prototype:** "you could drag anything onto anything and it wasn't clear at all if the drag would work. It would highlight random elements weirdly and give no results." Likely causes: panel *contents* (text, timeline clips, images) were natively draggable/selectable, and the docking library showed drop overlays for any browser drag, not just panel drags. Its default drop feedback is also subtle.
  - **Drag rules (requirements, each covered by an e2e test):**
    1. Only a panel's **tab or header** starts a panel drag. Nothing inside a panel can start one, and panel content never triggers docking overlays (text selection, timeline clip drags and asset drags are separate, scoped interactions).
    2. Drop zones appear **only during a panel drag**, and only on valid targets.
    3. The preview shows **exactly what will happen**: the precise area the panel will occupy (left/right/top/bottom half, or "add as tab" with the tab slot highlighted), labelled with the panel's name. No highlight means no drop.
    4. Dropping always does what the preview showed. Releasing anywhere else snaps back with a short animation. Esc cancels.
    5. A clear cursor/ghost follows the pointer during a drag. Works with mouse, trackpad and touch.
  - **M0 docking spike decides the library question.** Fix the integration (rules 1–2) and restyle the drop preview (rules 3–5) on top of Dockview. If any rule can't be met cleanly with Dockview's APIs, build a purpose-built docking layer behind the same `layout` module instead.
- **Screens and input.**
  - Primary setup: Steam Deck docked to a **4K monitor with keyboard + mouse**. The UI must look crisp and well-proportioned at 4K with OS scaling, and use the extra space well (default layout shows all core panels).
  - Must stay fully usable on a **laptop-sized screen** (down to 1280×800, including the Deck's own screen), via a compact preset layout and panels that collapse gracefully.
  - **Trackpad-friendly:** no action may require a precise drag. Every drag has a non-drag alternative: a panel tab's menu offers "Move to → left/right/top/bottom/tab with…", clips can be nudged/trimmed with keys and exact frame values typed in the Inspector, and sliders accept typed values. Generous hit areas on drag handles, clip edges and splitters. Zoom/scroll on the timeline works with two-finger scroll and pinch, plus keyboard.
  - End-to-end tests run at both 3840×2160 (scaled) and 1280×800.
- Keyboard shortcuts: space play/pause, ←/→ frame step, S split, Ctrl+Z/Ctrl+Shift+Z, Delete. Gamepad/Steam Deck controls are a later nicety.
- Look: dark, calm, video-editor feel, consistent spacing and type scale. The owner is UI-picky, so visual polish is reviewed with them at each milestone, not at the end.

## 7.8 Diagnostics: logs and crash reports (owner request)

Expected problems (bad project data, broken components, frozen draws) are handled by Problems and clip errors (§7.3–7.5). **Diagnostics** covers everything else: unexpected exceptions and hard crashes.

- **One module, one place.** All logging and crash handling goes through a single `diagnostics` module in `apps/desktop`. Everything is written to one folder (`<app data>/diagnostics/`, with `logs/` and `crashes/`). Other processes (render window, worker, later the UI) only *send* events to the main process over IPC and never write files themselves. The CLI uses the same module. The engine and project packages stay pure: they report errors through return values and thrown errors, never by logging.
- **Logs:** structured JSON lines, one file per session, old sessions pruned automatically (keep the newest N sessions).
- **Crash capture:** uncaught exceptions and unhandled rejections in every process, renderer/worker/child-process deaths, and native crashes via Electron's crash reporter with **uploading off** (dumps saved into `crashes/`).
- **Crash report bundle:** one folder per crash holding `report.json` (versioned format: what happened, stack, app version, OS, Electron/Chromium/GPU info, recent edit operations, never project content) and the last log lines, plus the native dump if any.
- **Local-first:** nothing leaves the machine by default. **Destinations** are pluggable sinks on the diagnostics module (local folder first; later "hand to Claude" via MCP, a GitHub issue on the owner's repo, or a crash service). Anything sent off-machine redacts home-directory paths.
- **Surfaces:** the CLI `diagnostics` command (list/show/path) now. The "closed unexpectedly last time" dialog and report viewer come with the app shell (M2). MCP `get_crash_reports` comes with M7.

## 7.7 Built for change (extension points)

The owner expects requirements to shift as the project grows. Each likely change has one place where it plugs in, and adding to that place must not require edits elsewhere:

| Likely change | Extension point |
|---|---|
| New panel (node graph, templates, AI tools…) | **Panel registry**: register id, title, component; it reads/writes only the store |
| New visual element or effect | **Component registry** (built-ins + project `components/`) |
| New kind of edit | **Operation registry**: operation = schema + validate + apply + invert |
| New export format / encoder (FFmpeg fallback, GIF, WebM) | **Encoder interface** |
| New clip source (video footage, AI-generated clips) | **Clip source interface** in the engine (component clips and audio clips are the first two) |
| Different AI (API key, other agents) | **`AgentBackend` interface** |
| Where crash reports/logs go (crash service, GitHub issue, Claude) | **Diagnostics sinks** (`diagnostics` module, §7.8) |
| Different docking library | **`layout` module** |
| Project format changes | **`schemaVersion` + migrations** |

Rule: packages depend downward only (`desktop → project → engine`), never sideways or upward. A change that would break this rule is a design discussion, not a quick fix.

**Keeping it this way** (rules people and AI forget get enforced by tools instead):
- The layer and import rules are checked by a tool on every commit. Breaking them fails the build, whoever wrote the code.
- Packages expose only a public entry point; reaching into another package's internals doesn't resolve.
- `CLAUDE.md`/`AGENTS.md` in the repo carries the rules plus a "how to add one" recipe per extension point. Every Claude Code session reads it automatically.
- A new request that doesn't fit an extension point is handled as a design question first (where should it plug in?), recorded in `docs/decisions/`, and only then built.
- Tests pin behavior, so refactors are safe and shortcuts that break things are caught.

## 8. Testing and quality bar

The foundation is judged on not breaking. Tests are part of every milestone:

- **Engine:** unit tests for keyframe resolution, easing and clip selection; **golden-frame tests** (render fixture projects at chosen frames, compare to stored PNGs with a small tolerance) so visual regressions are caught.
- **Project:** every edit operation is tested for apply, reject, and undo (= original). Property-based tests (random operation sequences → undo all → identical project). Migration tests per schema version.
- **Export:** an automated test exports a short fixture and checks duration, resolution, fps and that audio is present (by parsing the MP4).
- **App:** Playwright end-to-end tests against Electron covering panel docking (split each direction, tab, close, add, reset, save → relaunch → restored), timeline drag → project.json changed → undo, inspector edit → preview updated, and an external file edit → UI updated.
- **Determinism check:** on the same machine, rendering the same frame twice, or through the preview path vs the export path, must be **pixel-identical**. Across machines/OSes, small anti-aliasing and text-rendering differences are accepted. Golden-frame tests use a small tolerance and store reference images per platform where needed.
- Lint + typecheck + tests run on every change. When GitHub is set up later, the same runs in CI.

## 9. Build order (milestones)

Each milestone ends with something the owner can see and react to.

**Status (2026-12-01):** milestones 0 and 1 shipped as **Kinetic v0.1.0**. As built, the CLI lives in `apps/desktop` (validation needs the render worker), not in `packages/project` as §7.5 first said.

**Status (2026-12-01):** milestone 2 (app shell) shipped as **Kinetic v0.2.0**. Next: a drag-and-dock redesign round (prototype first), then milestone 3. Adding the app to Steam is not a priority for the owner.

**Status (2026-12-01):** agreed order: this extension-API + fixes PR; then packaging (M5) and the drag-and-dock redesign (Option A, Quiet look) as their own PRs, both before M3; then M3; the MCP server right after M3 (moved from M7, as already allowed); then M4. Decision: [0007](../../decisions/0007-extension-api.md).

**Status (2026-12-02):** packaging (M5) built: every release carries a Windows installer, a Linux AppImage and a `.deb` (x64 only; macOS dropped), smoke-tested on Ubuntu 22.04 and 24.04 before it is published. Linux is named by family (Ubuntu-based, Arch-based). Guide: [packaging](../../guide/packaging.md). Decision: [0008](../../decisions/0008-packaging-and-release.md).

0. **Spikes (throwaway):** WebCodecs H.264 + AAC export inside Electron on the Steam Deck; font loading determinism; a docking-library bug hunt (reproduce what the owner hit).
1. **Engine + project format, no UI:** schema, validation, built-in components, the component contract, resolve/render, the CLI with `validate`, `render-frame` and `export`. Result: an agent can make a real MP4 from a project folder.
2. **App shell:** Electron window, panel system + layout persistence, Preview with playback, open project, file watching + hot reload, Problems panel.
3. **Editing:** edit operations + history wired to Timeline and Inspector, keyframes in the UI, autosave, the `apply` CLI command.
4. **Media + export UI:** assets panel, audio clips + mixing, export dialog with progress/cancel.
5. **Packaging:** AppImage for Linux with a desktop entry (launch without a terminal, addable to Steam). Windows/macOS builds configured.
6. **Hardware-adaptive performance:** capability probe, encoder ranking with verified test encodes, adaptive preview/render settings, Performance settings section.
7. **AI integration:** MCP server, generated `AGENTS.md`, `inspect` command, example projects, then the in-app AI panel driving local Claude Code. (The MCP server can move earlier, right after milestone 3, since it's also the best way for an agent to test the app.)

## 10. Open items

- **App name:** decided: **Kinetic** (2026-11-30). File names under `docs/superpowers/` keep the old placeholder as history.
- **Sharing the app with others:** the AI panel depends on a local, logged-in Claude Code. Fine for personal use; an API-key backend would be needed before distributing widely.

## 11. Left to the builder

Exact schema/validation library, store library, MP4 muxer library, test fixture contents, file layout within packages, styling approach, exact easing list and helper APIs, and the precise CLI output format. All must respect the contracts and rules above.

## 12. Agreed directions (not yet scheduled)

The owner agreed to these during milestone 1. Each needs its own design pass before planning.

- **One capability, two interfaces.** Every ability exists once, as an edit operation or tool, and both the AI and the UI use it. Neither side gets a feature the other can't reach.
- **Provider pattern for local vs. cloud.** Each swappable ability (transcription, image cut-out, AI agent, encoders, image-to-video) has one provider interface. Every provider must pass a shared contract-test suite. The app's own tests run against a fake provider. Cloud responses are recorded once and replayed in CI. Live tests run only when a key or model is present, and are skipped visibly otherwise. Settings offer Local / Cloud / Off for each ability, driven by the capability probe.
- **Templates and presets** (a gallery and "Save as template"), plus a **per-project style guide** (a Brand panel) that the AI must follow.
- **Helping AI edit with taste:**
  - Start from templates rather than a blank canvas.
  - Give the AI eyes: contact sheets and low-res clip previews.
  - **Edit linting** as Problems: reading time vs. text on screen, safe areas, extreme shot lengths, a hook in the first second, beat alignment, text contrast.
  - **Taste memory:** the owner's feedback is saved into the style guide.
  - **Variants:** the AI makes 2–3 versions and the owner picks one.
- **Candidate AI tools (M7):** `describe_frame`, `render_contact_sheet`, `render_clip`, `preview_operations` (dry run), safe-area check, text measuring, and asset waveform / beat markers.
- **Origin use case: interesting video from still images, cheap path first.**
  - Parallax from layered images (works today with `Image` and transform keyframes; needs a preset).
  - "Text behind subject".
  - Collages and masked reveals.
  - A **background-removal provider** (a small local model via WASM/WebGPU, or cloud) as the first AI provider.
  - Depth and 2.5D effects later (GPU shaders).
  - AI image-to-video as a cloud provider once footage clips exist.
  - Suggested first templates: Parallax, Text behind subject, Photo collage.
- **Captions:**
  - Word-by-word captions driven by transcript data in `project.json`.
  - A "transcriber" provider. This Deck has no C compilers, so local Whisper must run inside Electron (transformers.js or whisper.cpp built for WebAssembly).
  - Spike to time a 60 s transcription before planning. This depends on audio (M4).
