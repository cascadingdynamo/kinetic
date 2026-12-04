/* The panel drag for the track grammar (design §2, §5.4), ported from the dock prototype
   (spikes/dock-option-a/index.html, the drag section, lines 1052–1340). A state machine with its
   geometry and side effects passed in, so it is tested with fake boxes:

     idle → pressed → (threshold) → dragging(target) → idle
     target: none | home | tab(group, index) | seam(line, selection: split | keep | pending)

   - Nothing real moves until the drop. At pick-up the seams between panels and the left, right
     and bottom dock edges show faint ticked tracks, each inside a band that is exactly what can
     be hit. A dock edge's band is a taller lane grown inward (`edgeHit`, #94). Tab strips (and
     the gutter beside each) are cut out of every band.
   - Hovering a seam lights its band and redraws its reach with caps. Sliding along it selects
     panels like text, from the entry segment to the pointer's. The bar marks the selection; the
     slot (the planned group's exact box) grows out of it. A selection that rebuilds today's
     layout is the dashed "keep".
   - A strip is a tab target at the index its midpoints give; in the own strip that is a reorder
     (the index counts the tabs without the lifted one), and the tab's own place is home. Another
     panel's body adds the panel as its last tab.
   - Release applies exactly what is drawn. Esc, blur, pointercancel, a layout change and a
     release on nothing cancel, and nothing changes.

   Coordinates are the window's (client px). `dock` is the area the groups lie in (the dock
   host's content box); the host's padding around it is one gutter (`gap`, Task 5), so the
   whole dock, outer gutter included, is `dock` grown by `gap` on every side. The prototype's
   dock is that whole box: its edge bands start at the host's edge. */
import {
  type DockTree,
  floorsFor,
  layoutRects,
  leavesOf,
  type MinOf,
  type Rect,
} from "./dock-tree.js";
import {
  type Cand,
  type Drop,
  dropLines,
  type Line,
  newSel,
  nextSel,
  openSegments,
  type PlanResult,
  pickOnSeam,
  planSplit,
  planTab,
  reach,
  type Sel,
  seamLines,
} from "./seams.js";

/** Pointer travel (px) that turns a press into a drag; less is a click (index.html:1080). */
export const DRAG_THRESHOLD = { mouse: 4, touch: 6 } as const;
/** Half the width of a seam's band, the hit lane around its track (index.html:1136). */
export const BAND_HALF = { mouse: 9, touch: 14 } as const;
/** The outer span line's hit lane for touch or a pen is the mouse's (`DragGeometry.edgeHit`, the
    `--k-dock-edge-hit` token) scaled as a seam's band is. */
export const EDGE_HIT_TOUCH_SCALE = BAND_HALF.touch / BAND_HALF.mouse;
/** How far (px) the pointer may leave the home group before it stops being home (index.html:1226). */
export const HOME_HYSTERESIS = 8;
/** Where the ghost sits from a mouse pointer: right and down (index.html:1237). */
export const GHOST_OFFSET = { x: 14, y: 18 } as const;
/** For touch or pen the ghost is centred above the finger, its bottom this far above it, so the
    finger never hides it (index.html:1237). */
export const GHOST_OFFSET_TOUCH = { above: 48 } as const;
/** Drawn sizes (px) of the grammar's marks, as the prototype draws them (index.html:1250–1258):
    a track line, its ticks across the line, the reach caps, the dashed keep, the bar's least
    thickness (it is as thick as the gutter, at least this), and the home inset. */
export const MARKS = {
  track: 1,
  tick: 7,
  cap: 5,
  keep: 2,
  bar: { mouse: 4, touch: 5 },
  homeInset: 2,
  after: 1,
} as const;

/** A pointer event as the machine reads it. A press with no `pointerType` counts as a mouse. */
export type Pointer = Pick<PointerEvent, "pointerId" | "clientX" | "clientY"> & {
  pointerType?: string;
};

/** A group's tab strip: its box and the midpoint (x) of each of its tabs, left to right. */
export interface Strip {
  group: string;
  rect: Rect;
  mids: number[];
}

export interface DragGeometry {
  /** where the groups lie, in window coordinates: the dock host's content box */
  dock: Rect;
  /** the layout as it is (from Dockview's live layout); never changed in place */
  tree: DockTree;
  /** the gutter between groups, and around the dock's edge */
  gap: number;
  /** the hit lane along the left, right and bottom dock edges for a mouse, in px across the line
      from the dock's outer edge inward (the `--k-dock-edge-hit` token; never thinner than a
      seam's band) */
  edgeHit: number;
  strips: Strip[];
  /** the press came from touch or a pen: wider bands, a thicker bar, the ghost above the finger.
      The machine decides it from the press (one source for the threshold and the drawing), so
      `begin` doesn't give it (`PickUp`) */
  touch: boolean;
  /** the panel registry's minimum sizes; one function for the whole drag (the planner caches on it) */
  minOf: MinOf;
  /** the pressed tab's size, which the ghost takes */
  tab: { w: number; h: number };
  /** the window's size: the ghost stays inside it */
  viewport: { w: number; h: number };
}

