# Drag and dock: design

Status: proposed (2026-12-02); the owner answered the open questions the same day (§10). It builds the owner-approved prototype, option A with the track grammar and the Quiet look (round 4: "100% love it"). The prototype source is `spikes/dock-option-a/index.html`, with node tests `test-tree.cjs`, `test-safe.cjs` and `test-shift.cjs`. The published page is https://claude.ai/artifact/PX67VEvXtT4CcLN9s6tbQs.

Scope comes from the handoff `docs/superpowers/handoffs/2026-12-02-after-v0.5.0.md`, "Next" item 4. It replaces the compass model of ADR 0004 (see that ADR's addendum) and updates `docs/superpowers/specs/2026-11-30-m2-app-shell-design.md` §8.3. The plan is `docs/superpowers/plans/2026-12-02-drag-and-dock.md`.

Citations of the form `index.html:1131` are lines of `spikes/dock-option-a/index.html`. The prototype is the visual and behavioural truth: when this doc and the prototype disagree on something the owner saw, the prototype wins, and the doc is the bug.

## 1. What changes, in one paragraph

Today a drag dims the dock, outlines a "lifted" layout and shows a compass on the hovered panel. After this build, nothing in the layout moves and no compass appears. While you drag a tab, the **seams** between panels and the dock's left, right and bottom edges show faint ticked **tracks**. Hovering a seam lights its track, with caps at the ends of what a slide can reach. A solid accent **bar** marks the panels you have selected along that seam, and the **slot** the panel will take grows out of the bar. Slide along the seam to widen the selection, panel by panel, like selecting text. Dropping on a tab strip makes the panel a tab there, and a chip slides into the real strip to show where. A dashed mark means "this is today's layout, nothing changes". The dock gets the Quiet look: 4 px gutters, text tabs with an underline, and warm neutrals.

## 2. Behaviour, decision by decision

Each row gives the decision and the prototype lines it comes from.

### 2.1 Starting and ending a drag

| Behaviour | Decision | Prototype |
|---|---|---|
| Drag source | A tab is the only source (unchanged rule). Pointer events, so mouse, trackpad and touch share one path. | `index.html:1071` |
| Threshold | 4 px for a mouse, 6 px for touch or pen. Less than that is a click. This replaces today's single 5 px. | `index.html:1080` |
| Maximised dock | A press on a tab in a maximised group never becomes a drag: there are no targets on screen. The tab menu still offers "Restore size". | new: the prototype has no maximise |
| Lone dock | With one panel open (Focus), a drag only ever shows home. Nothing can change, and that is correct. | follows from `index.html:855` |
| Cancel | Esc, window blur, pointercancel, a window resize and any layout change under the drag all cancel. The ghost flies back to its tab, and nothing changes. | `index.html:1042`, `:1091`, `:1098`; ADR 0004 lesson 4 |
| Drop | Drop applies exactly what was drawn. Groups slide to their new places, a new group fades in, and the ghost flies to the panel's new tab. | `index.html:1358`, `:84`–`86`, `:1345` |
| After a drop | The moved panel's group becomes the focused group. A move made with the keyboard (a menu item chosen with Enter, Ctrl+K Move panel) puts keyboard focus on the moved tab, with its ring. A drop or a menu item clicked with the mouse does not: no tab takes the keyboard, so Space still plays (the owner's Space rule). | `index.html:1369` |

### 2.2 What is drawn at pick-up

| Behaviour | Decision | Prototype |
|---|---|---|
| Scrim | Each panel's body is dimmed (bg at 36 %). Tab strips stay clear, because they are targets. Accents inside panels, such as the playhead and the transport dot, are muted by that scrim. No per-panel code is needed for it. | `index.html:1124`, `:146`, `:172` |
| Faint tracks | Every seam, and the left, right and bottom dock edges, gets a 1 px track at 34 % text, with a 7 px tick at each panel boundary along it. A track is drawn only over the segments where at least one drop can do something (`L.ok`). The **top** dock edge is never a target, because the tab strips sit on it. | `index.html:1131`, `:1139`, `:1252`, `:152`–`153` |
| Bands | Each drawn track has an invisible-until-hovered band around it, the full hit lane: ±9 px for a mouse, ±14 px for touch, at 4.5 % text. The band is exactly what can be hit ("what you see is exactly what you can hit"). Tab strips, and the gutter beside each strip, are cut out of every band, so sliding along the tabs never lights a sliver. | `index.html:1128`–`1159`, `:150` |
| Home | A dashed outline 2 px inside the dragged panel's own group (`--k-line-w-strong` dashed, 38 % text) is drawn, whether the panel is alone in its group or not. | `index.html:1161`–`1162`, `:160` |
| Ghost | A chip the size of the tab: the panel's title with the Quiet underline. It follows the pointer 14 px right and 18 px down for a mouse. For touch it is centred above the finger (48 px up), so the finger never hides it. It is clamped to the window. Over nothing it fades to 50 %. | `index.html:1236`–`1238`, `:228`, `:239` |
| Sashes | Hidden for the length of the drag, so a sash can't steal the pointer. | `index.html:184` |
| Toasts | Hidden with `visibility` (no layout change) for the length of the drag. | `index.html:139` |
| Source tab | Shown at 40 % in its strip. | `index.html:95` |

### 2.3 What the pointer aims at (hit order)

The order is fixed and first match wins (`index.html:1190`–`1228`):

