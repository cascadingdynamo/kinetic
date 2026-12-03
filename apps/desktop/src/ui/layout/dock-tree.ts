/* The dock as a pure tree, and its converters to and from Dockview's JSON. No DOM, no Dockview
   runtime: only types are imported (a unit test holds this file to that).

   The tree logic is ported from the dock prototype (spikes/dock-option-a/index.html, <tree-core>,
   lines 692–774), behaviour unchanged. The geometry follows how Dockview 8.11 spends its gap,
   measured in docs/superpowers/spikes/2026-12-02-dock-geometry-spike.md:
   - the gap is only between groups; the dock's edges are flush;
   - in a split of n children, each child's drawn length is its gross size − gap·(n − 1)/n, and
     child i starts at the sum of the gross sizes before it + i·gap/n;
   - Dockview loads integer gross sizes that sum to the split's length exactly, but rounds floats
     and rescales sizes that don't sum, and its `toJSON` writes NET sizes (the drawn lengths).
   So every load goes through these converters: `toSerialized(fromSerialized(j, gap), …)`. Never
   hand Dockview's own `toJSON` output back to `fromJSON` (it drifts up to ~1.8 px a round trip). */
import type { DockviewApi } from "dockview-core";

/** Dockview's serialized layout (`toJSON()` / `fromJSON()`). */
export type SerializedLayout = ReturnType<DockviewApi["toJSON"]>;

export type DockLeaf = { t: "leaf"; id: string; tabs: string[]; active: string };
/** `sizes` are fractions of the split's length that sum to 1. */
export type DockSplit = { t: "split"; dir: "row" | "col"; kids: DockTree[]; sizes: number[] };
export type DockTree = DockLeaf | DockSplit;
export type DockSide = "top" | "right" | "bottom" | "left";
export type Rect = { x: number; y: number; w: number; h: number };
export type Floor = { width: number; height: number };

const isH = (s: DockSide): boolean => s === "top" || s === "bottom";
const mkSplit = (dir: "row" | "col", kids: DockTree[], sizes?: number[]): DockSplit => ({
  t: "split",
  dir,
  kids,
  sizes: sizes ?? kids.map(() => 1 / kids.length),
});
/** A deep copy. By hand, not `structuredClone`: the planner clones a tree per drop candidate, and
    this is about ten times faster on a dock-sized tree. Only `tabs`, `kids` and `sizes` are
    copied; any other object or array field would be SHARED with the original, so copy a new
    such field here when one is added to `DockLeaf` or `DockSplit`. */
const clone = <T extends DockTree>(n: T): T =>
  (n.t === "leaf"
    ? { ...n, tabs: [...n.tabs] }
    : { ...n, kids: n.kids.map(clone), sizes: [...n.sizes] }) as T;

export const leavesOf = (n: DockTree): DockLeaf[] =>
  n.t === "leaf" ? [n] : n.kids.flatMap(leavesOf);
const idsKey = (n: DockTree): string =>
  leavesOf(n)
    .map((l) => l.id)
    .sort()
    .join();
export const groupOf = (tree: DockTree, pid: string): DockLeaf | undefined =>
  leavesOf(tree).find((l) => l.tabs.includes(pid));
/** Structure only (dirs, order, tabs); sizes and ids ignored. Used for no-op detection. */
export const shape = (n: DockTree): string =>
  n.t === "leaf" ? `[${n.tabs.join(",")}]` : `${n.dir}(${n.kids.map(shape).join("|")})`;

/** Splice same-direction children into their parent and replace one-child splits by the child.
    Every split stores its own direction, so collapsing never flips an orientation. */
export function normalize(n: DockTree): DockTree {
  if (n.t === "leaf") return n;
  const kids: DockTree[] = [];
  const sizes: number[] = [];
  n.kids.forEach((k0, i) => {
    const k = normalize(k0);
    const f = n.sizes[i] ?? 0;
    if (k.t === "split" && k.dir === n.dir)
      k.kids.forEach((kk, j) => {
        kids.push(kk);
        sizes.push(f * (k.sizes[j] ?? 0));
      });
    else {
      kids.push(k);
      sizes.push(f);
    }
  });
  if (kids.length === 1) return kids[0] as DockTree;
  const sum = sizes.reduce((a, b) => a + b, 0);
  return mkSplit(
    n.dir,
    kids,
    sizes.map((s) => s / sum),
  );
}