/** What `begin` measures: the geometry without `touch`, which the machine adds from the press. */
export type PickUp = Omit<DragGeometry, "touch">;

/** A track along a seam: its line, a tick at each panel boundary, and on the hovered seam's
    reach a square cap at each end. */
export interface Track {
  o: "h" | "v";
  line: Rect;
  ticks: Rect[];
  caps: Rect[];
}
/** A neighbour's new edge, drawn as a hairline: `o` "h" for a top or bottom edge. */
export type AfterLine = Rect & { o: "h" | "v" };
export type SlotEdge = "top" | "right" | "bottom" | "left";

export interface OverlayView {
  /** each panel's body, below its strip */
  scrims: Rect[];
  /** the hit lanes; `on` for the hovered seam's */
  bands: { rect: Rect; on: boolean }[];
  /** faint tracks over every segment a drop can use */
  tracks: Track[];
  /** the hovered seam's reach from its entry segment, with caps; null when none is hovered */
  reach: Track[] | null;
  /** the dashed outline inside the dragged panel's own group; `on` when the drop keeps things */
  home: Rect & { on: boolean };
  /** a tab target's body */
  wash: Rect | null;
  /** the planned group's box; `edge` is its side on the seam; `fresh` when this slot is the first
      on its seam (it grows out of the bar). The same slot object, `fresh` still true, is reused
      by every later frame that only moves the ghost: grow once per slot object, not per render */
  slot: (Rect & { edge: SlotEdge; fresh: boolean }) | null;
  /** every other group whose box changes: a hairline at each new edge */
  afters: AfterLine[];
  /** the dashed bar: the selected span is today's layout */
  keep: (Rect & { o: "h" | "v" }) | null;
  /** the solid bar over the selected segments. `bump`: the selection runs past what the tree can
      make, on that side (−1 before, +1 after), along `o` (the seam's orientation: "h" nudges
      left or right); `bumps` counts this drag's bumps, so a new one is a new frame even when it
      looks like the last */
  bar: (Rect & { o: "h" | "v"; bump: -1 | 0 | 1; bumps: number }) | null;
  /** the panel's chip in a target strip, as wide as the dragged tab (`w`, the ghost's width
      too): the strip's tabs from `index` on make room for it */
  chip: { group: string; index: number; title: string; w: number } | null;
  /** the ghost following the pointer; `void` over nothing */
  ghost: { title: string; x: number; y: number; void: boolean } | null;
}

/** What the pointer aims at. A seam target is a `split` (a plan to drop), a `keep` (the span is
    today's layout) or `pending` (nothing opens from this entry point yet). */
export type Target =
  | { k: "none" }
  | { k: "home" }
  | { k: "tab"; group: string; index: number }
  | ({ k: "seam"; line: Line; sel: Sel; lo: number; hi: number } & (
      | { at: "keep" }
      | { at: "pending" }
      | { at: "split"; cand: Cand; plan: DockTree; newId: string; over: -1 | 0 | 1 }
    ));

export type CancelReason =
  /** released over nothing, or on a band where nothing opens */
  | "no-target"
  /** released on home, or on a span that is today's layout */
  | "home"
  | "esc"
  | "blur"
  | "pointercancel"
  /** the layout or the window changed under the drag: what it measured is stale */
  | "layout-changed"
  /** something threw inside the drag (logged); it ends like any cancel, nothing half-done */
  | "error";
export type DragEnd =
  | { kind: "apply"; panelId: string; drop: Drop }
  | { kind: "cancel"; panelId: string; reason: CancelReason };

export interface DragHandlers {
  move(e: Pointer): void;
  up(e: Pointer): void;
  cancel(e: Pick<PointerEvent, "pointerId">): void;
  key(e: Pick<KeyboardEvent, "key">): void;
  blur(): void;
  /** The layout or the window changed under the drag: what it measured is stale. */
  changed(): void;
}

export interface DragDeps {
  /** The drag has started (threshold crossed): mark it and measure what it aims at. */
  begin(panelId: string, tabEl: HTMLElement): PickUp;
  title(panelId: string): string;
  /** A group is maximised: no targets are on screen, so a press never becomes a drag. */
  isMaximized(): boolean;
  /** Draws the overlay (null hides it). Called only when the view changed. */
  render(view: OverlayView | null): void;
  /** The drag is over: apply the drop, or snap the ghost back. Only called after `begin`. */
  end(e: DragEnd): void;
  /** Listens to window events for the length of the press; returns the unsubscribe. */
  listen(h: DragHandlers): () => void;
}

export type DragState =
  | { kind: "idle" }
  | { kind: "pressed" }
  | { kind: "dragging"; target: Target };