1. **Outside the dock** (menu bar, status bar, outside the window): no target, and the ghost goes void.
2. **A tab strip.** The panel's own strip is home. Any other strip is a tab target. The insertion index is the number of tab midpoints left of the pointer.
3. **A drawn band.** Where two bands cross, the seam already being slid along wins, even through a strip's notch (the remembered line, `memo`). Otherwise the nearer line wins.
4. **The home group**, with 8 px of hysteresis before you leave it.
5. **Another panel's body**: add it as that group's last tab.
6. Anything else: no target.

There are no hidden pixel zones. Every target is either a visible strip, a visible band or a visible panel. This is ADR 0004's first rule, kept.

### 2.4 The track grammar (seam targets)

These are the rules the owner approved, the same on every seam and edge (`index.html:1241`–`1246`):

- **Track:** a thin line along the segments a slide can reach, with ticks at panel boundaries.
- **Hovered track:** its band brightens (8 %). Its **reach** is redrawn brighter (55 % line, 70 % ticks), with a 5 px square **cap** at each end. The caps show the limit before you reach it. Reach is computed from the entry segment (`reach()`, `index.html:902`). Segments that can only be crossed, never stopped on, leave a gap in the track.
- **Solid bar:** an accent bar on the track covers the selected segments. It is as thick as the gutter, at least 4 px (5 px for touch), so the slot's edge touches it (`index.html:1248`, `:1311`).
- **Selection like text selection:** the selection always runs from the segment where the pointer entered the seam (the anchor) to the segment under it now. Nothing else is remembered (`newSel`/`nextSel`, `index.html:914`). Among spans of equal width, the slot opens on the pointer's side of the seam. That side is picked on entry, kept while sliding, and switched only once the pointer is well into the other half of the band (half a band width of hysteresis, `index.html:1214`–`1218`). After that, the innermost node wins (`bestSpan`, `index.html:886`).
- **Slot:** the planned group's exact future box, filled with accent at 15 % and outlined in accent at 50 %. The edge on the seam has square corners and a 2 px line in its own token, `--k-drag-slot-edge` (accent by default), as in the prototype (`index.html:162`–`165`). It is an indicator, not decoration (the owner's call, 2026-12-02): the bar covers today's segments and the slot is the future box, and their lengths often differ, so without the edge the slot would be open on its most important side. The side-stripe guard exempts exactly its left and right lines. (Task 9 first dropped it; the review restored it.) On first appearance on a seam it **grows out of the bar**, from a sliver on the bar's line to full size (`index.html:1317`–`1323`). While sliding, the bar and the slot move with a 120 ms ease (`.live`, `index.html:169`).
- **Neighbour hairlines:** every other group whose box changes gets a 1 px solid hairline (30 % text) at each of its new edges. This shows where each neighbour will end (`index.html:1326`–`1334`).
- **Dashed means only "stays":** when the selected span would rebuild today's layout, the bar is a dashed 2 px line (85 % text) instead of solid, no slot is drawn, the home outline lights, and dropping changes nothing (`index.html:1290`–`1295`). Sliding from one keeping span to another moves the dashed bar there (a deliberate improvement: the prototype's frame key ignores the span, so its dashed bar stays put). Nothing else in the grammar is ever dashed.
- **Bump:** when the selection runs past what the tree can make, the bar nudges 2 px in that direction (a 180 ms keyframe) and stays at the widest makeable span (`index.html:1267`–`1273`).
- **Pending:** on a band where nothing can open from this entry point yet, the band is hovered but nothing else lights, and the ghost goes void (`index.html:1181`).

### 2.5 Tab targets

The panel's chip slides into the real tab strip at the insertion index, as a 140 ms grow. The tabs after it make room. The target group's body gets a faint accent wash (9 %). The source group's own strip is home, not a reorder target (`index.html:1296`–`1303`, `:98`–`103`, `:877`). Reordering inside a strip is out of scope here; it stays a later idea.

### 2.6 Which drops exist (the planner)

These are ported as-is from `<tree-core>` (`index.html:691`–`916`). Its node test cases become unit tests.

- **Candidates:** for every node of the current tree, each of its four edges, plus every run of two or more consecutive siblings (not the whole run, which is the parent), on the sides across the run. Candidates on the same line make one seam, and its ticks are the candidates' ends (`seamLines`, `index.html:804`).
- **Plan:** remove the dragged panel (a lone group gives its share to the siblings that touched it). Then wrap the candidate's groups with a new group on the candidate's side (`removePanel`, `wrapLeaves`, `planSplit`, `index.html:719`, `:750`, `:853`).
- **Slot share:** the new slot opens exactly at the seam. If the dragged panel leaves space on the far side, the slot fills exactly that space. Otherwise it takes a fixed share (30 % for a full-width row, 24 % for a full-height column, 35 % next to some panels), clamped so the slot is at least 72 px (`slotShare`, `index.html:838`).
- **Refused, so never drawn:**
  - a plan equal to today's layout (shown as "stays" instead);
  - a slot that the reflow carries off the seam by more than 2 px, or that overlaps the bar by less than 8 px;
  - a plan that leaves any panel below its minimum size (§4), unless today's layout is already that tight (`index.html:869`–`873`).

  A refused candidate draws no band segment, so there is never a bar without a slot touching it.

## 3. The Quiet look

These come from `index.html:191`–`230` (the `quiet` rules), with the colours from `index.html:197`–`199`.

