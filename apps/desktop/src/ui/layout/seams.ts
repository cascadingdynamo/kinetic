/* The seam planner: which drops exist for a dragged panel, and the tree each one makes. No DOM,
   no Dockview: it imports only the pure tree (a unit test holds this file to that).

   Ported from the dock prototype (spikes/dock-option-a/index.html, <tree-core>, lines 804–915),
   behaviour unchanged, with two things the prototype doesn't have:
   - The gap. The prototype lays a gapless tree out in its area and insets each cell by half a
     gutter to draw it. The app lays out as Dockview does (`layoutRects`: the gap only between
     groups, the dock's edges flush with the area). Seams are worked out on CELLS, a group's
     drawn box grown by half a gutter on each side and clipped to the area, so a seam is the
     middle of its gutter (or the area's edge) and two neighbours' cells meet exactly there, as
     the prototype's cells do.
   - Per-panel minimums. The prototype's one 60 px rule becomes `minOf(panelId)` per axis: a
     group's minimum is the largest of its tabs' (`groupMin`), and a plan is refused when a
     group's DRAWN box would be below it on either axis, unless today's layout is already that
     tight. That is the rule Task 4's stamps make Dockview's sashes keep (`floorsFor`).

   Two layouts are used, on purpose:
   - "raw" (`layoutRects` without floors) is what the tree's own sizes say. Today's tree comes
     from Dockview's live layout, so raw is what is on screen; the seams are read from it. A
     plan's raw layout is what the drop would squeeze, so the minimum rule reads it too.
   - "floored" (`layoutRects` with `floorsFor(plan)`) is where the plan lands: the same floors
     `toSerialized` gets. The slot is checked against the seam on it, and the drag draws it. */
import {
  addTab,
  type DockLeaf,
  type DockSide,
  type DockTree,
  type Floor,
  floorsFor,
  groupMin,
  groupOf,
  layoutRects,
  leavesOf,
  type MinOf,
  type Rect,
  removePanel,
  shape,
  wrapLeaves,
} from "./dock-tree.js";

/** A span that can open on a seam: a node, or a run of consecutive siblings, on one `side` of
    the line. `W` are its groups; `a`..`b` its extent along the line; `s`..`e` the segments it
    covers (indexes into its line's ticks). */
export type Cand = {
  o: "h" | "v";
  pos: number;
  a: number;
  b: number;
  side: DockSide;
  W: string[];
  s: number;
  e: number;
};
/** A seam: every candidate on one line. `ticks` are the panel boundaries along it; `live[k]` says
    whether any candidate covers segment k (ticks[k]..ticks[k + 1]). */
export type Line = { o: "h" | "v"; pos: number; ticks: number[]; cands: Cand[]; live: boolean[] };
/** A plan that can be offered: the tree, the slot's group id, and which side of the seam the
    slot lies on (+1 below / right, −1 above / left). */
export type PlanOk = {
  plan: DockTree;
  newId: string;
  dir: 1 | -1;
  noop?: undefined;
  off?: undefined;
};
/** No plan. `noop`: it would rebuild today's layout. `off`: refused (the slot would leave its
    seam, or a group would be squeezed below its minimum). */
export type PlanNone = { plan: null; noop?: true; off?: true };
export type PlanResult = PlanOk | PlanNone;
/** A slide along a seam: the anchor segment, the selected segments lo..hi, the pointer side. */
export type Sel = { anchor: number; lo: number; hi: number; side?: 1 | -1 };
/** What a drop does. A split carries its candidate, because two candidates can make the same
    tree ("right of Preview" and "left of Inspector") and the words follow the one chosen. */
export type Drop =
  | { k: "tab"; group: string; index: number }
  | { k: "split"; plan: DockTree; newId: string; cand: Cand };

const SIDES: readonly DockSide[] = ["top", "right", "bottom", "left"];
const isH = (s: DockSide): boolean => s === "top" || s === "bottom";
const mkLeaf = (id: string, tabs: string[]): DockLeaf => ({
  t: "leaf",
  id,
  tabs: [...tabs],
  active: tabs[0] as string,
});