/** A band piece: the rect that can be hit, and its line. */
interface Piece {
  L: Line;
  r: Rect;
}
/** What the machine works out once at pick-up. */
interface Frame {
  geo: DragGeometry;
  /** the whole dock, outer gutter included */
  host: Rect;
  /** today's drawn boxes, by group */
  R: Map<string, Rect>;
  home: string;
  hw: number;
  lines: Line[];
  /** each line's band before strips are cut out (p0..p1 across it) */
  spans: Map<Line, { p0: number; p1: number }>;
  pieces: Piece[];
  scrims: Rect[];
  tracks: Track[];
  cache: Map<Cand, PlanResult>;
  nid: string;
  /** the remembered seam, kept while the pointer stays in its band (also through a strip notch) */
  memo: { L: Line; sel: Sel } | null;
  bandsFor: Map<Line | null, OverlayView["bands"]>;
  reachFor: Map<string, Track[] | null>;
  /** the target part of the last frame, kept by key so an unchanged target keeps its objects */
  part: { key: string; value: TargetPart; barLine: Line | null } | null;
  bumps: number;
  bump: -1 | 0 | 1;
}
type TargetPart = Pick<OverlayView, "home" | "wash" | "slot" | "afters" | "keep" | "bar" | "chip">;

interface Session {
  pointerId: number;
  panelId: string;
  tabEl: HTMLElement;
  touch: boolean;
  x0: number;
  y0: number;
  px: number;
  py: number;
  f: Frame | null;
  /** `begin` was called (it marks the page), so the drag must end through `end` */
  begun: boolean;
  target: Target | null;
  last: OverlayView | null;
  off: () => void;
}

const inRect = (r: Rect, x: number, y: number, m = 0) =>
  x >= r.x - m && x <= r.x + r.w + m && y >= r.y - m && y <= r.y + r.h + m;
const inHalfOpen = (r: Rect, x: number, y: number) =>
  x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;

/** a minus b, as up to four rects (index.html:1063) */
export function cut(a: Rect, b: Rect): Rect[] {
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (ox <= 0 || oy <= 0) return [a];
  const out: Rect[] = [];
  const y0 = Math.max(a.y, b.y);
  const y1 = Math.min(a.y + a.h, b.y + b.h);
  if (b.y > a.y) out.push({ x: a.x, y: a.y, w: a.w, h: b.y - a.y });
  if (b.y + b.h < a.y + a.h) out.push({ x: a.x, y: b.y + b.h, w: a.w, h: a.y + a.h - b.y - b.h });
  if (b.x > a.x) out.push({ x: a.x, y: y0, w: b.x - a.x, h: y1 - y0 });
  if (b.x + b.w < a.x + a.w)
    out.push({ x: b.x + b.w, y: y0, w: a.x + a.w - b.x - b.w, h: y1 - y0 });
  return out.filter((r) => r.w > 0.5 && r.h > 0.5);
}

/** A group id no group of `tree` has, for a new group. */
export function freshId(tree: DockTree): string {
  const used = new Set(leavesOf(tree).map((l) => l.id));
  let n = 1;
  while (used.has(`n${n}`)) n++;
  return `n${n}`;
}

/** The extent of the whole dock across a line (`lo`..`hi`) and along it (`a0`..`a1`), and where
    the groups' area starts and ends across it. */
function extents(f: Pick<Frame, "geo" | "host">, L: Line) {
  const { dock } = f.geo;
  const { host } = f;
  const h = L.o === "h";
  return {
    lo: h ? host.y : host.x,
    hi: h ? host.y + host.h : host.x + host.w,
    in0: h ? dock.y : dock.x,
    in1: h ? dock.y + Math.round(dock.h) : dock.x + Math.round(dock.w),
    a0: h ? host.x : host.y,
    a1: h ? host.x + host.w : host.y + host.h,
    al0: h ? dock.x : dock.y,
    al1: h ? dock.x + Math.round(dock.w) : dock.y + Math.round(dock.h),
  };
}
/** Where a line is drawn across: an interior seam is the middle of its gutter already; a dock
    edge is drawn in the middle of the outer gutter, as in the prototype. */
function lineAt(f: Pick<Frame, "geo" | "host">, L: Line): number {
  const e = extents(f, L);
  const g = f.geo.gap;
  if (L.pos <= e.in0 + 1) return e.in0 - g / 2;
  if (L.pos >= e.in1 - 1) return e.in1 + g / 2;
  return L.pos;
}
/** A box of size n across the line, centred on it and kept inside the dock (index.html:1250). */
function across(f: Pick<Frame, "geo" | "host">, L: Line, n: number): number {
  const e = extents(f, L);
  return Math.min(Math.max(lineAt(f, L) - n / 2, e.lo), e.hi - n);
}
/** The stretch of segments s..e along the line, from panel edge to panel edge. */
function along(f: Pick<Frame, "geo" | "host">, L: Line, s: number, e: number): [number, number] {
  const x = extents(f, L);
  const g = f.geo.gap;
  const a = L.ticks[s] as number;
  const b = L.ticks[e + 1] as number;
  return [a <= x.al0 + 1 ? a : a + g / 2, b >= x.al1 - 1 ? b : b - g / 2];
}
/** A box along the line from q0 to q1, n thick across it. */
function onLine(f: Pick<Frame, "geo" | "host">, L: Line, q0: number, q1: number, n: number): Rect {
  const p = across(f, L, n);
  return L.o === "h" ? { x: q0, y: p, w: q1 - q0, h: n } : { x: p, y: q0, w: n, h: q1 - q0 };
}
function drawTrack(f: Frame, L: Line, s: number, e: number, caps: boolean): Track {
  const [a, b] = along(f, L, s, e);
  const ticks: Rect[] = [];
  for (let k = s + 1; k <= e; k++) {
    const t = L.ticks[k] as number;
    ticks.push(onLine(f, L, t - 0.5, t + 0.5, MARKS.tick));
  }
  return {
    o: L.o,
    line: onLine(f, L, a, b, MARKS.track),
    ticks,
    caps: caps
      ? [onLine(f, L, a, a + MARKS.cap, MARKS.cap), onLine(f, L, b - MARKS.cap, b, MARKS.cap)]
      : [],
  };
}
/** Tracks over each run of `on` segments. */
function runs(f: Frame, L: Line, on: boolean[], caps: boolean): Track[] {
  const out: Track[] = [];
  for (let k = 0; k < on.length; ) {
    if (!on[k]) {
      k++;
      continue;
    }
    let j = k;
    while (j + 1 < on.length && on[j + 1]) j++;
    out.push(drawTrack(f, L, k, j, caps));
    k = j + 1;
  }
  return out;
}

