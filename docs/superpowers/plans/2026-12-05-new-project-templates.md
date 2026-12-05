# New Project with Templates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** File → New Project… (Ctrl+N) and a start-screen button make a new project from a template (Blank or Example) at a chosen size, in a dialog whose template picker holds any number of templates.

**Architecture:** A Templates registry (ADR 0013) of descriptions in shared code (`apps/desktop/src/shared/templates/`), listed by the UI and made into files by main (`apps/desktop/src/main/templates/`) through the `FileIo` seam. The dialog is a command overlay (`"newProject"`) built from kit parts plus one new kit control, `CardPicker` (a radio group of cards in a fixed-height scrolling grid). Create asks main over the bridge, which builds the folder in a hidden sibling, renames it into place and opens it as any project open does.

**Tech Stack:** Electron, React, TypeScript, zod, Vitest (unit, contract, real-window integration).

**Spec:** `docs/superpowers/specs/2026-12-04-new-project-templates-design.md` (its "Scalability" and "Builder decisions" sections are binding). ADR: `docs/decisions/0013-templates-registry.md`. Approved look: `.superpowers/look-templates/index.html`; scaling look: `.superpowers/look-templates/scaling.html`.

## Global Constraints

- Templates registry is the one list: the dialog, the command and main never name a template; adding a built-in is one entry (plus, for a resource template, its folder and `extraResources` line).
- Built-in ids are bare (`blank`, `example`); any other is `<owner>.<name>`. Titles are strings keys. Every new project is 30 fps, format v2 (`CURRENT_SCHEMA_VERSION`).
- Size presets, in this order: 1920 × 1080, 1080 × 1920, 1080 × 1080, 3840 × 2160, 1280 × 720, then Custom. Option words from `describeSize`. Custom: whole numbers 16–7680, odd rounded up to even on commit.
- Defaults: Blank 1920 × 1080 named "Untitled"; Example 1080 × 1920 named "Example"; a taken name gets the next free "<name> 2", "<name> 3"…; the parent folder is the last one used (`lastNewProjectParent` in `state.json`), first time Documents/Kinetic.
- Names follow the Windows rules on every OS (one check, `apps/desktop/src/shared/templates/name.ts`).
- Never overwrite: a target that exists and is not empty is refused before any write; files are made in `.<name>.creating-<random>` beside it and renamed into place; a failure removes that folder.
- All file work in main goes through `FileIo` (`apps/desktop/src/main/atomic-file.ts`), so `KINETIC_SLOW_IO` covers it.
- Do not touch `packages/project/src/operations/`, `apps/desktop/src/ui/history.ts` or `apps/desktop/src/main/project-write.ts` (the M3 operations stream owns them). Creating a project is not an edit: no operation, no history entry.
- Picker: three equal columns (one `CARD_COLUMNS` constant in `card-grid-math.ts` is the only source; CSS reads it through a custom property the component sets); card size fixed; grid viewport height = rows needed, at most 2.5 rows, set when the dialog opens and constant while it is open; `scrollbar-gutter: stable`; header row always one control tall (label left; search and the reserved `MoreButton` spot right). Search shows when the registry holds more than 6 templates. Filtering never changes the choice.
- No content shifts; no AI-template styling (no stripes, glows, gradients, pills, tracked caps); design tokens only (look guards); names as fixed-width labels with ellipsis and the full words in tooltip and accessible name; the close X has no tooltip; errors through the field's reserved error line or the existing open-error path, never a new notice style.
- Strings only in `apps/desktop/src/shared/strings/en/` (a new area file `new-project.ts`, plus `menus.ts` for the command title and `start-crash.ts` for the start button), each with slot and translator note; copy lint must pass. Main's `CreateResult.message` is the raw error text for Output only; every word the dialog shows comes from a string key chosen by `reason`.
- Load the design skills (interaction-design, frontend-design, accessibility-audit, ux-writing) for Tasks 5–7.
- RAM: three streams share the machine. Take the heavy lock for integration runs (`docs/guide/parallel-work.md`); `npm run test:integration -- <files>` only for the files a task touches; full `npm run check` after Task 4, after Task 6 (CLAUDE.md's every-3-tasks rule) and after Task 9.

### Overlap with other streams
- **feat/palette-asks** adds `needsProject` / `requires` to commands and a guard table listing every built-in command. `file.new` runs with no project open (`needsProject: false`, no `requires`). Whichever branch merges second adds `file.new`'s row to that table and resolves the shared files: `apps/desktop/src/ui/commands/project.ts`, `apps/desktop/src/ui/commands/registry.ts`, `apps/desktop/src/shared/strings/en/menus.ts`, `apps/desktop/src/ui/commands/overlays.ts`.
- **feat/m3-operations** owns the three paths above; this plan reads `@kinetic/project` exports (`migrateText`, `setMemberAt` through a new export if needed, `serializeProject`, `describeSize`) but changes nothing under `packages/project/src/operations/`. If `setMemberAt` is not exported, export it from `packages/project/src/index.ts` (a one-line change outside the operations folder).

## Review Focus

1. A name that is legal on Linux but not on Windows (`a:b`, `con`, `name.`): refused on Linux too, in the name field's error line, before Create (Task 1 tests, Task 6 test).
2. The parent folder doesn't exist, is a file, or is read-only: Documents/Kinetic is made when missing; a file or read-only parent fails with the open-error words in the dialog's error line, and nothing is left behind (Task 2 tests).
3. Two Creates in a row (double click, Enter held): one project is made; the second press is ignored while the first runs (dialog `busy`) (Task 6 test).
4. The packaged app's Example folder is missing or holds a symlink: Create fails with a plain error, no half project, the dialog stays open (Task 2 tests).
5. The registry changes while the dialog is open (a later source adds a template): the grid's height stays as it was at open; the new card scrolls in (Task 5 test).

Each line's test is in the named task.

---

### Task 1: The registry, sizes and name check (shared)

**Risk:** Medium. A new extension point that later sources build on; its shape is hard to change once extensions use it.

**Files:**
- Create: `apps/desktop/src/shared/templates/registry.ts`, `apps/desktop/src/shared/templates/builtins.ts`, `apps/desktop/src/shared/templates/sizes.ts`, `apps/desktop/src/shared/templates/name.ts`, `apps/desktop/src/shared/templates/index.ts`
- Create: `apps/desktop/src/shared/strings/en/new-project.ts`; modify `apps/desktop/src/shared/strings/en/index.ts` (add the area)
- Test: `apps/desktop/test/unit/templates-registry.test.ts`, `apps/desktop/test/unit/project-name.test.ts`

**Interfaces:**
- Produces:
  - `type TemplateSource = { kind: "generated" } | { kind: "resource"; path: string }` (path relative to the resource root, `/`-separated)
  - `interface TemplateDef { id: string; title: StringKey; defaultName: StringKey; defaultSize: { width: number; height: number }; source: TemplateSource; thumbnail?: string }`
  - `registerTemplate(def: TemplateDef): () => void` (public path; throws on a duplicate id, a bare id (only built-ins are bare), an id of the form `.x` or otherwise not `<owner>.<name>`, a size outside 16–7680 or odd)
  - `listTemplates(): readonly TemplateDef[]` (registration order; a new array only when the list changes, so `useSyncExternalStore` is stable)
  - `subscribeTemplates(cb: () => void): () => void`
  - `getTemplate(id: string): TemplateDef | undefined`
  - `registerBuiltInTemplates(): void` (registers through a module-private internal path that accepts bare ids, so no outside caller can register one; calling it twice is a no-op; Blank: generated, 1920×1080, `newProject.template.blank`, default name `newProject.name.untitled`; Example: resource `templates/example`, 1080×1920, `newProject.template.example`, default name `newProject.name.example`)
  - `SIZE_PRESETS: readonly { width: number; height: number }[]` in the Global Constraints order; `SIZE_MIN = 16`, `SIZE_MAX = 7680`; `evenSize(n: number): number` (clamp, round up to even)
  - `projectNameProblem(name: string): "empty" | "badChars" | "trailing" | "reserved" | "tooLong" | null`
  - `freeName(base: string, taken: ReadonlySet<string>): string` ("Untitled", "Untitled 2"…; compares case-insensitively, as Windows does)
  - `const SEARCH_AFTER = 6` (search shows when `listTemplates().length > SEARCH_AFTER`)

- [ ] **Step 1: Failing tests** in `templates-registry.test.ts`: built-in ids unique and `blank`, `example` in that order; every default size within bounds and even; a second `registerTemplate` with the same id throws; `foo` (bare, not built-in) and `.x` throw when passed to the public `registerTemplate`, even with `blank`'s or `example`'s shape, while `registerBuiltInTemplates()` registers `blank` and `example` and a second call changes nothing; `acme.cards` passes; the dispose removes it and `subscribeTemplates` fires on add and remove; `listTemplates()` returns the same array between changes; `SIZE_PRESETS` equals the five sizes in order; `evenSize(1081) === 1082`, `evenSize(3) === 16`, `evenSize(99999) === 7680`; every title and default-name key exists in the English strings.
- [ ] **Step 2: Failing tests** in `project-name.test.ts`: `""` and `"   "` → `empty`; `a:b`, `a/b`, `a\\b`, `a?b`, `a\u0001b` → `badChars`; `name.` and `name ` → `trailing`; `con`, `CON`, `nul.txt`, `COM1`, `lpt9` → `reserved`; 101 characters → `tooLong`; `My video`, `Kinetic ünïcode` → null; `freeName("Untitled", new Set(["untitled", "Untitled 2"])) === "Untitled 3"`.
- [ ] **Step 3: Run** `npx vitest run apps/desktop/test/unit/templates-registry.test.ts apps/desktop/test/unit/project-name.test.ts` → fail (modules missing).
- [ ] **Step 4: Implement** the files (no Node, no electron; the registry module mirrors the settings registry's add/remove/subscribe shape). Strings: `newProject.title` ("New Project", title), `newProject.startFrom` ("Start from", label), `newProject.template.blank` ("Blank"), `newProject.template.example` ("Example"), `newProject.name.untitled` ("Untitled"), `newProject.name.example` ("Example"), `newProject.size` ("Size"), `newProject.size.custom` ("Custom"), `newProject.width`, `newProject.height`, `newProject.fps` ("{fps} fps"), `newProject.name` ("Name"), `newProject.folder` ("Folder"), `newProject.chooseFolder` ("Choose folder"), `newProject.search` (placeholder "Search templates"), `newProject.noMatch` ("No templates match"), `newProject.create` ("Create"), and the error words for each `projectNameProblem` value plus `newProject.error.taken` ("A folder with this name already exists"), and one error string per `CreateResult` failure reason the dialog shows: `newProject.error.io` (the open-error words: the folder could not be made), `newProject.error.badName`, `newProject.error.badSize`, `newProject.error.noTemplate`. Each has slot and translator note. Test-only keys for generated test templates are added in Task 8, not here. Run the copy lint through the tests.
- [ ] **Step 5: Run** the same command → pass; `npm run check:fast` green.
- [ ] **Step 6: Commit** `feat(templates): the templates registry, size presets and the project name check`.

### Task 2: Making a project in main

**Risk:** High. Writes new folders on the user's disk on Windows and Linux; a mistake overwrites or half-writes a project.

**Files:**
- Modify: `apps/desktop/src/main/atomic-file.ts` (add `rmdir(path: string): Promise<void>` to `FileIo`, empty folders only, and to `REAL_IO`)
- Create: `apps/desktop/src/main/templates/resource-dir.ts`, `apps/desktop/src/main/templates/make-generated.ts`, `apps/desktop/src/main/templates/make-resource.ts`, `apps/desktop/src/main/templates/create-project.ts` (also exports `takenNames`)
- Test: `apps/desktop/test/unit/create-project.test.ts`, extend `apps/desktop/test/unit/atomic-file.test.ts` (rmdir)

**Interfaces:**
- Consumes: Task 1's `getTemplate`, `projectNameProblem`, `evenSize`, `SIZE_MIN/MAX`.
- Produces:
  - `resourceRoot(e: { isPackaged: boolean; resourcesPath: string; repoRoot: string }): string` (packaged: `resourcesPath`, where a template's `path` is `templates/example`; dev: `repoRoot` itself, and a template's `path` is mapped through one table `DEV_RESOURCE_PATHS: Record<string, string>` whose values are repo-relative and equal to the electron-builder `from`, e.g. `"templates/example": "examples/hello-short"`; dev reads `<repoRoot>/<DEV_RESOURCE_PATHS[path]>`)
  - `interface NewProjectRequest { templateId: string; width: number; height: number; name: string; parent: string }`
  - `type CreateResult = { ok: true; dir: string } | { ok: false; reason: "taken" | "badName" | "badSize" | "noTemplate" | "io"; message: string }` (`message`: the raw error text only, for Output; the dialog shows strings by `reason`)
  - `createProject(req: NewProjectRequest, o: { io: FileIo; resourceRoot: string; random?: () => string }): Promise<CreateResult>`
  - `takenNames(parent: string, io: FileIo): Promise<Set<string>>` (in `create-project.ts`; names in `parent`; empty set when it doesn't exist)

- [ ] **Step 1: Failing tests** (real temp folders under the OS temp dir, `ioOf` with failing steps):
  - Blank makes `<parent>/<name>/project.json` that `parseProjectText` + `validateProject` accept with `schemaVersion` = `CURRENT_SCHEMA_VERSION`, the requested size, 30 fps.
  - Example (resource root pointed at a fixture copy of `examples/hello-short`) makes a project that loads, at the requested size, format v2, with `components/` and `assets/` copied; a `.kinetic/` folder and `project.json.backup` in the source are not copied.
  - A target that exists with a file in it → `{ ok: false, reason: "taken" }` and the file is unchanged; an existing empty target is used.
  - Missing parent (Documents/Kinetic case) is made.
  - Parent is a file → `reason: "io"`, the file unchanged, nothing left behind.
  - Read-only parent (skipped on Windows and when running as root) → `reason: "io"`, nothing left behind.
  - Missing resource folder (the packaged Example absent) → `reason: "io"`, no target and no `.creating-` folder.
  - `project.json` is written exactly once for Example (a recording `io` counts writes of that file name), and the written text already has the requested size and format v2.
  - `writeNew` failing on the third file → `reason: "io"`, no target folder, no `.creating-` folder left.
  - A symlink in the resource folder → `reason: "io"`, nothing left.
  - Bad name, odd or out-of-range size, unknown template id → refused before any `mkdir` (assert through a recording `io`).
  - `takenNames` lists folder and file names; a missing parent gives an empty set.
- [ ] **Step 2: Run** `npx vitest run apps/desktop/test/unit/create-project.test.ts apps/desktop/test/unit/atomic-file.test.ts` → fail.
- [ ] **Step 3: Implement.** Order in `createProject`: validate request → `mkdir(parent, true)` → if target exists and `readdir` is non-empty, `taken` → build in `<parent>/.<name>.creating-<random>` (generated: `serializeProject` of a minimal v2 project with one empty visual track and `durationFrames` 150; resource: walk with `readdir`/`lstat`, `mkdir`, `readFile` + `writeNew`, refusing symlinks; when the walk reaches `project.json`, read it, run `migrateText` and `setMemberAt(["settings","width"])`/`["settings","height"]` in memory and write the result once with `writeNew`; it is never written then rewritten) → if an empty target exists, `rmdir` it → `rename` into place. On any failure, remove the temp tree (files with `rm`, folders with `rmdir`, deepest first) and return `io` with the error's message.
- [ ] **Step 4: Run** the same command → pass; `npm run check:fast` green (the disk-race and store-fs guards included).
- [ ] **Step 5: Commit** `feat(templates): make a new project folder from a template in main`.

### Task 3: Bridge, IPC and the remembered folder

**Risk:** Medium. A new IPC surface that writes to disk; it must refuse malformed calls and only answer the UI window.

**Files:**
- Modify: `apps/desktop/src/shared/bridge.ts` (`project.newDefaults`, `project.create`, `project.chooseParent`), `apps/desktop/src/ui/preload.ts`, `apps/desktop/src/main/ipc.ts`, `apps/desktop/src/main/window-app.ts` or the main startup it already uses (calls `registerBuiltInTemplates()` once at startup, before any handler runs), `apps/desktop/src/shared/state-schema.ts` (`lastNewProjectParent: z.string().optional()`), `apps/desktop/src/main/window-app.ts` (test hooks only: `KINETIC_TEST_DOCUMENTS` sets `app.setPath("documents", …)`), `apps/desktop/test/integration/main-settled.ts` (`project:chooseParent` untracked, like `project:openDialog`)
- Test: `apps/desktop/test/unit/state-schema.test.ts` (or the existing state test), `apps/desktop/test/contract/` bridge surface snapshot if it lists bridge methods

**Interfaces:**
- Consumes: Task 2's `createProject`, `takenNames`, `CreateResult`, `NewProjectRequest`.
- Produces (bridge, under `window.kinetic.project`):
  - `newDefaults(parent?: string): Promise<{ parent: string; taken: string[] }>` (parent: the given one, else `lastNewProjectParent`, else `<documents>/Kinetic`; `taken`: `takenNames` of it)
  - `create(req: NewProjectRequest): Promise<CreateResult>`; on `ok` main stores `lastNewProjectParent`, then opens the folder through the same `openProject` path as `project:open` (Recent and the payload follow), and resolves after the open answer with `{ ok: true, dir }`, or with the open's failure turned into `reason: "io"`.
  - `chooseParent(start: string): Promise<string | null>` (system folder picker, `openDirectory` + `createDirectory`)

- [ ] **Step 1: Failing tests:** after main's startup function runs, `getTemplate("blank")` and `getTemplate("example")` resolve in main (main fills its own registry; the renderer fills its own in Task 6); `newDefaults` precedence: the given `parent` wins, else `lastNewProjectParent`, else `<documents>/Kinetic` (three cases, with `taken` from the chosen one); state schema keeps `lastNewProjectParent` and an older file without it parses; `project:create` with a non-object, a missing field or a non-string name throws before any disk work (unit test of the handler's argument check, exported as `readNewProjectRequest(x: unknown): NewProjectRequest`).
- [ ] **Step 2: Run** the unit tests → fail.
- [ ] **Step 3: Implement** the handlers with `requireUi(e, …)`, the argument reader, the preload calls and the test-hooks-only documents path.
- [ ] **Step 4: Run** → pass; `npm run check:fast` green; if the API surface snapshot changed only by the bridge, update it as the contract test says.
- [ ] **Step 5: Commit** `feat(templates): new project defaults, create and folder picker over the bridge`.

### Task 4: The Example ships in the installers

**Risk:** Low. One packaging line and a test; a miss is caught by the test and the package smoke.

**Files:**
- Modify: `apps/desktop/electron-builder.config.cjs` (`extraResources: [{ from: "examples/hello-short", to: "templates/example", filter: ["**/*", "!.kinetic/**", "!project.json.backup"] }]`)
- Test: `scripts/test/package-config.test.ts`

**Interfaces:**
- Consumes: Task 1's `registerBuiltInTemplates` / `listTemplates`; Task 2's `DEV_RESOURCE_PATHS`.

- [ ] **Step 1: Failing test:** for every built-in `resource` template, the config has an `extraResources` entry whose `to` equals the template's `path` and whose `from` equals `DEV_RESOURCE_PATHS[path]` (repo-relative, e.g. `examples/hello-short`, the same string `resourceRoot` joins to the repo root in dev), and that folder holds a `project.json`.
- [ ] **Step 2: Run** `npx vitest run scripts/test/package-config.test.ts` → fail.
- [ ] **Step 3: Add** the entry (and to `scripts/package/verify.mjs`'s expected files if it checks resources).
- [ ] **Step 4: Run** → pass. Run the full `npm run check` once (Tasks 1–4 done; take the heavy lock).
- [ ] **Step 5: Commit** `build(package): ship the Example template in the installers`.

### Task 5: Kit `CardPicker`

**Risk:** High. A new kit control with 2D keyboard navigation, a scrolling region and a no-shift height rule; the owner's scaling concern rests on it.

**Files:**
- Create: `apps/desktop/src/ui/look/kit/CardPicker.tsx`, `apps/desktop/src/ui/look/kit/card-grid-math.ts`
- Modify: `apps/desktop/src/ui/look/kit.css` (`.k-cardpicker*` rules), `apps/desktop/src/ui/look/tokens.css` (`--k-cardpicker-card-h`, `--k-cardpicker-thumb-h`, `--k-cardpicker-thumb-long`, `--k-cardpicker-name-w`), `apps/desktop/src/ui/look/KitShowcase.tsx` (2 cards and 30 cards)
- Test: `apps/desktop/test/unit/card-grid-math.test.ts`, `apps/desktop/test/unit/kit-controls.test.ts` (markup), `apps/desktop/test/integration/app-kit-snapshots.test.ts` baselines (`npm run kit:snapshots -- --update`, then review the images)

**Interfaces:**
- Produces:
  - `CARD_COLUMNS = 3` in `card-grid-math.ts`: the one source of the column count. The component sets it as the CSS custom property `--k-cardpicker-cols` through its `style`; `kit.css` only reads `var(--k-cardpicker-cols)`; there is no hand-set column token and no literal `3` elsewhere (`nextIndex` and `viewportRows` get it from the component).
  - `nextIndex(key: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown" | "Home" | "End", index: number, count: number, cols: number): number` (Left/Right ±1 wrapping; Up/Down ±cols, staying put past the ends; Home 0; End count−1)
  - `viewportRows(count: number, cols: number, maxRows = 2.5): number` (`min(ceil(count / cols), maxRows)`, at least 1; the component calls it with `CARD_COLUMNS`)
  - `CardPicker<T extends string>(props: { label?: Text<"label">; labelledBy?: string; items: readonly { id: T; name: Text<"label">; shape: { width: number; height: number }; thumbnail?: string }[]; value: T; onChange(id: T): void; rowsFor: number; empty?: Text<"description"> })`. `rowsFor` is the count its height is set from (the dialog passes the registry's count at open), so filtering `items` never changes the height. Renders a `radiogroup`; exactly one card is a Tab stop (`tabindex="0"`): the chosen card, or, when `value` is not among `items` (filtered out), the first shown card (not checked, no `aria-checked`); the others are `-1`. Each card a `radio` with a fixed-width name label (ellipsis via `useIsCut`, full name as tooltip and accessible name); the chosen card uses the SegmentedControl's chosen look; the viewport has `overflow-y: auto; scrollbar-gutter: stable` and height `viewportRows(rowsFor, CARD_COLUMNS) * card height + gaps`; no items → `empty` centred in the same box.

- [ ] **Step 1: Failing tests** in `card-grid-math.test.ts`: with 30 items, 3 cols: Right from 2 → 3, Right from 29 → 0, Left from 0 → 29, Down from 1 → 4, Down from 28 → 28, Up from 4 → 1, Up from 1 → 1, Home → 0, End → 29; with 2 items, Down from 0 → 0; `viewportRows(2,3) === 1`, `viewportRows(6,3) === 2`, `viewportRows(7,3) === 2.5`, `viewportRows(30,3) === 2.5`, `viewportRows(0,3) === 1`; `CARD_COLUMNS === 3`.
- [ ] **Step 2: Failing tests** in `kit-controls.test.ts`: the markup is one `radiogroup`, one `radio` per item with `aria-checked` on the chosen one only, `tabindex="0"` only on the chosen one, each radio's accessible name is the full name; with `value` not among `items`, the first shown card has `tabindex="0"`, none has `aria-checked="true"`, and exactly one Tab stop exists; the root's style carries `--k-cardpicker-cols` equal to `CARD_COLUMNS`; with no items the empty text is shown and no radio.
- [ ] **Step 3: Run** `npx vitest run apps/desktop/test/unit/card-grid-math.test.ts apps/desktop/test/unit/kit-controls.test.ts` → fail.
- [ ] **Step 4: Implement** the math, the component (roving tabindex, choosing follows focus, `scrollIntoView({ block: "nearest" })` on focus) and the CSS from tokens only; add both showcase states.
- [ ] **Step 5: Run** the unit tests and the look guards (`npm test`) → pass; `npm run kit:snapshots -- --update`, check the new images by eye (offscreen; no window), commit the baselines.
- [ ] **Step 6: Commit** `feat(kit): CardPicker, a radio group of cards in a fixed-height scrolling grid`.

### Task 6: The New Project dialog

**Risk:** High. The visible feature: no-shift rules across search, Custom and errors; Create's busy and failure paths; focus return.

**Files:**
- Create: `apps/desktop/src/ui/new-project/NewProjectDialog.tsx`, `apps/desktop/src/ui/new-project/new-project-state.ts`, `apps/desktop/src/ui/new-project/new-project.css` (only what is specific to this dialog: the size row and the header row; no layout copied from Settings), `apps/desktop/src/ui/look/kit/DialogFoot.tsx` (the shared footer row: feedback slot at the left, always reserved, actions at the right; lifted from `.k-settings-foot` / `.k-settings-said` in `apps/desktop/src/ui/settings/settings.css`), and, if the Step 1 audit finds more shared layout (a label + field + reserved error line row, section spacing), a small kit form-row part beside `Fieldset.tsx`
- Modify: `apps/desktop/src/ui/shell/SettingsDialog.tsx` and `apps/desktop/src/ui/settings/settings.css` (Settings moves onto the lifted kit parts in this task; the lifted rules leave `settings.css`), `apps/desktop/src/ui/look/kit.css`, `apps/desktop/src/ui/look/KitShowcase.tsx` (the new parts), kit snapshot baselines (`npm run kit:snapshots -- --update`, reviewed by eye), `apps/desktop/src/ui/commands/overlays.ts` (`"newProject"` in `Overlay`), `apps/desktop/src/ui/shell/App.tsx` (mount it like `SettingsDialog`)
- Test: `apps/desktop/test/unit/new-project-state.test.ts`, `apps/desktop/test/unit/kit-controls.test.ts` (markup of the lifted parts), the existing Settings dialog unit or integration test (unchanged and green after the move)

**Interfaces:**
- Consumes: Tasks 1, 3, 5. The renderer fills its own registry: the renderer's startup (where the other built-in registries are filled) calls `registerBuiltInTemplates()` once.
- Produces:
  - `interface NewProjectForm { templateId: string; size: { preset: number } | { custom: { width: number; height: number } }; name: string; nameTyped: boolean; parent: string; taken: ReadonlySet<string>; query: string }`
  - `initialForm(templates: readonly TemplateDef[], defaults: { parent: string; taken: string[] }): NewProjectForm`
  - `chooseTemplate(f, def): NewProjectForm` (size → the template's default preset, or Custom at its size; name → `freeName(t(def.defaultName), taken)` unless `nameTyped`)
  - `nameError(f): StringKey | null` (from `projectNameProblem`, then `taken`); it never disables Create
  - `setQuery(f, query): NewProjectForm` (changes only `query`; never `templateId`, name or size)
  - `setName(f, name): NewProjectForm` (sets `name` and `nameTyped: true`)
  - `setCustomSize(f, width, height): NewProjectForm` (commits through `evenSize`)
  - `setParent(f, parent, taken: string[]): NewProjectForm` (new folder and its `taken` names)
  - `shownTemplates(all, query): readonly TemplateDef[]` (title contains query, case- and accent-insensitive; empty query → all)
  - `requestOf(f): NewProjectRequest` (uses `templateId` even when the query hides that card)
  - `reasonMessage(reason: Exclude<CreateResult["reason"], "taken">): StringKey` (`io` → `newProject.error.io`, `badName`, `badSize`, `noTemplate` to their keys)
  - `<NewProjectDialog open: boolean />`

- [ ] **Step 1: Failing tests** in `new-project-state.test.ts`: initial form chooses `blank`, 1920×1080, name "Untitled" (or "Untitled 2" when taken); choosing Example sets 1080×1920 and "Example"; after the user types a name, choosing a template keeps it; `nameError` gives the taken key for "untitled" when "Untitled" is taken, and with that error showing, `requestOf` still returns the request (Create is never disabled by `nameError`; pressing it with an error focuses the name field and keeps the error line, no request is sent); `shownTemplates` matches "exa", "EXA", "ëxa" to Example and "zzz" to none; `setQuery` with a query that hides the chosen template leaves `templateId` unchanged, and `requestOf(f).templateId` is still the hidden choice (size and name too); `reasonMessage` maps each non-`taken` reason to its key; `setCustomSize(f, 1081, 1080)` commits as 1082 × 1080; the renderer's startup leaves `listTemplates()` holding `blank` and `example`.
- [ ] **Step 1b: Share, don't copy.** First read `apps/desktop/src/ui/shell/SettingsDialog.tsx` and `apps/desktop/src/ui/settings/settings.css`. List every layout both dialogs need (footer row with reserved feedback at the left and buttons at the right; label + field + reserved error line rows; section spacing). Lift each into the kit (`DialogFoot`, or a form-row part next to `Fieldset`), move `SettingsDialog` onto it in this same task, and delete the lifted rules from `settings.css`. Failing tests first: kit-controls markup for each lifted part, and a Settings test that its footer and rows render the same markup structure and classes through the kit parts as before (the existing Settings tests stay green; the kit snapshot covers the look). `NewProjectDialog` then uses only kit parts for these layouts and adds no CSS that Settings also has.
- [ ] **Step 2: Run** `npx vitest run apps/desktop/test/unit/new-project-state.test.ts apps/desktop/test/unit/kit-controls.test.ts` → fail.
- [ ] **Step 3: Implement** the state module, then the dialog: kit `Dialog` (fixed width `--k-dialog-w`), header row (label; `TextField search` at a fixed width when `listTemplates().length > SEARCH_AFTER`, else the same room empty; the reserved `MoreButton` spot as an empty fixed-size box), `CardPicker` with `rowsFor` = the count at open (columns from `CARD_COLUMNS`, never a literal), the size row (`Select`, the reserved Custom fields with `visibility: hidden`, the faint "30 fps"), the name `TextField` with `reserveError`, the folder `TextField` with an `IconButton` end that calls `chooseParent`, footer Cancel and Create (in the kit's `DialogFoot`, with the dialog's reserved error line as its feedback slot). Changing the folder asks `newDefaults(parent)` again for `taken`. Search keys: ArrowDown in the search field moves focus to the first shown card (when any), and Enter in the search field chooses that first shown card (through `chooseTemplate`); with no match both do nothing. Create is never disabled by `nameError`: pressing it with a name error focuses the name field, keeps the error line and sends nothing. Create: `busy` while running, ignore presses while busy, on failure map by `reason`: `taken` in the name's error line, every other reason through `reasonMessage` in the dialog's reserved error line (never `message`, which is for Output only), keep the dialog open; on success close it.
- [ ] **Step 4: Run** → pass, plus `npm run kit:snapshots -- --update` for the lifted parts (check the images by eye, offscreen; Settings' own screenshots must not change); `npm run check:fast` green (look guards: no raw controls, tokens only).
- [ ] **Step 5: Run** the full `npm run check` once (Tasks 5–6 done, three tasks since Task 4's; take the heavy lock).
- [ ] **Step 6: Commit** `feat(templates): the New Project dialog`.

### Task 7: Command, menu, shortcut and start-screen button

**Risk:** Low. Wires an existing dialog to the command registry and one button; the registry's own checks cover clashes.

**Files:**
- Modify: `apps/desktop/src/ui/commands/project.ts` (`file.new`, category File, shortcut `Ctrl+N`, no `when`, `run: () => setOverlay("newProject")`), `apps/desktop/src/shared/strings/en/menus.ts` (`command.file.new`: "New Project…", menu slot), `apps/desktop/src/ui/shell/StartScreen.tsx` (New Project primary before Open, Open becomes a plain button), `apps/desktop/src/shared/strings/en/start-crash.ts` (`start.new`: "New Project…", the same words as the menu command)
- Test: `apps/desktop/test/unit/commands.test.ts`, `apps/desktop/test/unit/app-commands.test.ts` or the existing start-screen markup test

**Interfaces:**
- Consumes: Task 6's overlay `"newProject"`.

- [ ] **Step 1: Failing tests:** `file.new` is registered with `Ctrl+N` and category File; running it with no project open sets the overlay to `newProject`; with another overlay open it replaces it (as `setOverlay` does); the start screen's markup has the New Project button before Open, primary.
- [ ] **Step 2: Run** the unit tests → fail.
- [ ] **Step 3: Implement.** If feat/palette-asks has merged first, declare `needsProject: false` and add the `file.new` row to its built-in command guard table.
- [ ] **Step 4: Run** → pass; `npm run check:fast` green.
- [ ] **Step 5: Commit** `feat(templates): File → New Project… (Ctrl+N) and the start-screen button`.

### Task 8: Integration tests, picker scaling included

**Risk:** Medium. Real-window tests that write to disk and measure layout; they must wait on settled state, never sleep, and pass under `KINETIC_SLOW_IO`.

**Files:**
- Create: `apps/desktop/test/integration/app-new-project.test.ts`
- Modify: `apps/desktop/src/ui/test-hooks.ts` (a `__kineticTest.addTemplates(n: number): void` that registers `test.t1`…`test.tN` generated templates in the renderer registry and, through a test-hooks-only IPC call (or env-driven registration at main startup under the same test flag), in main's registry too, so `createProject` finds them; production code names no template), `apps/desktop/src/shared/strings/en/new-project.ts` (test-only keys for the generated titles and default names: `newProject.test.title` ("t{n}") and `newProject.test.name` ("Template {n}"), each with slot and translator note, passing the copy lint; the hook builds `title`/`defaultName` from them, so no template needs its own key per number)

**Interfaces:**
- Consumes: everything above; the harness's `launchApp`, `newProfileDir`, `typeText`, `press`, `whenSettled`.

- [ ] **Step 1: Write the tests** (fresh profile; `KINETIC_TEST_DOCUMENTS` = a temp folder):
  - Ctrl+N on the start screen opens the dialog with Blank chosen, "Untitled", folder `<docs>/Kinetic`; Create opens the project (title bar shows "Untitled"), Recent lists it, `project.json` is v2 at 1920×1080.
  - Example at 1080 × 1080: the project opens and renders a first frame at that size.
  - Run again with "Untitled" taken: the name defaults to "Untitled 2"; typing "Untitled" shows the taken error; the dialog's height is the same before and after the error (bounding box equal).
  - Read-only parent (Linux only; skipped on Windows CI with the platform's own reason): Create fails in the dialog, no folder left.
  - Double Enter on Create makes one project.
  - **Scaling, 2 templates:** one card row; no search field; the header row's height equals one control height.
  - **Scaling, 30 templates** (`addTemplates(28)` before opening; main's registry holds them too): the grid's viewport is 2.5 rows tall and scrolls (`scrollHeight > clientHeight`); the search field shows; the dialog's bounding box is identical after typing "t1" (fewer cards), after clearing it, after scrolling to the end, and after typing "zzz" (empty state); ArrowDown ×9 from the first card reaches row 10 and that card is in view and chosen; ArrowRight from the last card of a row goes to the next row's first; End then Create makes a project from `test.t28`'s template.
  - **Search keys:** with 30 templates, ArrowDown in the search field moves focus to the first shown card; typing "t2" then Enter chooses the first shown card (`test.t2`) and the choice sticks after clearing the search.
  - **Remembered folder:** Create into a chosen folder (set through the folder field in the test), quit-free reopen: Ctrl+N again shows that folder, not Documents/Kinetic; after a relaunch with the same profile it is still that folder.
  - **Registry change while open:** `addTemplates(1)` while the dialog is open adds a card and leaves the dialog's box unchanged.
- [ ] **Step 2: Run** `npm run test:integration -- app-new-project` (heavy lock) → pass; then `KINETIC_SLOW_IO=… npm run test:integration -- app-new-project` → pass.
- [ ] **Step 3: Commit** `test(templates): New Project end to end, with a 30-template picker`.

### Task 9: Docs and roadmap

**Risk:** Low. Docs only; the docs check catches stale paths.

**Files:**
- Modify: `docs/guide/app-shell.md` (a "Templates registry" section: where entries live, how a resource template ships, the picker's rules), `CLAUDE.md` (a "How to add one" line for a template, pointing at the guide), `docs/doc-map.json` (the new code globs under desktop), `ROADMAP.md` (status when the PR opens)

- [ ] **Step 1: Write** the guide section and the CLAUDE.md line; add the globs `apps/desktop/src/shared/templates/**`, `apps/desktop/src/main/templates/**`, `apps/desktop/src/ui/new-project/**` to the desktop area.
- [ ] **Step 2: Run** `npm run docs:check` → OK; full `npm run check` (heavy lock) → green.
- [ ] **Step 3: Commit** `docs: the templates registry and New Project`.

## Redo-better candidates

1. **`project:openDialog` and `project:chooseParent` are two folder pickers.** One `chooseFolder({ purpose, start })` handler would hold the title and default path rules in one place. Cost: small, touches the open path's tests. Benefit: one picker to keep right on Windows and Linux.
2. **The Example is still `examples/hello-short`, format v1 on disk.** Upgrading the repo copy to v2 would drop the creation-time upgrade for it. Cost: golden frames and tests that read it may need new baselines. Benefit: no migration in the create path for built-ins. The Feature Showcase template replaces it later anyway.
3. **`SegmentedControl` and `CardPicker` share the radio-group keyboard.** A shared `useRovingRadio(count, nextIndex)` hook would hold both. Cost: a refactor of a shipped control. Benefit: one keyboard rule for every radio group.