/** Every group's cell: its drawn box grown by half a gutter on each side, clipped to the area.
    Cells tile the area; two neighbours' cells meet in the middle of the gutter between them.
    `floorOf` as for `layoutRects`. */
export function cellRects(
  tree: DockTree,
  area: Rect,
  gap: number,
  floorOf?: (groupId: string) => Floor,
): Map<string, Rect> {
  const x0 = area.x;
  const y0 = area.y;
  const x1 = area.x + Math.round(area.w);
  const y1 = area.y + Math.round(area.h);
  const out = new Map<string, Rect>();
  for (const [id, r] of layoutRects(tree, area, gap, floorOf)) {
    const l = Math.max(x0, r.x - gap / 2);
    const t = Math.max(y0, r.y - gap / 2);
    const rr = Math.min(x1, r.x + r.w + gap / 2);
    const b = Math.min(y1, r.y + r.h + gap / 2);
    out.set(id, { x: l, y: t, w: rr - l, h: b - t });
  }
  return out;
}

/** Half-px grid for seam positions, so neighbours' float edges land on one line. The tiny bias
    keeps an exact quarter px from splitting into two lines by float noise. */
const rnd = (v: number): number => Math.round(v * 2 + 1e-6) / 2;
function edgeOf(r: Rect, side: DockSide): { o: "h" | "v"; pos: number; a: number; b: number } {
  if (side === "top") return { o: "h", pos: r.y, a: r.x, b: r.x + r.w };
  if (side === "bottom") return { o: "h", pos: r.y + r.h, a: r.x, b: r.x + r.w };
  if (side === "left") return { o: "v", pos: r.x, a: r.y, b: r.y + r.h };
  return { o: "v", pos: r.x + r.w, a: r.y, b: r.y + r.h };
}
const union = (rs: Rect[]): Rect => {
  const x = Math.min(...rs.map((r) => r.x));
  const y = Math.min(...rs.map((r) => r.y));
  const w = Math.max(...rs.map((r) => r.x + r.w)) - x;
  const h = Math.max(...rs.map((r) => r.y + r.h)) - y;
  return { x, y, w, h };
};

/** Seam lines of the CURRENT layout. Each line has ticks (panel boundaries along it) and the
    candidate spans that can open there: a node or a run of siblings, on one side of the line.
    Laid out raw: today's tree is what is on screen. */
export function seamLines(tree: DockTree, area: Rect, gap: number): Line[] {
  const cells = cellRects(tree, area, gap);
  const cellOf = (n: DockTree): Rect => union(leavesOf(n).map((l) => cells.get(l.id) as Rect));
  const cands: Omit<Cand, "s" | "e">[] = [];
  const visit = (n: DockTree): void => {
    const r = cellOf(n);
    const W = leavesOf(n).map((l) => l.id);
    for (const side of SIDES) cands.push({ ...edgeOf(r, side), side, W });
    if (n.t === "split") {
      const runSides: DockSide[] = n.dir === "row" ? ["top", "bottom"] : ["left", "right"];
      for (let a = 0; a < n.kids.length; a++)
        for (let b = a + 1; b < n.kids.length; b++) {
          if (a === 0 && b === n.kids.length - 1) continue;
          const run = n.kids.slice(a, b + 1);
          const u = union(run.map(cellOf));
          const Wr = run.flatMap(leavesOf).map((l) => l.id);
          for (const side of runSides) cands.push({ ...edgeOf(u, side), side, W: Wr });
        }
      n.kids.forEach(visit);
    }
  };
  visit(tree);
  const lines = new Map<string, { o: "h" | "v"; pos: number; cands: Cand[] }>();
  for (const c0 of cands) {
    const c: Cand = { ...c0, pos: rnd(c0.pos), a: rnd(c0.a), b: rnd(c0.b), s: 0, e: 0 };
    const k = c.o + c.pos;
    let L = lines.get(k);
    if (!L) {
      L = { o: c.o, pos: c.pos, cands: [] };
      lines.set(k, L);
    }
    L.cands.push(c);
  }
  return [...lines.values()].map((L) => {
    const ticks = [...new Set(L.cands.flatMap((c) => [c.a, c.b]))].sort((x, y) => x - y);
    for (const c of L.cands) {
      c.s = ticks.indexOf(c.a);
      c.e = ticks.indexOf(c.b) - 1;
    }
    const live = ticks.slice(1).map((_, k) => L.cands.some((c) => c.s <= k && k <= c.e));
    return { ...L, ticks, live };
  });
}