function segAt(L: Line, q: number): number {
  let k = 0;
  while (k < L.ticks.length - 2 && q >= (L.ticks[k + 1] as number)) k++;
  return k;
}

const evalOf =
  (f: Frame, panelId: string) =>
  (c: Cand): PlanResult => {
    let r = f.cache.get(c);
    if (!r) {
      const { tree, dock, gap, minOf } = f.geo;
      r = planSplit(tree, panelId, c, f.nid, dock, gap, minOf);
      f.cache.set(c, r);
    }
    return r;
  };

/** The whole dock, outer gutter included: the groups' area grown by one gutter. */
const hostOf = (dock: Rect, gap: number): Rect => ({
  x: dock.x - gap,
  y: dock.y - gap,
  w: dock.w + 2 * gap,
  h: dock.h + 2 * gap,
});

/** Everything the drag draws and hits that does not change while it runs (index.html:1106–1170). */
function pickUp(geo: DragGeometry, panelId: string): Frame {
  const { tree, dock, gap, strips, touch } = geo;
  const host = hostOf(dock, gap);
  const R = layoutRects(tree, dock, gap);
  const home = leavesOf(tree).find((l) => l.tabs.includes(panelId))?.id ?? "";
  const hw = touch ? BAND_HALF.touch : BAND_HALF.mouse;
  // the outer span line's lane, grown inward (#94); inner seams keep their bands
  const lane = Math.max(
    2 * hw,
    Math.round(touch ? geo.edgeHit * EDGE_HIT_TOUCH_SCALE : geo.edgeHit) || 0,
  );
  // The top dock edge is not a target: the tab strips sit on it.
  const lines = dropLines(tree, dock, gap);
  const f: Frame = {
    geo,
    host,
    R,
    home,
    hw,
    lines,
    spans: new Map(),
    pieces: [],
    scrims: [],
    tracks: [],
    cache: new Map(),
    nid: freshId(tree),
    memo: null,
    bandsFor: new Map(),
    reachFor: new Map(),
    part: null,
    bumps: 0,
    bump: 0,
  };
  const stripOf = new Map(strips.map((s) => [s.group, s.rect]));
  for (const [id, b] of R) {
    const s = stripOf.get(id);
    const top = s ? s.y + s.h : b.y;
    f.scrims.push({ x: b.x, y: top, w: b.w, h: b.y + b.h - top });
  }
  // A strip is cut out across the gutters beside it too, so sliding along tabs never lights a sliver.
  const cutters = strips.map((s) => ({
    x: s.rect.x - gap - 1.5,
    y: s.rect.y,
    w: s.rect.w + 2 * gap + 3,
    h: s.rect.h,
  }));
  const ev = evalOf(f, panelId);
  for (const L of lines) {
    const e = extents(f, L);
    const h = L.o === "h";
    // only where a drop can do something: what you see is exactly what you can hit
    const ok = openSegments(L, ev);
    let p0 = L.pos - hw;
    let p1 = L.pos + hw;
    if (L.pos <= e.in0 + 1) {
      p0 = e.lo;
      p1 = e.lo + lane;
    } else if (L.pos >= e.in1 - 1) {
      p0 = e.hi - lane;
      p1 = e.hi;
    }
    f.spans.set(L, { p0, p1 });
    for (let k = 0; k < ok.length; ) {
      if (!ok[k]) {
        k++;
        continue;
      }
      let j = k;
      while (j + 1 < ok.length && ok[j + 1]) j++;
      let a = L.ticks[k] as number;
      let b = L.ticks[j + 1] as number;
      if (a <= e.al0 + 1) a = e.a0;
      if (b >= e.al1 - 1) b = e.a1;
      let rs: Rect[] = [
        h ? { x: a, y: p0, w: b - a, h: p1 - p0 } : { x: p0, y: a, w: p1 - p0, h: b - a },
      ];
      for (const c of cutters) rs = rs.flatMap((r) => cut(r, c));
      for (const r of rs) f.pieces.push({ L, r });
      k = j + 1;
    }
    f.tracks.push(...runs(f, L, ok, false));
  }
  return f;
}

