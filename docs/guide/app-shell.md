# The app shell

How the Kinetic window is put together: panels, commands, layout, the store, the preview, settings and the crash dialog. Code lives in `apps/desktop/src/ui/` (the page) and `apps/desktop/src/main/` (the Electron side).

## Launching
- `npm run desktop:dev` builds the desktop app and opens the window.
- `npm run desktop:install-launcher` adds a **Kinetic (dev)** entry to the app menu. It runs `apps/desktop/bin/launch-dev.mjs` under Electron's own Node, so it needs no nvm. It rebuilds when the build is stale, starts the app and writes a log at `~/.local/state/kinetic/launcher.log`. If the build or startup fails it shows a dialog (kdialog, zenity or notify-send) that names the log.
- `kinetic` with no arguments opens the window; with a folder it opens that project. Opening a second time hands the folder to the running window.

## Pieces at a glance
| Piece | Where | One line |
|---|---|---|
| Window | `apps/desktop/src/main/window-app.ts`, `apps/desktop/src/main/ui-window.ts` | secure window, remembers size and position |
| Panels | `apps/desktop/src/ui/panels/registry.ts` | each dockable panel is one registered `{ id, title, component, defaultPlacement }` |
| Commands | `apps/desktop/src/ui/commands/registry.ts` | every action is a named command |
| Layout | `apps/desktop/src/ui/layout/` | the only code that talks to the docking library |
| Store | `apps/desktop/src/ui/store.ts` | the one state panels read |
| Look | `apps/desktop/src/ui/look/` | tokens and the small component kit; see [look](look.md) |

