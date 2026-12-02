> Historical: shipped in v0.5.0. Current behaviour: see [the look guide](../../guide/look.md).

# UI drift guard, Live Checks badge and enforced API versioning: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (owner's choice) to implement this plan task by task: one task at a time, a fresh **implementer** subagent, then a separate fresh **reviewer** subagent that checks the task against this plan before the next task starts, and a whole-branch review at the end. Steps use checkbox (`- [ ]`) syntax for tracking. Tasks marked **UI** require **both** the implementer and the reviewer to load `design-skills:design-systems`, `design-skills:interaction-design`, `frontend-design:frontend-design` and `design-skills:accessibility-audit` with the Skill tool before touching code or reviewing (and `design-skills:ux-writing` where the task changes words a user reads or hears, per CLAUDE.md).

**Goal:** Make UI drift fail the build: every unit, motion value, icon and interactive or status element comes from the tokens, the icon set or the kit (with explicit, reasoned opt-outs), the kit has golden screenshots per platform, the Live Checks summary becomes a badge, and the extension API's version is enforced against the last release tag.

**Architecture:** Static guard tests in `apps/desktop/test/unit/look-*.test.ts` scan `apps/desktop/src/ui/**` (CSS, TS, TSX, HTML) through one shared scanner (`look-scan.ts`). Each guard has an inline `OPT_OUTS` map (finding → reason) that must match reality exactly, the pattern of `EXPECTED_OPT_OUTS` in `app-panel-scroll.test.ts`. Violations found by the survey below are fixed by adding tokens and kit primitives first, then using them. Kit screenshots are an integration test on offscreen Electron that writes a self-contained HTML diff report for publishing as an Artifact. The API check is a contract test that compares a normalized text surface of `index.ts` with a committed snapshot and with the file at the last `v*` tag.

**Tech Stack:** TypeScript 7, React 19, Electron (offscreen harness), vitest (unit / contract / integration projects), pixelmatch + pngjs (already dev dependencies), dependency-cruiser, Biome.

**Spec:** No single spec file. The plan argues from:
- GitHub issue #20 (`~/.local/bin/gh issue view 20`), items 1–6. Item 7 (copy lint) is out of scope.
- The owner-agreed scope for this branch: issue #20 items 1–6; the Live Checks summary line as a kit badge; systematic, enforced API versioning; archiving the m3-prep plan; four follow-ups from the v0.4.0 final review.
- `docs/decisions/0007-extension-api.md` (versioning section) and `docs/superpowers/handoffs/2026-12-01-after-extension-api.md`.
- CLAUDE.md "UI rules (from the owner)" and "Docs".
- The violation survey at the end of this plan (made at `v0.4.0`, commit `18e518f`).

## Global Constraints