- **Gutters:** 4 px between groups and around the dock edge (`--k-dock-gap`). The dock background shows through. Each group has a 2 px radius (`--k-radius-dock`) and a 1 px inset ring at 80 % line, drawn as an inset shadow so it never takes layout space.
- **Strip:** on the panel's own surface, with a 1 px line under it (an inset shadow). Tabs are plain text, 9 px padding, in faint. Hover brings them to text colour.
- **Active tab:** text colour with a 2 px underline at 30 % text. The active tab of the **focused** group gets an accent underline instead. That is the only accent in the dock at rest. Today's top-edge accent bar goes.
- **Sashes:** they live in the 4 px gutter. On hover the gutter fills with line colour (`--k-line`); while dragging a sash it fills with text at 28 %. A double-click still evens the two sides.
- **Warm neutrals:** the Quiet look's surfaces are warm. They replace the base block's neutrals: bg `#100f0e`, panel `#1a1917`, panel-2 `#23211e`, line `#2e2b27`, raised `#2a2825`, dim `#a39d94`, faint `#8a847b`. Text and accent stay. They apply to the **whole app**, not only the dock (Q1, decided 2026-12-02 by the owner), so every screen changes. Faint on panel is 4.7:1, but the prototype's faint is only 4.33:1 on panel-2, below AA; the build uses `#8e887f` (one step lighter, 4.57:1 on panel-2, 5.0:1 on panel), found when the look task recomputed every pair the kit checks.
- **No looks switch.** The app has only the Quiet look. "Current" and "Cards" were prototype comparisons.
- **Not ported:** the prototype's monospace status text (`index.html:203`). The status bar already uses badges.

### 3.1 Tab focus ring (WCAG 2.4.7, 2.4.11, 1.4.11)

- A keyboard-focused tab (`:focus-visible`) shows the standard focus ring (`--k-focus`, 2 px accent) **inset** by `--k-focus-offset`. The strip clips its overflow, so an outside ring would be cut off.
- The ring is a full rectangle. The active marker is an underline. They can both show on one tab and still read as two different things.
- A mouse click still does not focus a tab. That keeps Space, Enter and the arrow keys for playback (`dockview-adapter.ts`, kept).
- Today's rule exists but is not reliably visible: it is clipped and fights the tab's top shadow. The plan adds an integration test that tabs to a dock tab and checks that the ring is drawn inside the tab's box.

### 3.2 Tab badges (for plugins; no built-in panel has one)

> **Reversed 2026-12-02 by the owner (final call), after Task 7 built them:** no built-in tab badges. The status bar is the one always-visible place for the Live Checks and Output counts; a second copy on the tab says the same thing twice. Clicking a status-bar count opens its panel and puts the keyboard in it (`window.show.<id>` focuses the panel). The `tabBadge` field and kineticApi 0.3.0 stay, for plugin information shown nowhere else. The Live Checks and Output lines below are history.

- **A new panel-registry field, `tabBadge?: FC`.** It renders inside the tab, after the title, through the kit's `BadgeGroup` with a new `place="tab"` size (tab height, no padding of its own).
  - The badge is **not interactive**: a button inside a `role="tab"` is a nested control. It also does **not announce** (`announce={false}`), because the status bar's count already speaks (one voice per fact, `docs/guide/look.md`).
  - Its words go in the tooltip and become part of the tab's accessible name ("Live Checks, 2 errors, 1 warning").
- **Live Checks:** one fixed slot holding the most severe non-zero count: the error count with the octagon, else the warning count with the triangle, else an empty slot. The slot keeps its width, so the tab never changes width when counts change. One badge, not two (Q2, decided 2026-12-02 by the owner); both counts go in the tooltip and the accessible name.
- **Output:** one fixed slot holding the unseen-error count (`unseenErrors()` in `apps/desktop/src/ui/output/log.ts`, the same number the status bar badge shows). Opening Output clears it, as it does today.
- **Extension panels:** `kineticApi.registerPanel` gains `tabBadge` and `minSize` (API 0.3.0). An extension's badge component gets `api` like its panel does.

### 3.3 Tabs rebuilt with the kit (removing the dock-tab opt-outs)

`KTab` stops building DOM by hand. It mounts one small React root per tab that renders the title, the badge slot and the close button as a kit `IconButton` (`size="sm"`, `CloseIcon`).

The root unmounts in `dispose`, on a microtask, the way panel roots do today. The inert twins' tab is removed with the twins (§5.3).

These opt-outs go, and their "lists the opt-outs" tests shrink to match:

- `apps/desktop/test/unit/look-kit.test.ts` `INTERACTIVE_OPT_OUTS`: `layout/dockview-adapter.ts: const x = document.createElement("button");`
- `apps/desktop/test/unit/look-kit.test.ts` `KIT_CLASS_OPT_OUTS`: the `CLOSE_SVG` line (the map becomes empty)
- `apps/desktop/test/unit/look-icons.test.ts` `OPT_OUTS`: the `CLOSE_SVG` line

These stay:

- the measured-geometry lines in `apps/desktop/test/unit/look-units.test.ts`. They change to the new overlay's single `boxStyle(rect)` helper, so the overlay has one opt-out line instead of four.
- `body.k-dragging` in `KIT_CSS_OPT_OUTS`.

## 4. Per-panel minimum sizes