/** How much of the wrapped node the new slot takes, so the slot opens right at the seam.
    If the wrapped groups will reach past the seam (the dragged panel left space on the far side),
    the slot fills exactly that far part: its near edge stays on the line. Otherwise it opens into
    the groups from the line, at a fixed share. Measured on the drawn boxes of `base` (the tree
    without the dragged panel), because the split's sizes share out its drawn length. */
export function slotShare(
  base: DockTree,
  W: readonly string[],
  cand: Pick<Cand, "side" | "pos">,
  area: Rect,
  gap: number,
  floorOf?: (groupId: string) => Floor,
): number {
  return shareIn(layoutRects(base, area, gap, floorOf), leavesOf(base).length, W, cand);
}
/** `slotShare` on `rs`, the drawn boxes of a base tree of `count` groups. */
function shareIn(
  rs: Map<string, Rect>,
  count: number,
  W: readonly string[],
  cand: Pick<Cand, "side" | "pos">,
): number {
  const all = count === W.length;
  const def = all ? (isH(cand.side) ? 0.3 : 0.24) : 0.35;
  const rr = W.map((id) => rs.get(id)).filter((r): r is Rect => r !== undefined);
  if (rr.length === 0) return def;
  const { x: x0, y: y0, w, h } = union(rr);
  const x1 = x0 + w;
  const y1 = y0 + h;
  const len = isH(cand.side) ? h : w;
  const ext = {
    bottom: y1 - cand.pos,
    top: cand.pos - y0,
    right: x1 - cand.pos,
    left: cand.pos - x0,
  }[cand.side];
  // exact, so the slot's edge stays on the seam the pointer is on; only clamped to the 72 px a sash allows
  // (a 15%/70% clamp pushed the slot, and so the bar, up to ~25 px off the seam after a sash resize)
  if (ext <= 4 || len < 160) return def;
  return Math.min(len - 72, Math.max(72, ext)) / len;
}

/** How far the tightest group of `t` is below its minimum, in px (≤ 0 when none is), on the
    raw layout: the sizes the tree asks for, before any floor props a group up. */
function worstShortfall(t: DockTree, area: Rect, gap: number, minOf: MinOf): number {
  const rects = layoutRects(t, area, gap);
  let worst = Number.NEGATIVE_INFINITY;
  for (const l of leavesOf(t)) {
    const r = rects.get(l.id) as Rect;
    const m = groupMin(l, minOf);
    worst = Math.max(worst, m.width - r.w, m.height - r.h);
  }
  return worst;
}
/** What every candidate of one drag shares: today's shape and shortfall, and per dragged panel
    the tree without it and that tree's floored boxes.

    Kept per (tree object, `minOf`, gap, area). That relies on a contract every caller keeps:
    **a tree is never changed in place once it has been planned on** (every tree function here
    and in dock-tree.ts returns a new tree). A tree whose sizes or structure changed since it
    was cached is refused with an error, so a broken contract shows up instead of a stale plan.
    Inside a drag the error is logged and the drag ends as a cancel (drag.ts, its boundary).
    `sigOf` does not include `active`: a group's active tab changed in place is not caught. */
type Memo = {
  sig: string;
  shape: string;
  worst: number;
  bases: Map<string, { base: DockTree | null; lone: string | null; rects: Map<string, Rect> }>;
};
const memos = new WeakMap<DockTree, WeakMap<MinOf, Map<string, Memo>>>();
/** The tree's structure and sizes, to catch a change in place. */
const sigOf = (n: DockTree): string =>
  n.t === "leaf"
    ? `${n.id}[${n.tabs.join(",")}]`
    : `${n.dir}(${n.kids.map(sigOf).join("|")};${n.sizes.join(",")})`;