/** Take a panel out. A lone group disappears and its share goes to the sibling(s) that touched it.
    A panel that is not in the tree leaves it as it is. */
export function removePanel(
  tree: DockTree,
  pid: string,
): { tree: DockTree | null; lone: string | null } {
  const t = clone(tree);
  const g = groupOf(t, pid);
  if (!g) return { tree: t, lone: null };
  if (g.tabs.length > 1) {
    const i = g.tabs.indexOf(pid);
    g.tabs.splice(i, 1);
    if (g.active === pid) g.active = g.tabs[Math.max(0, i - 1)] as string;
    return { tree: t, lone: null };
  }
  if (t === g) return { tree: null, lone: g.id };
  const rec = (n: DockTree): boolean => {
    if (n.t !== "split") return false;
    const i = n.kids.indexOf(g);
    if (i < 0) return n.kids.some(rec);
    const nb = [i - 1, i + 1].filter((j) => j >= 0 && j < n.kids.length);
    for (const j of nb) n.sizes[j] = (n.sizes[j] ?? 0) + (n.sizes[i] ?? 0) / nb.length;
    n.kids.splice(i, 1);
    n.sizes.splice(i, 1);
    return true;
  };
  rec(t);
  return { tree: normalize(t), lone: g.id };
}

/** Add panel `pid` to group `gid` as a tab at `index` (clamped) and make it active.
    Null when the group is unknown. */
export function addTab(tree: DockTree, gid: string, pid: string, index: number): DockTree | null {
  const t = clone(tree);
  const g = leavesOf(t).find((l) => l.id === gid);
  if (!g) return null;
  g.tabs.splice(Math.max(0, Math.min(index, g.tabs.length)), 0, pid);
  g.active = pid;
  return t;
}

/** `plan`, a move of `pid` planned on an earlier tree (a menu's, a drag's), with the shown tabs
    of `live`, the dock now: which tab is shown is not part of the arrangement a plan is checked
    against, so it may have changed since (#91). Every group in both shows the tab `live` shows,
    or, when that is `pid` (which leaves), the tab a move from `live` would show (`removePanel`'s
    rule); the moved tab's own group, and anything else not in `live`, keeps the plan's. */
export function keepShown(plan: DockTree, live: DockTree, pid: string): DockTree {
  const left = removePanel(live, pid).tree;
  const now = new Map(left ? leavesOf(left).map((l) => [l.id, l.active]) : []);
  const t = clone(plan);
  for (const l of leavesOf(t)) {
    const a = now.get(l.id);
    if (a !== undefined && l.tabs.includes(a) && !l.tabs.includes(pid)) l.active = a;
  }
  return t;
}

/** Put `nl` on `side` of the node (or run of consecutive siblings) holding exactly the groups in W.
    The new slot takes `share` of the wrapped node only; nothing else changes size. */
export function wrapLeaves(
  tree: DockTree,
  W: readonly string[],
  side: DockSide,
  nl: DockLeaf,
  share: number,
): DockTree | null {
  const t = clone(tree);
  const want = [...W].sort().join();
  const dir = isH(side) ? "col" : "row";
  const first = side === "top" || side === "left";
  const make = (node: DockTree, s: number): DockSplit =>
    mkSplit(dir, first ? [nl, node] : [node, nl], first ? [s, 1 - s] : [1 - s, s]);
  if (idsKey(t) === want) return normalize(make(t, share)); // a whole dock edge
  let done = false;
  const rec = (n: DockTree): void => {
    if (done || n.t !== "split") return;
    const i = n.kids.findIndex((k) => idsKey(k) === want);
    if (i >= 0) {
      n.kids[i] = make(n.kids[i] as DockTree, share);
      done = true;
      return;
    }
    for (let a = 0; a < n.kids.length && !done; a++) {
      for (let b = a + 1; b < n.kids.length; b++) {
        if (a === 0 && b === n.kids.length - 1) continue;
        const run = n.kids.slice(a, b + 1);
        if (run.map(idsKey).join().split(",").sort().join() !== want) continue;
        const sub = n.sizes.slice(a, b + 1);
        const tot = sub.reduce((x, y) => x + y, 0);
        const wrapped = mkSplit(
          n.dir,
          run,
          sub.map((x) => x / tot),
        );
        n.kids.splice(a, b - a + 1, make(wrapped, share));
        n.sizes.splice(a, b - a + 1, tot);
        done = true;
        break;
      }
    }
    n.kids.forEach(rec);
  };
  rec(t);
  return done ? normalize(t) : null;
}

