> Historical: shipped in v0.4.0. Current behaviour: see [the app shell guide](../../guide/app-shell.md).

# Extension API 0.1 and pre-M3 fixes: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (owner's choice) to implement this plan task by task: one task at a time, a fresh **implementer** subagent, then a separate fresh **reviewer** subagent that checks the task against this plan before the next task starts, and a whole-branch review at the end. Steps use checkbox (`- [ ]`) syntax for tracking. Tasks marked **UI** require both the implementer and the reviewer to load the design skills named in the task before touching code or reviewing.

**Goal:** Freeze a small, versioned extension API (`kineticApi` 0.1.0) that built-in features use with no special access, dogfood it with the Problems sources and the status bar's problem count, and land five deferred fixes plus a launcher fix that M3 and the owner need.

**Architecture:** One public types file (`apps/desktop/src/ui/extension-api/index.ts`) is the whole contract. `host.ts` builds an API object per owner on top of the real registries (panels, commands, a new problem-source registry, a new status-item registry) and the store. A dependency-cruiser rule keeps `ui/extensions/**` on the public file only, and a `contract` vitest project puts a test behind every public member. The fixes live in the command registry, the panel host in `layout/api.ts`, `layout/tree.ts`, the preload/bridge (test hooks) and the dev launcher.

**Tech Stack:** TypeScript, React 19, Zustand, Electron, esbuild, Dockview (behind `layout/`), vitest (unit/contract/integration via Playwright-style driver on offscreen Electron windows), dependency-cruiser, Biome.

**Spec:** No single spec file. The plan argues from:
- the extensions investigation: `docs/superpowers/spikes/2026-12-01-extensions-investigation.md`, §3 (rough edges) and §4 (next steps). The spike facade was on the `ext-investigation` branch while it existed: `git diff main origin/ext-investigation -- apps/desktop/src/ui/extension-api apps/desktop/src/ui/extensions .dependency-cruiser.cjs scripts/arch-fixtures scripts/test/arch.test.ts apps/desktop/src/main/ipc.ts apps/desktop/src/shared/bridge.ts`. **Port by hand. Never merge or cherry-pick that branch**: it predates later main work and its diff also deletes unrelated files.
- `docs/superpowers/handoffs/2026-12-01-after-m2-build.md`, "Deferred minors".
- `docs/superpowers/specs/2026-11-30-video-app-foundation-design.md` §9 (milestones) and §12 ("One capability, two interfaces").
- `docs/decisions/0005-commands-extension-point.md`, `0003-documentation-hygiene.md`, `0001-...` (ADR template).
- The owner-agreed scope recorded in Task 13's ADR.

## Global Constraints

