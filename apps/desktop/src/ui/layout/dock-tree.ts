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
import type { SerializedLayout } from "./tree.js";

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
const clone = <T>(n: T): T => structuredClone(n);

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

/** The gross whole-px sizes of a split's children, given the split's length along its axis
    (rounded first: Dockview lays out whole px). Shared by `layoutRects` and `toSerialized`, so the
    drawn slot and the loaded layout are one computation. */
const grossOf = (n: DockSplit, length: number): number[] => wholePx(n.sizes, Math.round(length));
const shareOf = (gap: number, n: number): number => (gap * (n - 1)) / n;

/** Every group's drawn box in `area` (the dock's content box), keyed by group id. */
export function layoutRects(tree: DockTree, area: Rect, gap: number): Map<string, Rect> {
  const out = new Map<string, Rect>();
  const rec = (n: DockTree, r: Rect): void => {
    if (n.t === "leaf") {
      out.set(n.id, r);
      return;
    }
    const row = n.dir === "row";
    const px = grossOf(n, row ? r.w : r.h);
    const share = shareOf(gap, px.length);
    let p = 0;
    px.forEach((s, i) => {
      const off = p + (i * gap) / px.length;
      const len = s - share;
      rec(
        n.kids[i] as DockTree,
        row ? { x: r.x + off, y: r.y, w: len, h: r.h } : { x: r.x, y: r.y + off, w: r.w, h: len },
      );
      p += s;
    });
  };
  rec(tree, area);
  return out;
}

type JLeafData = { views: string[]; activeView?: string; id: string };
type JLeaf = { type: "leaf"; data: JLeafData; size?: number };
type JBranch = { type: "branch"; data: JNode[]; size?: number };
type JNode = JLeaf | JBranch;

/** A tree from Dockview's JSON. `toJSON` sizes are net of the gap, so each child's share
    (gap·(n − 1)/n) is added back before the sizes become fractions. With gap 0 the sizes are
    taken as gross (the built-in presets are written that way). Throws on an empty layout. */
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

/** Dockview's JSON for a tree laid out in a dock of `size`.
    - Sizes are gross whole px (they include the gap share), by largest remainder, summing exactly
      to the split's length: the parent's orthogonal drawn length, rounded.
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
  /** The node for `n`. `own` is its gross size along its parent's axis and `drawn` that size
      less the gap share; `cross` is its length across that axis, which its children split. A
      child's `cross` is therefore its parent's `drawn`. */
  const node = (n: DockTree, own: number, drawn: number, cross: number): JNode => {
    if (n.t === "leaf") return leafNode(n, own);
    const px = grossOf(n, cross);
    const share = shareOf(gap, px.length);
    return {
      type: "branch",
      data: n.kids.map((k, i) => node(k, px[i] as number, (px[i] as number) - share, drawn)),
      size: own,
    };
  };
  const row = tree.t === "leaf" || tree.dir === "row";
  const root: JBranch =
    tree.t === "leaf"
      ? { type: "branch", data: [leafNode(tree, width)], size: height }
      : (node(tree, row ? height : width, row ? height : width, row ? width : height) as JBranch);

  const out: Record<string, SerializedLayout["panels"][string]> = {};
  for (const l of leavesOf(tree)) {
    const floor = floorOf(l.id);
    for (const id of l.tabs)
      out[id] = {
        ...(panels[id] ?? { id, contentComponent: id }),
        minimumWidth: floor.width,
        minimumHeight: floor.height,
      };
  }
  const groups = new Set(leavesOf(tree).map((l) => l.id));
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