/** Whole px for `fractions` of `total` (an integer), by largest remainder: they sum to `total`
    exactly. Values within 1e-6 of a whole px count as that px, so float noise never moves one. */
function wholePx(fractions: readonly number[], total: number): number[] {
  const sum = fractions.reduce((a, b) => a + b, 0);
  const exact = fractions.map((f) => (sum > 0 ? (f / sum) * total : total / fractions.length));
  const snapped = exact.map((x) => (Math.abs(x - Math.round(x)) < 1e-6 ? Math.round(x) : x));
  const px = snapped.map(Math.floor);
  let left = total - px.reduce((a, b) => a + b, 0);
  const order = snapped
    .map((x, i) => ({ i, r: x - Math.floor(x) }))
    .sort((a, b) => b.r - a.r || a.i - b.i);
  for (let k = 0; left > 0 && order.length > 0; k = (k + 1) % order.length, left--)
    px[(order[k] as { i: number }).i] = (px[(order[k] as { i: number }).i] as number) + 1;
  return px;
}

const shareOf = (gap: number, n: number): number => (gap * (n - 1)) / n;
const NO_FLOOR = (): Floor => ({ width: 0, height: 0 });

/** The whole px a node's drawn length needs along an axis ("w" or "h"): a group's floor, rounded
    up; a split's children's summed along its own axis and the largest across it (Dockview's
    `BranchNode` minimum works the same way). */
function floorAlong(
  n: DockTree,
  axis: "w" | "h",
  gap: number,
  floorOf: (g: string) => Floor,
): number {
  if (n.t === "leaf") return Math.ceil(axis === "w" ? floorOf(n.id).width : floorOf(n.id).height);
  const along = (n.dir === "row") === (axis === "w");
  if (!along) return Math.max(...n.kids.map((k) => floorAlong(k, axis, gap, floorOf)));
  const share = Math.ceil(shareOf(gap, n.kids.length));
  return n.kids.reduce((sum, k) => sum + grossFloor(k, axis, share, gap, floorOf), 0);
}

/** The gross whole px a child of a split needs along that split's axis, where its gap share is
    `share` (rounded up). A group's floor bounds its gross size (Dockview applies a minimum to the
    size including the gap; spike, Step 3). A split child runs across the axis (the tree is
    normalized), so its need is the largest of its children's:
    - a group child's floor already holds this split's share (its nearest split along the
      axis is this one; `floorsFor`), so it is taken as it is, as Dockview's `BranchNode`
      minimum takes the largest of its children's with no share added;
    - a split child's children share k's DRAWN length, gross − share, so that share is added.
    Never below the share itself, so nothing is drawn below zero. */
function grossFloor(
  k: DockTree,
  axis: "w" | "h",
  share: number,
  gap: number,
  floorOf: (g: string) => Floor,
): number {
  if (k.t === "leaf") return Math.max(share, floorAlong(k, axis, gap, floorOf));
  const own = Math.max(
    ...k.kids.map((c) => floorAlong(c, axis, gap, floorOf) + (c.t === "split" ? share : 0)),
  );
  return Math.max(share, own);
}