function memoOf(tree: DockTree, area: Rect, gap: number, minOf: MinOf): Memo {
  let byMin = memos.get(tree);
  if (!byMin) {
    byMin = new WeakMap();
    memos.set(tree, byMin);
  }
  let byKey = byMin.get(minOf);
  if (!byKey) {
    byKey = new Map();
    byMin.set(minOf, byKey);
  }
  const key = `${gap}|${area.x}|${area.y}|${area.w}|${area.h}`;
  const sig = sigOf(tree);
  const m = byKey.get(key);
  if (m) {
    if (m.sig !== sig)
      throw new Error("seams: a dock tree was changed in place after it was planned on");
    return m;
  }
  const fresh: Memo = {
    sig,
    shape: shape(tree),
    worst: worstShortfall(tree, area, gap, minOf),
    bases: new Map(),
  };
  byKey.set(key, fresh);
  return fresh;
}
function baseOf(memo: Memo, tree: DockTree, pid: string, area: Rect, gap: number, minOf: MinOf) {
  let b = memo.bases.get(pid);
  if (!b) {
    const { tree: base, lone } = removePanel(tree, pid);
    const rects = base
      ? layoutRects(base, area, gap, floorsFor(base, minOf, gap))
      : new Map<string, Rect>();
    b = { base, lone, rects };
    memo.bases.set(pid, b);
  }
  return b;
}

/** The planned tree for dropping panel pid on a seam candidate. noop: it would rebuild today's
    layout. `newId` is the slot group's id: the dragged panel's own group when it was alone in
    it (so its id survives), else `nid`. `tree` must not be changed in place afterwards (see
    `Memo`); pass a stable `minOf` and area for one drag, so its candidates share the cache. */
export function planSplit(
  tree: DockTree,
  pid: string,
  cand: Cand,
  nid: string,
  area: Rect,
  gap: number,
  minOf: MinOf,
): PlanResult {
  if (!groupOf(tree, pid)) return { plan: null };
  const memo = memoOf(tree, area, gap, minOf);
  const { base, lone, rects } = baseOf(memo, tree, pid, area, gap, minOf);
  if (!base) return { plan: null };
  const W = cand.W.filter((id) => id !== lone);
  if (!W.length) return { plan: null };
  const nl = mkLeaf(lone ?? nid, [pid]);
  const share = shareIn(rects, leavesOf(base).length, W, cand);
  const plan = wrapLeaves(base, W, cand.side, nl, share);
  if (!plan) return { plan: null };
  if (shape(plan) === memo.shape) return { plan: null, noop: true };
  // The slot must open right at the seam the bar is on, and along the stretch the bar covers.
  // Removing the dragged panel re-flows the layout; a slot that the re-flow carries off the seam
  // is not offered at all (no band there), so a bar never appears without its slot touching it.
  // Checked where the plan lands: laid out with its floors, as `toSerialized` will write it.
  const sr = cellRects(plan, area, gap, floorsFor(plan, minOf, gap)).get(nl.id) as Rect;
  const h = isH(cand.side);
  const e0 = h ? sr.y : sr.x;
  const e1 = e0 + (h ? sr.h : sr.w);
  const a0 = h ? sr.x : sr.y;
  const a1 = a0 + (h ? sr.w : sr.h);
  const near = Math.abs(e0 - cand.pos) <= Math.abs(e1 - cand.pos) ? e0 : e1;
  if (Math.abs(near - cand.pos) > 2 || Math.min(a1, cand.b) - Math.max(a0, cand.a) < 8)
    return { plan: null, off: true };
  // nor a drop that would squeeze any panel below its minimum (by default a tab strip plus a
  // little body), unless today's layout is already that tight (a small window)
  const worst = worstShortfall(plan, area, gap, minOf);
  if (worst > 1e-9 && worst > memo.worst + 0.5) return { plan: null, off: true };
  // dir: which side of the seam the slot lies on (+1 below / right, -1 above / left)
  return { plan, newId: nl.id, dir: near === e0 ? 1 : -1 };
}

/** The planned tree for dropping panel pid into group gid's strip at `index` (counting the tabs
    without pid, so in its own group it is a reorder). Null when gid is not in the tree, or when
    it is the panel's own group and the panel is already at that place. */
