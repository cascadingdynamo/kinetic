# Dock geometry spike: how Dockview 8.11 lays out a gap and honours sizes

Date: 2026-12-02. Task 1 of `docs/superpowers/plans/2026-12-02-drag-and-dock.md`.
Library: `dockview-core` 8.11.0 (pinned). Code cited by function name and line in
`node_modules/dockview-core/dist/dockview-core.js` (`dist/package/main.esm.mjs`, which the app bundles, has the same functions).
Measured in the launched app (integration harness, real Electron, private virtual display) at
1280×800 (dock 1280×744) and again after a resize to 2259×1271 (dock 2259×1215), with a
scratch-only patch: `THEME.gap = 4` and the Dockview API exposed on `window`. The scratch test, the
page script and the patch were not committed.

## Verdict

**Pass.** Pure geometry matches Dockview's real layout to **0.013 px** (stop threshold: 2 px), and
Dockview honours minimums on load and on sash drags. Task 2 can start; the shadow-twin fallback is
not needed.

| Step | Result |
|---|---|
| 1. Where the gap goes | Only between groups. The dock edges are flush (0 px on all four sides). |
| 1. Sizes in `toJSON()` | **Without** the gap: each size is the group's drawn length, so siblings sum to parent − (n − 1)·gap. |
| 1. Formula | See below. Each of n siblings gives up gap·(n − 1)/n; sibling i starts at Σ size + i·gap/n. |
| 2. Exact sizes on `fromJSON` | Honoured exactly when the sizes are integers summing to the parent. Floats are rounded to whole px. Net sizes (what `toJSON` writes) are rescaled. |
| 3. Minimums | Honoured on sash drags and on load (clamped, the space taken from siblings). They apply to the gross size, so the drawn box can be gap·(n − 1)/n below the minimum. A group's minimum is its **active** tab's only. Unstamped groups default to **100 px**, not 60. |
| 4. `moveTo({ position: "center", index })` | Puts the tab at `index` (0, 1, 2 checked), also inside its own group. |
| 5. Pure boxes vs Dockview | Largest difference **0.013 px** with integer sizes (largest remainder); 0.97 px with float sizes. |

## Step 1: the gap

`theme.gap` becomes the gridview's `margin` (`DockviewComponent` constructor, line 17487, and
`updateTheme`, line 20358). Every branch splitview gets the same margin. `Splitview.layoutViews`
(line 1742) and `marginShareFor` (line 1786) spend it:

> For `n` views there are `n − 1` margins `m`. Each view is reduced by `m·(n − 1)/n`; view `i` is
> offset by `m·i/(n − 1)` of that reduction.

So for a split with children of **gross** sizes `s_0 … s_{n−1}` (which sum to the split's own
length along its axis):

```
share       = gap · (n − 1) / n
drawn_i     = s_i − share
offset_i    = (s_0 + … + s_{i−1}) + i · gap / n      // from the split's own start
orthogonal  = the split's full orthogonal length (no gap is taken across the axis)
```

Measured: Edit and Compact at both sizes, every gap between adjacent groups is exactly 4.000 px,
and the groups touch all four edges of the dock (`edges: 0, 0, 0, 0`). The `.dv-dockview` element
fills the dock host exactly.

**What `toJSON()` writes** (`serializeBranchNode`, line 2425): `size` is the node's drawn box
(`node.box.width`/`height`), so it is **net** of the gap. Edit at 1280×744: the top row's three
leaves are 253.33 + 714.33 + 304.33 = 1272 = 1280 − 2·4; the root's two children are 520 + 220 =
740 = 744 − 4. The root's own `size` and `grid.width`/`grid.height` are the full dock.

## Step 2: does `fromJSON` keep exact sizes?

`Gridview.deserialize` (line 2616) builds each `BranchNode` with the serialized sizes as the views'
gross sizes, then lays out at `grid.width × grid.height`.

| Case (gap 4, dock 1280×744 and 2259×1215) | Input | Result |
|---|---|---|
| 2, 3 and 5 siblings in a row; 3 in a column; a row in a column in a row (3 deep, 5 groups) | integer gross sizes summing exactly to the parent | drawn boxes equal the formula within **0.013 px** (float noise); nothing rescaled |
| same trees | float gross sizes summing exactly | each size is **rounded to a whole px**; boxes differ from the float formula by up to 0.4 px |
| Dockview's own `toJSON` output loaded back | net sizes (sum short by (n − 1)·gap) | rescaled proportionally to fill the parent; a non-equal sibling moves by up to ~1.8 px per round trip (e.g. 714 of 1280 in a row of 3) |

## Step 3: minimum sizes

Panel `minimumWidth`/`minimumHeight` in the `panels` entries reach Dockview
(`DefaultDockviewDeserialzier.fromJSON`, line 13440). A group's minimum is the **active panel's**
(`DockviewGroupPanel.minimumWidth`, line 12762); with no panel minimum it falls back to
`MINIMUM_DOCKVIEW_GROUP_PANEL_WIDTH/HEIGHT = 100` (line 12759). The splitview applies a minimum to the
**gross** size (`ViewItem.minimumSize`, line 1164).