/** How a split spends `length` along its axis. The one computation behind both `layoutRects` and
    `toSerialized`, so the drawn slot and the loaded layout agree.
    - `gross`: whole px summing exactly to `length` rounded (Dockview loads whole px), by largest
      remainder. A child below its floor is raised to it and the px come from its siblings that
      have room, the largest one first (an old layout's narrow side panel keeps its size). Only
      when the floors alone don't fit is the length shared out by the floors instead.
    - `drawn`: gross − gap·(n − 1)/n. The last child also gets `length − round(length)`: a nested
      split is laid out at a fractional length and Dockview's `distributeEmptySpace` gives that
      sub-px rest to the last view.
    Throws on a negative or non-finite share: the tree is invalid. */
function splitPx(
  n: DockSplit,
  length: number,
  gap: number,
  floorOf: (g: string) => Floor,
): { gross: number[]; drawn: number[] } {
  if (n.sizes.length !== n.kids.length || n.sizes.some((f) => !Number.isFinite(f) || f < 0))
    throw new Error(`dock tree: invalid split sizes ${JSON.stringify(n.sizes)}`);
  const total = Math.round(length);
  const share = shareOf(gap, n.kids.length);
  const axis = n.dir === "row" ? "w" : "h";
  const mins = n.kids.map((k) => grossFloor(k, axis, Math.ceil(share), gap, floorOf));
  let gross: number[];
  if (mins.reduce((x, y) => x + y, 0) >= total) gross = wholePx(mins, total);
  else {
    gross = wholePx(n.sizes, total);
    gross.forEach((_, i) => {
      let need = (mins[i] as number) - (gross[i] as number);
      if (need <= 0) return;
      gross[i] = mins[i] as number;
      // the largest sibling gives first, so a narrow side panel the user set keeps its size; on a
      // tie, the later one
      const givers = gross
        .map((g, j) => ({ j, g }))
        .filter((x) => x.j !== i)
        .sort((x, y) => y.g - x.g || y.j - x.j);
      for (const { j } of givers) {
        if (need <= 0) break;
        const give = Math.min(need, (gross[j] as number) - (mins[j] as number));
        if (give <= 0) continue;
        gross[j] = (gross[j] as number) - give;
        need -= give;
      }
    });
  }
  const drawn = gross.map((g) => g - share);
  drawn[drawn.length - 1] = (drawn[drawn.length - 1] as number) + (length - total);
  return { gross, drawn };
}

/** A panel's minimum drawn size, per axis (the panel registry's `minOf`, Task 4). */
export type MinOf = (panelId: string) => Floor;

/** A group's minimum drawn size: the largest of its tabs' minimums, per axis. */
export function groupMin(l: DockLeaf, minOf: MinOf): Floor {
  let width = 0;
  let height = 0;
  for (const pid of l.tabs) {
    const m = minOf(pid);
    width = Math.max(width, m.width);
    height = Math.max(height, m.height);
  }
  return { width, height };
}

/** Every group's floor in `tree`, keyed by group id: its minimum (`groupMin`) plus, per axis,
    the gap share gap·(n − 1)/n of the nearest split along that axis (n = its children), or 0
    when there is none. A floor bounds the GROSS size (Dockview applies a minimum to the size
    including the gap; spike, Step 3), so a group at its floor is drawn at its minimum. This is
    the stamp Task 4 writes and the floor `layoutRects` and `toSerialized` keep. */
function floorMap(tree: DockTree, minOf: MinOf, gap: number): Map<string, Floor> {
  const out = new Map<string, Floor>();
  const rec = (n: DockTree, w: number, h: number): void => {
    if (n.t === "leaf") {
      const m = groupMin(n, minOf);
      out.set(n.id, { width: m.width + w, height: m.height + h });
      return;
    }
    const share = shareOf(gap, n.kids.length);
    for (const k of n.kids) rec(k, n.dir === "row" ? share : w, n.dir === "col" ? share : h);
  };
  rec(normalize(tree), 0, 0);
  return out;
}