- **A panel-registry field, `minSize?: { width?: number; height?: number }`**, in CSS px at the current UI scale. The default is `DEFAULT_PANEL_MIN = { width: 60, height: 60 }`: a tab strip plus a little body. This is the prototype's 60 px (`index.html:873`). It is the M2 spec's `minSize?` (§8.4), now built.
- A group's minimum is the largest of its tabs' minimums on each axis.
- **The planner refuses** any drop that would leave a group below its minimum, unless today's layout already is (a small window). As in the prototype ("the smallest panel"), this compares the plan's worst shortfall with today's worst, not the same group's: when one group is already d px short, a drop may leave a different group up to d + 0.5 px short. That is intended: a small window must still offer drops. Refused drops draw no band (§2.6).
- **Dockview enforces the same numbers on sashes.** `toSerialized` stamps every panel's `minimumWidth`/`minimumHeight` from the registry into the layout it loads (`dockview-core` `GroupviewPanelState`). A saved layout's stamps are ignored and re-stamped from the registry on every load, so the registry always wins. Each tab of a group is stamped with the group's largest minimum plus its gap share, on both axes, because Dockview reads only the active tab's minimum, defaults to 100 px, and applies a minimum to the size including the gap (spike: `docs/superpowers/spikes/2026-12-02-dock-geometry-spike.md`; details in the plan's Task 4).
- **And group constraints, after every change without a load** (a deliberate difference from the plan's "stamp, not group constraints", decided in Task 4 and its review). A tab drop with `stack`, Show panel and closing a tab all change groups without a load, which leaves stale stamps (a group added by Show panel would even fall back to the 100 px default). So after every add, remove or move of a panel, and after a registry change, every group whose floor changed gets it as an explicit Dockview group constraint (`setConstraints`), which wins over its tabs' stamps. A load fires one add per panel, so after a load the new groups get the same numbers as their fresh stamps. The stamp is still what makes `fromJSON` clamp correctly at load time.
- **The tab menu and Move panel… use the same planner,** so they refuse the same drops.
- **Built-ins:** all panels keep the default for now. A panel that needs more, such as the M3 Timeline, sets its own.

## 5. Mapping onto the layout module

### 5.1 The boundary (unchanged rule)

`layout/index.ts` stays the only import point. Dockview stays behind `dockview-adapter.ts`. Swapping the docking library still means rewriting the adapter and the two converters below. The planner never sees Dockview types.

### 5.2 New pure modules (no DOM, no Dockview)

- **`layout/dock-tree.ts`:** the prototype's tree. A `DockTree` is a leaf (group id, tabs, active) or a split (`dir: "row" | "col"`, children, fractional `sizes`). It also holds:
  - `normalize`, `removePanel`, `addTab`, `wrapLeaves`, `shape`, and `layoutRects(tree, area, gap, floorOf?)` (the same floors as `toSerialized`, so a group at its floor is drawn where it lands);
  - `removePanel` of a panel that is not in the tree returns an equal copy with `lone: null` (the prototype throws); a deliberate difference, because the keyboard path can add a panel from outside the dock;
  - **`fromSerialized(json, gap)`** and **`toSerialized(tree, { width, height }, gap, panels, floorOf, activeGroup?)`** (a `DockTree` holds no active group, so the caller passes it; it is kept when that group still exists), which convert to and from Dockview's JSON. Dockview stores no per-node orientation: it alternates with depth from `grid.orientation`. `normalize` keeps a child's `dir` different from its parent's, so the alternation always holds. Sizes become whole px by largest remainder, including the gap share, so siblings sum exactly to the parent; `toJSON` sizes are net of the gap, so `fromSerialized` adds the share back (plan, Task 2). Group ids and active tabs survive the round trip. `toSerialized` normalizes its tree first, and never writes a size below a group's floor (it takes the px from the siblings, the largest first, so an old layout's narrow side panel keeps its size; whole-branch review L3) unless the dock is too small for the floors. A nested split is laid out at a fractional length; Dockview gives the sub-px rest to its last child, and `layoutRects` does too. `fromSerialized(json, 0)` reads sizes that are already gross (the preset JSON); preset JSON is never read with the real gap.
- **`layout/seams.ts`:** `seamLines`, `slotShare`, `planSplit`, `planTab`, `bestSpan`, `reach`, `newSel`/`nextSel` and `describe(tree, pid, drop, titleOf)`/`menuLabel(tree, pid, drop, titleOf)` for the result words (§6). Minimum sizes come in as a function `minOf(panelId)` (the registry's); the planner takes each group's largest, and lays plans out with `floorsFor(plan, minOf, gap)` from `dock-tree.ts`, the same floors `toSerialized` gets.

Today's `tree.ts` (`createBeside`, `spanTarget`, `isDuplicateSpan`) and `regions.ts` (the compass) are deleted with their tests. `presets.ts` keeps its JSON output, and its `removePanel` import moves to the new tree through the converters.

### 5.3 Geometry: pure, checked against the real dock

- The prototype lays out the tree itself (`boxOf`, `index.html:951`). The app does the same in `layoutRects`, with the area the dock's rectangle and the gap `--k-dock-gap` read once at drag start.
- **The hidden Dockview twins (shadow and lifted) are deleted.** Every candidate is evaluated at drag start, which is dozens of plans. Loading each into a twin would cost a `fromJSON` per candidate. Pure geometry costs microseconds.
- **ADR 0004's lesson 2 still holds** ("preview and apply must share one function"): the slot drawn is `layoutRects(plan)`, and the drop loads `toSerialized(plan)`.
- **Proof:** an integration property test drops panels at both window sizes and asserts that every group lands within 2 px of its drawn box. Today's bound is 6 px.
- **The first task is a spike** that checks how Dockview 8.11 spends `gap` (between groups only, or at the edges too), so `layoutRects` matches it. If pure geometry can't match within 2 px, the fallback is recorded in the plan: keep one shadow twin and measure only the hovered candidate (one `fromJSON` per hover change, cached).

### 5.4 What changes in `drag.ts`

It is rewritten. It stays a pure state machine with its geometry and effects passed in, tested with fake boxes as today.

- **States:** `idle → pressed → (threshold) → dragging(target) → idle`. The target is one of `none | home | tab{group, index} | seam{line, sel, side, plan | home | pending}`.
- **Gone:** the compass timer (`COMPASS_DELAY_MS`), `buildCompass`, `pickRegion`, the "lifted" geometry, and the ghost's hint text (the ghost has no words).
- **Inputs at begin:** the tree, the dock rect, the gap, each strip's rect and tab midpoints, the touch flag, and `minOf`. The machine builds lines, bands (with the strip cut-outs) and the evaluation cache once.
- **Output:** an `OverlayView` (§5.5), recomputed per move. A frame where nothing changed renders nothing new (the prototype's `key`, `index.html:1263`).
- **End:** `{ kind: "apply", panelId, drop: { k: "tab", group, index } | { k: "split", plan } }` or `{ kind: "cancel", reason }`. `layout-changed` and `resize` stay cancel reasons.

### 5.5 What changes in `Overlay.tsx`

It is rewritten to draw the new view and nothing else. It is still its own React root above the dock and below menus (`--k-z-drag`), `aria-hidden`.

| Layer (bottom to top) | Class | Source |
|---|---|---|
| body scrims | `k-drag-scrim` | §2.2 |
| bands | `k-seam-band` (`is-on`) | §2.2 |
| faint tracks | `k-seam-track` with line, ticks | §2.2 |
| reach track | `k-seam-reach` with caps | §2.4 |
| home | `k-drag-home` (`is-on`) | §2.2 |
| tab wash | `k-drag-wash` | §2.5 |
| slot | `k-drag-slot` (`data-edge`) | §2.4 |
| neighbour hairlines | `k-drag-after` | §2.4 |
| keep (dashed) | `k-drag-keep` (`data-o`) | §2.4 |
| bar | `k-drag-bar` (`is-bump`) | §2.4 |
| ghost | `k-drag-ghost` (`is-void`, `is-returning`) | §2.2 |

- The tab chip is the one piece drawn **in the real strip**. The adapter gives the overlay the strip's tab rects, and the tabs at and after the index get a class (`is-making-room`) that shifts them right with a transform. A transform never changes layout, so no content shifts.
- Each drawn element exposes its rectangle as `data-rect` for the integration tests, as the overlay does today.
- The ghost keeps `data-at`, which the test-reliability branch adds.
- **One polite announcement per drop or move:** the overlay root hosts the kit's `Announce`, fed the result sentence (§6). Screen-reader users hear what happened. Nothing is printed on screen.

### 5.6 What changes in the adapter

- **Gap and Quiet theme:** `THEME.gap` set from `--k-dock-gap`, read once at mount. The dock host gets the same gutter as padding if the spike shows Dockview leaves the edges flush.
- **`KTab`:** rebuilt with the kit (§3.3). It also gets `setMakingRoom(on)`.
- **Constraints:** none set in the adapter. They arrive stamped in the JSON (§4).
- **Kept:** `stack()` (Dockview's `moveTo`, now with the index), `rectsByPanel`, and `slideFrom` (the FLIP slide). `slideFrom` also fades in a group that is new (`k-fresh`, `--k-dur`), as `index.html:85` does.
- **Removed:** `measure`, `measureStack`, `lift` and the twins (§5.3).
- **New:** `strips(): { group, rect, tabMids }[]` for the drag's hit test.

### 5.7 What changes in `api.ts`

- `previewChoice`/`applyChoice` with compass keys become **`previewDrop(panelId, drop)` / `applyDrop(panelId, drop)`**. A `Drop` is the machine's `tab` or `split`.
  - A tab drop applies with `stack` (no rebuild).
  - A split drop applies with `load(toSerialized(plan))`.
  - Both then slide, focus the moved tab and announce.
- **`targets(panelId)`** lists every drop the planner can make for a panel, each with its plan and its words. The drag, the tab menu and Move panel… all read it. A unit test asserts that the drag's reachable plans and the menu's are the same set.
- `choicesOver`, `COMPASS_CHOICES`, `dedupeChoices`, `CREATE_LABEL`/`SPAN_LABEL` and `choiceLabel` go.
- The test hook `window.__kineticLayout` keeps `serialize`, `reset`, `isMaximized` and `onChoiceHover` (it is renamed `onDropHover`), and gains `targets` and `previewDrop` for the tests.

## 6. Keyboard and accessibility

**The prototype has no keyboard way to move panels.** Esc cancels a drag (`index.html:1098`), and that is all. The app already has a keyboard path: the tab menu (right-click, the context-menu key or Shift+F10 on a focused tab) and the **Move panel…** command (Ctrl+K). Both open a two-step chooser.

**Decision: keep that path and give it the new grammar's outcomes**, built from the same planner. There is no separate keyboard "dock mode": that would be a second mode to learn and to test, for the same set of results (interaction-design: minimise modes).

1. **Step one (unchanged shape):**
   - "Tab with <panel>…" for each group that is not the panel's own (it is a group target: step two picks the slot);
   - "Next to <panel>…" for every other open panel, enabled only when step two would have something.
2. **Step two:** every planned drop whose wrapped groups include that panel's group, ordered from narrowest to widest, labelled with the result sentence's verb phrase:
   - "Above Preview", "Under Preview", "Left of Preview", "Right of Preview"
   - "Under Preview and Inspector"
   - "Full width at the bottom", "Full-height column on the right"

   The words are the prototype's readout sentences (`index.html:1373`–`1387`), shortened to menu items in sentence case (ux-writing: front-load the place, name the panels the user sees). Duplicates by plan shape are dropped. For a tab, step two lists the slots: "First tab", "After <tab>"…

   As built (Task 11): the list is exactly the drag's reach, so the dock's top edge gives nothing ("Above Preview" exists only for a panel below the top row), a panel's own place is never listed (the drag's dashed keep), and a span that makes the same layout as a narrower drop is listed once, as the narrower one (in Edit, "Full width at the bottom" is "Under Timeline"). A preview is a still view: the slot and the bar are drawn whole and jump from item to item, so stepping through a menu with the arrows doesn't animate. Step one has one entry per group for both kinds, named by the group's tabs ("Tab with Problems and Inspector…", "Next to Problems and Inspector…"), so step two never names a panel the user didn't pick and no list is repeated under a second name (Task 11 review M3). While a group is maximised, no move is offered (the drag refuses then too). Move panel… acts on the panel whose tab has the keyboard focus, else the active one.
3. **Preview on focus:** focusing or hovering an item draws that drop in the overlay: the slot, the neighbour hairlines and the bar, without the bands or tracks. This is today's hover hook, kept.
4. **Choosing applies it.** It slides like a drop, focus goes to the moved tab, and the sentence is announced ("Timeline now sits under Preview and Inspector").

**WCAG 2.5.7 (dragging movements):** every drag result has this single-pointer and keyboard alternative. A unit property test proves the two sets are equal, not just similar.

**Other checks:**

- **Focus:** the tab ring (§3.1). The chooser is the kit `Menu`: mouse-open selects nothing, keyboard-open selects the first item (kept).
- **Names:**
  - Tabs keep Dockview's `role="tab"`, `aria-selected` and roving tabindex. The badge's words join the tab's name.
  - The close button's label is "Close <panel>".
  - The overlay is `aria-hidden`. Its meaning reaches assistive tech through the announcement and the menu.
- **Target size (2.5.8):** a band is 18 px across for a mouse, below 24 px. It runs the full length of the seam, and the menu path exists, so 2.5.8's alternative exception applies. Touch bands are 28 px.
- **Contrast:** the tracks are guidance, not the only signal: the band lights, and the bar and slot are accent. The marks that must be seen meet 3:1 (1.4.11) on bg, panel, panel-2, the dimmed panels and a lit band: the reach (55 % text, about 5:1), the bar, the keep, the home outline (about 3.1:1, at rest and lit) and the slot's 2 px seam edge (above 5:1). `apps/desktop/test/unit/layout-overlay.test.ts` computes these from the tokens and fails below 3:1. The faint track (34 % text, about 2.8:1), the neighbours' hairlines (about 2.4:1) and the slot's 50 % outline and 15 % fill are below 3:1 on purpose: they are decoration, and the slot is located by the bar and its accent edge.

## 7. Reduced motion

Every duration is a `--k-dur*` token, so `0ms` under `prefers-reduced-motion` (look guard, `apps/desktop/test/unit/look-motion.test.ts`). With reduced motion on:

- **The slot does not grow.** It appears at full size, already touching the bar. Bar and slot jump while sliding.
- **There is no bump.** The bar stays at the widest makeable span; the reach caps already show the limit.
- **The chip does not grow.** It appears in place, and the tabs after it jump right.
- **Groups do not slide** after a drop (`slideFrom` already returns early), and a new group does not fade in.
- **The ghost does not fly back.** It disappears (`snapBack` already does this).
- **The band brightens without a fade.**

The prototype does the same with a 1 ms override (`index.html:318`–`320`). The app gets it from the tokens, plus `reducedMotion()` in TS. The bump's keyframe uses `--k-dur-snap` (180 ms), so it is zeroed too, and its class is not added when `reducedMotion()` is true.

## 8. Safe zones as a user library

The owner's decision (settings addendum, `docs/superpowers/specs/2026-12-01-settings-design.md`): safe zones are a **library**, like brushes in Photoshop. They are not a project setting and not part of the component registry, because they are never rendered into the output. A project never stores definitions.

### 8.1 Where it lives

- **Code:**
  - In `apps/desktop/src/shared/safe-zones/` (zod-only data and logic, not UI):
    - `schema.ts`: zod, the zone-set format below.
    - `builtins.ts`: the prototype's `<safe-data>`, ported "as-is", per its own comment (`index.html:443`).
    - `core.ts`: `fitScale`, `axisSpan`, `videoAreaRect`, `mapRegions`, `worstCase`, plus `clearShape` and `tiers` from `index.html:1475`–`1503`, made pure. It also has `readZoneSetFile`, which validates a user's file.
  - In `apps/desktop/src/ui/safe-zones/`: `library.ts`, the zone registry, holding the built-ins plus the user's sets.
  - These three files moved from `src/ui/` to `src/shared/` during Task 12 (2026-12-02). They are not UI code. The UI look guards scan every script under `src/ui`, and the colour guard read the measurement notes' prose ("black bars", "Red LIVE count bubble") as colour literals.
- **Why the desktop app and not `packages/project`:** nothing outside the desktop app reads zones yet. When the MCP server or an edit-lint check needs them (M7), `core.ts`, `schema.ts` and `builtins.ts` move down to `packages/project` unchanged. They import only zod.
- **User sets:** one JSON file per set in the library folder, default `<userData>/library/safe-zones/`.
  - The main process lists and reads them (read-only in this build) through one narrow bridge call.
  - Names are confined to that folder: no `..`, no symlinks out, a size cap per file.
  - Each file is validated with the schema. A bad file is skipped and named once in Output: "Couldn't read safe zones from tiktok-tv.json: <reason>".
- **"Show optional areas" is a toggle in the chooser, not a setting** (Q4, decided 2026-12-02 by the owner). Its value (default on) is remembered per user with the layout: a `safeZonesShowOptional` field next to `layout` in `settings.json` (`apps/desktop/src/shared/settings-schema.ts`). It becomes the real setting `kinetic.preview.safeZones.showOptional` when the settings registry (#22) lands, carrying the remembered value over. This build therefore does **not** depend on #22.
- **The library location** is fixed at the default folder in this build. It becomes a user-scope path setting once the registry (#22) has a folder control.
- **View state (project-local, as the settings plan says):** `view.safeZones: { set, viewer, crop }`: which set is shown, the viewer (only for a user set with several) and crop marks. There is no phone (owner, 2026-12-02: every set draws the worst case over all its phones). It replaces today's `view.safeArea`. A saved choice that no longer exists, or doesn't fit the video, falls back to none.
- **The library folder's one write:** "Show Safe Zones Folder" makes the folder (empty) if it is missing, then opens it (owner, 2026-12-02).

### 8.2 The format (a zone set)

A zone set is the prototype's platform object (`index.html:457`–`467`):

```ts
{
  id: string;                    // "reels", "tiktok-ios", or a user set's file-derived id "user.tv-16x9"
  name: string;                  // the app: "Reels"
  app?: string;                  // groups viewers of one app ("tiktok")
  viewer?: string;               // "iPhone", "From a message"; absent = "Main feed"
  fit: "height" | "width" | "cover" | "contain";
  videoArea?: { top?: number; right?: number; bottom?: number; left?: number };  // pt from the safe line
  screens: string[];             // device ids (built-in devices, or the set's own `devices`)
  devices?: Device[];            // optional: a user set may bring its own screens
  basis: "measured" | "published" | "estimate";
  summary: string;               // tooltip only
  sources?: { src: string; note: string; url?: string }[];
  regions: {
    id: string; label: string;
    h: null | { edge: "left" | "right"; near: number; far: number };
    v: null | { edge: "top" | "bottom"; near: number; far: number };
    sometimes?: boolean;         // hatched, "optional"
    ghost?: "header" | "buttons" | "caption" | "nav" | "shop" | null;
    src: "measured" | "published" | "estimate"; note?: string;
  }[];
}
```

`Device` is `{ id, name, w, h, insets: { top, right, bottom, left }, src, note?, url? }`.

- Units are phone screen points, not video pixels. A user set for 16:9 video on a TV has exactly this shape (`index.html:458`).
- The schema version is a top-level `kineticSafeZones: 1` in each user file, so a later format can migrate.
- A writer (the in-app editor or an export, #8) saves the lowest `kineticSafeZones` version that holds the file, so older builds keep reading every file they can.
- A set's own device may reuse a built-in phone's id; inside that set its own device wins. A file keeps working when Kinetic later ships a phone with that id.

### 8.3 What is drawn (Preview overlay)

The overlay is drawn in video pixels over the picture, as today's `SafeArea.tsx` is. Its icon-guard opt-out moves with the file.

- **Neutral:** regions that always show are a text-colour veil at 15 %. Regions that only show sometimes are **hatched** (a 45° pattern at 30 %), and only when "Show optional areas" is on. Corners inside the frame are rounded; edges on the frame are not (`index.html:1504`–`1517`). No warning colours anywhere.
- **No phone frame:** the overlay sits on the video itself. There is no device outline, no rounded screen corners and no notch.
- **Faint UI sketches** of what covers each region (header pills, button column circles, caption lines, nav icons, shop card) at 22 %, inside the visible part of the video (`index.html:1518`–`1549`). They are what makes the shapes readable without words.
- **Two outlines, no words on the drawing:**
  - **Safe** is solid (42 %): clear of what always shows, at this view's side crop.
  - **Safest** is a faint inner outline (20 %): also clear of the hatched areas and of the widest crop of any phone. It is drawn only when it differs from Safe (`index.html:1550`–`1555`).
- **Crop marks:** dashed lines with ticks where a taller phone crops the sides, when "Crop marks" is on (`index.html:1556`–`1563`).
- **Guidance only, never enforced.** Nothing checks content against zones: no Live Check, no export warning, no snapping. The prototype's caption tint (`index.html:1620`) was a demo of reading the zones and is not ported.
- **Words** live in the chooser's tooltips and the accessible description, never on the picture. "Safe" and "Safest" are the outline names in the tooltip and the help text.

### 8.4 Choosing (Preview)

Owner decisions of 2026-12-02 (the approved look page, `.superpowers/sdd/drag-dock/safe-zones-look.html`), replacing this section's first version:
- **One entry per app, no phones.** No phone names and no Phone group anywhere. Every entry draws the worst case over all its phones (and, for a built-in app, over all its viewers: `worstOverViewers` in `core.ts`).
  - TikTok is the worst case of its Android and iPhone viewers.
  - Reels is the main feed only, without the raised button column (`buttons-up`; the taller caption `caption-up` stays). The "From a message" viewer stays in the data, unused.
  - A Viewer group appears only for a user set that defines viewers (the user's files sharing an `app`).
- **The menu, one fixed width** (`--k-menu-chooser-w`, 264 px), checks in their own column: None, TikTok, Shorts, Reels; then the user's sets with a folder badge; then the Viewer group; then "Crop Marks" and "Show Optional Areas" (the chooser owns the second one; it is remembered with the layout, §8.1); then, after a line, "Show Safe Zones Folder". Choosing any item closes the menu, the toggles too. The menu reads the library again each time it opens.
- **With None chosen** the toggles stay in the menu, greyed out, with the tooltip "Choose a set first."
- **The button:** the icon and the set's name at a fixed width (`--k-iconbtn-caption-w`, 120 px); a long name ends in "…", and the full name is in the tooltip and the accessible name ("Safe Zones: {set}"). The toolbar and the picture never move whatever is chosen.
- **Sets that don't fit** the video's shape are greyed out, not hidden (`aria-disabled`), with the reason as the tooltip and accessible description: "Use with 9:16 video." or "Use with landscape video.". This applies to user sets too: screens all taller than wide fit vertical video, all wider than tall fit landscape video.
- Each item is a command, so all of it is reachable from Ctrl+K and the keyboard.
- **Suggestions only:** no warnings, no Live Check, nothing enforced.
- **Not in this build:**
  - the prototype's numbers table (`index.html:1569`), which is text explaining a picture;
  - "Adjust values" with Export (`index.html:422`–`434`), the owner's measuring tool. In-app editing of sets waits for #8 (Q3, decided 2026-12-02 by the owner). This build ships the built-in sets plus the library files.

## 9. Risks

| Risk | Why it matters | Mitigation |
|---|---|---|
| Pure geometry drifts from Dockview's real layout (gap, rounding, sash width, minimum constraints) | The slot would lie: a drop lands off its drawing | Spike first (Task 1). Property test at two sizes, 2 px bound. Fallback: one shadow twin measuring only the hovered plan. |
| Round-trip converters lose ids, active tabs or sizes | Saved layouts and presets break; focus jumps | Property tests on random trees (both directions), plus every preset and the M2 saved-layout fixtures. |
| The chip in the real strip touches Dockview's DOM | A Dockview update could break it | Only our own `KTab` elements get a class. The overlay draws the chip itself. No node is inserted into Dockview's tab container. |
| A React root per tab | Many roots; leaks on dispose | One root per tab, unmounted in `dispose`. A unit test counts live roots after open/close cycles. |
| Warm-neutral retheme | Every screen and every kit snapshot changes; contrast pairs move | It is one base-block change. The kit contrast tests rerun. Snapshots are rebaselined with a published before/after report (owner reviews before merge). Q1 decided: the whole app. |
| Drag tests rewritten wholesale | Lost coverage of old races (compass waits, the slide) | Keep every non-compass check from today's `app-drag.test.ts` (text selection, clip-like drag, file drag, focus after drop, lands where shown). Use the test-reliability helpers (`settle`, `waitFor`, `expectChange`, the no-sleep guard). |
| Many candidates on large layouts | Slow drag start on 4K with many panels | The evaluation cache (as the prototype). A unit benchmark: 12 groups, all candidates evaluated in under 16 ms. |
| Safe-zone library reads user files | A path or size attack through the library folder | Main-side confinement, a size cap and schema validation. The final whole-branch review includes a security pass on the bridge call. |
| Settings registry #22 not merged yet | Safe zones need a home for `showOptional` | Resolved by Q4: the toggle lives in the chooser and is remembered with the layout until #22 lands. No task waits for #22. |

## 10. Questions for the owner (all decided)

Approved things are not re-asked: the track grammar, the Quiet look, 60 px minimums, the safe-zone drawing and "guidance only".

1. **Q1. Warm neutrals for the whole app?** **Decided 2026-12-02 (owner): the whole app.** The Quiet dock was shown in warm neutrals. Putting them in the base block changes every screen (start screen, dialogs, menus). Keeping them only in the dock would leave two greys side by side. *Recommended: the whole app.*
2. **Q2. Live Checks tab badge: one slot or two?** **Decided 2026-12-02 (owner): one badge, showing the most severe count; both counts in the tooltip and the accessible name.** **Reversed later on 2026-12-02 (owner's final call): no built-in tab badges at all; the status bar is the one always-visible place for these counts, and clicking a count opens and focuses its panel (§3.2).** One slot shows the most severe count (errors, else warnings). Two slots match the status bar but make the tab wider at all times, because the space is reserved. *Recommended: one slot.* The tooltip and name still say both counts.
3. **Q3. Editing safe zones in the app: now or with #8?** **Decided 2026-12-02 (owner): with #8. This build ships the built-in sets plus library files.** This build ships the built-in sets plus any set files in the library folder (an agent can write one). The prototype's "Adjust values" and Export were your measuring tool. *Recommended: with #8*, as a proper editor that saves a user copy of a built-in set.
4. **Q4. Where does "Show optional areas" live?** (raised by the owner, not in the first draft) **Decided 2026-12-02 (owner): a toggle in the safe-zone chooser, remembered with the layout, not a setting.** It becomes a real setting when the settings registry (#22) lands. This removes the build's dependency on #22 (§8.1, §9).