| Experiment (1280×744, gap 4) | Result |
|---|---|
| Load a row Checks \| Preview \| Inspector with Checks at 102 px and Checks' `minimumWidth: 300` | **Clamped**: Checks is drawn 297.33 (gross 300). The space came from the siblings: Inspector went from 253 to 57.33 drawn (gross 60, its own minimum), Preview from 919 to 917. Not ignored, not rescaled. |
| Same row, Checks at 77 px gross, **no** minimums stamped | Clamped to the default: Checks drawn 97.33 (gross 100). |
| Same row, 60 px stamped on every panel | Loaded exactly (Checks drawn 74.33). |
| Only `minimumWidth` stamped | `minimumHeight` stays at the default 100. Both axes must be stamped. |
| Group [Checks (active, min 60), Inspector (min 300)] | Group min width 60; after activating Inspector it becomes 300. The inactive tab's minimum is not enforced. |
| Edit with Checks `minimumWidth: 240`, sash dragged with real mouse input from x 254 to x 20 | Stops at drawn 237.33 (gross 240). Honoured. |

## Step 4: `moveTo` with an index

Compact (group [Checks, Inspector]); Timeline moved in with `panel.api.moveTo({ group, position:
"center", index })`:

| index | tabs after |
|---|---|
| 0 | Timeline, Checks, Inspector |
| 1 | Checks, Timeline, Inspector |
| 2 | Checks, Inspector, Timeline |

Moving Checks to index 1 inside its own group gave [Inspector, Checks]. The index is honoured.

## Step 5: the prototype's `layout()`/`boxOf()` with Dockview's formula

The port (scratch page script) is the prototype's recursive `layout()` with `boxOf` replaced by the
Step 1 formula, edges flush (no `G/2` inset: see "For Task 5" below). Sizes are px by largest
remainder of `fraction × length` (rounded length), the same function the JSON builder uses. Every
panel was stamped with 60 × 60 so Dockview's default 100 px minimum could not interfere; random
trees whose pure boxes went below 70 px were skipped.

| Layouts | 1280×744 | 2259×1215 |
|---|---|---|
| Edit preset, rebuilt from its tree | 0.010 px | 0.010 px |
| Compact preset, rebuilt from its tree | 0.000 px | 0.000 px |
| 20 seeded random trees (2–5 groups, 1–3 tabs, depth 1–3) | worst 0.010 px | worst 0.010 px |
| same, with float sizes instead of integers | worst 0.65 px | worst 0.97 px |

**Largest difference: 0.013 px (all of Steps 2 and 5, integer sizes). Threshold: 2 px. Pass.**

## What the later tasks must do with this

- **Task 2, `toSerialized`:** write **gross** sizes: integers by largest remainder that sum exactly
  to the split's length along its axis. That length is the parent's *orthogonal* drawn length (full
  height for a row's column children; for a child of a split, its own drawn length, `s_i − share`,
  which can be fractional: round it before splitting). The root's `size` is the dock's orthogonal
  length; `grid.width`/`height` the dock's.
- **Task 2, `fromSerialized`:** sizes from `toJSON` are **net**. Add the share back before turning
  them into fractions: `gross_i = size_i + gap·(n − 1)/n`, `fraction_i = gross_i / Σ gross`.
  Without it, fractions are biased (up to ~1.8 px at 1280 px). `fromSerialized` therefore needs the
  gap as a parameter (the design's signature `fromSerialized(json)` gains `gap`).
- **Task 2, `layoutRects(tree, area, gap)`:** the Step 1 formula, with the same largest-remainder
  rounding as `toSerialized`, so the drawn slot and the loaded layout come from one computation.
  The Edit preset's boxes for Task 2's test are in the table above (Step 1, 1280×744: Checks
  0, 0, 253.33 × 519; Preview 257.33, 0, 714.33 × 519; Inspector 975.66, 0, 304.33 × 519;
  Timeline 0, 523, 1280 × 221, measured on the preset as `presets.ts` builds it today).
- **Task 4, minimums:**
  - Stamp **both** axes on every panel, or Dockview uses 100 px for the missing one.
  - Dockview enforces the **active tab's** minimum only. To get the design's "largest of its tabs",
    either stamp each panel with its group's largest minimum at every load (stale after a tab drop
    done with `stack`), or set group constraints through the adapter after each change (explicit
    group constraints win over the active panel's, line 12764). Pick one in Task 4.
  - A stamped minimum bounds the **gross** size, so the drawn box can be up to gap·(n − 1)/n
    (≤ 4 px) smaller. Task 4's test ("width ≥ 240 − 1") fails with a plain stamp: Checks stopped at
    237.33. Either stamp `min + gap` or compare drawn boxes with `min − share`. The planner (Task 3)
    must use the same rule as the stamp, or it will offer drops Dockview then clamps.
- **Task 5, the Quiet look:** Dockview leaves the outer edges flush. The 4 px gutter around the dock
  edge (design §3) has to be padding on the dock host, and `layoutRects`' `area` is the host's
  content box (inset by the gap on every side), not the host's border box.
- **Task 10:** apply a split drop with `fromJSON` of gross integer sizes only. Never reload
  Dockview's own `toJSON` output directly (it drifts by up to ~1.8 px a time); go through
  `fromSerialized` → `toSerialized`.