/** The floor of group `groupId` in `tree` (see `floorsFor`); zero for a group not in the tree. */
export function floorOf(tree: DockTree, groupId: string, minOf: MinOf, gap: number): Floor {
  return floorMap(tree, minOf, gap).get(groupId) ?? { width: 0, height: 0 };
}

/** `floorOf` for every group of `tree`, as the one closure to hand both `layoutRects` and
    `toSerialized` for that tree, so the drawn slot and the loaded layout keep the same floors. */
export function floorsFor(tree: DockTree, minOf: MinOf, gap: number): (groupId: string) => Floor {
  const m = floorMap(tree, minOf, gap);
  return (g) => m.get(g) ?? { width: 0, height: 0 };
}

/** Every group's drawn box in `area` (the dock's content box), keyed by group id. The root is
    laid out at whole px, as Dockview's grid is. `floorOf` must be the one `toSerialized` gets
    (Task 4's floors), or the boxes can differ where a group sits at its floor. */
export function layoutRects(
  tree: DockTree,
  area: Rect,
  gap: number,
  floorOf: (groupId: string) => Floor = NO_FLOOR,
): Map<string, Rect> {
  const out = new Map<string, Rect>();
  const rec = (n: DockTree, r: Rect): void => {
    if (n.t === "leaf") {
      out.set(n.id, r);
      return;
    }
    const row = n.dir === "row";
    const { gross, drawn } = splitPx(n, row ? r.w : r.h, gap, floorOf);
    let p = 0;
    gross.forEach((s, i) => {
      const off = p + (i * gap) / gross.length;
      const len = drawn[i] as number;
      rec(
        n.kids[i] as DockTree,
        row ? { x: r.x + off, y: r.y, w: len, h: r.h } : { x: r.x, y: r.y + off, w: r.w, h: len },
      );
      p += s;
    });
  };
  rec(normalize(tree), { x: area.x, y: area.y, w: Math.round(area.w), h: Math.round(area.h) });
  return out;
}

type JLeafData = { views: string[]; activeView?: string; id: string };
type JLeaf = { type: "leaf"; data: JLeafData; size?: number };
type JBranch = { type: "branch"; data: JNode[]; size?: number };
type JNode = JLeaf | JBranch;

/** A tree from Dockview's JSON. `gap` says how to read its sizes:
    - the dock's real gap: the sizes are NET, as Dockview's `toJSON` writes them, so each child's
      share (gap·(n − 1)/n) is added back before the sizes become fractions;
    - 0: the sizes are already GROSS and are used as they are (JSON `toSerialized` wrote, as the
      tests read it). Never read Dockview's own output with 0, nor gross JSON with the real gap:
      either biases every size by 1–3 px, with no error.
    Throws on an empty layout. */
export function fromSerialized(j: SerializedLayout, gap: number): DockTree {
  const conv = (n: JNode, dir: "row" | "col"): DockTree | null => {
    if (n.type === "leaf") {
      const views = [...n.data.views];
      if (views.length === 0) return null;
      const active = n.data.activeView;
      return {
        t: "leaf",
        id: n.data.id,
        tabs: views,
        active: active !== undefined && views.includes(active) ? active : (views[0] as string),
      };
    }
    const next = dir === "row" ? "col" : "row";
    const pairs = n.data
      .map((c) => ({ k: conv(c, next), size: c.size ?? 0 }))
      .filter((x): x is { k: DockTree; size: number } => x.k !== null);
    if (pairs.length === 0) return null;
    const share = shareOf(gap, pairs.length);
    const gross = pairs.map((x) => Math.max(0, x.size + share));
    const sum = gross.reduce((a, b) => a + b, 0);
    const sizes = sum > 0 ? gross.map((g) => g / sum) : pairs.map(() => 1 / pairs.length);
    return mkSplit(
      dir,
      pairs.map((x) => x.k),
      sizes,
    );
  };
  const root = j.grid.root as unknown as JNode;
  const t = conv(root, j.grid.orientation === "HORIZONTAL" ? "row" : "col");
  if (!t) throw new Error("fromSerialized: the layout holds no panels");
  return normalize(t);
}

