> Historical: shipped in v0.7.0. Current behaviour: see [the app shell guide](../../guide/app-shell.md).

# Drag and dock (option A, the Quiet look, safe-zone library) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (the owner's choice) to implement this plan task by task. Each task gets a fresh **implementer** subagent, then a separate fresh **reviewer** subagent that checks it against this plan and the design doc before the next task starts. At the end, a whole-branch review runs: the code-review plugin **plus a security pass**, because Task 13 adds a bridge call that reads user files. UI tasks load the design skills (interaction-design, frontend-design, accessibility-audit, ux-writing), and the brief to every subagent says so. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Build the owner-approved dock prototype (`spikes/dock-option-a/`, option A, round 4) in the app:
- the track grammar for dragging panels;
- the Quiet look;
- per-panel minimum sizes;
- a visible focus ring on tabs, and tab badges for Live Checks and Output;
- tabs built from the kit, so the dock-tab opt-outs leave the look guards;
- the safe zones, ported as a user library.

**Architecture:**
- A pure tree (`layout/dock-tree.ts`) with converters to and from Dockview's JSON, and a pure planner (`layout/seams.ts`) ported from the prototype's `<tree-core>`.
- `drag.ts` stays a state machine with injected geometry. `Overlay.tsx` draws its view.
- Dockview stays behind the adapter and loses its hidden twins. Pure geometry replaces them, held to the real dock by a property test.
- Safe zones are a zone registry in `apps/desktop/src/ui/safe-zones/` (built-ins plus the user's library folder), drawn over the Preview. They are guidance only.

**Tech Stack:** Electron 45, React, dockview-core 8.11.0 (pinned), zod 4, Vitest 5, TypeScript 7, Biome.

**Spec:** `docs/superpowers/specs/2026-12-02-drag-and-dock-design.md` (the design; section numbers below refer to it), `docs/superpowers/specs/2026-11-30-m2-app-shell-design.md` §8.3–8.4, and the addendum of `docs/decisions/0004-docking-drag-model.md`. Behavioural truth: `spikes/dock-option-a/index.html` and its tests.

**Risk tiers (owner, 2026-12-02):** High = full adversarial review until clean; Medium = full review plus one re-review; Low = grouped review gate. Reviewers fix trivial items directly.

**Branch:** `drag-dock` from `origin/main`, in `kinetic-worktrees/drag-dock`. Its first commit holds the design and this plan. Before Task 2, merge `main` once it has PR #34 (test reliability). That is the only merge-order constraint: no task waits for the settings registry (#22), because of the owner's Q4 answer. PR body: `Closes` the dock-redesign issue if one exists, and `Part of #8` (safe zones; editing comes later).

## Global Constraints
- **The prototype is the truth.** Each task cites the prototype lines it ports. A behaviour the prototype shows and this plan doesn't mention is ported as shown, not reinvented. A deliberate difference is listed in the design doc with its reason.
- **Layering:** only `apps/desktop/src/ui/layout/` imports `dockview-core`. `dock-tree.ts` and `seams.ts` import nothing from Dockview or the DOM. `npm run arch` enforces the package layers, and a unit test checks these two files' imports.
- **UI rules** (CLAUDE.md):
  - no content shifts: reserve badge slots; a tab making room uses a transform; toasts hide with `visibility`;
  - no AI-default styling;
  - counts are badges, words go in tooltips and names;
  - tokens only.
- **Look guards:** opt-outs only shrink. The new overlay has at most **one** measured-geometry line (a single `boxStyle(rect)` helper). The three dock-tab opt-outs are deleted in Task 6, and the "lists the opt-outs" tests are updated to match.
- **Tests:** test first in every task.
  - Integration tests use the test-reliability helpers (`settle()`, `waitFor()`, `expectChange()`, `INPUT_WAIT_MS`). There are no sleeps, and the no-sleep guard stays green.
  - "Flaky means bug": root-cause, never retry or loosen.
  - Drag geometry is asserted at both 1280×800 and 2259×1271, as today.
- **Commits:** Conventional Commits with lowercase subjects and no attribution lines. The pre-commit `check:fast` is never skipped. Run the full `npm run check` before each task ends.
- **Shell:** node needs `export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh"` in every Bash call.
- **Owner review is remote:** look changes go to the owner as a published artifact page (laptop browser first). Kit snapshot changes come with the `npm run kit:snapshots` report published.
- **Owner decisions** (design §10, all decided 2026-12-02 by the owner):
  - Q1, the warm neutrals apply to the whole app → Task 5;
  - Q2, one Live Checks tab badge with the most severe count, both counts in the tooltip and name → Task 7; **reversed by the owner's final call (2026-12-02): no built-in tab badges.** The status bar is the one always-visible place for the Live Checks and Output counts; clicking a count opens and focuses its panel. `tabBadge` stays for plugins (information shown nowhere else). Done in Task 7's fix round;
  - Q3, in-app editing of safe zones waits for #8; this build ships built-ins plus library files → Task 14;
  - Q4, "Show optional areas" is a chooser toggle remembered with the layout, not a setting (until #22 lands) → Tasks 13 and 14.

## Review Focus
1. **The drawn slot versus where the panel lands.** The pure geometry must match Dockview's real layout: gap, rounding, sash width and minimum constraints. The bound is 2 px. Task 1 measures it, and Task 10's property test holds it at both sizes.
2. **Converter round trips.** Group ids, active tabs, sizes, every preset and old saved layouts (the `problems` → `checks` rename) must survive `fromSerialized` → `toSerialized`. Task 2.
3. **The drag and the menus reaching different results.** One planner feeds both. Task 11 proves the two sets are equal.
4. **Content shifts:**
   - tab width while badge counts change;
   - tabs making room for the chip;
   - toasts during a drag;
   - the Preview toolbar while switching safe zones.

   Each has a measured test.
5. **The bridge call that reads the library folder (Task 13):** path confinement, symlinks, size cap, schema validation, and no write path.
6. **Guards weakened instead of met:** look at every changed `OPT_OUTS`, `TIMERS` and `MEASURED` entry in the diff.

---

### Task 1: Spike: how Dockview 8.11 lays out a gap and honours sizes (no product code)

**Files:**
- Create: `docs/superpowers/spikes/2026-12-02-dock-geometry-spike.md`
- Scratch only, not committed: a throwaway page or integration file under the scratchpad

Answer each question with evidence (code read in `node_modules/dockview-core` plus a measurement in a launched app at 1280×800):

- [ ] **Step 1:** With `theme.gap = 4`:
  - Is the gap only between groups, or also at the dock edges?
  - Are the sizes in `toJSON()` with or without the gap?
  - Record the formula that turns a node's JSON `size` into its group element's box.
- [ ] **Step 2:** Does `fromJSON` of a tree whose sizes sum exactly to the parent give each group exactly that size, or does it rescale? Measure for 2, 3 and 5 siblings, nested 3 deep.
- [ ] **Step 3:** Are `minimumWidth`/`minimumHeight` in the `panels` entries of a loaded layout honoured by sash drags, and by `fromJSON` when the sizes violate them? Record what Dockview does in that case: clamps, rescales siblings, or ignores.
- [ ] **Step 4:** Does `panel.api.moveTo({ group, position: "center", index })` put the tab at `index`?
- [ ] **Step 5:** Port the prototype's `layout()`/`boxOf()` (`index.html:777`, `:951`) with the formula from Step 1, and compare its boxes with Dockview's for the Edit and Compact presets and 20 random trees. Record the largest difference.
- [ ] **Step 6:** Commit the findings. **If the largest difference is over 2 px, or Step 3 shows Dockview ignores constraints on load, stop and report** before Task 2. The design's fallback (one shadow twin measuring only the hovered plan) then needs the owner's go-ahead in the plan.

```bash
git add docs/superpowers/spikes/2026-12-02-dock-geometry-spike.md
git commit -m "docs(dock): dockview gap and size spike findings"
```

### Task 2: The pure dock tree and the Dockview converters

**Files:**
- Create: `apps/desktop/src/ui/layout/dock-tree.ts`
- Test: `apps/desktop/test/unit/layout-dock-tree.test.ts`

**Interfaces (produces):**
- `type DockLeaf = { t: "leaf"; id: string; tabs: string[]; active: string }`
- `type DockSplit = { t: "split"; dir: "row" | "col"; kids: DockTree[]; sizes: number[] }` (sizes are fractions that sum to 1)
- `type DockTree = DockLeaf | DockSplit`
- `normalize`, `removePanel(tree, pid) → { tree: DockTree | null; lone: string | null }`, `addTab(tree, gid, pid, index)`, `wrapLeaves(tree, W, side, leaf, share)`, `shape(tree)`, `leavesOf`, `groupOf`. These are ported from `index.html:692`–`774`, behaviour unchanged.
- `layoutRects(tree, area: Rect, gap: number, floorOf?) → Map<string, Rect>` (group id → box; `floorOf` as for `toSerialized`, so a group at its floor is drawn where it lands), using the formula from Task 1 (`docs/superpowers/spikes/2026-12-02-dock-geometry-spike.md`): in a split of n children, each child's drawn length is its gross px size − gap·(n − 1)/n, and child i starts at the sum of the gross sizes before it + i·gap/n. Gross px come from the same largest-remainder function as `toSerialized`, so the drawn slot and the loaded layout are one computation.
- `fromSerialized(j: SerializedLayout, gap: number): DockTree`
  - Dockview's `toJSON` sizes are **net** of the gap (siblings sum to parent − (n − 1)·gap). Add the share back before making fractions: `gross_i = size_i + gap·(n − 1)/n`, `fraction_i = gross_i / Σ gross`. Without it the fractions are biased by up to ~1.8 px at 1280 px.
- `toSerialized(tree, size: { width; height }, gap: number, panels: SerializedLayout["panels"], floorOf: (groupId) => { width: number; height: number }, activeGroup?: string) → SerializedLayout`
  - Sizes are **gross** whole px (they include the gap share), by largest remainder, summing exactly to the split's length along its axis. That length is the parent's orthogonal drawn length, which can be fractional: round it before splitting. Dockview rounds fractional sizes itself, so floats would drift by up to 1 px.
  - The root's `size` is the dock's orthogonal length; `grid.width`/`grid.height` are the dock's size.
  - Every `panels` entry gets `minimumWidth` **and** `minimumHeight` from `floorOf` of its group (Task 4 supplies `floorOf`; until then tests pass a constant). Old stamps in the input are replaced.
  - `activeGroup` (the optional last parameter: a `DockTree` holds none) is kept when that group still exists.
  - Added in the Task 2 review: the tree is normalized first; no size goes below its group's floor (raised, the px taken from the siblings, the last first); a nested split's floor includes its own gap share, because its children split its drawn length unless the dock is too small for the floors; a nested split's sub-px rest (`L − round(L)`) goes to its last child in `layoutRects`, as Dockview's `distributeEmptySpace` does.
- **Always go through the converters.** Never load Dockview's own `toJSON` output back with `fromJSON` directly: the net sizes are rescaled and drift by up to ~1.8 px a round trip. Every load is `toSerialized(fromSerialized(j, gap), …)`.

Steps:

- [ ] **Step 1: failing tests.**
  - Port `test-tree.cjs` lines 194–198 (remove cases) and the tab-drop and normalize cases.
  - Converters:
    - each built-in preset round-trips (`toSerialized(fromSerialized(j, gap), …)` keeps the shape, ids and active tabs, and its sizes are the net sizes plus the share, ±1 px);
    - net → gross: a row of three with net sizes 253.33, 714.33, 304.33 and gap 4 gives gross sizes summing to 1280;
    - a 200-case property test on random trees (depth ≤ 4, ≤ 8 groups, 1–3 tabs each) in both directions;
    - a root holding one leaf;
    - a layout saved before the rename (`problems`) still converts after `migrateLayout`.
  - `layoutRects` of the Edit preset equals the boxes Task 1 measured (dock 1280×744, gap 4: Checks 0, 0, 253.33 × 519; Preview 257.33, 0, 714.33 × 519; Inspector 975.66, 0, 304.33 × 519; Timeline 0, 523, 1280 × 221), within 0.05 px.
  - An imports test: the file imports nothing but types from `./tree.js`/`dockview-core`, and no DOM globals.
- [ ] **Step 2:** `npx vitest run apps/desktop/test/unit/layout-dock-tree.test.ts` → FAIL.
- [ ] **Step 3:** Implement. `presets.ts` keeps producing JSON. Its `removePanel` stays the old one until Task 10 deletes `tree.ts`.
- [ ] **Step 4:** The tests pass, then the full `npm run check`.
- [ ] **Step 5:** Commit `feat(layout): pure dock tree with dockview converters`.

### Task 3: The seam planner

**Files:**
- Create: `apps/desktop/src/ui/layout/seams.ts`
- Test: `apps/desktop/test/unit/layout-seams.test.ts`

**Interfaces (produces):**
- `seamLines(tree, area, gap) → Line[]` (`index.html:804`). Each `Line` has `{ o: "h" | "v"; pos; ticks: number[]; cands: Cand[] }`, and each `Cand` has `{ side; W: string[]; s; e; a; b }`.
- `slotShare(base, W, cand, area, gap)` (`index.html:838`), with the 72 px slot clamp.
- `planSplit(tree, pid, cand, newId, area, gap, minOf) → { plan; newId; dir } | { plan: null; noop?: true; off?: true }` (`index.html:853`). The 60 px rule becomes `minOf(panelId) → { width; height }` (`MinOf`, the registry's own `minOf`; changed in the Task 3 review: a group id can't describe a planned tree, whose groups hold other tabs); a group's min is the largest of its tabs' minimums (`groupMin`). **The rule is the same as Task 4's:** a plan is refused when a group's **drawn** box (`layoutRects` without floors, the sizes the plan asks for) would be below that min on either axis. The slot is checked and drawn on `layoutRects(plan, area, gap, floorsFor(plan, minOf, gap))`, the same floors `toSerialized` gets; a plan that passes the refusal lays out identically with them. Task 4 stamps min + gap share, so Dockview's sashes stop at exactly the same drawn size. It is kept only when today's layout is not already tighter, as in the prototype.
- `planTab(tree, pid, gid, index)` (`index.html:877`).
- `bestSpan(L, anchor, lo, hi, evalCand, side)`, `reach(L, anchor, evalCand)`, `newSel`, `nextSel` (`index.html:886`–`915`).
- `describe(tree, pid, drop, titleOf: (panelId) → string) → string` (the pid and every panel's title are needed; `Drop` is exported from `seams.ts` and a split drop carries its `cand`, because two candidates can make one tree and the words follow the one chosen), the result sentence (`index.html:1373`–`1387`):
  - "Timeline is now a tab with Preview"
  - "Timeline now sits under Preview and Inspector"
  - "Problems is now a full-height column on the right"
  - "Timeline now spans the full width at the bottom"
- `menuLabel(tree, pid, drop, titleOf) → string`, the shortened menu form (a tab drop: "First tab", "After <tab>"): "Under Preview and Inspector", "Full width at the bottom", "Full-height column on the right", "Left of Preview".

Steps:

- [ ] **Step 1: failing tests.**
  - Port every `check(...)` in `spikes/dock-option-a/test-tree.cjs`, with the same names and expected shapes:
    - the selection cases;
    - Timeline under Preview and the slides;
    - the bStart cases;
    - slot edges on the seam;
    - right-edge cases;
    - the Compact tab drop;
    - no-ops;
    - the pointer-side cases;
    - "slots off their seam: 0" and "track mismatches: 0" over the same random layouts (seeded).
  - Add:
    - the minimum-size refusal with a 200 px `minOf` for one panel (a drop that would squeeze it is `off`, and one that doesn't is offered);
    - `describe`/`menuLabel` for each case above;
    - a benchmark: 12 groups, all candidates evaluated in under 16 ms on this machine (logged; asserted under 50 ms so a slow CI runner doesn't flake).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Port. Keep the prototype's comments; they are the rationale.
- [ ] **Step 4:** Pass, then the full `npm run check`.
- [ ] **Step 5:** Commit `feat(layout): seam planner from the dock prototype`.

### Task 4: Per-panel minimum sizes

**Files:**
- Modify: `apps/desktop/src/ui/panels/registry.ts` (`minSize?: { width?: number; height?: number }`, `DEFAULT_PANEL_MIN`, `minOf(panelId)`)
- Modify: `apps/desktop/src/ui/layout/dock-tree.ts` (`floorOf(tree, groupId, minOf, gap) → { width; height }`)
- Modify: `apps/desktop/src/ui/layout/api.ts` (every load goes through `toSerialized` with `floorOf`, so registry minimums are stamped and stale stamps in saved layouts are replaced) and `apps/desktop/src/ui/layout/dockview-adapter.ts` (after a tab drop, see below)

What Dockview does (spike, `docs/superpowers/spikes/2026-12-02-dock-geometry-spike.md`), and what this task does about it:
- **Dockview reads only the active tab's minimum** for a group, not the largest of its tabs.
- **With nothing stamped, a group's minimum is 100 px**, not 60, on each axis separately. Stamp both width and height, always.
- **A minimum bounds the gross size**, so a plain stamp of 240 lets the drawn box stop at 237.33.
- **Decision: stamp, not group constraints.** `fromJSON` lays out and clamps inside the call, so only numbers already in the JSON prevent a wrong clamp at load; constraints set afterwards come too late. Every tab of a group is stamped with the same **group floor**, on both axes:
  - `floor = (largest minimum of the group's tabs) + share`, where `share = gap·(n − 1)/n` for the nearest ancestor split along that axis (n = its children), or 0 when there is none;
  - so the drawn box is at least the largest minimum, which is the rule Task 3's planner refuses by.
- **A tab drop** is applied with `stack`, not a reload, so the moved panel would keep its old group's stamp. The adapter then sets the target group's floor with `group.api.setConstraints` (explicit group constraints win over the active tab's, spike Step 3). The next load recreates the groups, which clears it.
- Test: `apps/desktop/test/unit/panel-registry.test.ts` (extend), `apps/desktop/test/integration/app-layout.test.ts` (one case)

Steps:

- [ ] **Step 1: failing tests.**
  - Unit:
    - `minOf` falls back to 60 × 60;
    - a registered `minSize` wins per axis;
    - a group min is the largest of its tabs';
    - `floorOf` adds the share: a group in a row of three, gap 4, min 240 → floor width 242.67; a full-width group → floor width 240;
    - both axes are always stamped, on every tab of the group, with the group floor;
    - a saved layout stamped with other numbers is re-stamped on load.
  - Integration, at 1280×800: register a test panel with `minSize: { width: 240 }` (test hook), show it, and drag its sash toward it with real mouse input. `settle()`, then its drawn width is ≥ 240 (not 240 − 1: the stamp includes the share, so the drawn box stops at the minimum itself; a plain stamp would stop at 237.33 and must fail this test).
  - Integration: drop the test panel as a tab into a group, drag that group's sash, and its drawn width still stops at ≥ 240 (the `setConstraints` path).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass, then the full `npm run check`.
- [ ] **Step 5:** Commit `feat(panels): per-panel minimum sizes`.

### Task 5: The Quiet look and the tab focus ring

**Files:**
- Modify: `apps/desktop/src/ui/look/tokens.css`
  - base block: the warm neutrals for the whole app (design §3; Q1, decided by the owner).
  - new tokens: `--k-dock-gap` 4px, `--k-radius-dock` 2px, `--k-dock-ring`, `--k-tab-underline`, `--k-tab-underline-active`, `--k-sash-hover`, `--k-sash-active`
- Modify: `apps/desktop/src/ui/layout/layout.css` (the Quiet rules, `index.html:221`–`230`), `apps/desktop/src/ui/layout/dockview-adapter.ts` (`THEME.gap` from the token, read once at mount)
- **The outer gutter:** Dockview puts the gap only between groups; the dock edges are flush (spike Step 1). The 4 px gutter around the dock edge is **padding on the dock host** (`--k-dock-gap`), and the area for `layoutRects` and `toSerialized` is the host's **content box** (inset by the gap on every side), not its border box.
- Test:
  - `apps/desktop/test/integration/app-look.test.ts` (extend);
  - the kit contrast tests (they recompute every pair);
  - kit snapshots rebaselined.
- **Hand-off from the Task 4 review** (minimums at a real gap):
  - Mutation check: stamp the plain minimum (no share) and confirm both "≥ 240" minimum-width tests in `app-layout.test.ts` fail at gap 4 (they stop at 237.33 then). Record the result. At gap 0 they could not tell the two apart.
  - With the share stamp the drawn width stops at exactly 240, and `getBoundingClientRect` snaps to 1/64 px, so it can read 239.98. Change those assertions to `≥ 240 − 1/32`, with a comment saying why; that still rejects 237.33. Never loosen it after a flake.
  - Known, not a bug: after a close that merges a nested split into a parent of the same direction, n grows and the share rises by up to gap/6 (0.67 px at gap 4), so a group sitting exactly at its stop grows by under 1 px.
  - `loadable`'s size is `Dock.size()`, the host's border box: switch it, and `layoutRects`' area, to the content box when the padding goes on. `Dock.gap()` reads `THEME.gap`.

Steps:

- [ ] **Step 1: failing tests** (computed styles, at both sizes):
  - the gap between two adjacent groups equals `--k-dock-gap`, and so does the gap at each dock edge;
  - each group has the 2 px radius and the inset ring;
  - the strip background equals the panel's;
  - inactive tab text is faint;
  - the active tab has the 30 % underline, and only the focused group's active tab has the accent underline;
  - no tab has the old top accent shadow;
  - **focus ring:** Tab from the menu bar into the dock, and the first dock tab is focused with `:focus-visible`. Its outline is solid, at least 2 px, accent, and its outline box (the rect inset by the offset) lies inside the tab's rect, so the strip can't clip it. A mouse click on a tab still leaves focus where it was.
  - every text pair in the kit contrast test still passes AA.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. No raw px outside `tokens.css`.
- [ ] **Step 4:**
  - Pass. Then `npm run kit:snapshots -- --update`, look at the report, and publish it for the owner (artifact).
  - With `KINETIC_LOOK_SHOTS`, save the dock at both sizes beside the prototype's Quiet look and add them to the same page.
  - Then the full `npm run check`.
- [ ] **Step 5:** Commit `feat(look): quiet dock look and a visible tab focus ring`.

### Task 6: Tabs built from the kit (the dock-tab opt-outs go)

**Files:**
- Modify: `apps/desktop/src/ui/layout/dockview-adapter.ts`
  - `KTab` mounts one React root rendering `DockTabContent`: the title, an empty badge slot, and a kit `IconButton size="sm"` with `CloseIcon` and the label "Close <panel>";
  - `CLOSE_SVG` and `createElement("button")` are deleted;
  - the root unmounts on `dispose` (microtask).
- Create: `apps/desktop/src/ui/layout/DockTabContent.tsx`
- Modify: `apps/desktop/test/unit/look-kit.test.ts` and `apps/desktop/test/unit/look-icons.test.ts` (delete the three dock-tab entries; update the "lists the opt-outs" expectations)
- Test: `apps/desktop/test/unit/layout-tab.test.ts` (new)

Steps:

- [ ] **Step 1: failing tests.**
  - Guard tests: delete the three dock-tab entries and shorten the "lists the opt-outs" expectations first. The guards now fail, because the adapter still has those lines and they are no longer listed.
  - Unit (jsdom):
    - a `KTab` renders the title, the kit icon button with the label, and the badge slot;
    - after `dispose` no React root is left (counted through a test seam);
    - 50 open/close cycles leave none.
  - Integration (existing tests stay green): the close button closes, right-click opens the tab menu, Shift+F10 on a focused tab opens it, and a double-click maximises.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass, then the full `npm run check`.
- [ ] **Step 5:** Commit `refactor(layout): dock tabs from kit parts, without the guard opt-outs`.

### Task 7: Tab badges, and both registry fields in the extension API

**Files:**
- Modify: `apps/desktop/src/ui/look/kit/BadgeGroup.tsx` and `apps/desktop/src/ui/look/kit.css` (`place="tab"`), `apps/desktop/src/ui/look/KitShowcase.tsx` (show it)
- Modify: `apps/desktop/src/ui/panels/registry.ts` (`tabBadge?: FC`), `apps/desktop/src/ui/layout/DockTabContent.tsx` (renders it in the slot)
- Modify: `apps/desktop/src/ui/panels/builtins.tsx`
  - Live Checks: one badge holding the most severe non-zero count; both counts in its tooltip and the tab's name (Q2, decided by the owner);
  - Output: the unseen errors.
- Modify: `apps/desktop/src/ui/extension-api/index.ts` (`ApiPanel.minSize`, `ApiPanel.tabBadge: FC<{ api }>`; `KINETIC_API_VERSION` 0.3.0), `npm run api:snapshot`
- **Hand-off from the Task 4 review:** the host's `registerPanel` (`apps/desktop/src/ui/extension-api/host.ts`) spreads `...panel`, so a JS extension can already pass `minSize` (or NaN, negative or huge values) at run time. List the fields it accepts instead of spreading, and validate `minSize`: finite, ≥ 0, capped; test the rejections.
- Test:
  - `apps/desktop/test/contract/` (a panel with both fields);
  - `apps/desktop/test/unit/` (the badge component's counts and words);
  - `apps/desktop/test/integration/app-look.test.ts` (tab width).

Steps:

- [ ] **Step 1: failing tests.**
  - Unit: 0 errors and 0 warnings gives an empty slot; 3 warnings gives the warning badge "3"; 2 errors and 3 warnings gives the error badge "2"; 120 gives "99+". The tooltip and accessible words say both counts ("2 errors, 3 warnings"). There is no live region and no button.
  - Integration: the Live Checks tab's rect is identical with 0, 3 and 120 checks (a fixture project with broken clips, through the existing check fixtures), and so is Output's with 0 and 5 unseen errors. The tab's accessible name includes the words.
  - Contract: an extension panel's `tabBadge` renders with `api`, and its `minSize` reaches `minOf`. The API surface test fails until the snapshot and the version move.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Update `docs/guide/app-shell.md` (panel fields; API members) in the same commit.
- [ ] **Step 4:** Pass. Then `npm run kit:snapshots -- --update`, publish the report, and the full `npm run check`.
- [ ] **Step 5:** Commit `feat(panels): tab badges for live checks and output`.

**As built (Task 7):**
- Merge note, for when settings-strings merges: Replace `focusPanel`'s local `isTyping` (`layout/api.ts`) with the shared text-entry check from `commands/registry.ts` (`isTextEntry`; export it or move it to a shared module), which counts date and time inputs as text, excludes range and checkbox, and leaves a `<select>`'s type-ahead alone; delete the local copy.

### Task 8: The drag state machine (track grammar)

**Files:**
- Rewrite: `apps/desktop/src/ui/layout/drag.ts`
- Test: `apps/desktop/test/unit/layout-drag.test.ts` (rewrite; fake geometry as today)

**Interfaces (produces):**
- `DragDeps.begin(panelId, tabEl) → DragGeometry`, where `DragGeometry` is `{ dock: Rect; tree: DockTree; gap; strips: { group; rect; mids: number[] }[]; touch: boolean; minOf }`.
- `DragDeps.render(view: OverlayView | null)`.
- `OverlayView` holds:
  - `{ scrims: Rect[]; bands: { rect; on }[]; tracks: Track[]; reach: Track[] | null; home: Rect & { on: boolean } }`;
  - `{ wash: Rect | null; slot: (Rect & { edge: Side; fresh: boolean }) | null; afters: Line[]; keep: Rect | null; bar: (Rect & { bump: -1 | 0 | 1 }) | null }`;
  - `{ chip: { group; index; title } | null; ghost: { title; x; y; void: boolean } | null }`.
- `DragEnd` is `{ kind: "apply"; panelId; drop: Drop } | { kind: "cancel"; panelId; reason }`, where `Drop` is `{ k: "tab"; group; index } | { k: "split"; plan: DockTree; newId }`.
- Exported constants: `DRAG_THRESHOLD = { mouse: 4, touch: 6 }`, `BAND_HALF = { mouse: 9, touch: 14 }`, `HOME_HYSTERESIS = 8`, `GHOST_OFFSET`, `GHOST_OFFSET_TOUCH`. They are listed in the motion guard's `TIMERS` only if one is a time, and none is.

Steps:

- [ ] **Step 1: failing tests** (fake geometry, the Edit and Compact trees from the prototype):
  - threshold per pointer type;
  - a tab press in a maximised group never drags;
  - hit order (`index.html:1190`): outside the dock, own strip = home, another strip with an index from the midpoints, band, home with 8 px of hysteresis, body = last tab, none;
  - bands never overlap a strip or the gutter beside it, and the top edge has no band;
  - crossing bands: the seam being slid along wins, also through a strip notch;
  - pointer-side hysteresis;
  - slide selection, with no memory past the anchor;
  - dashed `keep` exactly when the span is today's layout;
  - `pending` on a band with nothing openable;
  - the bump direction;
  - an unchanged frame does not call `render` again;
  - Esc, blur, pointercancel, `changed()` and a release on none all end in cancel;
  - a release on a seam applies that plan;
  - a release on a strip applies the tab drop at that index.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Nothing about the compass is left in this file.
- [ ] **Step 4:** Pass, then the full `npm run check`. Integration drag tests are expected to fail until Task 10, so mark the old compass tests `it.skip` with `// replaced in task 10`, and Task 10 deletes them.
- [ ] **Step 5:** Commit `feat(layout): drag state machine for the track grammar`.

**As built (Task 8):**
- Additions to the interfaces above:
  - `DragGeometry.tab` (the pressed tab's size, which the ghost takes) and `DragGeometry.viewport` (the window size it is clamped to);
  - `DragDeps.isMaximized()`: a press in a maximised dock never becomes a drag;
  - `Pointer.pointerType`: the threshold is decided before `begin`, so the press carries the type. `geo.touch` drives the bands, bar and ghost; `api.ts` records it from the same press.
- `Drop` is `seams.ts`'s: a split carries its `cand` too (the words follow it). `Target` is exported; the state is `dragging(target)`, a seam target being `split`, `keep` or `pending`. The cancel reasons are `no-target` (none, or a pending band), `home` (home, or a keep), `esc`, `blur`, `pointercancel`, `layout-changed` and `error`.
- Coordinates are the window's. `dock` is the content box. The whole dock is `dock` grown by `gap` (the host's padding, Task 5). Edge bands start at the host's edge, as in the prototype. Edge tracks, bars and keeps are drawn in the middle of the outer gutter. A seam's ends come from `seamLines`' half-px grid, so they are within 0.5 px of the panel edges.
- View details:
  - `keep` carries `o`;
  - `afters` are 1 px rects with `o` (`AfterLine`; `Line` is taken by `seams.ts`);
  - `bar.bumps` counts the drag's bumps, so the overlay can restart the nudge when a new bump looks like the last one. A move that keeps the selection keeps `bump`; a selection back within reach clears it;
  - the ghost's `x`/`y` are its final top-left. `GHOST_OFFSET` is now `{ x: 14, y: 18 }` (the prototype's), and `GHOST_OFFSET_TOUCH = { above: 48 }`;
  - scrims, tracks and each line's band list keep their identity between frames, and `render` runs only when something changed.
- **Hand-off to Task 9:** the marks' sizes are `MARKS` in `drag.ts` (track 1, tick 7, cap 5, keep 2, bar at least 4 or 5 for touch, home inset 2, hairline 1); the machine emits every mark as a rect. The planned size tokens `--k-track-tick-len`, `--k-track-cap` and `--k-drag-bar` would duplicate them. Either read the tokens into the geometry at `begin`, or drop those tokens. The overlay restarts the bump animation on a new `bumps` value and adds no `is-bump` under reduced motion.
- **Interim until Tasks 9 and 10:**
  - `Overlay.tsx` still draws the compass-era view (`CompassView`; `planView` moved there) for the tab menu's hover preview. `api.ts` maps a drag's view to its ghost and slot.
  - `api.ts`' `applyDragDrop` (a tab drop by `stack`, a split loaded through `toSerialized` with `floorsFor(plan)`) stands in for Task 10's `applyDrop`.
  - `strips` is `[]` until the adapter's `strips()` (Task 10). So in the app no strip is a target yet, and a drop on a body adds the panel as the last tab.
  - The 19 compass tests of `app-drag.test.ts` are `it.skip` with `// replaced in task 10`.
- **Hand-off to Task 9 (Task 8 review):** `slot.fresh` stays true on every frame that reuses the first slot object (a move that only shifts the ghost), so the overlay starts the grow once per slot object, not on each render that says `fresh`.
- **Hand-off to Task 10 (Task 8 review):** five of the skipped tests are not about the compass and guard behaviour the new drag keeps. Port them to the track grammar, don't delete them: "slide animation completes … and ends at the outline", "settled is false while a group still moves…", "a panel's own transition ending does not end its group's slide", "reload restores the dragged layout" and "a layout change mid-drag cancels it…".
- The bump test uses its own tree (Problems beside a column of three, Timeline under both). No bump exists in the Edit, Compact or bStart presets with the default minimums.

### Task 9: The overlay (and the compass goes)

**Risk:** Medium. Shared docking UI, motion and accessibility.

**Files:**
- Rewrite: `apps/desktop/src/ui/layout/Overlay.tsx` (the layers of design §5.5; one `boxStyle(rect)` helper; `data-rect` on each element; the ghost keeps `data-at`; it hosts the kit `Announce` for the result sentence)
- Modify: `apps/desktop/src/ui/layout/layout.css` (the overlay rules from `index.html:142`–`172` and `:228`–`240`, all tokens)
- Modify: `apps/desktop/src/ui/look/tokens.css`
  - add: `--k-seam-band`, `--k-seam-band-on`, `--k-track`, `--k-track-tick`, `--k-track-cap`, `--k-reach`, `--k-reach-tick`, `--k-reach-cap`, `--k-keep`, `--k-after`, `--k-drag-scrim`, `--k-slot-fill`, `--k-slot-line`, `--k-drag-wash`, and the sizes `--k-track-tick-len`, `--k-track-cap`, `--k-drag-bar`;
  - delete: `--k-compass-*`.
- Modify: `apps/desktop/src/ui/look/kit.css` (`body.k-dragging .k-toast-stack { visibility: hidden }`; the kit owns its class)
- Delete: `apps/desktop/src/ui/layout/regions.ts` and its tests; `DockSideIcon`/`DockStackIcon` in `apps/desktop/src/ui/look/icons.tsx` and the showcase
- Modify: `apps/desktop/test/unit/look-units.test.ts` (the `MEASURED` entries become the one `boxStyle` line)
- Test: `apps/desktop/test/unit/layout-overlay.test.ts` (new, jsdom render)

Steps:

- [ ] **Step 1: failing tests.**
  - Render each `OverlayView` from Task 8's fixtures and assert:
    - the classes, `data-rect` values and layer order;
    - the slot's `data-edge`;
    - `is-on` on the hovered band;
    - caps only on reach tracks;
    - a dashed `keep` and no slot when keeping;
    - the ghost's `is-void`;
    - the tabs after the chip index get `is-making-room` and their layout boxes don't change (a transform only).
  - Under `reducedMotion()` (stubbed):
    - no `is-bump` class;
    - the slot is rendered at full size on its first frame (no `fresh` start box);
    - `snapBack` hides at once.
  - Guards: no `--k-compass` token, no `regions.ts`, `MEASURED` has exactly one overlay line, and the showcase test still passes without the two icons.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Refresh the kit snapshots (the icons left the showcase) and publish the report.
- [ ] **Step 4:** Pass, then the full `npm run check` (integration drag tests still skipped).
- [ ] **Step 5:** Commit `feat(layout): track overlay; remove the compass`.

**As built (Task 9):**
- **Size tokens dropped.** `--k-track-tick-len`, `--k-track-cap` and `--k-drag-bar` were not added: the machine emits every mark as a rect from `MARKS` (`drag.ts`), the one place those numbers live (Task 8 hand-off and review). The colour `--k-track-cap` was not added either: faint tracks never have caps, only the reach (`--k-reach-cap`). Added beyond the plan's list: `--k-drag-home`, `--k-drag-home-fill` (the home outline and its lit fill), `--k-shadow-drag-ghost`, and `--k-drag-bump` (the bar's 2 px nudge, a CSS distance). Removed with the compass: `--k-compass-btn*`, `--k-outline`, `--k-line-w-mid`.
- **One measured line.** `boxStyle(rect)` places every mark with `transform: translate(x, y)` plus a width and height (the ghost too); its template line is the overlay's single `MEASURED` opt-out. The tabs' making-room shift reuses it.
- **The slot's seam edge: dropped, then restored.** Task 9 first left the 2 px accent line off (the side-stripe guard forbids a left or right accent border) and let the bar stand in. The owner ruled on 2026-12-02 that the edge is a functional indicator, not a decorative stripe, and the review showed why: the bar covers today's segments, the slot is the future box, and their lengths often differ, which left the slot open on its seam side. The edge is back (2 px, square corners, `--k-drag-slot-edge`, accent by default). `look-stripes.test.ts` exempts exactly its left and right lines, and a test holds the exemption to those lines. The guard also now catches the list forms (a four-value `border-width`, `-style` or `-color`, and `border-inline-*`). The keep stays one 2 px dashed side; its vertical line is exempted the same way (re-review K1: two 1 px halves read as dotted rails).
- **Every drag mark has its own token** (review R3), defaulting to today's value: `--k-drag-bar`, `--k-drag-slot-edge`, `--k-drag-home-on`, `--k-drag-chip-fill`/`-line`/`-text`, `--k-drag-ghost-bg`/`-line`/`-text`, `--k-shadow-drag-chip`, beside the track tokens. `layout-overlay.test.ts` fails if an overlay rule paints with any other token, and checks 3:1 for the reach, bar, keep, home and slot edge. `docs/guide/look.md` lists them as theme-able (#42).
- **Toasts during a drag** (review M1): the stack is hidden, so its timers pause and a toast raised during the drag joins the stack after the drop (its announcement is heard then). The timing lives in a pure scheduler on an injected clock (`apps/desktop/src/ui/shell/toast-timers.ts`, unit-tested with fake timers); the live test in `app-drag.test.ts` moves that clock on through `window.__kineticToasts` (test hooks only) instead of sleeping (re-review T1).
- **The bar is one element for the whole drag** (review L1): a new bump replays its nudge on the same element (`replay`), so the next move still eases.
- **The dashed keep** is a dashed border, not the prototype's repeating gradient (its current form: the seam-edge note above).
- **Motion.** The slot grows once per slot object (H1): `growStart` compares the slot with the one last drawn, so a ghost-only frame (same object, `fresh` still true) never restarts it. The grow is a two-pass render: the sliver, then (a synchronous re-render in a layout effect) the full box with `is-live`. A new bump replays the nudge on the same bar element (`replay`, review L1); `data-o` and `data-bump` give the direction (F2). Under `reducedMotion()` no start box and no `is-bump`; all durations are tokens.
- **Toasts** hide while `body[data-dragging]` is set (`api.ts` sets it with `k-dragging`). The rule lives in `kit.css` on the kit's own class; the plan's `body.k-dragging` would be a non-kit class in the kit sheet, which the look guard refuses.
- **The chip** (`OverlayView.chip` gained `w`, the dragged tab's width) is drawn in the overlay over the strip at the index, once `OverlayDeps.strip(group)` gives the strip's tab boxes; the tabs from the index on get `is-making-room` and a `--k-room` transform (`makeRoom`). `api.ts` passes no `strip` yet, so no chip shows in the app until Task 10.
- **F1:** a press while a drag is live is ignored (the prototype's rule); before the threshold a new press still replaces the old one. **F3:** `begin` returns `PickUp` (the geometry without `touch`); the machine adds `touch` from the press, the one source. `api.ts`' `pressTouch` is gone.
- **Menu preview (interim until Task 11):** `previewHovered` draws `menuView(choice, plan)`: the slot (or, for a stack, the target's wash) and the neighbours' hairlines (`aftersOf`, now exported from `drag.ts`), no bands, tracks, home or bar. `DrawnView` is `OverlayView` with a nullable `home` for it.
- `regions.ts` is deleted; the menu's choices (`MENU_CHOICES`, `dedupeChoices`) moved into `api.ts` until Task 11 replaces them. `CompassView`, `planView` and `compassViewOf` are gone.
- Sashes are hidden during a drag (`body.k-dragging … .dv-sash { visibility: hidden }`, design §2.2).
- Unit tests render the overlay with the server renderer and test the effects' helpers on fakes (no DOM library in the repo; the plan said jsdom). The real DOM is covered in `app-drag.test.ts` by three new live tests at both sizes: pick-up marks, a seam (slot touching the bar, the grow not restarted by a ghost-only move, checked with a MutationObserver), and a bump (`is-bump`, `data-o="v"`, the bar kept at the widest span). The menu-preview test now reads the slot.
- **Hand-off to Task 10:**
  - pass `createOverlay({ strip })` from the adapter's strips (tab elements and boxes), so the chip and the making-room show; `KTab.setMakingRoom` can call `makeRoom`;
  - call `overlay.announce(describe(...))` after a drop (the live region is already on the page);
  - the toast hide is wired (`data-dragging`); its test is Task 10's;
  - the tests' `MARK`/`MARKS` helpers in `app-drag.test.ts` read any mark's `data-rect`.

### Task 10: Wire it in; drag integration tests

**Risk:** Medium. Wires the drag into the live dock; drag integration tests.

**Files:**
- Modify: `apps/desktop/src/ui/layout/api.ts`
  - `dragDeps` builds the geometry from `fromSerialized(toJSON(), gap)`, `dock.strips()` and `minOf`;
  - `previewDrop`/`applyDrop` replace `previewChoice`/`applyChoice`: a tab drop uses `stack` with its index, a split loads `toSerialized(plan)`, then both slide, focus the moved tab and announce `describe(...)`.
- Modify: `apps/desktop/src/ui/layout/dockview-adapter.ts`
  - add: `strips()`, `setMakingRoom` on `KTab`, and the fresh-group fade in `slideFrom`;
  - delete: `measure`, `measureStack`, `lift`, the twins and the inert tab.
- Delete: `apps/desktop/src/ui/layout/tree.ts` and its tests. Move `presets.ts` onto `dock-tree.ts` through the converters, so presets are built as trees and serialised.
  - **Hand-off from Task 2:** until then, preset JSON holds GROSS sizes and is read with `fromSerialized(j, 0)`. Never read it with the real gap: that biases every preset by 1–3 px with no error. Once presets are trees, gap 0 has no caller left; drop that reading from the doc comment.
  - Move `SerializedLayout` into `dock-tree.ts` (it comes from `tree.ts` today) and update the imports test's allowed list. Point `regions.ts`' `Rect` users at `dock-tree`'s `Rect`.
  - `dragDeps` calls `fromSerialized(toJSON(), gap)` on Dockview's live JSON, which is not validated: an empty group would be dropped silently, so the pure boxes would disagree.
  - Known, not a bug (Task 3 review): in a split grandchild (`row > col > row`), Dockview's own branch minimum doesn't count the outer split's gap share, so after a user's sash drag Dockview can stop up to ~2.67 px below where the model holds that column, and the next load through `toSerialized` raises it. No stamp can fix it; the property test must not read it as a new bug.
  - Known, not a bug: when a nested split's length rounds up and its last child sits at its floor, `layoutRects` gives that child the negative sub-px rest unclamped, while Dockview takes it from the child before. The boxes can differ by up to 0.5 px there; the 2 px property test allows it.
  - After Task 4, `layoutRects`' `floorOf` must be the same one `toSerialized` gets: make it required then, or build both calls from one shared closure, so a group at its floor is drawn where it lands.
  - Hand-off from the Task 4 review (M1), while the twins remain: `measureStack` loads the prepared snapshot and stacks, but the twin's groups get no explicit constraints, while the real dock's do (`constrainGroups`). When the moved panel's old group held a larger-minimum tab, the preview can show the target group clamped larger than where it lands. Moot once pure geometry replaces the twins; until then run the same constraint pass on the twin, or accept it knowingly.
  - Every twin load goes through `Dock`'s `prepare` (given at construction); keep that path for any load until the twins are gone. A layout with no panels is loaded as it is (`prepared`).
  - The drag machine now ends a drag as a cancel (reason `"error"`, logged) when anything inside it throws. The rewrite keeps that boundary, and its tests.
- Rewrite: `apps/desktop/test/integration/app-drag.test.ts`
- Modify: `apps/desktop/src/ui/test-hooks.ts` (layout hook: `targets`, `previewDrop`, `onDropHover`)

Steps:

- [ ] **Step 1: failing tests** in `app-drag.test.ts`, at both sizes.
  - Use `expectChange` before each input, `settle()` after each release, and `waitFor` on named conditions only.
  - For each drop, read the drawn slot's `data-rect`, release, then every group's box is within **2 px** of the planned boxes. Cover:
    - Inspector onto Preview's strip as a tab, at index 1 (the chip is drawn in the strip, and the tabs after it make room);
    - Timeline onto Preview's bottom seam, then slide right: the bar covers Preview and then Preview + Inspector, the slot keeps its top edge on the seam, and it lands under both;
    - Live Checks to the right dock edge: a full-height column;
    - Compact: Timeline into the Live Checks strip.
  - **Property:** 30 seeded random drops (a random panel, a random drawn band segment, random slide) at each size; every one lands within 2 px of its slot.
  - At pick-up, bands exist on the left, right and bottom edges, none on the top edge, and none overlapping any strip.
  - A slide to today's layout draws `keep` and no slot, and the release changes nothing (the signature is equal).
  - Lone pick-up then release on home: no change.
  - Esc mid-drag: no change, and the overlay is gone.
  - A drop that would squeeze a 240 px-minimum test panel draws no band there.
  - Kept from today's file:
    - text selection shows no overlay;
    - a clip-like pointer drag inside a panel shows no overlay;
    - a native file drag shows no overlay;
    - after a drop that rebuilds the dock, focus is on the moved tab.
  - A toast shown before the drag has `visibility: hidden` during it and its box unchanged.
  - With reduced motion emulated, after a drop the next frame has no running animations.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Delete the `it.skip` compass tests.
- [ ] **Step 4:** Pass, then the full `npm run check`. Then 10 runs of `app-drag.test.ts` under the stress mode (`scripts/test-integration-stress.mjs`) with zero failures. A failure is root-caused, not retried.
- [ ] **Step 5:** Commit `feat(layout): drag and dock with the track grammar`.

**As built (Task 10):**
- **One geometry.** `begin` reads the live tree (`fromSerialized(toJSON(), gap)`) and the strips once at pick-up; a mid-drag read would see tabs moved by making room. A drop's boxes come from `layoutRects` with the same `floorsFor` closure `toSerialized` gets. `applyDrop(panel, drop)` stacks a tab drop at its index (plus `constrainGroups`), loads `toSerialized(plan)` for a split, then slides (a new group fades in, `k-fresh`), flies the ghost to the moved tab, focuses it and announces `describe(...)`. `previewDrop` returns the planned boxes; `pendingDrop()` turns the machine's target into a `Drop` (tests read the plan through it).
- **No `KTab.setMakingRoom`.** The overlay's `makeRoom` acts on the strip's tab elements from `strips()`. These are the whole `.dv-tab` cells, not our `.k-tab`: shifting only the inner tab cut its label off at the cell's edge. While tabs make room, the strip's clipping box (`.dv-scrollable`) takes the strip's whole empty end: it grows and Dockview's empty filler (`.dv-void-container`) stops growing, so a moved tab is drawn whole (review L2: with both growing they split the space, and in Compact Inspector was cut to 91 %). Only empty space changes size.
- **Focus after a move follows how it was made** (`MoveVia`, review M1, the owner's Space rule). A move made with the keyboard (a menu item chosen with Enter; the kit's `lastInputWasKeyboard()` says which) focuses the `.dv-tab` cell, where Tab puts it, so the tab's keys and its inset ring apply. A drop, or a menu item clicked, only makes the group active: no tab takes the keyboard, so Space plays and Delete or Backspace close nothing (Dockview's tab keys act only on a focused `.dv-tab`). `applyDrop` and `applyChoice` take `via` (default `"pointer"`).
- **A repeated result is announced again** (review L1): the kit's `Announce` takes `nth`, and a new `nth` puts the text in as a fresh node, even when it equals the last one.
- **Merge note for settings-and-strings Task 13:** after merging, delete the kit `Menu`'s `lastInputWasKeyboard()` (and its own `lastKeyboard` tracker) and have `openChooser` in `layout/api.ts` read `lastModality() === "keyboard"` from `look/kit/focus-modality.ts`, so one tracker is the source of truth (it ignores modifier-only keys, which the Menu tracker counted; the keyboard-move and mouse-move tests in `app-layout.test.ts` must stay green).
- `layout.pendingDrop()` is still on the public `layout` object (tests only). Task 11 moves it to the test hooks with `targets` and `onDropHover`.
- **Interim until Task 11:** `previewChoice`/`applyChoice` and the menus map the old choices onto planner drops (`dropFor`, `spanGroups`, `MENU_CHOICES`, `menuView`). Choices with the same result are listed once, spans first, so the span's share wins; a span over the group alone is left out. "New column left" of Preview is no longer offered for Live Checks: that is today's layout. `targets` and `onDropHover` (the test hooks' list) are Task 11's.
- `loadable` lost its `sizes` parameter (net only); presets are trees (`presetTree`, `presetLayout`), and `SerializedLayout` lives in `dock-tree.ts`. The twins' four `MEASURED` opt-outs and `--k-z-under` went with them.
- **Harness fixes found by the tests:** the driver re-focuses the window after a reload (the reloaded hidden page had no keyboard focus, so menus never previewed); Dockview's strip scrollbar fade now follows `--k-dur` (a fixed 1 s ran under reduced motion).
- **Test notes:** a point 3 px *above* a horizontal seam is used (just below lies the next strip, and strips win); the 4 px stub of a vertical band in the gutter above a strip is not a top-edge band; the property test picks only tabs whose press point is not under Dockview's overflow dropdown.

### Task 11: The keyboard path (tab menu and Move panel…)

**Risk:** Medium. Keyboard path, accessibility-critical.

**Files:**
- Modify: `apps/desktop/src/ui/layout/api.ts`
  - `targets(panelId)`;
  - step one: "Tab with <panel>…" and "Next to <panel>…";
  - step two: `menuLabel`, narrowest first, duplicates by `shape` dropped;
  - tab slots: "First tab", "After <tab>";
  - focus or hover previews the drop (slot, hairlines, bar; no bands);
  - choosing applies it with the same slide, focus and announcement.
- Modify: `apps/desktop/test/integration/app-layout.test.ts` (the tab-menu, Ctrl+K and focus-after tests get the new labels)
- Test: `apps/desktop/test/unit/layout-targets.test.ts` (new)

Steps:

- [ ] **Step 1: failing tests.**
  - Unit property: for the Edit, Compact and 100 seeded random trees, the set of plan shapes reachable by the drag (every candidate the drag would draw, every strip index, every body) **equals** the set listed by `targets` across both menu steps.
  - Labels for the prototype's four "Try these" cases.
  - Integration, at both sizes:
    - right-click the Live Checks tab, then "Next to Preview…", lists "Above Preview", "Under Preview", "Left of Preview" and "Right of Preview" with no duplicates;
    - focusing "Under Preview" draws a slot whose `data-rect` equals `previewDrop(...)`, and choosing it lands within 2 px;
    - Ctrl+K "Move panel" then the keyboard only (arrows, Enter) moves Timeline under Preview and Inspector, focus ends on Timeline's tab, and the announcement text is the `describe` sentence.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Update `docs/guide/app-shell.md` ("Layout module and the drag model") in the same commit.
- [ ] **Step 4:** Pass, then the full `npm run check`.
- [ ] **Step 5:** Commit `feat(layout): keyboard and menu path for every drop`.

**As built (Task 11):**
- **One enumeration, shared with the drag.** The pure `layout/targets.ts` (`dropTargets`, `moveSteps`) lists the drag's reach with the functions the drag itself now calls, moved into `seams.ts`: `dropLines` (every seam but the top edge), `openSegments` (where a band is drawn) and `pickOnSeam` (keep / pending / the `bestSpan` split). Every slide from each open entry segment to each open segment, on both sides, plus every slot of every other group. `api.ts`' `targets(panelId)` runs it on the live tree; the plan put it in `api.ts`, but a pure file is what the unit property test needs.
- **The property test drives the real drag machine** (`layout-targets.test.ts`): bands sampled from the drawn view, each (seam, entry, side) entered fresh, slid to every other point of its seam; every strip slot and body. Equal sets for Edit, Compact and 100 seeded layouts (every panel). Mutation-checked: offering the top edge, dropping the slides or the last tab slot each fail it.
- **Words:** step one "Tab with <every tab of the group>…" per other group, then (a separator, then) "Next to <panel>…" per other open panel, disabled when empty. Step two: a group's slots, or the splits wrapping that panel's group, fewest groups first, then above, under, left, right; a layout already listed is left out. The step-two menu's name is "Move <panel> next to <target>" or "Move <panel> to a tab with <panels>".
- **Deviations from the plan's examples (the parity rule decides):** the dock's top edge is no target, so "Above Preview" can't exist for a top-row panel; and for Live Checks "Left of Preview" is today's layout. The integration test lists "Under Preview", "Right of Preview" first for Live Checks, and checks neither of the two others is offered. In Edit "Full width at the bottom" makes the same layout as "Under Timeline", so it is listed once, as "Under Timeline" (the drag shows the same, `bestSpan` prefers fewer groups); the span test uses "Full-height column on the left".
- **Preview on focus or hover:** `drag.ts`' `dropView` gives the drag's own marks for a drop (`targetPart` on a minimal frame): slot plus bar plus hairlines, or a tab slot's wash plus chip. The slot is drawn whole (`fresh: false`), so arrowing through a menu doesn't grow anything. The chooser reads the strips once when it opens (a later read would see tabs moved by making room).
- `applyChoice`, `previewChoice`, `choicesOver`, `MENU_CHOICES`, `dropFor`, `spanGroups`, `menuView`, `LayoutChoice` and `onChoiceHover` are gone. Tests reach a drop through `targets(...)` by its words (`DROP`, `LAST_TAB` helpers). `onDropHover(cb(panelId, drop | null))` replaces `onChoiceHover`. `pendingDrop` moved off `layout` to `layoutTestHooks`, which `Dock.tsx` spreads into `window.__kineticLayout`.
- **No reorder inside the own group:** as in the drag (the own strip is home), the own group gets no "Tab with" entry, so no reorder is needed or offered. Reordering tabs within a group is out of this plan's scope for both paths.
- **For Task 12:** nothing in this task touches the Preview or `safe-zones/`. The test hook object is now `{ ...layout, ...layoutTestHooks }`; add any new layout test reader to `layoutTestHooks`, not to `layout`.

**As built (Task 11 review fixes):**
- **M1:** a menu preview is a still view (`DrawnView.still`): the slot and the bar get no `is-live`, so moving between items jumps them. A live test samples the bar's drawn size on every frame after Down and finds only the two items' sizes, with no running animation.
- **M2:** while a group is maximised, the tab menu has no move entries, Move panel… is not offered in Ctrl+K (`when`) and `openMoveChooser` opens nothing (`layout.hasMaximized()`).
- **M3:** one "Next to" entry per group, named by its tabs like "Tab with" (`moveSteps`). Owner-facing words: "Next to Live Checks and Inspector…".
- **M4:** the property test also compares `shape|wrapped groups` (a tab drop: `shape|group`) between the drag and `dropTargets`. The one-side mutation now fails it (checked, reverted).
- **L1:** Move panel… waits for the palette to close and give focus back, then moves the panel whose tab has the keyboard, else the active one.
- **L2:** the kit menu has `--k-menu-max-w` (360 px). A longer label ends in an ellipsis on one line (the row keeps `--k-control-h`). Its words stay the accessible name and show as hover text only when cut.
- **L3:** kit menu items are disabled with `aria-disabled`. They stay in the arrow order and take focus; Enter, Space and a click do nothing. The menu bar tests now expect Down/Up to reach the first and last items, disabled ones included.
- **L4:** `MoveStep` carries `id` and `place` (the step-two menu name is "Move <panel> " + `place`). Menu items are keyed by `id` (default: the label).
- Reordering tabs within a group is a gap in both paths: it goes to an issue at Task 15's sweep.

### Task 12: Safe-zone core, format and built-in sets

**Risk:** High. A file format and built-in sets.

**Files:**
- Create: `apps/desktop/src/ui/safe-zones/schema.ts` (zod, design §8.2), `apps/desktop/src/ui/safe-zones/builtins.ts` (`<safe-data>`, `index.html:443`–`625`, ported as-is), `apps/desktop/src/ui/safe-zones/core.ts` (`index.html:627`–`689` plus `clearShape`/`computeTiers`, `index.html:1475`–`1503`, made pure: the video size and crop toggle are parameters)
- Test: `apps/desktop/test/unit/safe-zones-core.test.ts`

Steps:

- [ ] **Step 1: failing tests.**
  - Port every check in `spikes/dock-option-a/test-safe.cjs`, with the same names and numbers:
    - Reels, Shorts and TikTok (both viewers) reproduce the measured screen fractions on the measured phones;
    - "worst case is at least as big as any single phone";
    - the 4:3 tablet and 16:9 landscape cases.
  - Add:
    - every built-in parses with the schema;
    - a user set with its own `devices` parses;
    - one without `kineticSafeZones: 1` is rejected with a readable reason;
    - `tiers` gives Safe ⊇ Safest, and equal when there are no `sometimes` regions;
    - core and schema import only zod (they are ready to move to `packages/project`).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass, then the full `npm run check`.
- [ ] **Step 5:** Commit `feat(preview): safe-zone core and built-in sets`.

**As built (Task 12):**
- **Where it lives:** `schema.ts`, `core.ts` and `builtins.ts` live in `apps/desktop/src/shared/safe-zones/`, not `src/ui/safe-zones/`. The coordinator decided this on 2026-12-02, and spec §8.1 is updated to match.
  - **Why:** they are zod-only data and logic, not UI. The colour look guard scans every script under `src/ui`, and it read the measurement notes' prose ("black on black", "black bars", "Red LIVE count bubble") as colour literals.
  - **What was kept:** the notes stay word for word, and no opt-out was added. `library.ts` (Task 13) still goes in `src/ui/safe-zones/`.
- **Strict schema:** an unknown field is an error, at every level. Files are written by hand, so ignoring a misspelt `sometimes` or `videoArea` would draw the wrong zones with no hint why. A later format bumps `kineticSafeZones`. Strict also rejects a `__proto__` key.
  - **Caps:** 64 regions, devices and screens, 32 sources, point values ≤ 100 000, ids ≤ 64 characters (`[A-Za-z0-9][A-Za-z0-9._-]*`), notes ≤ 4000 characters. Source and device URLs must be `http(s)://`.
  - **Regions:** `near` ≤ `far`, and a region may not be empty (near = far is allowed only at 0, the system-bar case). Region, screen and device ids are unique.
- **Reading a user file:** `readZoneSetFile(json, id, builtinDevices)` returns `{ ok, set }` or `{ ok: false, reason }`. It never throws.
  - **Reasons:** one line in plain words (review fix: text quoted from the file has line breaks, control and text-direction characters replaced by `?`; names, labels and viewers reject them), ready for "Couldn't read safe zones from <file>: <reason>", for example `"regions" item 3 ("buttons"), "v", "far": must be 0 or more`. More problems add "(and N more problems)".
  - **Checked after the schema:** the version (missing, newer, or not 1); a screen nobody defines; a `videoArea` that leaves no room on one of the screens.
  - **The file and the set:** the file has no `id` (Task 13 passes `user.<stem>`). The returned set has no `kineticSafeZones`.
- **Core:**
  - **Pure:** the video size and the crop toggle are parameters, and the video size must be positive and finite (else a plain `RangeError`). `screensOf(set, builtins)` resolves a set's own devices first. `shownSet(set, showOptional)` is the prototype's `shownPlatform`.
  - **`worstCase`** keys regions with a `Map`, so a `__proto__` id stays data.
  - **`clearShape`** returns its `box`. It also returns an empty shape (`d: ""`) when nothing is left, rather than a self-crossing path; the prototype never hit that case at 1080×1920. Review fix: a notch wider than the box stops at the box's left edge (no fold), and a zero-area shape is empty too. The 16 px margin is kept in video pixels as in the prototype, so it is relatively smaller on 4K video; Task 14 or #8 may scale it.
- **The built-ins** are deep-frozen. `PLATFORMS` keeps the prototype's keys, and `BUILTIN_SETS` adds the ids `tiktok`, `tiktok-ios`, `shorts`, `reels` and `reels-msg`.
- **Tests** (`safe-zones-core.test.ts`):
  - all 99 spike checks, with their names and numbers;
  - a test that the ported data equals the spike's `<safe-data>` values;
  - parity with the prototype's own `clearShape` and `computeTiers`, run from `index.html`, for every set, phone, worst case, crop toggle and optional toggle;
  - Safe ⊇ Safest by point sampling;
  - hostile schema inputs and odd video sizes;
  - an import check (zod and siblings only).
- **Review fixes (M1, M2):**
  - `clearShape` keeps clear of every region kind the schema accepts. Left corners get notches that mirror the right ones (`ClearBox` gains `xbl`, `ybl`, `xtl`, `ytl`). Then any region still inside the shape (an inset box, a whole-screen region, a notch that gave way) is taken out by whichever side cut or corner notch keeps the most area. The built-ins never need that second step, so the parity test with the prototype still holds. A property test over 400 seeded random sets checks that no region is inside Safe or Safest and that paths never fold.
  - A set's own device may reuse a built-in phone's id, and inside that set its own device wins. The rejection is gone.
  - Version rule: writers save the lowest `kineticSafeZones` version that holds the file.
- **Re-review fixes (N1, N2):**
  - Only a box touching its corner (near 0 on both axes) is notched straight away. Any other box goes to the greedy step, which notches it from a corner only when that keeps more area than a cut. Notches are tried first, so a tie keeps the prototype's notch.
  - In `boxOf`, a notch (or two notches that meet) covering a whole side becomes that side's cut. A shape whose clear area splits into two pieces is rejected. The property tests check the outline: no segment doubling back, none crossing or running along another. Both property tests failed on the old code.
  - The shapes match the prototype exactly on vertical video; parity is unchanged. They differ only on square, landscape and tiny video, where the shape is always at least as big and clear of every region (probe `parity2.mts`).
  - The greedy result depends on region order but is deterministic; the `clearShape` comment says so.
- **Safe = Safest needs a qualifier:** with no optional regions they are equal on the all-phones view, or with crop marks off. On a single phone with crop marks on, Safest still keeps clear of the widest crop of any phone, as in the prototype.

### Task 13: The user library (read-only) and the remembered optional-areas toggle

**Risk:** Medium. Reads the user library, read-only, plus a remembered toggle.

Does not need the settings registry (#22). Per the owner's Q4, "Show optional areas" is not a setting in this build: it is remembered per user with the layout.

**Files:**
- Create: `apps/desktop/src/main/library.ts` (`listSafeZoneSets(dir)`, read-only)
  - only `*.json` directly in `<userData>/library/safe-zones/`;
  - `realpath` must stay inside the folder (no symlinks out);
  - 256 KiB cap per file and 200 files at most;
  - returns `{ file, json }[]` or `{ file, error }`.
  - strips a leading UTF-8 byte order mark before `JSON.parse` (older Windows Notepad saves one), with a test (Task 12 review, L1).
  - Phones are looked up per set (`screensOf(set, DEVICES)`), never through one global id→device table: a set's own device may reuse a built-in id and wins only inside that set (Task 12, M2).
- Modify: the preload bridge and its types (one call, `library.safeZones()`)
- Create: `apps/desktop/src/ui/safe-zones/library.ts` (the registry: built-ins plus validated user sets with ids `user.<file stem>`; bad files reported once each to Output: "Couldn't read safe zones from <file>: <reason>")
- Modify: `apps/desktop/src/shared/settings-schema.ts`: `safeZonesShowOptional: z.boolean().default(true)`, next to `layout` (what the app remembers, not a registry setting). When #22 lands, it becomes `kinetic.preview.safeZones.showOptional` (user scope) with a migration of this value; that follow-up is #22's, not this build's.
- Test: `apps/desktop/test/unit/library-main.test.ts`, `apps/desktop/test/unit/safe-zones-library.test.ts`, `apps/desktop/test/unit/settings.test.ts` (extend)

Steps:

- [ ] **Step 1: failing tests.** In a temp folder:
  - a valid file loads;
  - a file over the cap, a symlink pointing outside, a `../` name, a directory named `x.json`, invalid JSON and a schema failure are each skipped with their reason;
  - nothing is ever written;
  - a missing folder gives an empty list (it is not created);
  - Output gets one line per bad file, not repeated on a reload;
  - `safeZonesShowOptional` defaults to true, an old `settings.json` without it parses, and a stored `false` survives a reload.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Update `docs/guide/app-shell.md` (where the library lives) in the same commit.
- [ ] **Step 4:** Pass, then the full `npm run check`.
- [ ] **Step 5:** Commit `feat(preview): read safe-zone sets from the user library`.

### Task 14: The safe-zone overlay and chooser in the Preview

**Risk:** Medium. Visible chooser; the owner sees a look page before it's built.

**Files:**
- Replace: `apps/desktop/src/ui/panels/preview/SafeArea.tsx` with `SafeZones.tsx` (the drawing, design §8.3, `index.html:1504`–`1563`: veil, hatch pattern, ghosts, Safe and Safest outlines, crop marks; no words, no phone frame). The icon-guard opt-out key moves with the file, and its reason stays "a drawing of the safe area in video pixels, not an icon".
  - Phones are looked up per set with `screensOf(set, DEVICES)`, never through one global id→device table (Task 12, M2). There is no phone menu (owner, 2026-12-02): every set draws the worst case over all its phones.
  - Scale with the video (Task 12 review, L2): the 16 px clear-shape margin (`PAD` in `shared/safe-zones/core.ts`) and every drawing constant (`rx 36`, the ghost sizes, ±60, the 40 px crop ticks) are video pixels sized for 1080×1920. Apply one factor, `video.h / 1920`, to all of them together, so 4K and 720p look the same as 1080p.
- Modify: `apps/desktop/src/ui/store.ts`
  - `view.safeArea` → `view.safeZones: { set: string | null; viewer: string | null; crop: boolean }` (no phone, owner 2026-12-02);
  - a saved choice that no longer exists becomes none.
- Modify: `apps/desktop/src/ui/panels/preview/commands.ts` and the Preview toolbar menu
  - commands for each library set, viewer (user sets only), "Crop Marks", "Show Optional Areas" and "Show Safe Zones Folder" (no phone commands). The chooser owns the last toggle: it reads and writes `safeZonesShowOptional` (Task 13) through `window.kinetic.settings.update`, so it is remembered with the layout, not in project view state;
  - the toolbar button and menu have fixed widths.
- Test:
  - `apps/desktop/test/unit/safe-zones-draw.test.ts`;
  - `apps/desktop/test/integration/app-playback.test.ts` or a new `app-safe-zones.test.ts`.

Steps:

- [ ] **Step 1: failing tests.**
  - Unit: for Reels (the worst case over its phones; there is no single-phone view any more), the drawn paths equal `core.ts`'s rects (veil count, hatched count with optional on, zero with it off), the Safe and Safest paths, and two crop lines on a taller phone. There is no `<text>`, and no warning colour token.
  - Integration, at both sizes:
    - choosing Reels from the menu draws the overlay over the picture;
    - toggling optional areas adds and removes hatched shapes, and the choice is still there after a relaunch (remembered with the layout);
    - the Preview toolbar's and the picture's rects are identical across None, every set, a long user name and both toggles (no content shift);
    - no Live Check appears (guidance only);
    - a user set file in the test's library folder appears in the menu.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. In-app editing ("Adjust values", Export) is out of scope (Q3: it waits for #8).
- [ ] **Step 4:** Pass, then the full `npm run check`.
- [ ] **Step 5:** Commit `feat(preview): safe zones from the library`.

**Owner decisions before the build (2026-12-02, the approved look page `.superpowers/sdd/drag-dock/safe-zones-look.html`):** no phones anywhere (`view.safeZones` is `{ set, viewer, crop }`); one entry per built-in app (TikTok = Android and iPhone together; Reels = main feed only, without `buttons-up`); the button is the icon and the set's name at a fixed width; one fixed-width menu with a check column, choosing any item closes it; with None the toggles stay, greyed out ("Choose a set first."); sets that don't fit are greyed out with the reason, user sets too; "Show Safe Zones Folder" at the end; safe zones are suggestions only. Spec §8.4 is rewritten to match.

**As built (Task 14):**
- **Core:** `worstOverViewers(viewers, video)` (per region id the box over every viewer and phone; optional only if optional in every viewer that has it; with one viewer it equals `worstCase`) and `viewersTiers(view, video, crop, pad)`. `clearShape` and `tiers` take an optional `pad` (default `PAD`, 16, the prototype's), so parity with the prototype is unchanged; `drawScale(video) = video.h / 1920`. `BUILTIN_APPS` in `builtins.ts` picks the viewers and omitted regions; the measured data is untouched.
- **Entries:** `ui/safe-zones/apps.ts` (`zoneApps`, `appFits`, `unfitReason`, `appViewers`, `viewersToDraw`). User sets that share `app` are one entry whose files are its viewers; the entry's id is its first set's id. The registry now keeps each user set's file name (`zoneSetFile`) for the badge's words.
- **Drawing:** `panels/preview/safe-zones-draw.ts` (pure: veil and hatch as one path each, so overlapping areas don't darken twice; sketches; Safe, Safest only when it differs; crop lines and ticks), drawn by `SafeZones.tsx` (the icon-guard opt-out moved with it). Every constant (±60, `rx` 36, sketch sizes, 40 px ticks, the 28/12 hatch, the 16 px margin) is times `drawScale`. At 1080×1920 it reproduces the look page's numbers.
- **Menu and commands:** `panels/preview/safe-zones-menu.ts` (pure) and `panels/preview/safe-zones.ts` (commands, re-registered whenever the library is read; a choice that no longer exists or doesn't fit the opened video becomes None; Show Optional Areas writes `safeZonesShowOptional` through `window.kinetic.settings.update`, the one write path for settings-strings to repoint). The old `view.safeArea.*` commands, `safeAreaMenu`, `SafeArea.tsx`, `--k-scrim-strong` and `--k-outline-strong` are gone; `SafeAreaIcon` is `SafeZonesIcon`.
- **Kit:** `Menu` gained `checked` (+ `toggle`), `{ group, items }`, `hint`, `badge` and `width="chooser"`; `Tooltip` gained `placement="side"` (the hint beside the item); `IconButton` gained `caption` (`--k-iconbtn-caption-w`, 120 px; the look page called it `--k-safe-zones-btn-w`, renamed because it is a kit token). The Zoom menu uses the check column too (its "✓ " labels are gone). Menus without `checked` render as before.
- **Show Safe Zones Folder:** `main/library-folder.ts`, the library code's first and only write (`mkdir -p` of the fixed folder, then `shell.openPath`), behind `library:showSafeZonesFolder` (no arguments). In test runs (`KINETIC_TEST_HOOKS`) the folder is made but no file manager opens. `main/library.ts` still writes nothing.
- **The menu reads the library again on open:** it opens after the read, or after `FRESH_WAIT_MS` (150 ms) if the read is slow; the Menu places itself again when its item count changes.

**Review fixes (Task 14 review, `.superpowers/sdd/drag-dock/task-14-review.md`):**
- **M1:** the safe-zone commands are palette-only. The Command interface (an extension point) gains `menu?: false` and the registry `menuCommands(category)`, the same shape settings-strings adds for its user-level commands, so the two merge cleanly. The menu bar's View menu lists none of them; Ctrl+K lists all.
- **L1:** the chooser keeps its list fixed while open (a read slower than `FRESH_WAIT_MS` shows on the next open). The kit `Menu` caps its height to the room it has and scrolls (`overflow-y: auto`), and is placed again when the count of all its items and groups changes, not only the top-level count.
- **L2:** a user's tall set says "Use with vertical video."; the built-ins keep "Use with 9:16 video." (they fit 9:16 only).
- **L3:** `showSafeZonesFolder` resolves to `{ reason, fix }` or null. The reasons name the path that is wrong (a file in its place, a parent that is a file, a link to a folder that doesn't exist). The page writes reason and fix to Output and shows one toast with the fix.
- **L4:** the kit showcase's caption buttons sit beside the menu buttons, and the chooser example is shorter, so the button row no longer wraps and the dialog fits the window again.

### Task 15: Docs, owner review and the issue sweep

**Risk:** Low. Docs, owner review, sweep. It also adds a Plans rule to CLAUDE.md: every new task gets a `**Risk:**` tier with a reason, decided at creation; review depth follows. And it adds a docs check that every `### Task` in plans dated after 2026-12-02 has a `**Risk:**` line.

**Files:**
- Modify: `docs/guide/app-shell.md` (anything left: the drag model in present tense, the Quiet look, safe zones), `docs/guide/look.md` (the opt-outs today: the dock-tab lines are gone, the `SafeZones.tsx` key, the new tokens' roles), `docs/doc-map.json` (new code globs if a folder was added: `apps/desktop/src/ui/safe-zones/**`)
- Modify: the ADR 0004 addendum status if anything changed during the build.

Steps:

- [ ] **Step 1:** `npm run docs:check` passes. `npm run docs:size` shows no hub over its size.
- [ ] **Step 2:** Publish one owner review page (artifact, laptop first) with screenshots at 1280×800 and 2259×1271:
  - resting dock;
  - pick-up tracks;
  - hovered track with caps;
  - the bar and slot;
  - a "stays" dash;
  - the tab chip;
  - keyboard focus on a tab;
  - the Live Checks and Output badges;
  - Reels safe zones with and without optional areas.

  Each one sits beside the matching prototype state. Include the kit snapshot report.
- [ ] **Step 3:** Issue sweep. Comment on #8 (what shipped, what's left: the editor and fit vs cover), on #22 (`safeZonesShowOptional` becomes `kinetic.preview.safeZones.showOptional` with a migration when the registry lands; Q4) and on #24 if a guard changed. Open `idea` issues for tab reordering inside a strip and for moving `safe-zones/core.ts` to `packages/project` for the MCP server, each with its dependency chain.
- [ ] **Step 4:** The full `npm run check`, then commit `docs(dock): guides for the drag-and-dock build`, push, and open the PR (`Part of #8`). The whole-branch review runs next.

**As built (Task 15):**
- **Merged `main`** (v0.6.4, PR #79; v0.6.5, PR #80) with no textual conflicts: `app-layout.test.ts` kept both the Windows skips (`needsFullSize`, the chmod skip) and this branch's rewrite.
- **Carried items:** a frozen chooser row whose command is gone does nothing (`runZoneCommand` in `panels/preview/safe-zones.ts`, Task 14 re-review); `MATCH_OPTIONS` is pinned (`includeAA: true`, threshold 0) with the golden frames' black|grey|white edge case beside the existing one, both mutation-checked (#43). The drag marks' contrast (Task 9 L3) was already closed by `layout-overlay.test.ts`.
- **Plans rule:** CLAUDE.md "Plans" and `scripts/docs/check-plans.ts` (part of `npm run docs:check`): every `### Task` in a plan dated after 2026-12-02 needs `**Risk:** High|Medium|Low. <reason>`.
- **Owner decision applied:** no built-in tab badges, so the review page shows the status-bar counts instead.
- **Issues:** #87 (reorder tabs inside their own group) and #88 (the safe-zone core to `packages/project` for the MCP server).
