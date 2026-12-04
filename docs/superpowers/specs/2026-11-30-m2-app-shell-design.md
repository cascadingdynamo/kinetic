# Milestone 2: App shell. Design

*Date: 2026-11-30 · Status: draft for owner approval · Parent spec: `2026-11-30-video-app-foundation-design.md` (§7.5, §7.6, §7.8, §9 item 2)*

## 1. Intent and why

Milestone 2 gives Kinetic its first real window. In the owner's words, it is **"a foundation to build all future UI work on. Something flexible, modular, and simple."** "Simple" means **easy to use** first.

The owner expects to discover missing expectations late ("I'll always think of something later that some hidden part of me imagined was always there"). The design answers that in three ways:
- **Hidden expectations are surfaced up front.** An approved checklist of shell basics (§5) is drawn from desktop video editors and Remotion Studio.
- **Late ideas are cheap.** Every UI addition plugs into a registry (panels, commands) instead of editing the shell.
- **The owner gets hands-on check-ins** at fixed points (§10).

Until milestone 3 there is no in-app editing. The only way the project changes is from outside: the owner or Claude editing files while the app watches. **So milestone 2 is a live viewer for AI-made videos, built on a panel system good enough to carry every later panel.**

## 2. Goals

1. A secure Electron window running a React UI, laid out in dockable panels that follow the drag rules (parent spec §7.6, rules 1–5). The layout is saved and restored.
2. Four foundations that later panels reuse: a **panel registry**, **one store**, a **shared look** (tokens plus a small component kit) and a **command registry** (every action is a named command that shortcuts, menus, the Ctrl+K search and later the AI can trigger).
3. A **Preview** panel that plays the project using the same render code as export, so a given frame is pixel-identical in both.
4. **Open a project, watch it, and hot reload:** a change to `project.json`, components or assets shows up immediately on the same frame. A broken change shows in **Problems** while the last good version keeps playing.
5. A **"Kinetic closed unexpectedly"** dialog and a crash report viewer (parent spec §7.8).
6. Comfortable on the docked 4K monitor (2259×1271 CSS px at 1.7 scale) **and** at 1280×800, with keyboard and mouse, trackpad and touch. Every drag has a non-drag alternative.

## 3. Non-goals (this milestone)