/** Dockview's JSON for a tree laid out in a dock of `size`. The tree is normalized first, so
    Dockview's alternating orientations always hold.
    - Sizes are gross whole px (they include the gap share), by largest remainder, summing exactly
      to the split's length: the parent's orthogonal drawn length, rounded (see `splitPx`). No
      size is negative or below its group's floor, unless the dock is too small for the floors.
    - The root's `size` is the dock's orthogonal length; `grid.width`/`height` the dock's size.
    - Every panel in the tree gets `minimumWidth` and `minimumHeight` from `floorOf` of its group,
      replacing any old stamps; entries for panels not in the tree are dropped. A panel missing
      from `panels` gets `{ id, contentComponent: id }`.
    - `activeGroup` is kept when that group is still in the tree. */
export function toSerialized(
  tree: DockTree,
  size: { width: number; height: number },
  gap: number,
  panels: SerializedLayout["panels"],
  floorOf: (groupId: string) => Floor,
  activeGroup?: string,
): SerializedLayout {
  const width = Math.round(size.width);
  const height = Math.round(size.height);
  const leafNode = (l: DockLeaf, s: number): JLeaf => ({
    type: "leaf",
    data: { views: [...l.tabs], activeView: l.active, id: l.id },
    size: s,
  });
  /** The node for `n`. `own` is its gross size along its parent's axis and `drawn` its drawn
      size there; `cross` is its length across that axis, which its children split. A child's
      `cross` is therefore its parent's `drawn`. */
  const node = (n: DockTree, own: number, drawn: number, cross: number): JNode => {
    if (n.t === "leaf") return leafNode(n, own);
    const px = splitPx(n, cross, gap, floorOf);
    return {
      type: "branch",
      data: n.kids.map((k, i) => node(k, px.gross[i] as number, px.drawn[i] as number, drawn)),
      size: own,
    };
  };
  const t = normalize(tree);
  const row = t.t === "leaf" || t.dir === "row";
  const root: JBranch =
    t.t === "leaf"
      ? { type: "branch", data: [leafNode(t, width)], size: height }
      : (node(t, row ? height : width, row ? height : width, row ? width : height) as JBranch);

  const out: Record<string, SerializedLayout["panels"][string]> = {};
  for (const l of leavesOf(t)) {
    const floor = floorOf(l.id);
    for (const id of l.tabs)
      out[id] = {
        ...(panels[id] ?? { id, contentComponent: id }),
        minimumWidth: floor.width,
        minimumHeight: floor.height,
      };
  }
  const groups = new Set(leavesOf(t).map((l) => l.id));
  return {
    grid: {
      root: root as unknown as SerializedLayout["grid"]["root"],
      width,
      height,
      orientation: (row ? "HORIZONTAL" : "VERTICAL") as SerializedLayout["grid"]["orientation"],
    },
    panels: out,
    ...(activeGroup !== undefined && groups.has(activeGroup) ? { activeGroup } : {}),
  };
}

/** The layout to load for `j`, a layout Dockview's `toJSON` wrote (net sizes: saved layouts,
    user presets, the live dock): every such load goes through here (never Dockview's own
    `toJSON` output as it is), laid out at the dock's size now and stamped from `minOf`
    (`floorsFor`), so the registry's minimums always win over stamps saved in `j`.
    A dock that measures 0 × 0 (not laid out yet) uses `j`'s own grid size instead; with no
    size known at all `j` is returned as it is, never with every size 0 (which an autosave would
    then keep). */
export function loadable(
  j: SerializedLayout,
  size: { width: number; height: number },
  gap: number,
  minOf: MinOf,
): SerializedLayout {
  const sized = (z: { width: number; height: number }) => z.width >= 1 && z.height >= 1;
  const at = sized(size)
    ? size
    : sized(j.grid)
      ? { width: j.grid.width, height: j.grid.height }
      : null;
  if (!at) return j;
  const tree = fromSerialized(j, gap);
  return toSerialized(tree, at, gap, j.panels, floorsFor(tree, minOf, gap), j.activeGroup);
}