/** Inside the line's band as drawn before strips were cut out of it. */
function inSpan(f: Frame, L: Line, x: number, y: number): boolean {
  const sp = f.spans.get(L);
  if (!sp) return false;
  const p = L.o === "h" ? y : x;
  const q = L.o === "h" ? x : y;
  return (
    p >= sp.p0 &&
    p <= sp.p1 &&
    q >= (L.ticks[0] as number) - 1 &&
    q <= (L.ticks[L.ticks.length - 1] as number) + 1
  );
}

function seamTarget(f: Frame, panelId: string, L: Line, sel: Sel): Target {
  const { lo, hi } = sel;
  const base = { k: "seam" as const, line: L, sel, lo, hi };
  const best = pickOnSeam(L, sel, evalOf(f, panelId));
  if (best.at === "keep") return { ...base, at: "keep" };
  // on a drawn band, but nothing can open from this entry point yet: the band is hovered, nothing is lit
  if (best.at === "pending") return { ...base, at: "pending" };
  return {
    ...base,
    at: "split",
    cand: best.c,
    plan: best.plan,
    newId: best.newId,
    over: hi > best.c.e ? 1 : lo < best.c.s ? -1 : 0,
  };
}

/** Where panel pid sits in group gid's strip, or -1. */
function ownIndex(tree: DockTree, gid: string, pid: string): number {
  return (
    leavesOf(tree)
      .find((l) => l.id === gid)
      ?.tabs.indexOf(pid) ?? -1
  );
}

/** What is under the pointer, in a fixed order; first match wins (index.html:1190–1228). */
function hit(f: Frame, panelId: string, cur: Target | null, x: number, y: number): Target {
  const { geo } = f;
  // Sliding along a seam through a tab strip's notch keeps the entry point (the strip still wins there).
  if (f.memo && !inSpan(f, f.memo.L, x, y)) f.memo = null;
  // 1. nothing outside the dock counts: not the menu bar, not the status bar, not outside the window
  if (!inRect(f.host, x, y)) return { k: "none" };
  // 2. tab strips win
  for (const s of geo.strips) {
    if (!inRect(s.rect, x, y)) continue;
    if (s.group !== f.home)
      return { k: "tab", group: s.group, index: s.mids.filter((m) => m < x).length };
    // the own strip: a reorder, its index counting the tabs without the lifted one; where the
    // tab already is, it is home
    const own = ownIndex(geo.tree, f.home, panelId);
    const index = s.mids.filter((m, i) => i !== own && m < x).length;
    return index === own ? { k: "home" } : { k: "tab", group: s.group, index };
  }
  // 3. the drawn bands; where two cross (an edge's taller lane over a seam's band too), stay on
  //    the one being slid along, else take the nearer line as drawn
  let best: Line | null = null;
  let bd = Number.POSITIVE_INFINITY;
  for (const P of f.pieces) {
    if (!inHalfOpen(P.r, x, y)) continue;
    const keep = (cur?.k === "seam" && cur.line === P.L) || f.memo?.L === P.L;
    const dd = keep ? -1 : Math.abs((P.L.o === "h" ? y : x) - lineAt(f, P.L));
    if (dd < bd) {
      bd = dd;
      best = P.L;
    }
  }
  if (best) {
    const L = best;
    const s = segAt(L, L.o === "h" ? x : y);
    const from =
      cur?.k === "seam" && cur.line === L ? cur.sel : f.memo?.L === L ? f.memo.sel : null;
    // the slot opens on the pointer's side of the seam: picked on entry, kept while sliding,
    // switched only once the pointer is well into the other half of the band
    const off = (L.o === "h" ? y : x) - L.pos;
    let side: 1 | -1 = off >= 0 ? 1 : -1;
    if (from?.side && off * from.side > -f.hw / 2) side = from.side;
    const sel = from ? { ...nextSel(from, s), side } : newSel(s, side);
    f.memo = { L, sel };
    return seamTarget(f, panelId, L, sel);
  }
  // 4. home, with a little hysteresis before you leave it
  const hb = f.R.get(f.home);
  if (hb && inRect(hb, x, y, cur?.k === "home" ? HOME_HYSTERESIS : 0)) return { k: "home" };
  // 5. a panel body: add the panel as its last tab
  for (const l of leavesOf(geo.tree)) {
    const b = f.R.get(l.id);
    if (b && l.id !== f.home && inRect(b, x, y) && planTab(geo.tree, panelId, l.id, l.tabs.length))
      return { k: "tab", group: l.id, index: l.tabs.length };
  }
  return { k: "none" };
}