- **Editing.** No timeline or inspector editing, edit operations, undo or history, or autosave (milestone 3). The app **never writes** to a project folder in milestone 2.
- **Media.** No audio playback or mute, assets import or export dialog (milestone 4).
- **Packaging.** No AppImage or desktop entry (milestone 5).
- **Performance tuning.** No adaptive preview resolution or performance settings (milestone 6). Milestone 2 only *shows* when playback can't keep up.
- **AI.** No MCP server or AI panel (milestone 7).
- **Not wanted:** popout or floating panels, a light theme, several videos per project, gamepad controls, customisable shortcuts (later). *The owner reversed the light theme on 2026-12-02: themes come before M4, see `ROADMAP.md`. Also reversed on 2026-12-02: popouts (a clean preview on a second display, #68, and popping out any panel, #70); customisable shortcuts are now #45.*
- **Out of scope:** the "should fix soon" items in the v0.1.0 handoff. They're triaged separately.

## 4. Anti-goals (failure even if it "works")

- Something lights up during a drag but nothing happens on drop, or the drop lands somewhere other than the preview showed.
- Panel content (text, clips, images) can start a panel drag or trigger docking highlights.
- A panel keeps its own copy of project data, so moving or closing it loses state or shows stale data.
- Dockview types or calls leak outside the `layout` module.
- A broken external edit blanks the preview or crashes the app. The last good state must keep running.
- A change appears without the owner being told: every reload shows a brief note saying what changed.
- The shell grows special cases for particular panels or actions instead of using the registries.
- Looks fine at one screen size but cramped or tiny at the other.

## 5. What the shell does (approved checklist)

The owner approved the checklist (artifact "Kinetic M2 Checklist", 57 items) as proposed. **The "now" items are this milestone's scope:**

- **Window and projects**
  - Remembers window size, position, maximised state and monitor.
  - Reopens the last project on launch, and keeps a recent projects list (File menu and start screen).
  - **Start screen** when no project is open: Open, Recent, Open example.
  - Open a project by **dropping its folder** onto the window.
  - The title bar shows the project name and whether it has problems.
  - "Closed unexpectedly" dialog.
  - **Interface size** setting (80–200%, separate from the OS scale).
  - Full screen (F11).
- **Panels and layout**
  - Drag tabs with an exact preview.
  - Tab right-click menu: Move to…, Maximise, Close, Close others.
  - Double-click a tab to maximise or restore.
  - The Window menu lists every panel.
  - Presets **Edit / Focus / Compact** plus **Reset layout**.
  - **Save your own preset.**
  - *Suggest* (never force) Compact when the window is small.
  - Wide dividers; double-click a divider to even both sides.
- **Preview**
  - Space plays and pauses.
  - ←/→ steps one frame; Shift+←/→ steps one second.
  - Home/End jump to the start or end; **J/K/L** shuttle (repeat L to speed up).
  - **G** goes to a typed frame; **Enter** stops and returns to where playback started.
  - Loop on/off; a scrub bar with frame number and time.
  - Zoom: fit, 100%, wheel and pinch. *Owner changed 2026-12-03: plain wheel pans, Ctrl+wheel/pinch zooms (M3 Task 11).*
  - Safe-area overlays for TikTok, Shorts and Reels.
  - A "dropping frames" indicator.
  - Preview-only full screen (**F**, Esc exits).
- **Live updates and problems**
  - Instant refresh on the same frame, plus a brief "what reloaded" note.
  - Problems panel: click opens the file at that line in the owner's editor.
  - Problem count in the status bar.
  - Open the project folder.
- **Help**
  - **Ctrl+K** searches every command and shows its shortcut.
  - Tooltips show shortcuts.
  - A shortcut list (**?**).
  - **Full keyboard reach** (Tab/Enter, visible focus).
  - One key toggles the side panels (switches to and from Focus).
  - Settings (interface size and editor command to start). Settings is an in-app dialog, not a second OS window, in line with "no popouts" (builder's call).
  - Status bar: frame, playback speed, problems.

## 6. Constraints

- **Machine:** Steam Deck, SteamOS, read-only root, Node 26 via nvm, **no C compiler**, so no native npm modules.
- **Layers** (CLAUDE.md, enforced by `npm run arch`): desktop → project → engine. All of milestone 2 lives in `apps/desktop`. UI code must not import Node or Electron; add an arch rule for the new UI folder.
- **Security** (parent spec §7.6):
  - context isolation, sandbox, no Node in renderers
  - a narrow typed preload bridge
  - a strict CSP
  - AI-written component code runs only in a worker, never in the main process or the UI page's main thread
- **Extension points and docs rules** (CLAUDE.md):
  - New extension points (command registry, panel registry, layout module) get a decision record in `docs/decisions/` and a "how to add one" recipe in CLAUDE.md.
  - Docs pass `npm run docs:check`.
- **Git** (owner rules): feature branch, Conventional Commits, push after every task, merge to `main` only by PR after review and owner approval.

## 7. Approaches considered (docking)

| | Approach | Trade-off |
|---|---|---|
| A | Dockview's own drag-and-drop, restyled | Least code. But snap-back and Esc in pointer mode need Dockview private internals, which change almost weekly. Keyboard docking is paid. |
| B | Purpose-built docking layer | We own every pixel. But we take on years of Dockview's work: sash limits, tab overflow, serialisation, focus and accessibility, and edge cases. |
| **C** | **Dockview for layout only, our own dragging** | Dockview's drag-and-drop is off (`disableDnd`). We own the drag feedback, which is what the owner cares about. Dockview does the hard layout parts through **public API only**. |

**The owner picked C.** The spike confirmed it (`docs/superpowers/spikes/2026-11-30-docking-approach-c.md`): 16 of 16 automated checks pass at 1400×900, 1280×800 and 2259×1271. Every drop lands within 0px of its preview.

## 8. Design

### 8.1 Processes and where code runs

```
main process ── settings file, project folder read + watch, component bundling (esbuild),
   │             diagnostics, crash marker, window state, native dialogs
   │  preload bridge (typed, small)
UI window (sandboxed renderer: React app, store, layout, commands, panels)
   └── preview worker  ← the same render-worker module the export path uses
hidden render host window (unchanged: CLI render-frame/export, later the export dialog)
```

- **Preview rendering (builder's call, recorded here).** The UI window starts its own instance of the **existing render worker module** and draws into an `OffscreenCanvas` transferred from the Preview panel's canvas.
  - Streaming frames from the hidden host instead would mean about 8 MB per frame at 30 fps, too much IPC.
  - An embedded separate view (`WebContentsView`) would sit above the DOM, so drag previews and menus couldn't draw over it.
  - The worker gets no preload access (contextBridge reaches only the page's main world). The UI window gets the same CSP and session request filter as the render host (`connect-src 'none'`, no remote loads). The host page's watchdog logic (a frozen `draw()` is terminated and its clip skipped) is reused, not reimplemented.
- **Launching (builder's call).**
  - `kinetic` with no command (or with a folder path) opens the window. `kinetic <command>` stays the CLI, unchanged.
  - The window app takes a single-instance lock. A second window launch focuses the running window and opens the folder it was given there.
  - CLI commands never take the lock, so Claude can run `render-frame` and other commands while the window is open.
  - Until packaging (milestone 5), the owner launches it without a terminal through a **"Kinetic (dev)" entry in the SteamOS app menu**. This is a `.desktop` file in `~/.local/share/applications`, installed by an npm script and pointing at the built app.
- **Pixels the same as export (builder's call).**
  - The preview worker draws into its own `OffscreenCanvas` exactly as export does.
  - It hands each finished frame to the visible canvas as an `ImageBitmap` (`transferToImageBitmap`, shown with a `bitmaprenderer` context). What's on screen is therefore the same pixels export reads back.
  - The determinism test compares the worker canvas's pixels.
- **One render path.** Preview and export call the same `resolveFrame`/`renderFrame` inside the same worker module, so frame N is pixel-identical. An automated test compares the preview worker's frame against `render-frame` output.

### 8.2 The store (anti-desync rule)

- One store, Zustand (builder's call; the parent spec suggests it). It holds:
  - the **last good project** (parsed, validated) and its component info
  - the **problems list**
  - **playback state** (frame, playing, speed, loop, play-start frame)
  - **UI state** panels need across remounts: zoom, safe-area choice, problem filter
- Panels read from it and change it only through commands or store actions. No panel keeps its own copy, so moving, closing or reopening a panel loses nothing.
- In milestone 3, edit operations plug in as the store's way to change the project. The milestone 2 store exposes only "replace project from disk" (one action) so that seam is obvious.

### 8.3 Layout module (approach C, from the spike)

- **Ownership.** `layout/` is the only code that imports Dockview. It exposes our own functions: create, add or close panel, move (to a group side, a window edge or a tab slot), maximise, presets, serialise, restore and reset. Dockview 8.11.0 is **pinned to an exact version**.
- **Drag source.** Our tab component (`createTabComponent`) is the **only** drag source. It uses pointer events, so mouse, trackpad and touch share one path.
  - A move of 4 px (mouse) or 6 px (touch, pen) separates a click from a drag.
  - Our ghost, a chip shaped like the tab, follows the pointer (above the finger for touch), and the cursor shows "grabbing".
  - Text selection is suppressed during the drag.
  - Dockview's own drag-and-drop and its Shift-drag-to-float are both off (`disableDnd`, `disableFloatingGroups`).
  - A tab in a maximised group does not start a drag.
- **Drag model: option A, the track grammar** (owner-approved in round 4 of `spikes/dock-option-a/`). Full decisions: `docs/superpowers/specs/2026-12-02-drag-and-dock-design.md`; why it replaced the compass: ADR 0004's addendum. There are no modifier keys and no hidden pixel zones.
  1. **Targets are on the current layout. Nothing moves until drop.** Panel bodies dim; tab strips stay clear.
  2. **Faint ticked tracks at pick-up.** Every seam between panels, and the left, right and bottom dock edges, shows a thin track with a tick at each panel boundary, only where a drop can do something. Each track has a hit band around it that is exactly what can be hit. Tab strips are cut out of the bands, and the top edge is not a target.
  3. **The hovered track** brightens and gets **caps** at the ends of what a slide from the entry point can reach.
  4. **A solid accent bar** covers the selected panels along the seam. Sliding along the seam widens or narrows the selection from the entry point, like selecting text. Past what can be made, the bar bumps and stays.
  5. **The slot grows out of the bar:** the moving panel's exact future box, with its seam edge on the bar. A solid hairline marks each neighbour's new edge.
  6. **Dashed means only "stays":** a selection that equals today's layout shows a dashed bar and lights the dashed home outline. Releasing changes nothing.
  7. **Tab strips are tab targets:** a chip slides into the real strip at the drop index. A panel body adds the panel as its last tab. The panel's own strip and group are home.
  8. **Refused drops are not drawn:** a no-op, a slot the reflow would carry off its seam, or a drop that leaves any panel below its minimum size (§8.4).
  9. **Drop applies exactly what was drawn,** then panels slide from old to new places and a new group fades in (FLIP, off with reduced motion). Focus goes to the moved tab, and the result is announced to screen readers in one sentence.
- **How results are computed.**
  - A pure tree (`layout/dock-tree.ts`) with converters to and from Dockview's public `toJSON`/`fromJSON` format, and a pure planner (`layout/seams.ts`) ported from the prototype's `<tree-core>`.
  - Stacking uses public API (`panel.api.moveTo`). A split loads the planned tree's JSON.
  - The drawn slot is the pure layout of the planned tree, and the drop loads that same tree, so preview and apply share one function. An integration property test holds them within 2 px. The hidden Dockview twins are gone.
  - The planner and converters are the riskiest code in the layout module. They get unit tests ported from the prototype plus property tests on random trees.
- **Cancel.** Esc, window blur, pointercancel, a resize or a layout change all cancel: the ghost flies back to its tab and nothing changes. Releasing on no target changes nothing.
- **Non-drag twins.** The tab menu and the **Move panel…** command list the same planner's drops, in two steps ("Next to Preview…" → "Under Preview", "Under Preview and Inspector", "Full width at the bottom"; "Tab with Preview…" → the slot). Each previews in the overlay on focus or hover, and each is a command, so it also appears in Ctrl+K. A unit test proves the drag and the menus reach the same set of results (WCAG 2.5.7).
- **Look (Quiet).** 4 px gutters, 2 px group radius, text tabs on the panel surface with an underline. Only the focused group's active tab has the accent underline. Keyboard focus on a tab shows the inset focus ring. Live Checks and Output tabs show a badge (§8.4).
- **Tunable later.** The drag model lives in its own part of `layout/`: the planner, the tree, the overlay and the drag state machine. It can be iterated without touching panels or the rest of the shell.
- **Persistence.**
  - The current layout autosaves (debounced) to the settings file on every change.
  - On launch it is validated against our own schema before `fromJSON`: known panel ids, plus Dockview's structure. Dockview's own check is shallow, and it clears the layout on failure.
  - Anything invalid falls back to the Edit preset, with a one-line notice.
  - Named presets: **Edit** (default at large sizes), **Focus** (Preview alone, side panels hidden) and **Compact** (for 1280×800). Users can save their own.

### 8.4 Panel registry

- A panel is one module: `{ id, title, component, defaultPlacement, minSize? }`. Registering it makes it appear in the Window menu, Ctrl+K ("Show Problems"), presets and layout validation.
- **`minSize?: { width?, height? }`** (CSS px; default 60 × 60, a tab strip plus a little body). The drag planner refuses drops that would leave a panel below it, and Dockview's sashes stop at it (stamped into every loaded layout from the registry). A group's minimum is its largest tab's.
- **`tabBadge?`**: a component drawn in the panel's tab after the title, a kit badge in a fixed slot (`place="tab"`, not interactive, not announced). Its words join the tab's name. Live Checks shows its most severe count, and Output its unseen errors. Extensions get both fields through `kineticApi.registerPanel` (API 0.3.0).
- Panels in milestone 2: **Preview**, **Problems**, plus a **placeholder** panel type. Placeholders reserve the Timeline and Inspector spots in the Edit preset with a short "arrives in milestone 3" empty state, so the default layout already looks like the finished app.

### 8.5 Commands

- A command is `{ id, title, category, shortcut?, when?, run }`.
- The registry feeds everything:
  - keyboard handling (one global dispatcher, respects text inputs)
  - the menu bar
  - tab and context menus
  - Ctrl+K
  - the shortcut list
  - tooltips ("Play (Space)")
- In milestone 7 the MCP server can expose the same commands.
- A shortcut appears in exactly one place: the command's definition.
- Default shortcuts are as in §5, plus:
  - Ctrl+O open
  - Ctrl+, settings
  - Ctrl+B toggle side panels (Focus)
  - Shift+L loop
  - **Ctrl+Z, Ctrl+Shift+Z, S and Delete are reserved for milestone 3**

### 8.6 Shared look

- **Design tokens** as CSS custom properties: colour, spacing scale, type scale, radius, focus ring, motion durations. There is one dark theme, calm with a video-editor feel (parent spec §7.6).
- **A small kit:** Button, IconButton, Menu or ContextMenu, Tabs (via layout), Tooltip, Dialog, TextField, NumberField, Select, Toggle, Toast, EmptyState, StatusBar item. Panels use only the kit and tokens, never their own one-off styles.
- **Interface size** is Electron zoom (`webContents.setZoomFactor`) from the settings, so everything scales together. The look is reviewed with the owner at the check-ins (owner is UI-picky).
- **Menu bar.** The menu bar is drawn in the app (File, View, Window, Help) rather than as the native Linux menu, so it matches the look and comes from the command registry. The OS title bar is kept and shows "<project> · Kinetic" plus a problem marker.

### 8.7 Projects, watching and hot reload

- **Open.** Open a project by:
  - Ctrl+O, a native folder picker
  - the start screen (Recent, Open example → `examples/hello-short`)
  - the recent list
  - dropping a folder on the window. A native file drag shows a distinct full-window "Open project" overlay **only** if the drag holds exactly one folder. This is a separate interaction from panel docking.
- **Read.** Main reads the folder with the existing `loadProjectFolder` and `bundleComponents` and sends a `LoadPayload` to the UI over the bridge. The worker loads it, and validation problems come back.
- **Watch.**
  - Main watches `project.json`, `components/` and the files of listed assets.
  - Events are **debounced** (about 150 ms), and a burst of saves becomes one reload.
  - The reload keeps the current frame (clamped to the new duration), the playing state and the zoom.
  - A toast says what changed ("project.json reloaded", "2 components rebuilt").
- **Broken change.** If the change makes the project unrenderable (parse, schema or build error), Problems update, the title and status bar show it, and the **last good project keeps playing**. A component that throws only puts placeholders on its clips (existing behaviour).
- **Read-only.** Milestone 2 never writes to the project folder (§3).

### 8.8 Problems and status bar

- Problems lists validation, build and render errors (with clip errors) from the store. Each shows severity, message and location.
- **Click** opens the file at its line using the **editor command** from Settings (for example `kate --line {line} {file}`, with presets for Kate and VS Code). If none is set, the system default app opens the file without a line.
- The status bar shows the frame, time, playback speed, a dropping-frames marker and the problem count. Clicking the count opens Problems.

### 8.9 Crash surfaces

- **Detecting a crash.**
  - When the window app launches, main writes a "running" marker in the diagnostics folder and removes it on clean quit. If it's still present at the next window launch, the app shows **"Kinetic closed unexpectedly last time"**.
  - The same happens when a crash report from the **window app's own main process or UI window** is newer than the last clean quit.
  - CLI runs never write the marker, and their reports never trigger the dialog.
  - Errors in component code (in the preview worker or the render host) are Problems and clip errors, **not** "closed unexpectedly". (builder's call) The dialog says what happened in plain words and offers: **View report**, **Open diagnostics folder**, **Reopen project** and **Dismiss**.
- **Report viewer.** A read-only dialog or panel lists the reports (`listReports`) and shows one in plain sections, with a "Copy as text" button for pasting to Claude. UI-process crashes reach diagnostics through the existing IPC channel. No new writer is added.

### 8.10 Settings and persistence (per user)

- Settings live in the main process in `<userData>/settings.json`, validated with zod on load, with a fallback to defaults. They hold:
  - window bounds and state
  - recent projects (10)
  - last project
  - interface size
  - editor command
  - current layout and user presets
  - "don't suggest Compact again"
- Settings are written atomically (temp file, then rename), the same as project files later.

### 8.11 Testing

- **Unit (vitest):**
  - layout targeting and invalid-target rules on pure geometry
  - command registry and dispatcher
  - settings and layout validation and fallback
  - watcher debounce
  - store actions
- **End to end:**
  - **Harness:** extend the existing Electron integration harness, which drives the app over IPC and sends real input with `webContents.sendInputEvent`. It already works on this machine. That is the builder's call instead of adding Playwright; the parent spec's intent (real-app tests) is unchanged.
  - **Frame trap:** the spike found that automation windows here may produce **no animation frames**, which silently breaks pointer input. Tests run with `webPreferences.offscreen: true` behind a test-only switch, plus a guard test that fails loudly if frames stop.
  - **Drag rules:**
    - every drop type lands where shown
    - release outside, Esc and blur snap back with no change
    - content text selection, scoped drags and native file drags show no docking zone
    - invalid targets show nothing
    - the menu "Move to" equals the drag result
  - **Shell:**
    - save, relaunch and restore
    - corrupt layout or settings fall back
    - open a project, then an external edit updates the preview on the same frame
    - a broken edit leaves the last good frame and shows the Problems entry
    - crash marker, then the dialog
    - Ctrl+K runs a command
    - all of these run at **1280×800 and 2259×1271**
- **Determinism:** the preview worker frame is pixel-identical to `render-frame` for the fixture project.

### 8.12 Decisions to record

- `docs/decisions/`: approach C plus the drag model (overlay, home spot, regions with a contextual compass, measured previews, slide on drop).
- Commands as a new extension point (add it to the CLAUDE.md table with a "how to add one").
- Preview rendering in a UI-window worker (§8.1).
- The existing harness instead of Playwright.

## 9. Ideas inbox (handling late ideas)

- The owner's late ideas go to **GitHub Issues** on the private repo with the label **`idea`**, one line each. The owner can add them from the GitHub phone app, or by telling Claude, who files them.
- At each check-in they are sorted into "fits now", "next milestone" or "needs a design talk".
- Nothing from the inbox is built without that sort.

## 10. Owner check-ins

1. **Docking spike: done (2026-11-30).** Four rounds with the owner led to the drag model in §8.3. The owner said it "feels solid".
2. **Bare shell.** The real window, layout, presets, menus, Ctrl+K and the look, with Preview playing the example. The owner reviews the feel and visual polish before Problems, watching and crash surfaces are finished.
3. **Milestone 2 complete.** All of §5, then the PR, then release after approval.

## 11. Left to the builder

- File layout inside `apps/desktop` (for example `src/ui/`, `src/ui/panels/`, `src/ui/layout/`, `src/ui/commands/`).
- The React version and the UI bundling setup (esbuild is already in use).
- Exact token values (reviewed at check-in 2).
- The bridge's exact function names.
- The watcher implementation (no native modules).
- Toast and overlay timings.
- The icon set (inline SVG; no remote fonts or icons, because of CSP).
- How the shadow layout is cached.
- The preset proportions.

Every choice must respect §4, §6 and the contracts above.