## Panels
A panel is a React component that reads and writes only the store. Registering it adds it to the Window menu, Ctrl+K ("Show <panel>"), the presets and layout validation. Built-ins are in `apps/desktop/src/ui/panels/builtins.tsx`: Preview, Live Checks, Output, and placeholders for Inspector and Timeline.
- **Panels that scroll need no code to keep their place.** The dock takes a hidden tab's content off the page, which loses scroll positions; the panel host (`apps/desktop/src/ui/layout/keep-scroll.ts`) keeps every scroller's position and puts it back when the tab returns. A console-like scroller that should keep following new lines marks itself `data-keep-scroll="end"`. A panel that needs to know whether its tab is shown uses `usePanelVisible()` or `usePanelVisibility()` from `apps/desktop/src/ui/panels/visibility.ts` (the dock's own visibility events, never a size guess). `apps/desktop/test/integration/app-panel-scroll.test.ts` checks every registered panel, so a new one is covered without its own test; a panel it cannot cover sets `scrollCheckOptOut` (the reason) in the registry.

## Commands
Every action (menu item, shortcut, palette entry, drag twin) is a command with an id, title, category and optional `shortcut`, `when`, `repeat`. Shortcuts are written only in the command definition, never in components. A few keys are reserved for editing (S, Delete) and cannot be bound. Ctrl+K opens the palette; the Help menu lists every shortcut.

**Undo and Redo.** The Edit menu holds Undo (`app.undo`, Ctrl+Z) and Redo (`app.redo`, Ctrl+Shift+Z) of project changes, defined in `apps/desktop/src/ui/commands/defaults.ts`. Each is available only when there is something to undo or redo; the Edit title stays in the menu bar while a project is open (its items greyed when there is nothing), so the menus after it never move. In a text field the field's own undo runs instead, because the key handler leaves typing keys to the field. The history itself is `apps/desktop/src/ui/history.ts` ([settings](settings.md#project-prefs-undo-and-redo)).

**Keyboard.** Space goes to a keyboard-focused control that uses Space; otherwise it plays or pauses. Enter works the same way. After a mouse click on a button, toggle, checkbox or select, Space plays. A slider (the scrub bar) and a scroll region (the Output log) keep Space for play even with keyboard focus; their arrows and paging keys still work. Text fields always take the keys they type, and inside an open dialog only Ctrl shortcuts and Esc run. A focused select keeps its type-ahead letters, and date and time fields keep their keys. Focus the app gives back when an editor, dialog or menu closes keeps how that control was reached: a button clicked to open a dialog still lets Space play after Esc closes the dialog. How focus arrived comes from one tracker, `apps/desktop/src/ui/look/kit/focus-modality.ts` (`restoreFocus` gives focus back), read by `installKeyHandler` and by `Menu`.

## Layout module and the drag model
`apps/desktop/src/ui/layout/index.ts` is the public API; everything Dockview-specific stays inside. Pure logic (tree, regions, validation, presets) is separate from the adapter and unit tested.
- **Dragging a panel:** no hidden pixel zones. While you drag, an overlay shows a compass on the panel under the pointer plus edge regions; the drop target is outlined and previewed with the real resulting size. Release outside any target and the panel slides back to its home spot.
- **Non-drag twins:** every drag result is also reachable from the tab menu and the command **Move panel...** (pick a panel, then pick what to do). Both use the same choices as the compass.
- **Persistence:** the layout is saved as plain JSON (`layout.serialize()` drops the `undefined` fields Dockview keeps) in state.json (`window.kinetic.state`), validated on load, and falls back to a preset with a notice if it is broken. Presets live in `apps/desktop/src/ui/layout/presets.ts`.
- Why: [decision 0004](../decisions/0004-docking-drag-model.md).

## The store seam
Project data enters the page only through `applyPayload` in `apps/desktop/src/ui/store.ts`. The main process (`apps/desktop/src/main/project-session.ts`) opens the folder, watches it, builds a payload (project JSON, component code, problems) and sends it; the page calls `applyPayload`. Panels never read files. A broken edit keeps the last good project and shows what is wrong in Live Checks (the UI calls the project's problems "checks"). Main finds JSON syntax, bundling and missing-file problems; the preview worker finds the rest (schema, unknown components, invalid props, fonts or images that don't decode) and the page keeps them as `workerProblems`, replaced on every payload. Live Checks, the status bar count and the window title show both lists together (`allProblems`).

## Preview path
The Preview panel runs the same export worker as the CLI inside the UI window (`apps/desktop/src/ui/preview/worker-client.ts`), so a preview frame is pixel-identical to an exported one. A watchdog restarts a stalled worker. Playback state and the clock are in `apps/desktop/src/ui/panels/preview/`. Why: [decision 0006](../decisions/0006-preview-in-ui-worker-and-app-test-harness.md).

**The transport** (`apps/desktop/src/ui/panels/preview/Transport.tsx`) is the scrub bar and one row: the timecode and frame number, the play controls, and loop, safe area, zoom and full screen. Its buttons run the same commands as the keys. The frame number is a kit `InlineNumber`: at rest it looks like plain text, in a box held for the last frame's number, so the "/ N" after it never moves as the frame grows from 99 to 100. Its tip reads "Double-click to edit (G)". Double-click, G (`playback.goTo`, which calls `requestFrameEdit` in `apps/desktop/src/ui/panels/preview/frame-edit.ts`) or Enter/Space with keyboard focus open an editor in place. Opening pauses playback, Enter goes to the frame, and Esc or a click away leaves it. The editor takes frames (`120`), the timecode as shown (`1:23.10`, m:ss.ff) or seconds (`2s`), clamped to the project (`parseFrameInput`, `apps/desktop/src/ui/panels/preview/frame-input.ts`). In a Preview under 460 px wide the frame number is hidden; G opens the editor over the timecode. With no Preview on screen, G does nothing.

## Extension API
Features that should work like outside extensions use `kineticApi`, the one file `apps/desktop/src/ui/extension-api/index.ts` (version 0.2.0; while 0.x any minor may break; a change to its surface needs a higher version; the contract suite enforces it against the last release tag, and `npm run api:snapshot` updates the committed snapshot). The host is `apps/desktop/src/ui/extension-api/host.ts`. An extension is an `ExtensionModule` (`id`, `title`, `activate(api)`) listed in `apps/desktop/src/ui/extensions/index.ts`, and it may import only that API file, its own folder, the kit, the icons and React. Ids it registers must start with `<owner>.`.
- Members: `registerPanel`, `registerCommand`, `runCommand`, `app.sandboxDisabled`, `project.get` and `project.subscribe`, `checks.counts` and `checks.subscribe`, `toast`, `copyText`, `registerCheckSource`, `registerStatusItem`.
- The model to copy is `apps/desktop/src/ui/extensions/check-count/`.
- `app.sandboxDisabled` is true when the app started with `--no-sandbox` (the AppImage's AppRun adds it where the OS blocks Chromium's sandbox). `apps/desktop/src/ui/extensions/sandbox-status/` then shows a warning badge (`ShieldAlertIcon`, a shield with an exclamation mark, icon only) first on the status bar's right side (the side grows leftward, so nothing beside it moves); its words are the tooltip and label, and clicking runs `help.sandboxGuide`, which opens the packaging guide's Ubuntu-based section through the fixed-URL `help:openSandboxGuide` call.
- Every member has a contract test in `apps/desktop/test/contract/`; the surface test fails if one is missing.
- Naming: the UI says "Live Checks"; the code and API say "checks"; `packages/project` and the CLI still say "problem".
- Why, and what comes next (`applyOperations`, `api.log`): [decision 0007](../decisions/0007-extension-api.md).

## Check sources
Live Checks shows what its check sources return. Its summary line is the same badges as the status bar (an error badge and a warning badge in fixed slots, `99+` past 99); the words ("2 errors, 1 warning") are in the tooltip and in visually hidden text, not on screen. The summary does not announce (`announce={false}`): the polite live region is the status bar count's, so each change is spoken once. The project's own problems are one source, registered through the same `registerCheckSource` an extension uses. A source has `id`, `get()` and `subscribe(onChange)`; each check has a severity, message and optional `code`, `where`, `group` and `open`.

## Status items
The status bar is filled from `registerStatusItem({ id, side, order, component })`. Lower `order` comes first on its side. The error and warning count is the first one, built as an extension. Counts are badges (`apps/desktop/src/ui/look/kit/Badge.tsx`): an icon and a number in a fixed slot, with the words in the tooltip, the accessible label and a polite live region. Each registered item sits in its own slot; an item that throws keeps its slot, empty and as wide as it last was (`data-status-error`), so nothing beside it moves, and the rest of the window keeps working.

## Output panel
Output shows the user's own code and project errors and events, such as a command that failed. App issues go to the diagnostics log and show one quiet "internal error" toast instead. The log is per run (one app launch) and saved as JSON lines for agents; where is in [diagnostics](diagnostics.md). A badge in the status bar counts new errors until you look; clicking it opens Output with the keyboard in the log. A project that fails to open while the start screen is up also shows its error on the start screen, where you acted. Every way of opening (the start screen, Ctrl+O, the command line, a second launch, the last project) takes the same route. If a panel crashes, it shows "<Panel> stopped working" with a Try again button; if Try again fails too, it says "still isn't working".

## Settings
Options the user sets are declared in the settings registry: [settings.md](settings.md).

`apps/desktop/src/main/settings.ts` loads the settings files and the state file (window bounds, recent projects, the layout, dismissed hints) from the user data folder; the files and the v1 migration are in [settings.md](settings.md). Loading settings never stops the app. A corrupt file is set aside as `<file>.bad` and defaults are used, with a notice. A file that can't be read at all (no permission, a folder in its place) gives defaults for that session only, with a notice, and the file is left untouched. A recent-projects list longer than 10 is cut to 10; it doesn't reset the other settings. If saving fails later, a notice says so once. Main sends each notice as a strings key (`apps/desktop/src/shared/notices.ts`); the page shows it as a toast in its own language. The page reaches the files through two bridge namespaces, `settings` and `state` ([settings.md](settings.md#the-bridge)). The Settings dialog is `apps/desktop/src/ui/shell/SettingsDialog.tsx`. "Open in editor" only opens allow-listed text files, with a detected or chosen editor, never through the shell.

## Crash dialog
`apps/desktop/src/main/crash-marker.ts` records a clean quit. After an unclean exit, an `app`/`ui` report written after the last clean quit, or a window crash not yet dismissed, the next launch shows the crash dialog (`apps/desktop/src/ui/shell/CrashDialog.tsx`) with a viewer for the report. If the window's page process dies while the app runs, the app reloads the page (the open project comes back) and shows a toast saying so (`app.notice.restarted`); the next launch still shows the dialog, even after a normal quit, until the user dismisses it. An error in the page that didn't kill it shows no dialog after a normal quit. Reports are described in [diagnostics](diagnostics.md).

## Tests
**Launched means mounted.** The page renders only after its stored settings load (`loadSettings` in `apps/desktop/src/ui/main.tsx`), so the page has finished loading before the shell can take input. The test driver (`apps/desktop/test/integration/app-driver.ts`) therefore says ready, and ends a `reload()`, only after the shell's mount signal (`project:listening`, the same one the release smoke check waits for), so a test's first key press is never lost.

**Typecheck is never incremental.** `npm run typecheck` (and so `check:fast` and the pre-commit hook) runs `tsc -b --force`. An incremental `tsc -b` misses every error a change to a file with `declare global` causes, such as `apps/desktop/src/shared/bridge.ts` (the `window.kinetic` type): it passed with UI files still calling a removed bridge call, and it can also keep reporting errors that are gone. A forced build costs about a second.

`apps/desktop/test/integration/app-harness.ts` launches the real app. Offscreen windows accept automated input; hidden windows render text like the export, so pixel checks use hidden mode. The `window.__kinetic*` handles exist only when test hooks are on: the test driver turns them on, or set `KINETIC_TEST_HOOKS=1`.

**Wait for the effect, never for time.** A test that sends input and then sleeps, or waits on a condition that was already true, passes or fails with the machine's load (issue #26). The harness gives three waits:
- `app.settle()` is the input barrier. `app.input()` is fire-and-forget; `settle()` resolves once every input sent before it has been handled by the page and a frame has been drawn since. It sends a marker key through the same input queue, which the page's test hook swallows, so the app never sees it. `app.drag()` settles before it returns. In `mode: "hidden"` a settle takes about 2 s (the hidden window draws about one frame a second), so settle rarely there.
- `app.waitFor(js, { label })` polls until `js` is true and names the effect in its error. With `mustStartFalse: true` it fails if `js` is already true.
- `app.expectChange(js)` is the safe form for "this input changes that": call it *before* the input (`const done = app.expectChange(js); app.input(...); await done;`). Its first check sees the state before the input, so it cannot pass on an earlier effect.

The bound for all of them is `INPUT_WAIT_MS` (10 s). A bound only decides how long a real failure takes to report: never raise it, retry, or loosen a threshold to make a test pass. Flaky means a bug, in the app or in the test. Before a screenshot, wait for `ANIMATIONS_DONE`.

**No sleeps.** `scripts/test/no-test-sleeps.test.ts` (part of `npm test`) scans every file under `apps/desktop/test/integration/`, in-page code inside `ui()` strings included. Every `setTimeout`, `setInterval`, `scheduler.wait` and use of the `node:timers` modules is a sleep, and so is every call of a helper that contains one, across files. The only exemption is a timer whose callback clearly does work: a top-level statement throws or rejects, or the body has no top-level call of a plain name. A member call (`ac.abort()`, `child.kill()`), an assignment and a top-level branch count as work. A plain call as its own top-level statement or in a top-level expression (`r()`, `ok && r()`, `x = r()`) is a sleep, whatever else the body does, so a deadline that calls a plain name (`() => abort()`) needs a member call (`ac.abort()`) or an opt-out. A reject whose rejection is swallowed (an empty `catch`, `.catch(noop)`, `.then(null, () => {})`) is a sleep too. The rules are in `scripts/test/sleep-scan.ts`.

**Opt-outs.** `apps/desktop/test/integration/sleep-opt-outs.ts` lists the sleeps still allowed, by file, by the code on the line, each with a reason. A polling loop marked `// wait-loop` must exit on polled state and is listed too (`WAIT_LOOPS`). The guard fails on an unlisted sleep or poll, on a listed line the file no longer has, and on an empty reason, so both lists only shrink. Editing a listed line means editing its entry: that is a reason to look at the sleep again.

**Stress mode.** `npm run test:integration:stress -- [files...] [--load N] [--runs R] [--min-mem-gb G]` runs the integration tests (through `scripts/test-integration.mjs`, so on the private display) R times (default 3) while N busy loops (default one per core) keep the CPU full, and reports each run. Run it on the files you touched before you call a test fixed: a race that shows once in 50 runs on an idle machine often shows every few runs here. For example: `npm run test:integration:stress -- apps/desktop/test/integration/app-drag.test.ts --runs 5`.
- The busy loops are worker threads inside the runner, so they end with it, even if it is killed. On exit, Ctrl-C, SIGTERM, SIGHUP or a crash the runner stops the current run. It sends SIGTERM to the run's process group, and `scripts/test-integration.mjs` ends its own tests (vitest and Electron run in a further group of theirs). If the run has not stopped after 5 s, or the runner crashes, it SIGKILLs both groups, finding the test group through the run's state file. On Windows nothing stops a run gently: every stop, Ctrl-C included, ends the wrapper's whole process tree with `taskkill /T /F`. A runner killed with SIGKILL cannot stop the current run: that run finishes on its own (without the load).
- It refuses to start, and stops before the next run, when less memory is available than `--min-mem-gb` (default 2.5 GB). Each run starts several Electron windows; with less memory the out-of-memory killer ends processes, the failures say nothing about races, and other work on the machine can be killed too. `--min-mem-gb 0` turns the check off. It exits 0 when every run passed, 1 when one failed (even if low memory then stopped the rest), 2 on a bad option or low memory.
- Local only: CI does not run it.

## How to add a panel
1. Create a component file in `apps/desktop/src/ui/panels/` (it reads/writes only the store).
2. In `apps/desktop/src/ui/panels/builtins.tsx` call `registerPanel({ id, title, component, defaultPlacement })`.
3. Add a test that the id is in the registry. The Window menu, Ctrl+K and layout validation pick it up on their own.

## How to add a command
1. Call `registerCommand({ id, title, category, shortcut?, when?, run })`; built-ins are in `apps/desktop/src/ui/commands/defaults.ts`.
2. Put the shortcut only here, and avoid the reserved keys.
3. Add a test that it runs and that its shortcut does not clash (registering a clash throws).