- Branch: `ui-drift-guard` (made from `main` at `v0.4.0`). Never commit to `main`.
- Before any `npm`/`npx`: `. ~/.nvm/nvm.sh`.
- Commits: Conventional Commits, **lowercase subject**, `type(scope): summary` (e.g. `test(look): guard raw units outside tokens`). commitlint rejects body/footer lines over 100 characters. Check `git config user.name` is `cascade` before committing. Never skip the pre-commit hook (`npm run check:fast`).
- Hard rule 5: write the failing test first; run it and see it fail for the stated reason before writing code.
- **No content shifts, horizontal or vertical** (the owner's biggest pet peeve). Anything that appears, disappears, changes count or errors must not move anything else: fixed slots, reserved widths, overlay instead of insert, stable scrollbar gutters. A reviewer treats a visible shift as an Important finding.
- Token values stay identical when a literal becomes a token: Tasks 2–4 must not change a single rendered pixel (the existing app-look, layout and drag tests stay green unchanged).
- Every release ships on Windows and Linux: no platform-specific paths. Build paths with `node:path` `join`; guard output and opt-out keys use `/` on every OS; npm scripts never use `VAR=1 cmd` (set env through `spawn` options in a Node script).
- A missing primitive is added to the kit (`apps/desktop/src/ui/look/kit/`) first, then used. Kit primitives may take a `className` only for placement (margins, grid/flex placement) by the caller.
- Opt-outs are explicit: a guard's `OPT_OUTS` entry is `"<path relative to src/ui, with />: <trimmed source line>": "<reason>"`. A stale entry (matching nothing) fails, like an unlisted violation.
- Words stay in tooltips, accessible labels and live regions when a count or state becomes a badge (CLAUDE.md UI rules).
- `KINETIC_API_VERSION` stays `"0.1.0"` in this PR unless a task changes `extension-api/index.ts` (none plans to).
- Actions minutes are scarce: CI runs on the PR only. Push the branch after each reviewed task (backup; branch pushes do not run CI). Open the PR once, after the whole-branch review passes. No duplicate CI runs: push the PR's commits together.
- Full `npm run check` must be green at the end of every task that touches `src/` (integration tests launch offscreen Electron); a task that only touches unit tests and docs may run `npm run check:fast`.
- Doc-touch rule is PR-level: Tasks 1, 2 and 9 change the desktop and tooling docs, so intermediate commits need no `Docs: unaffected` trailer.
- Ledger (git-ignored): `.superpowers/sdd/2026-12-01-ui-drift-guard/progress.md`.

## Review Focus

1. **A violation written across lines or in a dense one-liner** (a `transition:` whose values sit on the next lines, `a{z-index:5;border:1px solid}` on one line). A person expects the guard to catch it. Test in Task 2: `"the scanner reads multi-line and one-line declarations"`.
2. **The guards and snapshots on Windows.** `relative()` gives `\`; opt-out keys would never match and every guard would fail on the owner's Windows days. Test in Task 2: `"findings and opt-out keys use / on every OS"`.
3. **Counts at the edges: no project, zero, one, 99+, a source that crashes.** A person expects the status bar and the Live Checks summary never to move anything beside them. Tests in Task 5: `"the summary badges keep their width from 0 to 99+ checks"` and `"a status item that crashes keeps its slot width"`.
4. **The API check in a clone without tags** (shallow CI checkout, a fork, a tarball). A person expects a loud failure that says how to fix it, never a silent pass. Test in Task 1: `"with no release tag reachable the check fails and says to fetch tags"`.
5. **Kit screenshots that differ between two runs on the same machine** (fonts still loading, the caret blinking, a tooltip mid-fade, a saved interface size from the user's settings). A person expects a stable result or none. Test in Task 9: `"two captures in a row are identical"`, plus launching with a fresh user data folder.

---

## File map

| File | Responsibility | Task |
|---|---|---|
| `apps/desktop/test/contract/api-surface.ts` | normalize `index.ts` to its public surface; read the version; compare semver; find the last release tag; `--write` CLI | 1 |
| `apps/desktop/test/contract/api-surface.snap.txt` | committed surface snapshot | 1 |
| `apps/desktop/test/unit/api-surface.test.ts` | unit tests for the helper | 1 |
| `apps/desktop/test/unit/look-scan.ts` | shared scanner for the look guards | 2 |
| `apps/desktop/test/unit/look-units.test.ts` | px, z-index, shadow, radius, font-size guard | 2 |
| `apps/desktop/test/unit/look-motion.test.ts` | durations, easings, reduced motion, JS motion guard | 3 |
| `apps/desktop/src/ui/look/motion.ts` | `motionMs()`, `reducedMotion()` for JS motion | 3 |
| `apps/desktop/test/unit/look-icons.test.ts` | one icon set guard | 4 |
| `apps/desktop/test/unit/look-kit.test.ts` | raw interactive elements, live regions, status tones, kit classes, kit namespace guards | 5–8 |
| `apps/desktop/src/ui/look/kit/{BadgeGroup,VisuallyHidden,Notice,Kbd,RowButton,Checkbox,Slider,Fieldset}.tsx` | new kit primitives | 5–7 |
| `apps/desktop/src/ui/shell/shell.css`, `apps/desktop/src/ui/commands/commands.css` | app styles moved out of `kit.css` | 8 |
| `apps/desktop/test/integration/app-kit-snapshots.test.ts`, `apps/desktop/test/integration/snapshot-report.ts` | kit golden screenshots and the HTML diff report | 9 |
| `apps/desktop/test/kit-snapshots/<platform>[-ci]/*.png` | per-platform baselines | 9 |
| `scripts/kit-snapshots.mjs` | `npm run kit:snapshots [-- --update]`, cross-platform | 9 |
| `docs/guide/look.md` | tokens, kit, icons, motion, the guards and their opt-outs, snapshots | 2–9 |

---

### Task 1: Enforced API versioning, and archive the m3-prep plan

**Files:**
- Create: `apps/desktop/test/contract/api-surface.ts`, `apps/desktop/test/contract/api-surface.snap.txt`, `apps/desktop/test/unit/api-surface.test.ts`
- Modify: `apps/desktop/test/contract/surface.contract.test.ts`, `package.json` (script `api:snapshot`), `docs/decisions/0007-extension-api.md` (Versioning), `docs/guide/app-shell.md` (Extension API paragraph), `CLAUDE.md` (Commands), `docs/VERSIONING.md` (one line: the API version is separate from the app version and is enforced by the contract suite)
- Move: `docs/superpowers/plans/2026-12-01-extension-api-and-fixes.md` → `docs/archive/v0.4.0/2026-12-01-extension-api-and-fixes.md`

**Interfaces:**
- Consumes: nothing from other tasks.
- Produces (all in `api-surface.ts`):
  - `apiSurface(source: string): string`: comments removed, the `KINETIC_API_VERSION` literal replaced by `"<version>"`, whitespace collapsed, trailing commas before `}`/`)`/`]` removed, one top-level `export` declaration per line. Comment-only and formatting-only edits do not change it.
  - `apiVersion(source: string): string`: the `KINETIC_API_VERSION` literal; throws if absent.
  - `compareSemver(a: string, b: string): -1 | 0 | 1`: numeric `major.minor.patch`.
  - `lastReleaseTag(cwd: string): string | null`: `git describe --tags --abbrev=0 --match "v[0-9]*" HEAD` via `spawnSync` (no shell); `null` when git fails or finds no tag.
  - `fileAtTag(cwd: string, tag: string, path: string): string | null`: `git show <tag>:<path>` (path with `/`); `null` when the file did not exist then.
  - `releaseCheck(cwd: string): { tag: string; before: string; now: string; changed: boolean }`: `before`/`now` are the `index.ts` sources at the tag and now (`before` is `""` when the file did not exist then); throws `No release tag (v*) is reachable from HEAD. Fetch tags: git fetch --tags (in CI: actions/checkout with fetch-depth: 0).` when `lastReleaseTag` is `null`.
  - CLI: `tsx apps/desktop/test/contract/api-surface.ts --write` rewrites the snapshot; `npm run api:snapshot` runs it.

- [ ] **Step 1: Write the failing unit tests** in `apps/desktop/test/unit/api-surface.test.ts`:
  - `"apiSurface ignores comments and formatting"`: two sources that differ only in a `/** */` comment, a `//` comment, line breaks and a trailing comma give equal surfaces.
  - `"apiSurface sees a renamed member, a new member and a changed type"`: each of those three edits gives a different surface.
  - `"apiSurface does not include the version value"`: `"0.1.0"` vs `"0.2.0"` give equal surfaces; `apiVersion` returns `"0.1.0"` and `"0.2.0"`.
  - `"compareSemver compares numerically"`: `compareSemver("0.10.0", "0.9.0") === 1`, `("0.1.0", "0.1.0") === 0`, `("0.1.0", "0.2.0") === -1`, `("1.0.0", "0.99.99") === 1`.
  - `"with no release tag reachable the check fails and says to fetch tags"`: in a `git init` temp folder with one commit and no tag, `lastReleaseTag(dir)` is `null`; and `releaseCheck(dir)` throws an error whose message contains `fetch-depth: 0` and `git fetch --tags`.
- [ ] **Step 2: Run** `. ~/.nvm/nvm.sh && npx vitest run --project unit apps/desktop/test/unit/api-surface.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement `api-surface.ts`** with the signatures above. A regex/tokenizer pass is enough: `index.ts` is types and one constant (arch rule `extension-api-imports-nothing-from-the-app`). Repo root = `join(import.meta.dirname, "..", "..", "..", "..")`.
- [ ] **Step 4: Run the unit tests.** Expected: PASS.
- [ ] **Step 5: Write the failing contract tests** in `surface.contract.test.ts` (replace the hard-coded `"KINETIC_API_VERSION is 0.1.0"` test):
  - `"the host reports KINETIC_API_VERSION"`: `createKineticApi("x").apiVersion === KINETIC_API_VERSION`.
  - `"the committed surface snapshot matches index.ts"`: `apiSurface(index.ts)` equals `api-surface.snap.txt`; the failure message says: `The public API changed. Run npm run api:snapshot, bump KINETIC_API_VERSION (semver; while 0.x a minor may break) and add a contract test.`
  - `"a surface change since the last release bumps KINETIC_API_VERSION"`: with `r = releaseCheck(repo)`: if `r.changed`, `compareSemver(apiVersion(now), apiVersion(before)) === 1`; always `compareSemver(now, before) >= 0` (never goes down). When `index.ts` did not exist at the tag, the test passes and says so with `ctx.skip(reason)`.
- [ ] **Step 6: Run** `npx vitest run --project contract`. Expected: FAIL on the missing snapshot. Run `npm run api:snapshot`; run again: PASS. Prove the guard: temporarily rename a member in `index.ts`, see both new tests fail with the messages above, revert.
- [ ] **Step 7: Docs.** ADR 0007 gets a dated `## Update 2026-12-01 (ui-drift-guard): versioning is enforced` section and its Versioning paragraph is updated: the surface is the normalized text of `index.ts` (comments excluded), committed as `api-surface.snap.txt`; it is compared with the file at the last `v*` tag; a change needs a higher version; 0.1.0 shipped in v0.4.0, so the open "bump to 0.2.0 for this PR's renames" question is closed (any change from now on bumps). Note the gap: the kit and icons are importable by extensions but are not part of the versioned surface yet. Update the app-shell guide's Extension API paragraph and add `npm run api:snapshot` to CLAUDE.md Commands.
- [ ] **Step 8: Archive the plan.** `git mv` it to `docs/archive/v0.4.0/`; first line `> Historical: shipped in v0.4.0. Current behaviour: see [the app shell guide](../../guide/app-shell.md).`, then a blank line. Update the handoff's "Working method" line only if `npm run docs:check` complains (history folders are exempt).
- [ ] **Step 9: Verify** `npm run check:fast`. Expected: PASS.
- [ ] **Step 10: Commit** (two commits):
  `test(api): enforce a version bump when the public surface changes` (helper, tests, snapshot, script, ADR, guide, CLAUDE.md, VERSIONING.md) and `docs: archive the v0.4.0 plan`.

---

### Task 2: Tokens for every unit (UI)

**Files:**
- Create: `apps/desktop/test/unit/look-scan.ts`, `apps/desktop/test/unit/look-units.test.ts`, `docs/guide/look.md`
- Modify: `apps/desktop/src/ui/look/tokens.css` (new tokens, header comment), `look/kit.css`, `layout/layout.css`, `panels/checks.css`, `output/output.css`, `panels/preview/preview.css` (all under `apps/desktop/src/ui/`), `apps/desktop/test/unit/look-tokens.test.ts` (use the shared scanner), `docs/README.md` and `docs/guide/app-shell.md` (link the new guide), `docs/doc-map.json` (add it to `desktop`), CLAUDE.md UI rules (one line: "Enforced by the look guards; see docs/guide/look.md").

**Interfaces:**
- Consumes: nothing.
- Produces (`look-scan.ts`, used by every later guard):
  - `UI_DIR: string` (`apps/desktop/src/ui`), `uiFiles(ext: RegExp): string[]`.
  - `rel(file: string): string`: relative to `UI_DIR`, always with `/`.
  - `inKit(relPath: string): boolean`: true for `look/**` (tokens, kit, `kit.css`, icons, motion, showcase).
  - `stripComments(text: string, kind: "css" | "ts"): string` (keeps line numbers).
  - `cssDeclarations(css: string): { prop: string; value: string; line: string }[]`: one entry per declaration, multi-line values joined, one-line rules split; at-rule preludes returned as `{ prop: "@media" | "@container" | ..., value: prelude }`.
  - `classSelectors(css: string): string[]` (each selector's classes, for Task 8).
  - `checkOptOuts(found: string[], optOuts: Record<string, string>): { unlisted: string[]; stale: string[]; noReason: string[] }`.
  - Finding format everywhere: `` `${rel(file)}: ${line.trim()}` ``.
- Produces (tokens, exact names; values equal the literals they replace):
  - Lines: `--k-line-w: 1px`, `--k-line-w-mid: 1.5px`, `--k-line-w-strong: 2px`, `--k-sr-size: 1px` (visually-hidden box).
  - Layers, one ordered list with a comment: `--k-z-under: -1`, `--k-z-raise: 1`, `--k-z-dock-overlay: 50`, `--k-z-drag: 700`, `--k-z-preview-full: 750`, `--k-z-toast: 800`, `--k-z-menu: 900`, `--k-z-tip: 1000`, `--k-z-drop: 1100`.
  - Shadows (derived block): `--k-shadow-field-focus: 0 0 0 var(--k-line-w) var(--k-accent)`, `--k-shadow-tab-active: inset 0 var(--k-line-w-strong) 0 var(--k-accent)`, `--k-shadow-playhead: 0 0 0 var(--k-playhead-line) var(--k-panel)`.
  - Sizes: `--k-dock-sash: 4px` (Dockview's fixed sash width), `--k-kit-side-min: 260px`, `--k-kit-row-min: 200px`, `--k-kit-tile-min: 200px`, `--k-report-pre-max-h: 200px`.
  - Radius: the toggle thumb's `50%` becomes `var(--k-radius-full)`.

- [ ] **Step 1: Load the four design skills** (implementer and reviewer).
- [ ] **Step 2: Write the failing tests** in `look-units.test.ts`:
  - `"no raw px outside tokens.css"`: any `\d*\.?\d+px` in a declaration value (after removing `var(...)`) other than `0px`, in every `.css` under `src/ui` except `look/tokens.css`, including Dockview `--dv-*` properties; also any `\d+px` inside a string or template literal in `.ts`/`.tsx` (0 today). Expect `unlisted` and `stale` to be `[]`.
  - `"z-index, box-shadow, border-radius and font-size come from tokens"`: `z-index` (and `--dv-overlay-z-index`) is a single `var(--k-z-*)`; `box-shadow` is `none` or a single `var(--k-shadow*)`; `*radius` is `0`, `0px` or a single `var(--k-radius*)`; `font-size` is `inherit` or a single `var(--k-text-*)`.
  - `"lists the opt-outs (with their reasons)"`: `OPT_OUTS` is exactly `{ "panels/preview/preview.css: @container (max-width: 460px) {": "container query conditions cannot read custom properties" }`; every reason is non-empty.
  - `"the scanner reads multi-line and one-line declarations"`: `cssDeclarations("a{z-index:5;border:1px solid}")` has 2 entries; a `transition:` with values on three following lines is one entry whose value has all three.
  - `"findings and opt-out keys use / on every OS"`: `rel(join(UI_DIR, "a", "b.css")) === "a/b.css"`; no `OPT_OUTS` key in any `look-*.test.ts` contains `\`.
  - `"the guard catches units"`: samples `border: 1px solid var(--k-line)`, `z-index: 3`, `box-shadow: 0 1px 0 var(--k-line)`, `border-radius: 3px`, `font-size: 12px` each give one finding; `margin: 0`, `width: var(--k-icon)`, `padding: calc(var(--k-space-1) - var(--k-line-w))` give none.
- [ ] **Step 3: Run** `npx vitest run --project unit apps/desktop/test/unit/look-units.test.ts`. Expected: FAIL listing the 39 px, 9 z-index, 3 shadow and 1 radius findings from the survey. Paste the list into the ledger.
- [ ] **Step 4: Add the tokens** above to `tokens.css` (lines, layers and sizes in the scales block; shadows in the derived block). Update its header comment: no raw px, ms, z-index, shadow, radius or font size outside this file (`look-units.test.ts`, `look-motion.test.ts`), colours (`look-tokens.test.ts`).
- [ ] **Step 5: Replace every finding** with its token (`calc((4px - var(--k-sash-hit)) / 2)` → `calc((var(--k-dock-sash) - var(--k-sash-hit)) / 2)`; `calc(var(--k-space-1) - 1px)` → `- var(--k-line-w)`). Move `look-tokens.test.ts` onto `look-scan.ts` with no change in what it checks.
- [ ] **Step 6: Run** the unit test (PASS), then `npm run test:integration -- app-look app-layout app-drag` (PASS, unchanged: the values are identical).
- [ ] **Step 7: Write `docs/guide/look.md`**: what the look is (tokens, kit, icons), "How to add a token", "Guards and opt-outs" (the finding format, where each `OPT_OUTS` lives, that stale entries fail), with a units section. Link it from `docs/README.md` and the app-shell guide's "Pieces at a glance" Look row; add it to `doc-map.json` `desktop`. `npm run docs:check` passes.
- [ ] **Step 8: Verify** `npm run check`. Expected: PASS.
- [ ] **Step 9: Commit** `feat(look): tokens for every unit, guarded by a test`.

---

### Task 3: Motion from tokens (UI)

**Files:**
- Create: `apps/desktop/src/ui/look/motion.ts`, `apps/desktop/test/unit/look-motion.test.ts`
- Modify: `look/tokens.css` (`--k-ease-in`), `layout/layout.css:319-320`, `layout/Overlay.tsx` (`SNAP_MS`, `matchMedia`), `layout/dockview-adapter.ts:340-366` (`slideFrom`), `output/OutputPanel.tsx:136` (name the 2000 ms note timer `NOTE_MS`), `apps/desktop/test/integration/app-layout.test.ts:75-88` (`settledRect`), `docs/guide/look.md` (motion section)

**Interfaces:**
- Consumes: `look-scan.ts` (Task 2).
- Produces (`look/motion.ts`):
  - `type MotionToken = "--k-dur" | "--k-dur-fast" | "--k-dur-snap"`.
  - `parseDuration(value: string): number`: `"120ms"` → 120, `"0.2s"` → 200, `""` or `"0ms"` → 0.
  - `motionMs(token: MotionToken): number`: `parseDuration(getComputedStyle(document.documentElement).getPropertyValue(token))`; 0 under reduced motion because the tokens are 0 there.
  - `reducedMotion(): boolean`: the only `prefers-reduced-motion` query in TS.
  - Token: `--k-ease-in: cubic-bezier(0.42, 0, 1, 1)` (identical to the `ease-in` keyword).

- [ ] **Step 1: Load the four design skills.**
- [ ] **Step 2: Write the failing tests** in `look-motion.test.ts`:
  - `"transition and animation durations and easings come from tokens"`: in CSS outside `tokens.css`, every time value in `transition*`/`animation*` declarations is a `var(--k-dur*)`, and no `ease`, `ease-in`, `ease-out`, `ease-in-out`, `linear`, `cubic-bezier(` or `steps(` appears outside `var(...)`.
  - `"every duration token is zeroed under reduced motion"`: the set of `--k-dur*` names defined in `tokens.css` equals the set set to `0ms` inside its `@media (prefers-reduced-motion: reduce)` block.
  - `"JS motion goes through look/motion.ts"`: outside `look/`, no `prefers-reduced-motion`, no `.animate(`, no `.style.transition`/`.style.animation` writes in `.ts`/`.tsx`.
  - `"timer constants are listed as timers, not motion"`: every `const [A-Z_]+_MS = <number>` in `src/ui` is a key of `TIMERS`, exactly: `HOVER_DELAY_MS`, `COMPASS_DELAY_MS`, `DROP_HOLD_MS`, `TOAST_MS`, `AUTOSAVE_MS`, `NOTE_MS`, `DEFAULT_FRAME_TIMEOUT_MS`, `DEFAULT_STALL_TIMEOUT_MS`, each with a one-line reason (what it waits for). `SNAP_MS` is not allowed.
  - `"setTimeout delays are named"`: no `setTimeout(..., <number other than 0>)` in `src/ui`.
  - `"parseDuration reads ms and s"`: the three cases above.
- [ ] **Step 3: Run** the test. Expected: FAIL with 2 easings (`layout/layout.css` `ease-in` ×2), 2 reduced-motion queries (`Overlay.tsx`, `dockview-adapter.ts`), `SNAP_MS`, and the bare delays `400` and `2000`.
- [ ] **Step 4: Implement** `look/motion.ts`; add `--k-ease-in`; use it in `layout.css`; `Overlay.tsx` uses `motionMs("--k-dur-snap")` and `reducedMotion()`; `slideFrom` uses `reducedMotion()` and a fallback of `motionMs("--k-dur") + SLIDE_GRACE_MS` (add `SLIDE_GRACE_MS` to `TIMERS`: "fallback if transitionend never fires"); `OutputPanel` names `NOTE_MS = 2000`.
- [ ] **Step 5: Fix `settledRect`** (follow-up): "busy" means `document.querySelector('[data-dock]').getAnimations({ subtree: true }).length > 0` or a sliding group, so a tooltip or toast animation elsewhere no longer holds it. Update its doc comment.
- [ ] **Step 6: Run** the unit test (PASS), then `npm run test:integration -- app-layout app-drag` three times in a row. Expected: PASS each time.
- [ ] **Step 7: Docs**: motion section in `docs/guide/look.md` (tokens only; JS reads `motionMs`; timers are listed in `TIMERS`).
- [ ] **Step 8: Verify** `npm run check`. **Commit** `feat(look): motion only from tokens, guarded by a test`.

---

### Task 4: One icon set (UI)

**Files:**
- Create: `apps/desktop/test/unit/look-icons.test.ts`
- Modify: `look/icons.tsx` (size prop, new icons), `look/kit.css` (icon sizes; select chevron), `look/kit/Select.tsx`, `look/kit/IconButton.tsx` (`size: "lg"`), `layout/Overlay.tsx` (drop `CompassIcon`), `layout/dockview-adapter.ts` (close icon classes), `layout/layout.css`, `panels/checks.css`, `output/output.css`, `panels/preview/preview.css`, `panels/preview/Transport.tsx` (play button), the shell users of `.k-start-icon .k-icon` / `.k-start-error .k-icon` / `.k-mark .k-icon` (`shell/StartScreen.tsx`, `shell/MenuBar.tsx` and their rules in `kit.css`), `docs/guide/look.md` (icons section)

**Interfaces:**
- Consumes: `look-scan.ts`.
- Produces:
  - Every icon in `icons.tsx` takes `{ size?: "sm" | "md" | "lg" }` (default `"md"`) → class `k-icon k-icon--sm|k-icon--lg`, sized by `--k-icon-sm|--k-icon|--k-icon-lg` in `kit.css`.
  - New icons: `DockStackIcon`, `DockSideIcon({ side: "left" | "top" | "right" | "bottom"; span?: boolean; size? })` (the drag compass shapes, unchanged), `ChevronDownIcon` (the select chevron).
  - `KineticMark` draws in the accent itself (replaces `.k-mark .k-icon { color }`).
  - `IconButton` `size?: "sm" | "md" | "lg"`; `"lg"` is `--k-play-btn` square with a `lg` icon (replaces the transport toggle's restyle).

- [ ] **Step 1: Load the four design skills.**
- [ ] **Step 2: Write the failing test** `look-icons.test.ts`:
  - `"icons come only from look/icons.tsx"`: no `<svg` or `createElementNS(...svg` in `.ts`/`.tsx` and no `data:image/svg` or `%3Csvg` in `.css`, outside `look/icons.tsx`.
  - `"lists the opt-outs (with their reasons)"`: exactly two:
    - `panels/preview/SafeArea.tsx: <svg` → "a drawing of the safe area in video pixels, not an icon";
    - the `CLOSE_SVG` line in `layout/dockview-adapter.ts` → "dock tabs are plain DOM built by the layout adapter; the drag-and-dock PR rebuilds tabs and must remove this opt-out".
  - `"icon sizes are props, not restyles"`: no CSS selector outside `look/` contains `.k-icon` (0 left after this task).
  - `"every icon is exported from icons.tsx with a size prop"`: each exported `*Icon`/`KineticMark` function's parameter accepts `size` (text check on the source).
- [ ] **Step 3: Run.** Expected: FAIL with `Overlay.tsx` `CompassIcon`, the `kit.css` select chevron, and 9 `.k-icon` restyles (layout 3, checks 1, output 2, preview 1, start screen 2), plus the mark's colour rule.
- [ ] **Step 4: Implement**: size prop and new icons; `Overlay.tsx` uses `DockStackIcon`/`DockSideIcon` (`lg`, and `md` for `is-outer`); `Select` renders `<ChevronDownIcon />` in its wrap instead of the CSS mask (same place and colour); replace each `.k-icon` restyle with a `size` prop (tab close markup gets `k-icon k-icon--sm`). No rendered size or colour changes.
- [ ] **Step 5: Run** the unit test (PASS), then `npm run test:integration -- app-look app-drag app-playback` (PASS).
- [ ] **Step 6: Docs**: icons section in `docs/guide/look.md` (how to add an icon: 16×16 grid, 1.5 stroke, `currentColor`, `size` prop).
- [ ] **Step 7: Verify** `npm run check`. **Commit** `feat(look): one icon set with sizes, guarded by a test`.

---

### Task 5: Status badges in the kit: status bar and the Live Checks summary (UI)

Owner-visible: the Live Checks panel's "2 errors, 1 warning" line becomes the same badges as the status bar. Also load `design-skills:ux-writing` (the summary's words move to the accessible label and live region).

**Files:**
- Create: `look/kit/BadgeGroup.tsx`, `look/kit/VisuallyHidden.tsx`
- Modify: `look/kit.css`, `extensions/check-count/CheckCount.tsx` (delete `check-count.css` and its import), `output/status.tsx`, `shell/App.tsx` (`KitStatus`), `panels/Checks.tsx` + `panels/checks.css` (summary), `shell/StatusBar.tsx` (crash slot), `apps/desktop/test/integration/app-checks.test.ts`, `apps/desktop/test/integration/app-commands.test.ts:213-…`, `apps/desktop/test/integration/app-panel-scroll.test.ts`, `docs/guide/app-shell.md` (Status items, Live Checks), `docs/guide/look.md`

**Interfaces:**
- Consumes: `Badge`, `BadgeSlot`, `badgeCount` (`look/kit/Badge.tsx`), `Tooltip`.
- Produces:
  - `VisuallyHidden({ children }: { children: ReactNode })` → `span.k-visually-hidden`.
  - `Announce({ children, urgent = false }: { children: ReactNode; urgent?: boolean })` (in `VisuallyHidden.tsx`) → a visually hidden `role="status"` (or `role="alert"` when `urgent`) region; always rendered, so the region exists before its text changes.
  - `BadgeGroup(props: { label: string; badges: readonly (ReactNode | null)[]; onClick?: () => void; place?: "status" | "inline"; announce?: boolean })`:
    - one `BadgeSlot` per entry of `badges`, always rendered (`null` = empty slot), so the width never depends on the counts;
    - `label === ""` → no button and no tooltip, the same empty slots (no project yet);
    - with `onClick` and a label → a `button` (`aria-label={label}`) inside `Tooltip title={label}`; without `onClick` → a `span` whose words are in `VisuallyHidden`;
    - `place="status"` uses the status bar's item height and padding, `"inline"` sits in a panel's text line;
    - `announce` (default `true`) adds `<Announce>{label}</Announce>`;
    - root carries `data-badge-group`.
  - `StatusBar`'s `ItemBoundary` wraps each registered item in `span.k-status-slot[data-status-slot=<id>]`; it records the slot's last width (ResizeObserver); after a crash the slot keeps that width (`style={{ inlineSize: lastWidth }}`, a computed value) and carries `data-status-error=<id>`.

- [ ] **Step 1: Load the four design skills and ux-writing.**
- [ ] **Step 2: Write the failing integration tests:**
  - `app-checks.test.ts`, `"the Live Checks summary is a badge group with the words in its label"`: with 2 errors and 1 warning, `[data-panel-body=checks] [data-badge-group]` exists; it holds `[data-badge=error]` with text `2` and `[data-badge=warning]` with text `1`; its accessible words (the `VisuallyHidden` text) are `2 errors, 1 warning`; the panel has no `.k-checks-summary` text node with those words visible.
  - `app-checks.test.ts`, `"the summary badges keep their width from 0 to 99+ checks"`: the group's `getBoundingClientRect().width` and the first list row's `top` are identical with 1 warning, with 1 error + 1 warning, and with 120 errors (badge shows `99+`) via a test check source.
  - Update `"the Checks panel title, empty state and status text"` and `"the status bar count opens the Live Checks panel"` to the new structure (the live region is `[data-badge-group] [role=status]`).
  - `app-commands.test.ts`, `"a status item that crashes keeps its slot width"`: register `test.wide` (renders `"WWWWWWWW"` until `window.__boom = true`, then throws) at `order: 50` on the right; read the version label's `left`; set `__boom`, force a re-render (unregister/re-register a neighbour), wait for `[data-status-error="test.wide"]`; the version label's `left` and the slot's width are unchanged.
  - `app-panel-scroll.test.ts` (follow-up): record each panel's exercised scroller names; after the loop, `expect(exercised.output.some(n => n.split(" ").includes("k-output-scroll"))).toBe(true)` and the same for `checks` with `k-checks-scroll`, so the test proves the panels' own scrollers moved, not only the probe.
- [ ] **Step 3: Run** `npm run test:integration -- app-checks app-commands app-panel-scroll`. Expected: the new assertions FAIL (no badge group; slot collapses; the scroll assertions fail only if the own scrollers were not exercised: if they already pass, note that in the ledger and keep them).
- [ ] **Step 4: Implement** `VisuallyHidden`, `Announce`, `BadgeGroup` (+ kit.css, reusing `.k-status-item` geometry for `place="status"`). Rewrite `CheckCount`, `OutputStatus` and `KitStatus` on `BadgeGroup` (no raw `button`, no `k-status-item` class, no `role=status` outside the kit). In `Checks.tsx` replace the summary `<p>` with `<BadgeGroup place="inline" label={summary(errors, warnings)} badges={[errors ? <Badge name="error" tone="bad" icon={<CloseIcon />} count={errors} /> : null, warnings ? <Badge name="warning" tone="warn" icon={<AlertIcon />} count={warnings} /> : null]} />`; keep the summary row's height. Implement the crash slot in `StatusBar.tsx`.
- [ ] **Step 5: Run** the integration tests from Step 3 (PASS), and `npm run test:contract` (PASS: `check-count.contract.test.ts` still holds).
- [ ] **Step 6: Docs**: app-shell guide Status items ("a crashed item keeps its slot and width"), Live Checks (summary is badges); `docs/guide/look.md` lists `BadgeGroup` as the one way to show counts.
- [ ] **Step 7: Verify** `npm run check`. **Commit** `feat(look): badge group in the kit for the status bar and the live checks summary`.

---

### Task 6: Notices and live regions only from the kit (UI)

Also load `design-skills:ux-writing` (error and status wording moves into kit primitives unchanged; flag, do not rewrite, any copy that breaks the owner's rules).

**Files:**
- Create: `look/kit/Notice.tsx`
- Modify: `look/kit/EmptyState.tsx` (`tone`), `look/kit/Toast.tsx` (`ToastStack`), `look/kit.css`, `panels/PanelErrorBoundary.tsx` + `panels/panel-error.css`, `panels/preview/PreviewPanel.tsx`, `panels/preview/Transport.tsx` (drop notice), `panels/preview/preview.css`, `output/OutputPanel.tsx` + `output/output.css` (note, level), `panels/Checks.tsx` + `panels/checks.css` (severity), `shell/Toasts.tsx`, `shell/ReportViewer.tsx`, `shell/FileDropOverlay.tsx`, `shell/StartScreen.tsx`, `apps/desktop/test/unit/look-kit.test.ts` (create), `apps/desktop/test/integration/app-project.test.ts`, `docs/guide/look.md`

**Interfaces:**
- Consumes: `VisuallyHidden`, `Announce` (Task 5), `Badge`.
- Produces:
  - `Notice(props: { tone: "info" | "warn" | "bad"; children: ReactNode; icon?: ReactNode; urgent?: boolean; live?: boolean; title?: string; className?: string; as?: "p" | "span" | "div" })`: a visible one-line status in a tone; `role="status"`, or `role="alert"` when `urgent`; `live={false}` (default `true`) drops the role for text announced elsewhere. The only place besides `Badge` that colours text with a status tone.
  - `EmptyState` `tone?: "default" | "bad"` (the crashed panel's icon colour; replaces `.k-panel-error .k-empty*` rules).
  - `ToastStack({ children })`: the polite live container for toasts (moves `aria-live` out of `shell/Toasts.tsx`).
- Guards in `look-kit.test.ts` (sections `describe("live regions")`, `describe("status tones")`), own `OPT_OUTS` per section (empty here).

- [ ] **Step 1: Load the four design skills and ux-writing.**
- [ ] **Step 2: Write the failing tests** in `look-kit.test.ts`:
  - `"no live region or status role outside the kit"`: no `role="status|alert|log|timer|marquee"` and no `aria-live` in `.ts`/`.tsx` outside `look/`.
  - `"status tones only in the kit"`: no `var(--k-bad)`, `var(--k-warn)`, `var(--k-ok)` or their `-fill` in CSS outside `look/` (badge-like and notice-like styling).
  - `"the guards catch their samples"`: `<p role="alert">`, `<div aria-live="polite">` and `color: var(--k-warn)` each give one finding.
  - In `app-project.test.ts` (follow-up), `"a failed open from a recent row announces once, outside the row button"`: after a failed open from a recent row, `.k-start-recent-item [role=alert]` is `null`, exactly one `[role=alert]` on the start screen contains the failure text, the row still shows the failure in place of its path, and the row's and Recent list's rects are unchanged.
- [ ] **Step 3: Run** the unit test and `npm run test:integration -- app-project`. Expected: FAIL with the 9 live-region sites left after Task 5 (PanelErrorBoundary, PreviewPanel, Transport drop, Output note, Toasts, ReportViewer, FileDropOverlay, StartScreen ×2) and the 7 status-tone uses (checks.css 2, output.css 2, panel-error.css 1, preview.css 2), and the start-screen alert inside the button.
- [ ] **Step 4: Implement**: `Notice`, `EmptyState tone`, `ToastStack`. Preview frame error → `Notice tone="bad"`; Transport "Dropping frames" → `Notice tone="warn" as="span"` in the same reserved place; Output note → `Notice tone="info" as="span"`; ReportViewer crash text → `Notice tone="bad" urgent`; panel error body → `EmptyState tone="bad"` with `Notice tone="bad" urgent as="span"` inside; file drop overlay keeps its card, announces with `Announce`. Severity in Live Checks rows and level in Output lines → `<Badge name={severity} tone=... icon=... />` plus `VisuallyHidden` word (Output keeps its visible text columns; the icon is the badge). StartScreen: the row shows the failure with `Notice live={false}` and one `Announce urgent` after the list says it; the actions-slot failure is `Notice tone="bad" urgent`.
- [ ] **Step 5: Run** the unit test (PASS), `npm run test:integration -- app-project app-checks app-output app-crash app-playback app-shell` (PASS, no shift assertions changed).
- [ ] **Step 6: Docs**: `docs/guide/look.md` lists `Notice`, `Announce`, `VisuallyHidden`, `ToastStack` and the two guards.
- [ ] **Step 7: Verify** `npm run check`. **Commit** `feat(look): notices and live regions only from the kit`.

---

### Task 7: Kit-only controls (UI)

**Files:**
- Create: `look/kit/Kbd.tsx`, `look/kit/RowButton.tsx`, `look/kit/Checkbox.tsx`, `look/kit/Slider.tsx`, `look/kit/Fieldset.tsx`
- Modify: `look/kit/Menu.tsx` (`placement`; use `Kbd`), `look/kit/Tooltip.tsx` (use `Kbd` if it draws one), `look/kit.css`, `look/KitShowcase.tsx` (show the new primitives), `panels/Checks.tsx` (rows), `shell/StartScreen.tsx` (recent rows), `output/OutputPanel.tsx` (chevron), `panels/preview/Transport.tsx` (menu buttons, play button), `shell/SettingsDialog.tsx`, `shell/ReportViewer.tsx`, `commands/Palette.tsx`, `commands/ShortcutList.tsx`, `apps/desktop/test/unit/look-kit.test.ts`, the integration tests that select the replaced elements (find them with `grep -rn "k-check-row\|k-start-recent-item\|k-range\|k-output-chevron\|type=checkbox" apps/desktop/test`), `docs/guide/look.md`

**Interfaces:**
- Consumes: `IconButton` (`size` from Task 4), `Tooltip`, `Menu`.
- Produces:
  - `Kbd({ children, className? }: { children: ReactNode; className?: string })` → `kbd.k-kbd`.
  - `RowButton(props: { onClick: () => void; children: ReactNode; label?: string; title?: string; className?: string })`: a full-width list row that is a button (`aria-label={label}` when given).
  - `Checkbox(props: { label: ReactNode; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean; title?: string })`.
  - `Slider(props: { label: string; hint?: string; min: number; max: number; step: number; value: number; valueText: (v: number) => string; onChange: (v: number) => void; onCommit: () => void })`: `onCommit` on pointer up, key up and blur (what `SettingsDialog` does today).
  - `Fieldset({ legend, children }: { legend: string; children: ReactNode })`.
  - `MenuProps.placement?: "below" | "above"` (default `"below"`): with `"above"`, `at.y` is where the menu's bottom edge goes (replaces Transport's `r.top - 4 - items.length * 30`).
- Guards in `look-kit.test.ts`, `describe("interactive elements")` and `describe("kit classes in markup")`.

- [ ] **Step 1: Load the four design skills.**
- [ ] **Step 2: Write the failing tests** in `look-kit.test.ts`:
  - `"no raw interactive element outside the kit"`: outside `look/`, no `<button`, `<input`, `<select`, `<textarea`, `<dialog`, `createElement("button"|"input"|"select"|"textarea"|"dialog")`, `contentEditable`, or `role="button|checkbox|switch|slider|menu|menuitem|menubar|tab|tablist|listbox|option|combobox|dialog"`.
  - `"lists the opt-outs (with their reasons)"`, exactly these five (keys are the exact trimmed lines at implementation time):
    - `layout/dockview-adapter.ts: const x = document.createElement("button");` → "dock tab close button is plain DOM in the layout adapter; the drag-and-dock PR rebuilds tabs and must remove this";
    - `shell/MenuBar.tsx: <button` → "the menu bar is one composite widget (roving arrow keys, click-to-close timing); becomes a kit MenuBar if a second menu bar appears";
    - `panels/preview/Transport.tsx: role="slider"` → "the frame scrub bar is a frame-accurate custom control; becomes a kit Scrubber when the M3 Timeline needs it";
    - `commands/Palette.tsx: <div id={listId} role="listbox" aria-label="Commands" className="k-palette-list">` and `commands/Palette.tsx: role="option"` → "the command palette is one combobox widget; becomes a kit ListBox if a second list needs it".
  - `"kit class names are used only by the kit"`: no string literal outside `look/` contains a kit class. Kit classes = `kitClasses()`: every `k-*` class name written in the markup of `look/kit/*.tsx` and `look/icons.tsx` (`k-btn`, `k-iconbtn`, `k-status-item`, `k-field-*`, `k-kbd`, `k-icon`, …). Not read from `kit.css`, which still holds app styles until Task 8. Add `kitClasses(): Set<string>` to `look-scan.ts`. Opt-out: the dock tab close line in `dockview-adapter.ts` (`k-icon k-icon--sm` markup; same reason as above).
- [ ] **Step 3: Run.** Expected: FAIL with 7 raw controls (Checks row, StartScreen row, Output chevron, Transport menu button, Settings range, ReportViewer checkboxes ×2) and the kit classes in `Palette.tsx`, `ShortcutList.tsx`, `SettingsDialog.tsx` ×2, `Transport.tsx`.
- [ ] **Step 4: Implement** the five primitives and `placement`; show each in `KitShowcase`. Replace: Checks rows and recent rows → `RowButton` (keeping their accessible labels and the no-shift layout); Output chevron → `IconButton size="sm"` with `aria-expanded`/`aria-controls` (label "Show details"/"Hide details"); Transport menu buttons → `IconButton` with `aria-haspopup="menu"`, `aria-expanded`, `data-on` and `Menu placement="above"`; Settings interface size → `Slider` (the section's heading and hint move into the Slider's label and hint), Presets → `Fieldset`; ReportViewer → two `Checkbox`es; Palette and ShortcutList → `Kbd`. Update the integration selectors that pointed at the old elements.
- [ ] **Step 5: Run** the unit test (PASS), then `npm run test:integration -- app-checks app-project app-output app-playback app-settings app-crash app-commands` (PASS).
- [ ] **Step 6: Docs**: `docs/guide/look.md` "How to add a kit primitive" (file in `look/kit/`, styles in `kit.css`, shown in `KitShowcase`, snapshots updated) and the interactive-element guard with its opt-outs.
- [ ] **Step 7: Verify** `npm run check`. **Commit** `feat(look): kit-only controls, guarded by a test`.

---

### Task 8: The kit's own namespace: no restyling the kit (UI)

**Files:**
- Create: `apps/desktop/src/ui/shell/shell.css`, `apps/desktop/src/ui/commands/commands.css`
- Modify: `look/kit.css` (keep only kit components and the showcase; move `.k-menu--inline` into the Menu section), `shell/App.tsx` (import `./shell.css`; move `KitStatus` into `look/KitShowcase.tsx` as `export function KitStatus()`), `commands/Palette.tsx` and `commands/ShortcutList.tsx` (import `./commands.css`), `look/kit/Tooltip.tsx` (`stretch`), `shell/MenuBar.tsx` / `shell/StatusBar.tsx` (use `stretch`), `panels/preview/preview.css` (the `.k-statusbar [data-status]` rule), `apps/desktop/test/unit/look-css-entry.test.ts`, `apps/desktop/test/unit/look-kit.test.ts`, `docs/guide/look.md`

**Interfaces:**
- Consumes: `classSelectors`, `checkOptOuts` (Task 2); every primitive from Tasks 4–7.
- Produces:
  - `TooltipProps.stretch?: boolean`: the anchor stretches to its parent's height (replaces `.k-menubar .k-tip-anchor`, `.k-statusbar .k-tip-anchor`).
  - `KitStatus` exported from `look/KitShowcase.tsx`.
  - Rule: each non-kit class is selected in exactly one stylesheet (its owner's).

- [ ] **Step 1: Load the four design skills.**
- [ ] **Step 2: Write the failing tests:**
  - `look-kit.test.ts` `"no stylesheet outside the kit selects a kit class"`: no selector in a `.css` outside `look/` contains a class from `kitClasses()`.
  - `look-kit.test.ts` `"each class is styled by one stylesheet"`: a class selected in one non-kit stylesheet is not selected in another.
  - `look-kit.test.ts` `"an extension styles only its own namespace"`: every class selected in `extensions/<name>/**/*.css` starts with `k-<name>`.
  - `look-css-entry.test.ts` `"kit.css defines only kit classes"`: every class selected in `kit.css` appears in a file under `look/` (`kit/**`, `icons.tsx`, `KitShowcase.tsx`); and `"the shell and commands bring their own stylesheets"`: `shell/App.tsx` imports `./shell.css`, `Palette.tsx` and `ShortcutList.tsx` import `../commands/commands.css` or `./commands.css`.
  - `look-css-entry.test.ts` `"the showcase shows every kit primitive and every icon"`: each component exported from `look/kit/*.tsx` and each icon exported from `icons.tsx` appears as `<Name` in `KitShowcase.tsx` (the snapshots then cover the whole kit).
- [ ] **Step 3: Run.** Expected: FAIL with the shell sections of `kit.css` (menu bar, status bar, toasts, palette, shortcut list, start screen, file drop, crash dialog, report viewer, settings), the `.k-tip-anchor` restyles ×2, `.k-statusbar` in `preview.css`, and whatever primitives or icons the showcase does not show yet.
- [ ] **Step 4: Implement**: move the sections (unchanged rules) into `shell/shell.css` and `commands/commands.css`; `Tooltip stretch`; move the `.k-statusbar [data-status]` rule out of `preview.css` into the stylesheet that owns the status bar (or replace it with a status-bar prop if the reviewer finds a cleaner seam; record which in the ledger); add the missing primitives and an icon grid to the showcase.
- [ ] **Step 5: Run** the unit tests (PASS), `npm run test:integration -- app-look app-shell app-commands app-project app-settings app-crash` (PASS, nothing moved).
- [ ] **Step 6: Docs**: `docs/guide/look.md` "Kit namespace" section (what may live in `kit.css`; panels and extensions style only their own classes; a kit change needs new snapshots, Task 9).
- [ ] **Step 7: Verify** `npm run check`. **Commit** `refactor(look): the kit stylesheet holds only the kit; no restyling it elsewhere`.

---

### Task 9: Kit visual snapshots, and the branch's final check (UI)

**Files:**
- Create: `apps/desktop/test/integration/app-kit-snapshots.test.ts`, `apps/desktop/test/integration/snapshot-report.ts`, `apps/desktop/test/kit-snapshots/linux/kit-rest.png`, `apps/desktop/test/kit-snapshots/linux/kit-focus.png`, `scripts/kit-snapshots.mjs`
- Modify: `package.json` (script `kit:snapshots`), `.github/workflows/ci.yml` (integration job: upload the report), `.gitignore` (`apps/desktop/test/kit-snapshots/**/*.diff.png` if anything writes beside baselines), `docs/guide/look.md` (snapshots section), `docs/guide/rendering.md` (one line beside the golden frames paragraph pointing to the look guide), `CLAUDE.md` (Commands: `npm run kit:snapshots`)

**Interfaces:**
- Consumes: `launchApp` (`app-harness.ts`, `capture()`), `KitShowcase` at `#kit` with `KitStatus` (Task 8).
- Produces (`snapshot-report.ts`):
  - `type ShotStatus = "match" | "changed" | "new" | "updated" | "skipped"`.
  - `interface ShotResult { name: string; status: ShotStatus; differing: number; expected?: Buffer; actual: Buffer; diff?: Buffer }`.
  - `compareShot(name: string, actual: Buffer, dir: string, o: { update: boolean; soft: boolean }): ShotResult`: pixelmatch `threshold: 0.1`, antialiasing ignored, `MAX_DIFF_PIXELS = 0`.
  - `writeReport(results: ShotResult[], file: string): void`: one self-contained HTML file (PNGs inlined as data URIs): per shot the status, the differing pixel count, and expected / actual / diff images stacked on a phone and side by side on a wide screen. It follows the Artifact page contract: `<title>Kit snapshots</title>`, colours as tokens on `:root` with a dark-mode block, an explicit `body` background, no external scripts, 16px side gutter, no horizontal scroll, images `max-width: 100%`.
  - Baselines: `apps/desktop/test/kit-snapshots/<process.platform>/` locally, `<process.platform>-ci/` when `CI` is set; report at `apps/desktop/test/kit-snapshots/out/kit-snapshots.html` (git-ignored by `out/`).
  - `npm run kit:snapshots` runs the test; `npm run kit:snapshots -- --update` rewrites the baselines and still writes the report (old vs new). `scripts/kit-snapshots.mjs` sets `UPDATE_KIT_SNAPSHOTS=1` through `spawnSync` options (`shell: process.platform === "win32"` for `npm`), never in the script string.

- [ ] **Step 1: Load the four design skills.**
- [ ] **Step 2: Write the failing test** `app-kit-snapshots.test.ts` (fresh user data folder, `size: [1280, 800]`, interface size 1, `location.hash = '#kit'`; before each capture: `document.fonts.ready`, `document.getAnimations().length === 0`, caret hidden by a test-injected style; mouse parked outside the window):
  - `"kit-rest matches its baseline"`: nothing focused.
  - `"kit-focus matches its baseline"`: one Tab: Play has the focus ring and its tooltip is open and settled.
  - `"two captures in a row are identical"`: two `kit-rest` captures 500 ms apart differ by 0 pixels.
  - Behaviour copied from `golden.test.ts`: a missing baseline is written and the test fails with `snapshot created, review and commit it: <file>`; in CI without a `-ci` folder the comparison is skipped with a logged reason (`ctx.skip`) and the actual image still goes into the report; on a mismatch the test fails with `<name>: <n> pixels differ; report: <path>`. `afterAll` always writes the report.
- [ ] **Step 3: Run** `npm run test:integration -- app-kit-snapshots`. Expected: FAIL `snapshot created, review and commit it` for both shots.
- [ ] **Step 4: Implement** `snapshot-report.ts`, `scripts/kit-snapshots.mjs`, the `kit:snapshots` script. Run `npm run kit:snapshots` three times. Expected: PASS each time, the report shows `match`. Prove a failure: change one kit token value temporarily (for example `--k-radius: 7px`), run, see FAIL with a pixel count and a report showing the diff; revert.
- [ ] **Step 5: CI**: in the `integration` job add, after the tests, `actions/upload-artifact` (its current major; the workflow already pins `actions/checkout@v7`) with `if: always()`, `name: kit-snapshots`, `path: apps/desktop/test/kit-snapshots/out/`, `if-no-files-found: ignore`, `retention-days: 7`. No new job, no new trigger. Seeding `linux-ci` later = download that artifact's actual images.
- [ ] **Step 6: Docs**: `docs/guide/look.md` "Kit snapshots": what is captured, where baselines live per platform (`linux`, `win32`, `-ci`), how to update (`npm run kit:snapshots -- --update`, then review the report and commit the PNGs), how to publish the report for the owner (publish `apps/desktop/test/kit-snapshots/out/kit-snapshots.html` with the Artifact tool), and that any kit change in a PR comes with updated baselines and a published report. CLAUDE.md Commands line; rendering guide pointer.
- [ ] **Step 7: Verify** `npm run check` (full). Expected: PASS. Then run `npm run kit:snapshots` once more and publish the report as an Artifact for the owner; put the link in the ledger.
- [ ] **Step 8: Commit** `test(look): golden screenshots of the kit showcase with an html diff report`.

---

## After the last task

1. Whole-branch review on the most capable model (fresh reviewer, given this plan and `git diff v0.4.0...HEAD`), loading the four design skills. It checks every guard's opt-out list against the survey below and every Review Focus line.
2. Fix wave if needed, then `npm run check` at the final HEAD.
3. Publish for the owner (remote review goes through artifacts): the kit snapshot report, and a short review summary with before/after screenshots of the Live Checks summary and the status bar.
4. Push, open **one** PR (CI runs once), and wait for the owner. Never merge without the owner's approval.
5. Update the handoff (`docs/superpowers/handoffs/`) for the next session: the drag-and-dock PR must remove the two dock-tab opt-outs (icons, interactive elements, kit classes).

---

## Violation survey (at `v0.4.0`, `apps/desktop/src/ui/**`)

Counted with a declaration-level scan of every stylesheet except `look/tokens.css`, and a source scan of every `.ts`/`.tsx` (comments excluded).

| Rule (issue #20 item) | Found | Fixed in | Opt-outs |
|---|---|---|---|
| 1 Raw px in CSS | 39 (26 × `1px`, 5 × `2px`, 1 × `1.5px`, 2 × Dockview's `4px`, 4 × layout sizes `200px`/`260px`, 1 × `--dv-floating-border: 1px`), across kit.css 21, layout.css 10, checks.css 2, preview.css 2, output.css 4 | Task 2 | 1: `@container (max-width: 460px)` in preview.css (CSS cannot use a token there) |
| 1 Raw z-index | 9 (kit.css 5, layout.css 3 incl. `--dv-overlay-z-index`, preview.css 1) | Task 2 | 0 |
| 1 Raw box-shadow | 3 (field focus, active tab, playhead) | Task 2 | 0 |
| 1 Raw radius | 1 (toggle thumb `50%`) | Task 2 | 0 |
| 1 Raw font size | 0 | — | — |
| 1 Raw px in TS/TSX | 0 detectable (Transport's `- 4 - items.length * 30` menu offset is fixed in Task 7) | Task 7 | 0 |
| 5 Raw durations in CSS | 0 | — | — |
| 5 Raw easings | 2 (`ease-in` × 2, layout.css) | Task 3 | 0 |
| 5 JS motion outside tokens | 5 (2 reduced-motion queries, `SNAP_MS = 180` mirroring `--k-dur-snap`, bare `setTimeout` 400 and 2000) | Task 3 | 0; 8 timers listed as "not motion" |
| 4 Inline SVG outside icons.tsx | 4 (drag compass icon, select chevron data URI, dock tab close, safe-area drawing) | Task 4 (2) | 2: safe-area drawing; dock tab close (until the dock PR) |
| 3 `.k-icon` restyles | 9 (+1 mark colour) | Task 4 | 0 |
| 2 Raw interactive elements | 15 (9 `<button>`/`createElement("button")`, 3 `<input>`, 3 custom roles: slider, listbox, option) | Task 5 (3 status badges), Task 7 (7) | 5: dock tab close, menu bar, scrub slider, palette listbox + option |
| 2 Live regions / status roles | 12 (`role="status"` 7, `role="alert"` 4, `aria-live` 1) | Task 5 (3), Task 6 (9) | 0 |
| 2 Badge-like / status-tone styling | 7 status-colour uses in 4 stylesheets (check severity, output level, panel error icon, preview error, dropping frames) | Task 6 | 0 |
| 3 Kit class names in non-kit markup | 11 (`k-status-item` ×4, `k-kbd` ×2, `k-field-*` ×2, `k-iconbtn`, `k-icon` ×2) | Tasks 4, 5, 7 | 1: dock tab close `k-icon` markup |
| 3 Kit classes selected outside the kit | 16 (11 in panel/layout/extension CSS: `.k-icon` ×7, `.k-empty*` ×3, `.k-tip-anchor` ×1; 5 in kit.css's app sections: `.k-icon` ×3, `.k-tip-anchor` ×2) + 2 cross-namespace (`.k-statusbar` in preview.css and check-count.css) + about 560 lines of app styles living in kit.css | Tasks 4, 5, 6, 8 | 0 |
| 6 Kit snapshots | none exist (only the opt-in `KINETIC_LOOK_SHOTS` screenshots, kept) | Task 9 | — |