export function planTab(tree: DockTree, pid: string, gid: string, index: number): DockTree | null {
  const home = groupOf(tree, pid);
  if (!home) return null;
  if (home.id === gid) {
    const last = home.tabs.length - 1;
    if (Math.max(0, Math.min(index, last)) === home.tabs.indexOf(pid)) return null;
  }
  const { tree: base } = removePanel(tree, pid);
  if (!base) return null;
  return addTab(base, gid, pid, index);
}

/** Text-selection span: the widest makeable candidate that holds the anchor segment and stays
    inside segments lo..hi. Among equal spans, the slot opens on the pointer's side of the seam
    (side: +1 below / right, -1 above / left) when it can; then the innermost node (fewest groups). */
export function bestSpan(
  L: Line,
  anchor: number,
  lo: number,
  hi: number,
  evalCand: (c: Cand) => PlanResult,
  side?: 1 | -1,
): (PlanOk & { c: Cand }) | null {
  let best: (PlanOk & { c: Cand }) | null = null;
  const rank = (c: Cand, r: PlanOk) => [c.e - c.s, side && r.dir === side ? 1 : 0, -c.W.length];
  for (const c of L.cands) {
    if (c.s > anchor || c.e < anchor || c.s < lo || c.e > hi) continue;
    const r = evalCand(c);
    if (!r.plan) continue;
    const k = rank(c, r) as [number, number, number];
    const bk = best && (rank(best.c, best) as [number, number, number]);
    if (
      !best ||
      !bk ||
      k[0] > bk[0] ||
      (k[0] === bk[0] && (k[1] > bk[1] || (k[1] === bk[1] && k[2] > bk[2])))
    )
      best = { c, ...r };
  }
  return best;
}

/** Which segments of a line a slide from `anchor` can stop on: segment k is on when the bar would cover
    it with the pointer there (today's layout counts: it shows as "stays"). Where the panel boundaries on
    the two sides of a seam don't line up, some segments can only be crossed, not stopped on: they are
    off, and the track shows a gap there. null when no segment is on. */
export function reach(
  L: Line,
  anchor: number,
  evalCand: (c: Cand) => PlanResult,
): boolean[] | null {
  const covers = (k: number): boolean => {
    const lo = Math.min(anchor, k);
    const hi = Math.max(anchor, k);
    if (L.cands.some((c) => c.s === lo && c.e === hi && evalCand(c).noop)) return true;
    const b = bestSpan(L, anchor, lo, hi, evalCand);
    return !!b && b.c.s <= k && k <= b.c.e;
  };
  const on = L.ticks.slice(1).map((_, k) => covers(k));
  return on.some(Boolean) ? on : null;
}

/** The lines a drop can use: every seam but the dock's top edge (the tab strips sit on it). The
    drag draws its bands on these, and the keyboard path lists their drops. */
export function dropLines(tree: DockTree, area: Rect, gap: number): Line[] {
  return seamLines(tree, area, gap).filter((L) => !(L.o === "h" && L.pos <= area.y + 1));
}

/** Which segments of a line some drop covers: where the drag draws a band, and where a slide
    can enter or stop. */
export function openSegments(L: Line, evalCand: (c: Cand) => PlanResult): boolean[] {
  return L.ticks
    .slice(1)
    .map((_, k) => L.cands.some((c) => c.s <= k && k <= c.e && evalCand(c).plan !== null));
}

/** What a selection on a seam does: `keep` when its span is today's layout, else the widest
    makeable span (`bestSpan`), else `pending` (nothing opens from this entry point yet). The
    drag and the keyboard path both pick with this. */
export type SeamPick = { at: "keep" } | { at: "pending" } | ({ at: "split"; c: Cand } & PlanOk);
export function pickOnSeam(L: Line, sel: Sel, evalCand: (c: Cand) => PlanResult): SeamPick {
  if (L.cands.some((c) => c.s === sel.lo && c.e === sel.hi && evalCand(c).noop))
    return { at: "keep" };
  const best = bestSpan(L, sel.anchor, sel.lo, sel.hi, evalCand, sel.side);
  return best ? { at: "split", ...best } : { at: "pending" };
}

/** Sliding along a seam, in segments, like selecting text: the span always runs from the segment
    where the pointer entered the seam (anchor) to the segment under it now. Nothing is remembered. */