/** A key for what the target draws: equal keys draw the same (index.html:1263). */
function keyOf(f: Frame, t: Target): string {
  if (t.k === "tab") return `tab:${t.group}:${t.index}`;
  if (t.k !== "seam") return t.k;
  const L = f.lines.indexOf(t.line);
  if (t.at === "split") return `seam:${L}:${t.lo}-${t.hi}:${t.cand.s}-${t.cand.e}${t.cand.side}`;
  // keep spans differ by their stretch; pending draws nothing of its own
  return t.at === "keep" ? `seam:${L}:keep:${t.lo}-${t.hi}` : `seam:${L}:pending`;
}

/** The parts of the view that follow the target (index.html:1260–1335). */
function targetPart(
  f: Pick<Frame, "geo" | "host" | "R" | "home" | "bump" | "bumps">,
  t: Target,
  panelId: string,
  title: string,
  prev: { value: TargetPart; barLine: Line | null } | null,
): { value: TargetPart; barLine: Line | null } {
  const isHome = t.k === "home" || (t.k === "seam" && t.at === "keep");
  const hb = f.R.get(f.home) ?? { x: 0, y: 0, w: 0, h: 0 };
  const i = MARKS.homeInset;
  const out: TargetPart = {
    home: { x: hb.x + i, y: hb.y + i, w: hb.w - 2 * i, h: hb.h - 2 * i, on: isHome },
    wash: null,
    slot: null,
    afters: [],
    keep: null,
    bar: null,
    chip: null,
  };
  if (t.k === "tab") {
    const b = f.R.get(t.group);
    const s = f.geo.strips.find((p) => p.group === t.group)?.rect;
    if (b) {
      const top = s ? s.y + s.h : b.y;
      out.wash = { x: b.x, y: top, w: b.w, h: b.y + b.h - top };
    }
    // the chip's index is a slot in the strip as drawn; in the own strip the lifted tab is still
    // there (dashed), so a slot past it is one further on
    const own = t.group === f.home ? ownIndex(f.geo.tree, f.home, panelId) : -1;
    const index = own >= 0 && t.index >= own ? t.index + 1 : t.index;
    out.chip = { group: t.group, index, title, w: f.geo.tab.w };
    return { value: out, barLine: null };
  }
  if (t.k !== "seam") return { value: out, barLine: null };
  const L = t.line;
  if (t.at === "keep") {
    const [a, b] = along(f, L, t.lo, t.hi);
    out.keep = { ...onLine(f, L, a, b, MARKS.keep), o: L.o };
    return { value: out, barLine: null };
  }
  if (t.at === "pending") return { value: out, barLine: null };
  // the solid bar on the track, and the slot growing out of the bar
  const { gap, dock, minOf, touch } = f.geo;
  const th = Math.max(touch ? MARKS.bar.touch : MARKS.bar.mouse, gap);
  const P = layoutRects(t.plan, dock, gap, floorsFor(t.plan, minOf, gap));
  const s = P.get(t.newId) as Rect;
  const h = L.o === "h";
  // the slot's edge on the seam: the one nearer the line
  const e0 = h ? s.y : s.x;
  const e1 = e0 + (h ? s.h : s.w);
  const nearLo = Math.abs(e0 - L.pos) <= Math.abs(e1 - L.pos);
  const fresh = !prev?.value.bar || prev.barLine !== L;
  out.slot = {
    ...s,
    edge: h ? (nearLo ? "top" : "bottom") : nearLo ? "left" : "right",
    fresh,
  };
  const [a, b] = along(f, L, t.cand.s, t.cand.e);
  out.bar = { ...onLine(f, L, a, b, th), o: L.o, bump: f.bump, bumps: f.bumps };
  out.afters = aftersOf(f.R, P, t.newId);
  return { value: out, barLine: L };
}

/** What a drop draws when it is chosen from a menu instead of dragged (design §6, "preview on
    focus"): the drag's own marks for that target (the slot and its bar, the neighbours'
    hairlines; or a tab target's wash and chip), without bands, tracks, reach, home or ghost.
    The slot is drawn whole at once (`fresh` false): stepping through a menu grows nothing. Null
    when the split's seam is not one of `geo.tree`'s. */
export function dropView(
  geo: DragGeometry,
  panelId: string,
  drop: Drop,
  title: string,
): Pick<OverlayView, "wash" | "slot" | "afters" | "bar" | "chip"> | null {
  const { tree, dock, gap } = geo;
  const f = {
    geo,
    host: hostOf(dock, gap),
    R: layoutRects(tree, dock, gap),
    home: leavesOf(tree).find((l) => l.tabs.includes(panelId))?.id ?? "",
    bump: 0 as const,
    bumps: 0,
  };
  let t: Target;
  if (drop.k === "tab") t = { k: "tab", group: drop.group, index: drop.index };
  else {
    const c = drop.cand;
    const L = seamLines(tree, dock, gap).find((l) => l.o === c.o && l.pos === c.pos);
    if (!L) return null;
    const sel = { anchor: c.s, lo: c.s, hi: c.e };
    t = {
      k: "seam",
      line: L,
      sel,
      lo: c.s,
      hi: c.e,
      at: "split",
      cand: c,
      plan: drop.plan,
      newId: drop.newId,
      over: 0,
    };
  }
  const v = targetPart(f, t, panelId, title, null).value;
  return {
    wash: v.wash,
    slot: v.slot && { ...v.slot, fresh: false },
    afters: v.afters,
    bar: v.bar,
    chip: v.chip,
  };
}