- Branch: `m3-prep`. Never commit to `main`. Never merge `ext-investigation`.
- Before any `npm`/`npx`: `. ~/.nvm/nvm.sh`. Electron's Node is 24.22.3.
- Commits: Conventional Commits with a **lowercase subject**, e.g. `feat(desktop): add problem-source registry`. commitlint rejects body/footer lines over 100 characters.
- Before each commit check `git config user.name` is `cascade` and `git config core.bare` is `false`. Never skip the pre-commit hook (`npm run check:fast`).
- Run the full `npm run check` (adds integration tests) before a task is reported done. Integration tests launch offscreen Electron windows through `apps/desktop/test/integration/app-harness.ts`.
- Push the branch after each completed, reviewed task (owner rule: backups). Do not push only to trigger CI (Actions minutes are scarce); do not open the PR until the final review passes.
- Doc-touch rule is PR-level: Task 13 changes the desktop and tooling docs, so intermediate commits need no `Docs: unaffected` trailer.
- `KINETIC_API_VERSION = "0.1.0"`. While 0.x, any minor may break; 1.0 only after two features have lived behind the API through one milestone unchanged.
- Everything public lives in `apps/desktop/src/ui/extension-api/index.ts` (types and the version constant only; it imports nothing from the app, only `react` types).
- Out of scope: `applyOperations` (comes with M3 operations), plugin format, manifest, install flow, sandbox, version-range checking, the "Project info" demo extension, the drag overlay (Option A redesign comes separately), AppImage packaging (next PR).
- Built-in features use the same registries as extensions. No private side doors.
- All colours are tokens (existing guard test); no raw px where a token exists.
- Hard rule 5: write the failing test first.
- **No content shifts (owner's biggest pet peeve), horizontal or vertical.** Anything that appears, disappears, loads, errors or changes text must not move other content: reserve space (fixed slots, min-widths, tabular-nums for counts), overlay instead of insert (toasts float), keep scrollbar gutters stable (`scrollbar-gutter: stable`), and keep dialogs anchored while their contents change. A reviewer treats a visible shift as an Important finding.

## Review Focus

1. **A problem source that throws or returns junk.** A person expects the rest of Problems and the status count to keep working. Test in Task 3: `"a source whose get() throws is skipped and the other sources still show"`.
2. **Snapshot churn during playback.** The frame changes 30 times a second. A person expects no lag, and `project.subscribe` and `problems.subscribe` must not fire on frame changes. Test in Task 2: `"project.subscribe does not fire when only playback changes"`.
3. **A command that fails with a long or multi-line message.** A person expects one readable toast, not a wall of text. Test in Task 5: `"a failing command's toast message is one line and at most 200 characters"`.
4. **A panel that keeps crashing after Try again, or crashes, then gets moved.** A person expects the error state to stay in that panel and the dock to keep working. Test in Task 7: `"a panel that still throws after Try again shows the error state again; the other panels stay"`.
5. **The launcher with no dialog tool or a broken build.** A person launching from the menu expects to be told, never to see nothing. Test in Task 9: `"with no dialog tool on PATH the failure is still written to the log and the exit code is non-zero"`.

---

## File map

| File | Responsibility | Task |
|---|---|---|
| `apps/desktop/src/ui/panels/registry.ts` | panel registry: register → unregister, subscribe, optional props | 1 |
| `apps/desktop/src/ui/layout/commands.ts` | "Show <panel>" commands follow the panel registry | 1 |
| `apps/desktop/src/ui/layout/api.ts` | renders panels with props; closes unregistered panels; error boundary (7); focus after move (8) | 1, 7, 8 |
| `apps/desktop/build.mjs`, `src/ui/main.tsx`, `src/ui/look/index.css`, panel modules | panels import their own CSS | 1 |
| `apps/desktop/src/ui/extension-api/index.ts` | **the public API** (types + version) | 2 |
| `apps/desktop/src/ui/extension-api/host.ts` | `createKineticApi`, `activateExtensions`, snapshot | 2 |
| `apps/desktop/src/ui/problems/registry.ts` | problem-source registry (internal side) | 2 |
| `apps/desktop/src/ui/shell/status-items.ts` | status-item registry (internal side) | 2 |
| `apps/desktop/src/main/ipc.ts`, `src/shared/bridge.ts`, `src/ui/preload.ts` | `clipboard:writeText` (2); `testHooks` flag (6) | 2, 6 |
| `.dependency-cruiser.cjs`, `scripts/arch-fixtures/**`, `scripts/test/arch.test.ts` | extension import rules + proof | 2 |
| `apps/desktop/test/contract/*.contract.test.ts`, `vitest.config.ts`, `package.json` | contract suite | 2 |
| `apps/desktop/src/ui/problems/builtin-sources.ts`, `panels/Problems.tsx` | Problems dogfooding | 3 |
| `apps/desktop/src/ui/extensions/index.ts`, `extensions/problem-count/*` | status count as an in-tree extension | 4 |
| `apps/desktop/src/ui/shell/StatusBar.tsx`, `shell/App.tsx` | status bar renders registered items | 4 |
| `apps/desktop/src/ui/commands/registry.ts`, `ui/command-errors.ts` | command failures → toast + diagnostics log | 5 |
| `apps/desktop/src/ui/test-hooks.ts`, `main/window-app.ts`, `main/ui-window.ts`, `test/integration/app-driver.ts` | `window.__kinetic*` only when test hooks are on | 6 |
| `apps/desktop/src/ui/panels/PanelErrorBoundary.tsx` | contained panel crash state with Retry | 7 |
| `apps/desktop/src/ui/layout/tree.ts` | no empty groups after `removePanel` | 8 |
| `apps/desktop/bin/launch-dev.mjs`, `apps/desktop/bin/stale.mjs`, `scripts/install-dev-launcher.mjs` | launcher rebuilds when stale and reports failures | 9 |
| `docs/decisions/0007-extension-api.md`, `CLAUDE.md`, `docs/README.md`, `docs/guide/app-shell.md`, spec §9, new handoff | decision + docs + roadmap | 10 |

---

### Task 1: Panel registry base: unregister, subscribe, props, own CSS

Ports investigation §3 rough edges 1–4 (base side). After this task a panel can come and go at run time, the Window menu follows, and a panel's stylesheet travels with its module.

**Files:**
- Modify: `apps/desktop/src/ui/panels/registry.ts`, `apps/desktop/src/ui/layout/commands.ts`, `apps/desktop/src/ui/layout/api.ts` (`renderPanel`, `mount`), `apps/desktop/src/ui/main.tsx`, `apps/desktop/build.mjs`, `apps/desktop/src/ui/look/index.css`, `apps/desktop/src/ui/panels/Problems.tsx`, `apps/desktop/src/ui/panels/preview/PreviewPanel.tsx`
- Test: `apps/desktop/test/unit/panels-registry.test.ts`, `apps/desktop/test/unit/layout-commands.test.ts` (new), `apps/desktop/test/unit/look-css-entry.test.ts` (new), `apps/desktop/test/integration/app-layout.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces:
  - `registerPanel<P extends object>(p: PanelDef<P>): () => void` (unregister; a stale unregister after a re-register of the same id is a no-op, like `registerCommand`)
  - `PanelDef<P>` gains `props?: P` (passed to `component` by the dock)
  - `subscribePanels(l: () => void): () => void`, `getPanelsVersion(): number`
  - Behaviour: unregistering a panel that is open closes it in the dock; "Show <title>" commands are added and removed with the registry.
  - `window.__kineticTest = { registerPanel }` (temporary test handle in `main.tsx`, extended in Task 2, gated in Task 6).

- [ ] **Step 1: Write the failing unit tests**

```ts
// panels-registry.test.ts
it("registerPanel returns an unregister that frees the id", () => {
  const off = registerPanel({ id: "t.a", title: "A", component: () => null, defaultPlacement: "right" });
  expect(getPanel("t.a")).toBeDefined();
  off();
  expect(getPanel("t.a")).toBeUndefined();
  expect(() => registerPanel({ id: "t.a", title: "A", component: () => null, defaultPlacement: "right" })).not.toThrow();
});
it("subscribers hear register and unregister; version increases", () => { /* 2 calls, version +2 */ });
it("a stale unregister does not remove a newer panel with the same id", () => { /* off1(); re-register; off1() again → still registered */ });

// layout-commands.test.ts
it("a panel registered after the layout commands gets a Show command; unregistering removes it", () => {
  const offCmds = registerLayoutCommands({ savePreset() {}, notify() {} });
  const off = registerPanel({ id: "t.late", title: "Late", component: () => null, defaultPlacement: "right" });
  expect(getCommands().find((c) => c.id === "window.show.t.late")?.title).toBe("Show Late");
  off();
  expect(getCommands().some((c) => c.id === "window.show.t.late")).toBe(false);
  offCmds();
});

// look-css-entry.test.ts
it("the look entry imports no panel stylesheet", () => {
  expect(readFileSync(lookIndexCss, "utf8")).not.toMatch(/panels\//);
});
it("each panel stylesheet is imported by its panel module", () => {
  expect(read("panels/Problems.tsx")).toMatch(/import "\.\/problems\.css"/);
  expect(read("panels/preview/PreviewPanel.tsx")).toMatch(/import "\.\/preview\.css"/);
});
```

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run --project unit apps/desktop/test/unit/panels-registry.test.ts apps/desktop/test/unit/layout-commands.test.ts apps/desktop/test/unit/look-css-entry.test.ts`
Expected: FAIL (`registerPanel` returns `undefined`; no `window.show.t.late`; `index.css` still imports `../panels/...`).

- [ ] **Step 3: Implement the registry and the Show-command sync**

Registry mirrors `commands/registry.ts` (listeners set + version). `registerLayoutCommands` keeps the fixed commands, and moves the per-panel Show commands into a `syncShow()` that re-registers on `subscribePanels` (same pattern as `syncUser` for presets). `layout.mount` subscribes to the panel registry and closes any open panel whose id is no longer registered; `unmount` unsubscribes. `renderPanel` calls `createElement(def.component, def.props ?? {})`.

- [ ] **Step 4: Implement own-CSS**

`main.tsx` imports `./look/index.css` first. The `ui.js` esbuild build gets `plugins: [dockviewCss]` and emits its CSS sidecar as `dist/ui.css`. Delete the separate CSS build. `look/index.css` keeps dockview, tokens, kit and layout only. `Problems.tsx` imports `./problems.css` and `PreviewPanel.tsx` imports `./preview.css`. Check that `look-tokens.test.ts` still scans every `.css` under `src/ui`.

- [ ] **Step 5: Write the failing integration tests** (`app-layout.test.ts`)

```ts
it("a panel registered at run time appears in the Window menu, opens, and closes when unregistered", async () => {
  // a.ui("window.__off = window.__kineticTest.registerPanel({id:'t.late', title:'Late', component: () => null, defaultPlacement:'right'})")
  // run 'window.show.t.late' via the palette (Ctrl+K, type "Show Late", Enter)
  expect(await a.ui("!!document.querySelector('.k-tab[data-panel=\"t.late\"]')")).toBe(true);
  // a.ui("window.__off()")
  expect(await a.ui("!!document.querySelector('.k-tab[data-panel=\"t.late\"]')")).toBe(false);
});
it("panel stylesheets still apply (Problems row layout from problems.css)", async () => {
  // a property declared only in problems.css (implementer picks one, e.g. .k-problems display) has its value
});
```

- [ ] **Step 6: Run the tests**

Run: `npm run build -w @kinetic/desktop && npx vitest run --project integration apps/desktop/test/integration/app-layout.test.ts`, then `npm run check`.
Expected: PASS, all existing tests green.

- [ ] **Step 7: Commit**

```bash
git add apps/desktop/src/ui/panels apps/desktop/src/ui/layout apps/desktop/src/ui/main.tsx apps/desktop/src/ui/look/index.css apps/desktop/build.mjs apps/desktop/test
git commit -m "feat(desktop): let panels come and go at run time and bring their own css"
```

---

### Task 2: The public API `kineticApi` 0.1.0, its guard rule and the contract suite

Ports the spike's `extension-api/index.ts` and `host.ts`, changed as below. This task adds the problem-source and status-item **registries** behind the API. Nothing uses them yet; Tasks 3 and 4 do.

**Files:**
- Create: `apps/desktop/src/ui/extension-api/index.ts`, `apps/desktop/src/ui/extension-api/host.ts`, `apps/desktop/src/ui/problems/registry.ts`, `apps/desktop/src/ui/shell/status-items.ts`
- Create: `apps/desktop/test/contract/` (one file per area: `panels`, `commands`, `project`, `problems`, `status-items`, `toast-copy`, `activation`, `surface`), all `*.contract.test.ts`
- Create: arch fixtures `scripts/arch-fixtures/apps/desktop/src/ui/extension-api/index.ts`, `.../extension-api/bad-import.ts`, `.../extensions/bad-ext/index.ts` (imports the store), `.../extensions/bad-ext/sibling.ts` (imports `ok-ext`), `.../extensions/ok-ext/{index.ts,helper.ts,ok-ext.css}`, `.../look/kit/Button.tsx`, `.../store.ts`
- Modify: `.dependency-cruiser.cjs`, `scripts/test/arch.test.ts`, `vitest.config.ts`, `package.json` (`test`, new `test:contract`), `apps/desktop/src/main/ipc.ts`, `apps/desktop/src/shared/bridge.ts`, `apps/desktop/src/ui/preload.ts`, `apps/desktop/src/ui/main.tsx` (adds `api` to `__kineticTest`)
- Test: `apps/desktop/test/unit/extension-globals.test.ts` (new)

**Interfaces:**
- Consumes: Task 1 `registerPanel(): () => void`, `PanelDef.props`; `registerCommand(): () => void`, `runCommand`; `useStore`, `allProblems`; `videoSizeOf` (`ui/video-size.ts`).
- Produces (public, `extension-api/index.ts`):

```ts
export const KINETIC_API_VERSION = "0.1.0";
export type Unregister = () => void;
export type ApiPlacement = "left" | "centre" | "right" | "bottom";
export type ApiCategory = "File" | "View" | "Window" | "Playback" | "Help" | "Layout";
export type ApiTone = "info" | "ok" | "warn" | "bad";
export type ApiSeverity = "error" | "warning";
export interface ApiPanel { id: string; title: string; component: FC<{ api: KineticApi }>; defaultPlacement: ApiPlacement }
export interface ApiCommand { id: string; title: string; category: ApiCategory; shortcut?: string; when?: () => boolean; repeat?: boolean; run: () => void | Promise<void> }
export interface ApiProblem { readonly severity: ApiSeverity; readonly message: string; readonly code?: string; readonly where?: string; readonly group?: { readonly id: string; readonly title: string }; readonly open?: () => void }
export interface ApiProblemSource { id: string; get(): readonly ApiProblem[]; subscribe(onChange: () => void): Unregister }
export interface ApiProblemCounts { readonly errors: number; readonly warnings: number }
export interface ApiStatusItem { id: string; side: "left" | "right"; order: number; component: FC<{ api: KineticApi }> }
export interface ApiTrack { readonly id: string; readonly name: string; readonly kind: "visual" | "audio"; readonly clipCount: number }
export interface ApiAsset { readonly id: string; readonly type: string; readonly path: string }
export interface ProjectSnapshot { readonly name: string; readonly width: number | null; readonly height: number | null; readonly fps: number; readonly durationFrames: number; readonly tracks: readonly ApiTrack[]; readonly assets: readonly ApiAsset[] }
export interface KineticApi {
  readonly apiVersion: string;
  readonly owner: string;
  registerPanel(panel: ApiPanel): Unregister;
  registerCommand(command: ApiCommand): Unregister;
  runCommand(id: string): Promise<void>;
  project: { get(): ProjectSnapshot | null; subscribe(onChange: () => void): Unregister };
  problems: { counts(): ApiProblemCounts; subscribe(onChange: () => void): Unregister };
  toast(text: string, tone?: ApiTone): void;
  copyText(text: string): Promise<void>;
  registerProblemSource(source: ApiProblemSource): Unregister;
  registerStatusItem(item: ApiStatusItem): Unregister;
}
export interface ExtensionModule { id: string; title: string; activate(api: KineticApi): void }
```

- Produces (internal, host side):
  - `createKineticApi(owner: string, deps?: HostDeps): KineticApi`. Every id it registers must start with `"<owner>."` or it throws `… must start with "<owner>."`.
  - `interface HostDeps { copyText(text: string): Promise<void> }` (default: `window.kinetic.clipboard.writeText`)
  - `activateExtensions(list: readonly ExtensionModule[], deps?: HostDeps): { active: string[]; failed: { id: string; reason: string }[]; deactivate(): void }`. An extension that throws in `activate` has its partial registrations undone and gets a `warn` toast `“<title>” didn't start: <reason>`; the others still start.
  - `problems/registry.ts`: `registerProblemSource(s: ApiProblemSource): () => void`, `listProblems(): readonly ProblemEntry[]` (`ProblemEntry = ApiProblem & { sourceId: string }`, same array while nothing changed), `problemCounts(): ApiProblemCounts`, `subscribeProblems(l): () => void`, `getProblemsVersion(): number`
  - `shell/status-items.ts`: `registerStatusItem(i: ApiStatusItem & { api: KineticApi }): () => void`, `statusItems(side): readonly (ApiStatusItem & { api: KineticApi })[]` (sorted by `order`, then registration), `subscribeStatusItems`, `getStatusItemsVersion`
  - Bridge: `kinetic.clipboard.writeText(text: string): Promise<void>`, IPC channel `clipboard:writeText`, `requireUi`, rejects non-strings and text over 1 MB (`CLIPBOARD_MAX = 1024 * 1024`).
  - `window.__kineticTest = { registerPanel, api: createKineticApi("test") }`

Design notes the implementer cannot infer:
- `ProjectSnapshot` drops the spike's `problemCount`. Counts come from `api.problems`, because problems exist even with no project open (a failed first open), and `project.get()` is `null` then.
- `project.get()` returns the same object until `project` changes in the store (cache keyed on `s.project`). `problems.counts()` returns the same object until the problem registry's version changes.
- Keep the spike's compile-time `Same<ApiCategory, CommandCategory>` and `Same<ApiPlacement, Placement>` checks in `host.ts`.
- `registerPanel` wraps the extension panel in a `PanelDef` with `props: { api }`. No component factory, so no lint override.
- `registerProblemSource` subscribes to the source and bumps the registry version when it fires. `get()` is read lazily and cached per version. A `get()` that throws counts as `[]` for that source, and `sendDiag` logs it once per version (level `warn`, msg `problem source failed`, data `{ source: id }`).

- [ ] **Step 1: Write the failing contract tests** (one `describe("api.<member>")` per member; registries are module singletons, so every test unregisters in `afterEach`, and store state is reset with `useStore.setState`)

```ts
describe("api.registerPanel", () => {
  it("registers a panel that receives { api } and returns an unregister", ...);
  it("refuses an id outside the owner prefix", () => expect(() => api.registerPanel({ id: "other.x", ... })).toThrow(/must start with "ext\."/));
});
describe("api.registerCommand", () => { it("registers, runs, and unregisters"); it("refuses an id outside the owner prefix"); });
describe("api.runCommand", () => { it("runs a registered command by id"); it("rejects for an unknown id"); });
describe("api.project.get", () => {
  it("is null with no project open");
  it("reads name, size, fps, duration, tracks and assets from the open project", () => expect(snap).toMatchObject({ name: "hello-short", width: 1080, height: 1920, fps: 30 }));
  it("survives a messy project.json (tracks/assets not arrays, missing settings)");
  it("returns the same object while only playback changes");
});
describe("api.project.subscribe", () => { it("fires when the project changes"); it("project.subscribe does not fire when only playback changes"); it("stops after unsubscribe"); });
describe("api.problems.counts", () => { it("is { errors: 0, warnings: 0 } with no sources"); it("sums errors and warnings across sources"); });
describe("api.problems.subscribe", () => { it("fires when a source reports a change"); });
describe("api.registerProblemSource", () => {
  it("adds the source's problems in registration order, tagged with the source id");
  it("a source whose get() throws is skipped and the other sources still show");
  it("refuses an id outside the owner prefix"); it("unregister removes its problems");
});
describe("api.registerStatusItem", () => { it("lists items by side, sorted by order"); it("refuses an id outside the owner prefix"); it("unregister removes it"); });
describe("api.toast", () => { it("adds a toast to the store with the tone"); });
describe("api.copyText", () => { it("passes the text to the host's copyText"); it("rejects when the host rejects"); });
describe("api.activate", () => {
  it("an extension that throws while activating is skipped with a warn toast, its registrations undone, and the next one starts");
  it("deactivate() removes everything active extensions registered");
});
describe("api.surface", () => {
  it("KINETIC_API_VERSION is 0.1.0", () => expect(KINETIC_API_VERSION).toBe("0.1.0"));
  it("every public member has a describe(\"api.<member>\") in the contract suite", () => {
    // members = own keys of createKineticApi("x"), with nested objects flattened to "project.get" etc.,
    // minus apiVersion/owner; text-scan test/contract/*.contract.test.ts for `describe("api.<member>"`
  });
});
```

Also write `extension-globals.test.ts`: scan every file under `apps/desktop/src/ui/extensions/**` (an empty folder passes) for `window`, `document`, `navigator`, `globalThis`, `__kinetic`, and expect no matches.

Arch tests in `scripts/test/arch.test.ts`:

```ts
["extensions-use-only-the-public-api", "apps/desktop/src/ui/extensions/bad-ext/index.ts"],
["extensions-use-only-the-public-api", "apps/desktop/src/ui/extensions/bad-ext/sibling.ts"],
["extension-api-imports-nothing-from-the-app", "apps/desktop/src/ui/extension-api/bad-import.ts"],
it("lets an extension import its own folder (code and css), the extension API, the kit, icons and React", ...)
```

- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run --project contract` and `npx vitest run --project unit scripts/test/arch.test.ts`
Expected: FAIL (the project and modules don't exist; the rules don't fire).

- [ ] **Step 3: Add the `contract` vitest project and scripts**

`vitest.config.ts` gets project `contract`, include `apps/desktop/test/contract/**/*.contract.test.ts`. Root `package.json`: `"test": "vitest run --project unit --project contract"`, `"test:contract": "vitest run --project contract"`. That way `check:fast` and the pre-commit hook run the contract tests.

- [ ] **Step 4: Implement `index.ts`, the two registries, `host.ts`, the clipboard bridge and the `__kineticTest.api` handle**

Signatures are above. Port the snapshot reading from the spike's `snapshotOf`, using `videoSizeOf` for width and height.

- [ ] **Step 5: Add the dependency-cruiser rules**

`extensions-use-only-the-public-api`: from `^apps/desktop/src/ui/extensions/([^/]+)/` to anything except `extensions/$1/`, `extension-api/index\.ts$`, `look/kit/`, `look/icons\.tsx$`, `node_modules/react/`, `node_modules/@types/react/`. Also forbid `extensions/index.ts` → app code other than the extension folders and `extension-api/index.ts`.
`extension-api-imports-nothing-from-the-app`: from `^apps/desktop/src/ui/extension-api/index\.ts$` to anything except `react` types.

- [ ] **Step 6: Run the tests**

Run: `npm run check:fast`, then `npm run check`.
Expected: PASS. The "fires every rule defined in the config" arch test passes with the new fixtures.

- [ ] **Step 7: Commit**

```bash
git add apps/desktop/src/ui/extension-api apps/desktop/src/ui/problems apps/desktop/src/ui/shell/status-items.ts apps/desktop/src/main/ipc.ts apps/desktop/src/shared/bridge.ts apps/desktop/src/ui/preload.ts apps/desktop/src/ui/main.tsx apps/desktop/test .dependency-cruiser.cjs scripts vitest.config.ts package.json
git commit -m "feat(desktop): freeze kinetic extension api 0.1.0 with contract tests"
```

---

### Task 3: Dogfood 1: Problems reads only from problem sources (UI)

**UI task.** Implementer and reviewer load `design-skills:interaction-design`, `frontend-design:frontend-design` and `design-skills:accessibility-audit` first. Nothing should look different, but row order, grouping and ARIA must survive the rewrite.

**Files:**
- Create: `apps/desktop/src/ui/problems/builtin-sources.ts`
- Modify: `apps/desktop/src/ui/panels/Problems.tsx`, `apps/desktop/src/ui/shell/App.tsx` (registers the built-in sources)
- Test: `apps/desktop/test/unit/problems-sources.test.ts` (new), `apps/desktop/test/integration/app-problems.test.ts`

**Interfaces:**
- Consumes: `createKineticApi`, `listProblems`, `problemCounts`, `subscribeProblems`, `getProblemsVersion` (Task 2); `useStore`, `allProblems`, `openSource`, `openClip` (existing, in `Problems.tsx`; move `openSource`/`openClip`/`ipcMessage` to `builtin-sources.ts` or keep them exported where they are, the implementer's choice).
- Produces:
  - `registerBuiltInProblemSources(api: KineticApi): Unregister`. Registers two sources through **the API object** (owner `"problems"`):
    - `problems.project`: `allProblems(store)` mapped to `ApiProblem` (`code: p.code`, `where: place(p)`, `open` when a file or `project.json` path exists)
    - `problems.clips`: `clipErrors`, each `{ severity: "error", code: c.kind, where: "<component>, frame <n>", group: { id: c.clipId, title: "Clip <clipId>" }, open: () => openClip(c) }`
  - The Problems panel renders `listProblems()` through `useSyncExternalStore(subscribeProblems, listProblems)`. Ungrouped problems come first, errors before warnings, otherwise stable. Then one `<section data-problem-group={group.id}>` per group, in order of first appearance. Every row gets `data-problem={code}`. The summary uses `problemCounts()`. The empty state is unchanged.

- [ ] **Step 1: Write the failing unit tests**

```ts
it("project problems become ungrouped entries from source problems.project", () => {
  // store: problems [schema error], workerProblems [font warning]
  expect(listProblems().map((p) => [p.sourceId, p.severity, p.code])).toEqual([
    ["problems.project", "error", "schema"], ["problems.project", "warning", "font"]]);
});
it("clip errors become entries grouped under their clip id", () =>
  expect(listProblems().find((p) => p.sourceId === "problems.clips")).toMatchObject({ code: "draw-threw", group: { id: "c1", title: "Clip c1" } }));
it("counts match the old status count: errors = error problems + clip errors", () => expect(problemCounts()).toEqual({ errors: 2, warnings: 1 }));
it("registers through the API, so an id without the owner prefix would throw", ...);
```

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run --project unit apps/desktop/test/unit/problems-sources.test.ts`
Expected: FAIL (`registerBuiltInProblemSources` is not defined).

- [ ] **Step 3: Implement the sources and the panel rewrite**

Signatures are above. Register the sources in `App.tsx`'s mount effect and undo them on cleanup.

- [ ] **Step 4: Update the integration selectors only**

In `app-problems.test.ts`, change `[data-clip-id=c1] [data-clip-error=draw-threw]` to `[data-problem-group=c1] [data-problem=draw-threw]` (and the `spin`/`timed-out` one the same way). Assertions stay as they are. Add:

```ts
it("a problem source registered through the API shows its rows in the Problems panel and in the count", async () => {
  // a.ui("window.__off = window.__kineticTest.api.registerProblemSource({ id: 'test.src', get: () => [{ severity: 'warning', message: 'From a test source', code: 'test' }], subscribe: () => () => {} })")
  expect(await a.ui("document.querySelector('[data-problem=test]')?.textContent")).toContain("From a test source");
});
```

- [ ] **Step 5: Run the tests**

Run: `npm run check`
Expected: PASS, every existing Problems test green.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/ui/problems apps/desktop/src/ui/panels/Problems.tsx apps/desktop/src/ui/shell/App.tsx apps/desktop/test
git commit -m "refactor(desktop): feed the problems panel through problem sources"
```

---

### Task 4: Dogfood 2: the status bar's problem count as an in-tree extension (UI)

**UI task.** Implementer and reviewer load `design-skills:interaction-design`, `frontend-design:frontend-design`, `design-skills:accessibility-audit` and `design-skills:ux-writing`.

**Files:**
- Create: `apps/desktop/src/ui/extensions/index.ts`, `apps/desktop/src/ui/extensions/problem-count/index.ts`, `apps/desktop/src/ui/extensions/problem-count/ProblemCount.tsx`
- Modify: `apps/desktop/src/ui/shell/StatusBar.tsx` (drop `ProblemsStatus`; render registered items), `apps/desktop/src/ui/shell/App.tsx`, `apps/desktop/src/ui/main.tsx` (activate before the first render)
- Test: `apps/desktop/test/contract/problem-count.contract.test.ts`, `apps/desktop/test/integration/app-problems.test.ts` (existing status tests must stay green unchanged)

**Interfaces:**
- Consumes: `ExtensionModule`, `KineticApi`, `activateExtensions`, `statusItems`, `subscribeStatusItems` (Task 2); problem sources (Task 3).
- Produces:
  - `export const BUILT_IN_EXTENSIONS: readonly ExtensionModule[] = [problemCount]` in `extensions/index.ts`. This is an in-tree list, not a plugin format.
  - `problemCount: ExtensionModule` with `id: "problemCount"`. `activate` registers status item `problemCount.status`, side `right`, `order: 100`.
  - The component renders `<span data-status="problems" data-count={total}>` around the kit `StatusItem`, with the same tone, icon, text and tooltip as today's `ProblemsStatus`. On click it runs `api.runCommand("window.show.problems")`. It hides when `project.get() === null` and there are no problems.
  - `StatusBar` renders `statusItems("left")` after the `left` slot and `statusItems("right")` before the `right` slot (version stays last). In `#kit` mode no registered items are shown.
  - `main.tsx` calls `activateExtensions(BUILT_IN_EXTENSIONS)` before `createRoot(...).render`, so their panels exist before the saved layout is restored.

- [ ] **Step 1: Write the failing contract test**

```ts
it("problemCount registers one right-side status item through the API", () => {
  const r = activateExtensions([problemCount], fakeDeps);
  expect(statusItems("right").map((i) => i.id)).toEqual(["problemCount.status"]);
  r.deactivate();
  expect(statusItems("right")).toEqual([]);
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run --project contract apps/desktop/test/contract/problem-count.contract.test.ts`
Expected: FAIL (module missing).

- [ ] **Step 3: Implement the extension, the status-bar rendering and the activation**

The extension imports only `../../extension-api/index.js`, the kit, icons and React (`npm run arch` enforces this).

- [ ] **Step 4: Run the tests**

Run: `npm run check`
Expected: PASS. In `app-problems.test.ts`, every `[data-status=problems]` assertion (count, text, click opens Problems) passes **without edits**. `extension-globals.test.ts` now scans real files and passes.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/ui/extensions apps/desktop/src/ui/shell apps/desktop/src/ui/main.tsx apps/desktop/test
git commit -m "refactor(desktop): move the status problem count behind the extension api"
```

---

### Task 5: Command errors reach the user (toast) and the diagnostics log (UI copy)

> **Revised by the owner (2026-12-01):** failed commands go to a new **Output panel** (events over time) with an unseen-error status item, not a toast. The revised task text is in the SDD workspace brief `task-5-brief.md` and is summarised in ADR 0007. The original text below is kept for history.

**UI task (copy).** Implementer and reviewer load `design-skills:ux-writing` and `design-skills:interaction-design`.

Decision: command failures go to a toast plus a diagnostics log entry. They are **not** Problems. Problems describes the project, and a failed action is an event, not a state of the project.

**Files:**
- Modify: `apps/desktop/src/ui/commands/registry.ts`, `apps/desktop/src/ui/commands/Palette.tsx`, `apps/desktop/src/ui/shell/MenuBar.tsx`, `apps/desktop/src/ui/panels/preview/Transport.tsx`, `apps/desktop/src/ui/shell/App.tsx`
- Create: `apps/desktop/src/ui/command-errors.ts`
- Test: `apps/desktop/test/unit/commands.test.ts`, `apps/desktop/test/unit/command-errors.test.ts` (new), `apps/desktop/test/integration/app-commands.test.ts`

**Interfaces:**
- Consumes: `useStore().toast`, `sendDiag` (`ui/diagnostics.ts`).
- Produces:
  - `setCommandErrorReporter(r: (command: Command, error: unknown) => void): () => void` in `commands/registry.ts` (default reporter: `console.error`; the returned function restores the previous one).
  - `runCommand(id)`: still rejects for an unknown id. When `run` throws or rejects, it reports and **resolves**. Remove the per-caller `.catch(console.error)`s.
  - `commandErrorText(title: string, error: unknown): string` returns `“<title>” didn't work: <message>`, with the message taken through `ipcMessage`, cut to its first line, and the whole text clamped to 200 characters with `…`.
  - `installCommandErrorReporter(): () => void` toasts `commandErrorText(...)` with tone `bad` and sends `{ type: "log", payload: { t, level: "error", proc: "ui", msg: "command failed", data: { command: id, message } } }`. Installed in `App.tsx`.

- [ ] **Step 1: Write the failing tests**

```ts
// commands.test.ts
it("a command that throws is reported and runCommand resolves", async () => {
  const seen: string[] = []; const off = setCommandErrorReporter((c) => seen.push(c.id));
  registerCommand({ id: "t.boom", title: "Boom", category: "View", run: () => { throw new Error("x"); } });
  await expect(runCommand("t.boom")).resolves.toBeUndefined();
  expect(seen).toEqual(["t.boom"]); off();
});
it("a rejecting async command is reported too");
it("an unknown id still rejects", () => expect(runCommand("nope")).rejects.toThrow(/No command/));
// command-errors.test.ts
it("names the command and the reason", () => expect(commandErrorText("Open project", new Error("Error invoking remote method 'project:open': Error: Folder is gone"))).toBe("“Open project” didn't work: Folder is gone"));
it("a failing command's toast message is one line and at most 200 characters", () => { const t = commandErrorText("X", new Error(`${"a".repeat(500)}\nstack`)); expect(t.includes("\n")).toBe(false); expect(t.length).toBeLessThanOrEqual(200); });
```

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run --project unit apps/desktop/test/unit/commands.test.ts apps/desktop/test/unit/command-errors.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** (signatures above)

- [ ] **Step 4: Add an integration test** (`app-commands.test.ts`)

```ts
it("a failing command shows a bad toast naming it, from the palette and from its shortcut", async () => {
  // a.ui("window.__kineticTest.api.registerCommand({ id: 'test.fail', title: 'Fail on purpose', category: 'View', shortcut: 'Ctrl+Alt+F', run: () => { throw new Error('on purpose') } })")
  // run it from Ctrl+K, then with the shortcut
  expect(await a.ui("document.querySelector('.k-toasts')?.textContent")).toContain("“Fail on purpose” didn't work: on purpose");
});
```

- [ ] **Step 5: Run the tests**

Run: `npm run check`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/ui apps/desktop/test
git commit -m "fix(desktop): show failed commands as a toast and log them"
```

---

### Task 6: Test handles only when test hooks are on

The integration tests use `window.__kineticLayout` (layout, drag, playback tests) and `window.__kineticPreview` (`store`, `load`, `PreviewWorker`, `goTo`; problems, crash, reload, preview-render, playback tests), plus `__kineticTest` from Tasks 1 and 2. They all launch through `test/integration/app-driver.ts` → `startWindowApp`, so the driver turns the hooks on and a normal launch never does.

Decision: the hooks are a **run-time** flag, not a build flag. The integration suite and the launcher share one `dist/`, so a build-time flag would make the next launch expose them, or the tests rebuild. The flag is on in the test driver, or with `KINETIC_TEST_HOOKS=1` in the environment (dev poking in devtools). It is off for the menu launcher and `npm run desktop:dev`.

**Files:**
- Create: `apps/desktop/src/ui/test-hooks.ts`
- Modify: `apps/desktop/src/main/window-app.ts` (`WindowAppOptions.testHooks?: boolean`), `apps/desktop/src/main/ui-window.ts` (adds `--kinetic-test-hooks` to `additionalArguments`), `apps/desktop/src/main/index.ts` (`testHooks: process.env.KINETIC_TEST_HOOKS === "1"`), `apps/desktop/src/ui/preload.ts`, `apps/desktop/src/shared/bridge.ts` (`app: { version: string; testHooks: boolean }`), `apps/desktop/src/ui/main.tsx`, `apps/desktop/src/ui/shell/Dock.tsx`, `apps/desktop/test/integration/app-driver.ts` (`testHooks: process.env.KINETIC_TEST_HOOKS !== "0"`), `apps/desktop/test/integration/app-harness.ts` (`launchApp({ testHooks?: boolean })`, default true, sets `KINETIC_TEST_HOOKS=0` when false)
- Test: `apps/desktop/test/unit/test-hooks.test.ts` (new), `apps/desktop/test/integration/app-shell.test.ts`

**Interfaces:**
- Consumes: Tasks 1 and 2 `__kineticTest` contents.
- Produces: `exposeForTests(name: "__kineticLayout" | "__kineticPreview" | "__kineticTest", value: unknown, target?: { kinetic?: { app?: { testHooks?: boolean } } } & object): void`. It does nothing unless `target.kinetic.app.testHooks === true`. Every `Object.assign(window, { __kinetic… })` becomes a call to it.

- [ ] **Step 1: Write the failing tests**

```ts
// test-hooks.test.ts
it("exposes nothing when testHooks is off", () => { const w = { kinetic: { app: { testHooks: false } } }; exposeForTests("__kineticLayout", 1, w); expect("__kineticLayout" in w).toBe(false); });
it("exposes the handle when testHooks is on", ...);
it("the UI preload reads --kinetic-test-hooks", ...); // parse helper exported from preload.ts or a tiny shared module
// app-shell.test.ts
it("a normal launch exposes no window.__kinetic handles and the app still works", async () => {
  const a = await launchApp({ size: [1280, 800], testHooks: false });
  expect(await a.ui("Object.keys(window).filter((k) => k.startsWith('__kinetic'))")).toEqual([]);
  expect(await a.ui("!!document.querySelector('[data-dock]')")).toBe(true);
});
```

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run --project unit apps/desktop/test/unit/test-hooks.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** (signatures above). Grep `__kinetic` under `apps/desktop/src` afterwards; only `test-hooks.ts` may assign to `window`.

- [ ] **Step 4: Run the tests**

Run: `npm run check`
Expected: PASS. All existing integration tests pass with the default `testHooks: true`.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src apps/desktop/test
git commit -m "fix(desktop): expose test handles only when test hooks are on"
```

---

### Task 7: One crashing panel stays inside its panel (UI)

**UI task.** Implementer and reviewer load `design-skills:interaction-design`, `frontend-design:frontend-design`, `design-skills:accessibility-audit` and `design-skills:ux-writing`.

**Files:**
- Create: `apps/desktop/src/ui/panels/PanelErrorBoundary.tsx`, styles in `apps/desktop/src/ui/panels/panel-error.css` (imported by the component; tokens only)
- Modify: `apps/desktop/src/ui/layout/api.ts` (`renderPanel` wraps every panel)
- Test: `apps/desktop/test/unit/panel-error.test.ts` (new), `apps/desktop/test/integration/app-layout.test.ts`

**Interfaces:**
- Consumes: `EmptyState`, `Button` (kit), `AlertIcon`, `sendDiag`, `getPanel`.
- Produces:
  - `class PanelErrorBoundary extends Component<{ panelId: string; title: string; children: ReactNode }, { error: Error | null; attempt: number }>`
  - Error state markup: root `[data-panel-error=<panelId>]` with `role="alert"`. Title `<Title> stopped working`. Body: the error's first line, clamped to 200 characters (reuse `commandErrorText`'s clamp, or extract a shared `oneLine(text, max)`). A primary button **Try again** that sets `{ error: null, attempt: attempt + 1 }`; children are keyed by `attempt` so they remount.
  - `componentDidCatch` sends `{ type: "log", payload: { level: "error", proc: "ui", msg: "panel crashed", data: { panel: panelId, message } } }`. It is a log, not a crash report: the app did not crash.
  - `panelErrorView(title: string, error: unknown): { title: string; body: string }`, a pure helper for the unit test.

- [ ] **Step 1: Write the failing tests**

```ts
// panel-error.test.ts
it("names the panel and gives the reason on one line", () => expect(panelErrorView("Preview", new Error("boom\nat x"))).toEqual({ title: "Preview stopped working", body: "boom" }));
// app-layout.test.ts
it("a panel that throws shows a contained error with Try again; the dock and other panels keep working", async () => {
  // a.ui("window.__crash = true; window.__kineticTest.api.registerPanel({ id: 'test.crash', title: 'Crashy', defaultPlacement: 'right', component: () => { if (window.__crash) throw new Error('boom'); return null; } })")
  // show it via Ctrl+K "Show Crashy"
  expect(await a.ui("document.querySelector('[data-panel-error=\"test.crash\"]')?.textContent")).toContain("Crashy stopped working");
  expect(await a.ui("!!document.querySelector('[data-panel-body=problems]')")).toBe(true);
  // a.ui("window.__crash = false"); click "Try again"
  expect(await a.ui("!!document.querySelector('[data-panel-error=\"test.crash\"]')")).toBe(false);
});
it("a panel that still throws after Try again shows the error state again; the other panels stay", ...);
it("Try again is reachable by keyboard (Tab lands on it, Enter retries)", ...);
```

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run --project unit apps/desktop/test/unit/panel-error.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** (signatures above). `renderPanel` renders `createElement(PanelErrorBoundary, { panelId, title }, createElement(def.component, def.props ?? {}))`.

- [ ] **Step 4: Run the tests**

Run: `npm run check`
Expected: PASS. The app's "no console errors" checks may need the expected `boom` filtered **only** in the crash test.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/ui/panels apps/desktop/src/ui/layout/api.ts apps/desktop/test
git commit -m "fix(desktop): contain a crashing panel with a try-again state"
```

---

### Task 8: Layout model fixes: no empty groups, focus follows the moved panel

Both fixes are in the layout model and adapter, not the drag overlay. **Do not change `Overlay.tsx`, `drag.ts` visuals or `layout.css`** (Option A redesign is separate).

**Files:**
- Modify: `apps/desktop/src/ui/layout/tree.ts` (`removeInPlace`), `apps/desktop/src/ui/layout/api.ts` (`applyChoice`)
- Test: `apps/desktop/test/unit/layout-tree.test.ts`, `apps/desktop/test/integration/app-layout.test.ts`, `apps/desktop/test/integration/app-drag.test.ts`

**Interfaces:**
- Consumes: existing `removePanel(j, id): SerializedLayout`, `layout.applyChoice(panelId, choice): boolean`.
- Produces: `removePanel` never leaves a leaf with `views: []` anywhere in the tree. A root that is itself a leaf (one group) has its single panel removed, which leaves an empty root branch with `views` in no leaf, and `panels` without the id. After `applyChoice` returns true, `document.activeElement` is the moved panel's tab (`.k-tab[data-panel=<id>]`), for a drop and for the keyboard "Move panel…" path.

- [ ] **Step 1: Write the failing unit tests** (first pin down which shapes leave an empty group today. Read `rootOf` (casts the root to a branch) and the `norm` path. Likely suspects: a root that is a single leaf, and a root branch whose children all empty out. Write one test per suspect.)

```ts
it("removing the last panel of any group leaves no empty group", () => {
  for (const id of allPanelIds(fixture())) {
    const out = removePanel(fixture(), id);
    expect(allLeaves(out.grid.root).filter((l) => l.views.length === 0)).toEqual([]);
  }
});
it("removing the only panel of a single-group layout leaves no empty group", () => { /* root is a leaf with one view */ });
it("removing every panel one by one never leaves an empty group", ...);
```

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run --project unit apps/desktop/test/unit/layout-tree.test.ts`
Expected: FAIL on at least one shape (if none fails, report that to the controller with the shapes tried, and ask whether the minor is about Dockview's runtime `closePanel` instead; add the integration check below either way).

- [ ] **Step 3: Fix `removeInPlace` so it handles a leaf root and empty-branch results**

- [ ] **Step 4: Write the failing integration tests**

```ts
// app-layout.test.ts
it("closing the last tab of a group leaves no empty group in the dock", async () => {
  // close every panel of one group via layout.closePanel
  expect(await a.ui("[...document.querySelectorAll('.dv-groupview')].filter((g) => !g.querySelector('.k-tab')).length")).toBe(0);
});
it("after Move panel… from the keyboard, focus is on the moved panel's tab", async () => {
  // Ctrl+K "Move panel…", pick a choice that rebuilds the dock (a new column)
  expect(await a.ui("document.activeElement?.closest('.k-tab')?.dataset.panel")).toBe("problems");
});
// app-drag.test.ts
it("after a drop that rebuilds the dock, focus is on the moved panel's tab", ...);
```

- [ ] **Step 5: Focus the moved tab at the end of `applyChoice`**

Focus `.k-tab[data-panel=<id>]` after `slideFrom`, on the next animation frame if the rebuilt tab isn't in the DOM yet. Keep it inside `layout/`.

- [ ] **Step 6: Run the tests**

Run: `npm run check`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/desktop/src/ui/layout/tree.ts apps/desktop/src/ui/layout/api.ts apps/desktop/test
git commit -m "fix(desktop): drop empty tab groups and keep focus on a moved panel"
```

---

### Task 9: The menu launcher rebuilds when stale and never fails silently

The owner avoids the terminal. Today `~/.local/share/applications/kinetic-dev.desktop` runs `electron dist/main.cjs` directly (`Terminal=false`). A stale `dist` stays stale, and a startup failure shows nothing. Packaging (AppImage, M5) is the next PR, not this one.

**Files:**
- Create: `apps/desktop/bin/stale.mjs` (staleness check extracted from `bin/kinetic.mjs`), `apps/desktop/bin/launch-dev.mjs`
- Modify: `apps/desktop/bin/kinetic.mjs` (imports `stale.mjs`), `scripts/install-dev-launcher.mjs` (new `Exec`)
- Test: `scripts/test/launcher.test.ts`, `scripts/test/launch-dev.test.ts` (new)

**Interfaces:**
- Produces:
  - `isStale(desktopDir: string): boolean` in `stale.mjs`: the same sources as today (`src`, `build.mjs`, `packages/engine/src`, `packages/project/src`), against `dist/main.cjs`.
  - `launch-dev.mjs` runs under Electron's own Node (`ELECTRON_RUN_AS_NODE=1`), so it needs neither nvm nor a system Node. It accepts `--desktop <dir>`, `--electron <path>`, `--log <file>`, `--build <script>` (test overrides). In order, it:
    1. appends a timestamped header to the log (default `${XDG_STATE_HOME:-~/.local/state}/kinetic/launcher.log`; keep the last 256 KB);
    2. rebuilds when `isStale` is true (build output goes to the log). If the build fails, it reports;
    3. starts Electron on `dist/main.cjs` with `ELECTRON_RUN_AS_NODE` removed from its env and output going to the log. If it exits non-zero within `STARTUP_MS = 20000`, it reports;
    4. reports by trying, in order, `kdialog --error`, `zenity --error`, `notify-send`. The text is `Kinetic couldn't start. Details are in <log path>.` (`Kinetic couldn't build.` for a failed build). The launcher exits 1.
  - The installer's `Exec`: `env ELECTRON_RUN_AS_NODE=1 "<electron>" "<repo>/apps/desktop/bin/launch-dev.mjs"`, quoted with the existing `quote()`. `Terminal=false` is kept.

- [ ] **Step 1: Write the failing tests** (fake Electron and fake dialog tools are small shell scripts in a temp dir on `PATH`; run the launcher with `process.execPath`)

```ts
it("launcher Exec runs launch-dev.mjs through Electron as Node", () => expect(text).toContain(`Exec=env ELECTRON_RUN_AS_NODE=1 "${f.electron}" "${join(f.root, "apps/desktop/bin/launch-dev.mjs")}"`));
it("rebuilds when a source is newer than dist/main.cjs, and not otherwise", ...); // --build points to a script that touches a marker file
it("a build that fails shows a kdialog error naming the log, and exits 1", ...);
it("an app that exits non-zero at startup shows an error naming the log", ...);
it("falls back to zenity, then notify-send, when kdialog is missing", ...);
it("with no dialog tool on PATH the failure is still written to the log and the exit code is non-zero", ...);
it("a clean start shows no dialog and leaves the app running", ...);
```

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run --project unit scripts/test/launcher.test.ts scripts/test/launch-dev.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** (as specified above). Strip `GIT_*` from the environment of any child that may run git (`build.mjs` runs `git describe`); see the repo-config incident in the m2 handoff.

- [ ] **Step 4: Run the tests**

Run: `npm run check`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/bin scripts
git commit -m "fix(desktop): rebuild a stale dev launch and report startup failures"
```

- [ ] **Step 6: Reinstall the launcher for the owner** (the controller runs this, not the owner): `npm run desktop:install-launcher`. Then start the launcher's `Exec` line once by hand to confirm the window opens.

---

### Task 10: The Output run log, saved for agents and included in crash reports

Split out of Task 5 (owner, 2026-12-01): Output works like a code console. It is **per run** (one app launch), **readable by agents** for debugging, and **included in crash reports** so that anything unintentional can be traced.

**Files:**
- Modify: `apps/desktop/src/ui/output/log.ts`, `apps/desktop/src/main/ipc.ts`, `apps/desktop/src/shared/bridge.ts`, `apps/desktop/src/ui/preload.ts`, the diagnostics folder helpers in main, `apps/desktop/src/diagnostics/crash-report.ts`, `apps/desktop/src/diagnostics/report-text.ts`, `apps/desktop/src/ui/shell/ReportViewer.tsx`
- Create: `apps/desktop/src/main/output-log.ts`
- Test: `apps/desktop/test/unit/output-log-file.test.ts` (new), `apps/desktop/test/unit/report-text.test.ts`, the report-viewer integration test

**Interfaces:**
- Consumes: `OutputEntry`, `appendOutput` (Task 5).
- Produces:
  - IPC `output:append(entry)`, guarded with `requireUi`. It accepts only a valid `OutputEntry` shape, cuts `text` to 4 KB and `detail` to 16 KB, and rejects anything else.
  - Every `appendOutput` also sends the entry to main.
  - `main/output-log.ts` exports `startOutputRun(dir: string, now?: Date, pid?: number): OutputRun`, where `OutputRun` is `{ path: string; append(e: OutputEntry): void; tail(n: number): OutputEntry[] }`. Each entry is written as one JSON line to `<diagnostics>/output/run-<ISO>-<pid>.jsonl` and mirrored to `<diagnostics>/output/latest.jsonl`, which is cleared at launch. Only the newest 10 run files are kept. Paths in the saved text are scrubbed the same way crash reports scrub the home folder.
  - When a project opens, Output gets an info line `Opened <folder name>`. `clearOutput()` clears only the panel; the run file is untouched.
  - The crash report gains `outputTail?: OutputEntry[]`, the last 50 entries of this run. It is left out if the file can't be read.
  - `formatReportText(r, opts?: { includeOutput?: boolean })` prints an "Output (this run)" section. `includeOutput` defaults to true.
  - ReportViewer gets an **Include output log** checkbox, ticked by default, next to "Copy as text". Ticking it must not shift the layout.
  - Older reports without `outputTail` still read correctly.

- [ ] **Step 1: Write the failing tests:**
  - "the output run file gets one JSON line per entry and latest.jsonl mirrors it"
  - "only the newest 10 run files are kept"
  - "output:append rejects a malformed entry and caps long text"
  - "a crash report includes the last 50 output entries of this run"
  - "Copy as text without 'Include output log' leaves the Output section out"
  - "opening a project adds an 'Opened <name>' line"
- [ ] **Step 2:** Run them and check that they fail.
- [ ] **Step 3:** Implement the signatures above.
- [ ] **Step 4:** Run `npm run check` and expect it to pass.
- [ ] **Step 5:** Commit with `feat(desktop): keep a per-run output log for agents and crash reports`.

---

### Task 11: Crash reports: a readable OS name and optional system info (UI)

(Task 10 adds `formatReportText(r, { includeOutput })` and an **Include output log** box first; put the system-info box beside it.)

Owner request (2026-12-01): crash reports must be able to include system info such as the OS, and including it is the user's choice. The owner switches between Windows and SteamOS, so the OS must be named in words a person recognises. Today `collectEnv` writes `${type()} ${release()}` (e.g. `Linux 7.2.7-valve2-...`, `Windows_NT 10.0.22631`), and "Copy as text" always includes the "This computer" section.

**UI task.** Implementer and reviewer load `design-skills:interaction-design`, `design-skills:ux-writing` and `design-skills:accessibility-audit`. No content shift when the option is toggled.

**Files:**
- Modify: `apps/desktop/src/diagnostics/crash-report.ts` (`CrashEnv.osName`), `apps/desktop/src/diagnostics/report-text.ts`, `apps/desktop/src/main/ipc.ts` (`diagnostics:copyReport`), `apps/desktop/src/shared/bridge.ts`, `apps/desktop/src/ui/preload.ts`, `apps/desktop/src/ui/shell/ReportViewer.tsx`
- Test: `apps/desktop/test/unit/report-text.test.ts`, `apps/desktop/test/unit/os-name.test.ts` (new), the existing crash/report integration test

**Interfaces:**
- Produces:
  - `osName(platform: NodeJS.Platform, release: string, readOsRelease?: () => string | undefined, version?: string): string` in `crash-report.ts`. Linux: `PRETTY_NAME` from `/etc/os-release` (e.g. `SteamOS`), falling back to `Linux <release>`. Windows: `os.version()` (e.g. `Windows 11 Pro`), falling back to `Windows <release>`. macOS: `macOS <release>`. `CrashEnv` gains `osName?: string` (optional, so older reports still read).
  - `formatReportText(r, opts?: { includeSystem?: boolean }): string`. Default `true`. When false, the "This computer" section is replaced by `This computer: not included`.
  - `kinetic.diagnostics.copyReport(id: string, opts?: { includeSystem?: boolean }): Promise<void>`. IPC validates `opts` (a plain object with an optional boolean, anything else throws).
  - ReportViewer: a checkbox labelled **Include system info (OS, app versions, graphics)**, checked by default, next to "Copy as text". It is remembered for the session only. The System row shows `osName (arch)` when present, otherwise the old `os (arch)`.

- [ ] **Step 1: Write the failing tests**

```ts
// os-name.test.ts
it("names SteamOS from os-release", () => expect(osName("linux", "7.2.7-valve2", () => 'NAME="SteamOS"\nPRETTY_NAME="SteamOS"\n')).toBe("SteamOS"));
it("falls back to Linux <release> without os-release", () => expect(osName("linux", "6.1.0", () => undefined)).toBe("Linux 6.1.0"));
it("uses the Windows product name", () => expect(osName("win32", "10.0.22631", undefined, "Windows 11 Pro")).toBe("Windows 11 Pro"));
// report-text.test.ts
it("includes the system section by default, with the readable OS name", () => expect(formatReportText(report)).toContain("OS: SteamOS (x64)"));
it("leaves out every system detail when includeSystem is false", () => { const t = formatReportText(report, { includeSystem: false }); expect(t).toContain("This computer: not included"); expect(t).not.toMatch(/Electron|Chromium|x64|SteamOS/); });
it("an old report without osName still prints its os string", ...);
```

- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run --project unit apps/desktop/test/unit/os-name.test.ts apps/desktop/test/unit/report-text.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement** using the signatures above. `readOsRelease` defaults to a guarded `readFileSync("/etc/os-release")`, which must never throw.

- [ ] **Step 4: Integration.** In the existing report-viewer test, uncheck the box, click "Copy as text", read the clipboard, and expect no `OS:` line. With the box checked, expect an `OS:` line. Also check that the dialog's size doesn't change when the box is toggled.

- [ ] **Step 5: Run the tests.** Run `npm run check`. Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src apps/desktop/test
git commit -m "feat(desktop): name the os in crash reports and let the user leave system info out"
```

---

### Task 12: Rename "Problems" to "Live Checks" in the UI ("checks" in the public API) (UI)

Owner decision (2026-12-01): the Problems panel becomes **Live Checks** (title), "checks" for short in code and the API. "Live" says it needs no run or export: it updates as the project changes, and covers video-design checks too (text on screen too briefly, outside safe zones). It shows what's wrong with the project *now* (errors, warnings and, later, edit-lint checks). Output is the history. API 0.1.0 has not been released yet, so this is the cheap moment to rename its public members too.

**UI task.** Implementer and reviewer load `design-skills:ux-writing`, `design-skills:interaction-design` and `design-skills:accessibility-audit`. No content shifts.

**Scope:**
- **User-facing text:**
  - Panel title "Live Checks", Window menu "Show Live Checks", tooltip "Open Live Checks".
  - Empty state "All checks pass".
  - Status count `No issues found` → use `All checks pass` / `1 error` / `2 errors, 1 warning`. Keep tone and icon as today.
  - Tooltip "Open Checks".
  - ARIA labels: "Project checks", "Checks in Clip c1".
  - Every remaining "problem(s)" a user can read in the desktop UI, including KitShowcase.
- **Panel id:**
  - `problems` → `checks`, so the command becomes `window.show.checks`.
  - Saved layouts and user presets that contain `problems` must load: map the old id to `checks` in layout validation/restore, and add a test with an old saved layout.
- **Public API (`extension-api/index.ts`), renamed before 0.1.0 ships:**
  - `ApiProblem` → `ApiCheck`, `ApiProblemSource` → `ApiCheckSource`, `ApiProblemCounts` → `ApiCheckCounts`
  - `registerProblemSource` → `registerCheckSource`
  - `api.problems` → `api.checks`
  - Contract test `describe` names follow, and the surface test still passes.
- **Internal desktop names:**
  - `ui/problems/` → `ui/checks/`, `Problems.tsx` → `Checks.tsx`, `extensions/problem-count` → `extensions/check-count` (item `checkCount.status`)
  - Data attributes `data-problem*` → `data-check*`, `data-status=problems` → `data-status=checks`. Update the integration selectors; the assertions stay the same.
- **Out of scope:**
  - `packages/project`'s `Problem` type and the CLI's `validate` output wording. That is engine/CLI vocabulary for agents. Add one line in Task 13's docs noting that the UI calls them checks.
  - Historical docs.

- [ ] Step 1: Write failing tests:
  - "an old saved layout with a problems panel restores it as checks"
  - "the Checks panel title, empty state and status text"
  - the contract surface for the renamed members
- [ ] Step 2: Run them and see them fail.
- [ ] Step 3: Rename (mechanical, plus the layout migration).
- [ ] Step 4: Run `npm run check` and confirm it passes. Grep the desktop UI source for user-visible "problem" and expect none.
- [ ] Step 5: Commit `refactor(desktop)!: rename problems to checks in the ui and the extension api`. The `!` is fine: API 0.x.

---

### Task 13: ADR 0007, docs and roadmap

**Files:**
- Create: `docs/decisions/0007-extension-api.md` (template: `0001`)
- Create: `docs/superpowers/handoffs/<finish date>-after-extension-api.md`
- Modify: `CLAUDE.md` (extension-points table, "How to add one", handoff pointer, launcher line under Commands), `docs/README.md` (newest decision → 0007), `docs/guide/app-shell.md`, `docs/superpowers/specs/2026-11-30-video-app-foundation-design.md` §9

**Interfaces:**
- Consumes: every name above, exactly as built.

- [ ] **Step 1: Write ADR 0007** (Context / Decision / Consequences, as in 0001). It must state:
  - The API (`apps/desktop/src/ui/extension-api/index.ts`, members as in Task 2), the owner-prefix rule, and that built-ins use the same registries (Problems sources and the status count are the first two).
  - Versioning: `KINETIC_API_VERSION` follows semver. While it is 0.x, any minor may break. 1.0 comes once two features have lived behind the API through one milestone unchanged. Any edit to `index.ts` bumps the version.
  - Contract tests: every public member has a `describe("api.<member>")` in `apps/desktop/test/contract/`, enforced by `surface.contract.test.ts`. A change that breaks one bumps the version or is not allowed.
  - The arch rules `extensions-use-only-the-public-api` and `extension-api-imports-nothing-from-the-app`.
  - The next door: `applyOperations` with M3 operations, then the M3 Inspector through the API (investigation §4 step 4).
  - **No plugin format yet** (no manifest, install, sandbox, version ranges) until both hold: (a) the API is 1.0; (b) there are two real outside candidates (e.g. puppet #2 plus a component pack).
  - **Where extensions live:** for now in this repo under `apps/desktop/src/ui/extensions/`, where the arch rule gives the same isolation a separate repo would. A separate plugin-library repo comes later, once all three hold: the API is 1.0, a plugin format and manifest exist, and there are plugins with their own release cadence or for other users.
  - **Open questions (owner):** panel trust (in-page trusted vs sandboxed frame); who extensions are for (you and your agents vs strangers); per-project pinning vs per-user install.
  - Also recorded: command failures go to the Output panel (events) plus diagnostics logs, not toasts and not Problems (state). Next door: `api.log(...)` so extensions can write to Output. Crash reports name the OS in words and system info is the user's choice when copying. The `window.__kinetic*` test handles exist only with test hooks on.

- [ ] **Step 2: Update CLAUDE.md**
  - Add a row: `Feature that should work like an outside extension (status item, problem source, panel + command) | **Extension API** (kineticApi 0.x, apps/desktop/src/ui/extension-api/index.ts); in-tree extensions live in ui/extensions/ and may import only that file`.
  - Add "How to add one" bullets for **Problem source** and **Status item**.
  - Panel bullet: "import its own stylesheet from the panel module".
  - Point the handoff pointer at the new handoff.
  - Commands line: the menu entry rebuilds when stale and shows an error dialog naming its log.

- [ ] **Step 3: Update `docs/guide/app-shell.md`**: sections "Extension API", "Problem sources" and "Status items", a line on test hooks under "Tests", and the launcher behaviour under "Launching". Use only paths and scripts that exist, because `docs:check` fails on stale ones.

- [ ] **Step 4: Roadmap (spec §9 and the handoff), a few lines only.** Add a status line to §9: *"Agreed order (2026-12-01): this extension-API + fixes PR; then packaging (M5) and the drag-and-dock redesign (Option A, Quiet look) as their own PRs, both before M3; then M3; the MCP server right after M3 (moved from M7, as already allowed); then M4."* The handoff repeats it and lists what shipped, the owner's open ADR questions, and the deferred minors this PR closed (command errors, panel error boundary, focus after drop, empty groups, prod test handles, launcher).

- [ ] **Step 5: Run the checks**

Run: `npm run docs:check` and then `npm run check`
Expected: PASS (no orphan or stale-reference failures).

- [ ] **Step 6: Commit**

```bash
git add docs CLAUDE.md
git commit -m "docs: record the extension api decision and the agreed roadmap"
```

---

## After the last task

Run a whole-branch review (fresh reviewer subagent, most capable model) against this plan and the ADR. Then run `npm run check` one more time at the final HEAD, push, and publish the review summary for the owner as an artifact (the owner reviews remotely). Do not merge. `main` takes releases only, after the owner approves.