export const newSel = (anchor: number, side?: 1 | -1): Sel => ({
  anchor,
  lo: anchor,
  hi: anchor,
  ...(side !== undefined ? { side } : {}),
});
export const nextSel = (sel: Sel, s: number): Sel => ({
  anchor: sel.anchor,
  lo: Math.min(sel.anchor, s),
  hi: Math.max(sel.anchor, s),
  ...(sel.side !== undefined ? { side: sel.side } : {}),
});

/** "A", "A and B", "A, B and C". */
export function listNames(names: string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** The words for a split: the relation and the panels named, or the full-width/height form. */
function splitWords(
  tree: DockTree,
  pid: string,
  cand: Cand,
  titleOf: (panelId: string) => string,
): { full: boolean; side: DockSide; names: string } {
  const { tree: base, lone } = removePanel(tree, pid);
  const leaves = base ? leavesOf(base) : [];
  const W = cand.W.filter((id) => id !== lone);
  const names = listNames(
    W.map((id) => leaves.find((l) => l.id === id))
      .filter((l): l is DockLeaf => l !== undefined)
      .map((l) => titleOf(l.active)),
  );
  return { full: W.length === leaves.length, side: cand.side, names };
}
const REL: Record<DockSide, string> = {
  top: "above",
  bottom: "under",
  left: "left of",
  right: "right of",
};
/** `REL` and the sides as menu words (Title Case: short prepositions stay lowercase). */
const REL_ITEM: Record<DockSide, string> = {
  top: "Above",
  bottom: "Under",
  left: "Left of",
  right: "Right of",
};
const SIDE_ITEM: Record<DockSide, string> = {
  top: "Top",
  bottom: "Bottom",
  left: "Left",
  right: "Right",
};

/** The result sentence, announced after a drop or a move (index.html:1373–1387):
    "Timeline is now a tab with Preview", "Timeline now sits under Preview and Inspector",
    "Problems is now a full-height column on the right", "Timeline now spans the full width at
    the bottom"; a reorder in its own group: "Timeline is now the first tab", "Timeline is now
    after Preview". A group is named by its active panel. */
export function describe(
  tree: DockTree,
  pid: string,
  drop: Drop,
  titleOf: (panelId: string) => string,
): string {
  const name = titleOf(pid);
  if (drop.k === "tab") {
    const res = planTab(tree, pid, drop.group, drop.index);
    const g = res && leavesOf(res).find((l) => l.id === drop.group);
    if (!g) return "Nothing changed";
    if (groupOf(tree, pid)?.id === drop.group) {
      const before = g.tabs[g.tabs.indexOf(pid) - 1];
      return before === undefined
        ? `${name} is now the first tab`
        : `${name} is now after ${titleOf(before)}`;
    }
    return `${name} is now a tab with ${listNames(g.tabs.filter((p) => p !== pid).map(titleOf))}`;
  }
  const w = splitWords(tree, pid, drop.cand, titleOf);
  if (w.full)
    return isH(w.side)
      ? `${name} now spans the full width at the ${w.side}`
      : `${name} is now a full-height column on the ${w.side}`;
  return `${name} now sits ${REL[w.side]} ${w.names}`;
}

/** The same words as a menu item, in Title Case with the place first: "Under Preview and
    Inspector", "Full Width at the Bottom", "Full-Height Column on the Right", "Left of Preview".
    A tab drop names its slot: "First Tab", "After <tab>". */
export function menuLabel(
  tree: DockTree,
  pid: string,
  drop: Drop,
  titleOf: (panelId: string) => string,
): string {
  if (drop.k === "tab") {
    const g = leavesOf(tree).find((l) => l.id === drop.group);
    const tabs = g ? g.tabs.filter((p) => p !== pid) : [];
    const before = tabs[Math.min(drop.index, tabs.length) - 1];
    return before === undefined ? "First Tab" : `After ${titleOf(before)}`;
  }
  const w = splitWords(tree, pid, drop.cand, titleOf);
  if (w.full)
    return isH(w.side)
      ? `Full Width at the ${SIDE_ITEM[w.side]}`
      : `Full-Height Column on the ${SIDE_ITEM[w.side]}`;
  return `${REL_ITEM[w.side]} ${w.names}`;
}