/** A hairline at each new edge of every group whose box changes from `now` to `next` (but
    `skip`, the slot itself), so the neighbours show where they will end (index.html:1326–1334). */
export function aftersOf(
  now: ReadonlyMap<string, Rect>,
  next: ReadonlyMap<string, Rect>,
  skip: string,
): AfterLine[] {
  const out: AfterLine[] = [];
  const n1 = MARKS.after;
  for (const [id, n] of next) {
    const o = now.get(id);
    if (!o || id === skip) continue;
    if (n.y > o.y + 1) out.push({ x: n.x, y: n.y, w: n.w, h: n1, o: "h" });
    if (n.y + n.h < o.y + o.h - 1) out.push({ x: n.x, y: n.y + n.h - n1, w: n.w, h: n1, o: "h" });
    if (n.x > o.x + 1) out.push({ x: n.x, y: n.y, w: n1, h: n.h, o: "v" });
    if (n.x + n.w < o.x + o.w - 1) out.push({ x: n.x + n.w - n1, y: n.y, w: n1, h: n.h, o: "v" });
  }
  return out;
}

function ghostOf(
  f: Frame,
  title: string,
  x: number,
  y: number,
  isVoid: boolean,
): NonNullable<OverlayView["ghost"]> {
  const { tab, viewport, touch } = f.geo;
  let gx = touch ? x - tab.w / 2 : x + GHOST_OFFSET.x;
  let gy = touch ? y - tab.h - GHOST_OFFSET_TOUCH.above : y + GHOST_OFFSET.y;
  gx = Math.max(0, Math.min(gx, viewport.w - tab.w - 2));
  gy = Math.max(0, Math.min(gy, viewport.h - tab.h - 2));
  return { title, x: gx, y: gy, void: isVoid };
}

const sameGhost = (a: OverlayView["ghost"], b: OverlayView["ghost"]) =>
  a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.void === b.void && a.title === b.title);

export function createDragMachine(deps: DragDeps) {
  let s: Session | null = null;

  function update(x: Session): void {
    const f = x.f;
    if (!f) return;
    const prev = x.target;
    // the selection this move slides on from, as `hit` picks it: the last target's on the same
    // line, else the remembered seam's while the pointer is still in its band
    const memo = f.memo && inSpan(f, f.memo.L, x.px, x.py) ? f.memo : null;
    const t = hit(f, x.panelId, prev, x.px, x.py);
    x.target = t;
    // bump: the selection reached past what the tree can make (index.html:1267). A slide past
    // the end is a new bump; a move that keeps the selection keeps it, as does one through a
    // strip's notch (the seam is still remembered); anything else clears it. Judged against the selection slid from, never against the last pointer sample's target: a
    // sample that fell in a tab strip's notch on the way (or not, when the page merged the moves
    // of a busy frame) must not decide it (#122).
    const over = t.k === "seam" && t.at === "split" ? t.over : 0;
    const from =
      t.k !== "seam"
        ? null
        : prev?.k === "seam" && prev.line === t.line
          ? prev.sel
          : memo?.L === t.line
            ? memo.sel
            : null;
    const sameLine = from !== null;
    const slid = t.k === "seam" && from !== null && (from.lo !== t.lo || from.hi !== t.hi);
    if (over !== 0 && slid) {
      f.bump = over;
      f.bumps++;
    } else if (t.k === "seam" ? over === 0 || !sameLine : f.memo === null) f.bump = 0;
    const title = deps.title(x.panelId);
    const key = `${keyOf(f, t)}|${f.bump}|${f.bumps}`;
    if (!f.part || f.part.key !== key)
      f.part = { key, ...targetPart(f, t, x.panelId, title, f.part) };
    // the hovered seam: its band (exactly its hit area) brightens; its track shows what the slide can reach
    const onL = t.k === "seam" ? t.line : null;
    let bands = f.bandsFor.get(onL);
    if (!bands) {
      bands = f.pieces.map((P) => ({ rect: P.r, on: P.L === onL }));
      f.bandsFor.set(onL, bands);
    }
    let reachT: Track[] | null = null;
    if (t.k === "seam") {
      const rk = `${f.lines.indexOf(t.line)}:${t.sel.anchor}`;
      if (!f.reachFor.has(rk)) {
        const r = reach(t.line, t.sel.anchor, evalOf(f, x.panelId));
        f.reachFor.set(rk, r ? runs(f, t.line, r, true) : null);
      }
      reachT = f.reachFor.get(rk) ?? null;
    }
    const isVoid = t.k === "none" || (t.k === "seam" && t.at === "pending");
    const ghost = ghostOf(f, title, x.px, x.py, isVoid);
    const last = x.last;
    if (
      last &&
      last.bands === bands &&
      last.reach === reachT &&
      last.home === f.part.value.home &&
      sameGhost(last.ghost, ghost)
    )
      return;
    const view: OverlayView = {
      scrims: f.scrims,
      bands,
      tracks: f.tracks,
      reach: reachT,
      ...f.part.value,
      ghost: last && sameGhost(last.ghost, ghost) ? last.ghost : ghost,
    };
    x.last = view;
    deps.render(view);
  }

  /** The session whose `end` is running, so an error inside it can still end it as a cancel. */
  let ending: Session | null = null;
  function finish(x: Session, e: DragEnd | null): void {
    s = null;
    // set before `off`, so a throw there (or in `end`) still lets `fail` end the drag
    ending = x;
    x.off();
    if (!x.begun || !e) {
      ending = null;
      return;
    }
    deps.end(e);
    ending = null;
  }
  /** The drag boundary: anything that throws inside the drag (a measure, a plan, the overlay,
      applying the drop) is logged and ends the drag as a cancel, so no listener, cursor, lifted
      tab or overlay is left behind and the next press starts fresh. */
  function fail(err: unknown): void {
    console.error("drag: ended after an error", err);
    const x = s ?? ending;
    ending = null;
    if (!x) return;
    if (s === x) {
      s = null;
      try {
        x.off();
      } catch (e) {
        console.error(e);
      }
    }
    if (!x.begun) return;
    try {
      deps.end({ kind: "cancel", panelId: x.panelId, reason: "error" });
    } catch (e) {
      console.error(e);
    }
  }
  const guard =
    <A extends unknown[]>(fn: (...a: A) => void) =>
    (...a: A): void => {
      try {
        fn(...a);
      } catch (err) {
        fail(err);
      }
    };

  const machine = {
    state(): DragState {
      if (!s) return { kind: "idle" };
      if (!s.f || !s.target) return { kind: "pressed" };
      return { kind: "dragging", target: s.target };
    },

    press: guard((e: Pointer, panelId: string, tabEl: HTMLElement): void => {
      // A press while a drag is live (a second finger, another pointer) is ignored, as in the
      // prototype (index.html:1074): it must not end the drag under the first. Before the
      // threshold nothing is drawn yet, so the new press replaces the old one quietly.
      if (s?.f) return;
      if (s) machine.cancel("pointercancel");
      // a maximised group: there is nothing on screen to drop on, so a press stays a click
      if (deps.isMaximized()) return;
      const x: Session = {
        pointerId: e.pointerId,
        panelId,
        tabEl,
        touch: e.pointerType !== undefined && e.pointerType !== "mouse",
        x0: e.clientX,
        y0: e.clientY,
        px: e.clientX,
        py: e.clientY,
        f: null,
        begun: false,
        target: null,
        last: null,
        off: () => {},
      };
      s = x;
      // Every handler acts only for its own drag: if `off` failed partway, the ones it left
      // attached must not move, release or cancel a later drag.
      const mine = () => s === x;
      x.off = deps.listen({
        move: (ev) => {
          if (mine()) machine.move(ev);
        },
        up: (ev) => {
          if (mine()) machine.release(ev);
        },
        cancel: (ev) => {
          if (mine() && ev.pointerId === x.pointerId) machine.cancel("pointercancel");
        },
        key: (ev) => {
          if (mine() && ev.key === "Escape") machine.cancel("esc");
        },
        blur: () => {
          if (mine()) machine.cancel("blur");
        },
        changed: () => {
          // before the threshold nothing is measured yet (and a tab press may activate it)
          if (mine() && x.f) machine.cancel("layout-changed");
        },
      });
    }),

    move: guard((e: Pointer): void => {
      const x = s;
      if (!x || e.pointerId !== x.pointerId) return;
      x.px = e.clientX;
      x.py = e.clientY;
      if (!x.f) {
        const need = x.touch ? DRAG_THRESHOLD.touch : DRAG_THRESHOLD.mouse;
        if (Math.hypot(x.px - x.x0, x.py - x.y0) < need) return; // a click, not a drag
        x.begun = true;
        x.f = pickUp({ ...deps.begin(x.panelId, x.tabEl), touch: x.touch }, x.panelId);
      }
      update(x);
    }),

    release: guard((e: Pointer): void => {
      const x = s;
      if (!x || e.pointerId !== x.pointerId) return;
      // a plain click: Dockview activates the tab itself
      if (!x.f || !x.target) {
        finish(x, null);
        return;
      }
      const t = x.target;
      const panelId = x.panelId;
      if (t.k === "tab") {
        finish(x, { kind: "apply", panelId, drop: { k: "tab", group: t.group, index: t.index } });
        return;
      }
      if (t.k === "seam" && t.at === "split") {
        finish(x, {
          kind: "apply",
          panelId,
          drop: { k: "split", plan: t.plan, newId: t.newId, cand: t.cand },
        });
        return;
      }
      const reason = t.k === "home" || (t.k === "seam" && t.at === "keep") ? "home" : "no-target";
      finish(x, { kind: "cancel", panelId, reason });
    }),

    cancel: guard((reason: CancelReason): void => {
      if (s) finish(s, { kind: "cancel", panelId: s.panelId, reason });
    }),
  };
  return machine;
}

export type DragMachine = ReturnType<typeof createDragMachine>;
