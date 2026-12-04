/* The panel-drag state machine for the track grammar (design §2, §5.4), with fake geometry: the
   prototype's Edit and Compact trees laid out in a fake dock, fake tab strips, the real planner.

     idle → pressed → (threshold) → dragging(none | home | tab | seam) → idle */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type DockLeaf,
  type DockSplit,
  type DockTree,
  layoutRects,
  leavesOf,
  type MinOf,
  type Rect,
  shape,
} from "../../src/ui/layout/dock-tree.js";
import {
  BAND_HALF,
  createDragMachine,
  DRAG_THRESHOLD,
  type DragDeps,
  type DragEnd,
  type DragGeometry,
  type DragHandlers,
  EDGE_HIT_TOUCH_SCALE,
  GHOST_OFFSET,
  GHOST_OFFSET_TOUCH,
  HOME_HYSTERESIS,
  type OverlayView,
  type Target,
} from "../../src/ui/layout/drag.js";
import { type Line, seamLines } from "../../src/ui/layout/seams.js";
import { tokenPx } from "./look-scan.js";

/** The outer span line's hit lane for a mouse (#94). */
const EDGE_HIT = tokenPx("--k-dock-edge-hit");

const leaf = (id: string, tabs: string[]): DockLeaf => ({
  t: "leaf",
  id,
  tabs: [...tabs],
  active: tabs[0] as string,
});
const split = (dir: "row" | "col", kids: DockTree[], sizes: number[]): DockSplit => ({
  t: "split",
  dir,
  kids,
  sizes,
});
// The prototype's trees (test-tree.cjs).
const edit = () =>
  split(
    "col",
    [
      split(
        "row",
        [leaf("g2", ["problems"]), leaf("g1", ["preview"]), leaf("g3", ["inspector"])],
        [0.2, 0.56, 0.24],
      ),
      leaf("g4", ["timeline"]),
    ],
    [0.7, 0.3],
  );
const compact = () =>
  split(
    "col",
    [
      split("row", [leaf("g2", ["problems", "inspector"]), leaf("g1", ["preview"])], [0.3, 0.7]),
      leaf("g4", ["timeline"]),
    ],
    [0.68, 0.32],
  );
const lone = () => leaf("g1", ["preview"]);

/** The dock's content box (the area the groups lie in) and its gutter. */
const GAP = 4;
const AREA: Rect = { x: 4, y: 36, w: 1272, h: 720 };
const STRIP_H = 28;
const TAB_W = 80;
const MIN60: MinOf = () => ({ width: 60, height: 60 });

type Opts = { touch?: boolean; minOf?: MinOf; edgeHit?: number };

function geometry(tree: DockTree, opts: Opts = {}): DragGeometry {
  const R = layoutRects(tree, AREA, GAP);
  return {
    dock: AREA,
    tree,
    gap: GAP,
    edgeHit: opts.edgeHit ?? EDGE_HIT,
    strips: leavesOf(tree).map((l) => {
      const b = R.get(l.id) as Rect;
      return {
        group: l.id,
        rect: { x: b.x, y: b.y, w: b.w, h: STRIP_H },
        mids: l.tabs.map((_, i) => b.x + TAB_W / 2 + TAB_W * i),
      };
    }),
    touch: opts.touch ?? false,
    minOf: opts.minOf ?? MIN60,
    tab: { w: TAB_W, h: STRIP_H },
    viewport: { w: 1280, h: 800 },
  };
}

function setup(tree: DockTree = edit(), opts: Opts = {}) {
  const views: (OverlayView | null)[] = [];
  const ends: DragEnd[] = [];
  let handlers: DragHandlers | null = null;
  const off = vi.fn();
  const geo = geometry(tree, opts);
  let maximized = false;
  const deps: DragDeps = {
    begin: vi.fn(() => geo),
    title: (id) => id[0]?.toUpperCase() + id.slice(1),
    isMaximized: () => maximized,
    render: vi.fn((v: OverlayView | null) => {
      views.push(v);
    }),
    end: (e) => ends.push(e),
    listen: (h) => {
      handlers = h;
      return off;
    },
  };
  const m = createDragMachine(deps);
  const type = opts.touch ? "touch" : "mouse";
  const pt = (x: number, y: number, pointerId = 1) => ({
    pointerId,
    pointerType: type,
    clientX: x,
    clientY: y,
  });
  const tabEl = {} as HTMLElement;
  const R = layoutRects(tree, AREA, GAP);
  const box = (g: string) => R.get(g) as Rect;
  /** Press on panel `pid`'s tab, then cross the threshold inside its own strip. */
  const pick = (pid: string) => {
    const g = leavesOf(tree).find((l) => l.tabs.includes(pid)) as DockLeaf;
    const b = box(g.id);
    const x = b.x + TAB_W / 2 + TAB_W * g.tabs.indexOf(pid);
    const y = b.y + STRIP_H / 2;
    m.press(pt(x, y), pid, tabEl);
    m.move(pt(x + 10, y));
  };
  const target = (): Target => {
    const s = m.state();
    if (s.kind !== "dragging") throw new Error(`not dragging: ${s.kind}`);
    return s.target;
  };
  const view = () => views.at(-1) ?? null;
  const h = () => {
    if (!handlers) throw new Error("not listening");
    return handlers;
  };
  return {
    m,
    deps,
    geo,
    views,
    ends,
    off,
    pt,
    pick,
    target,
    view,
    h,
    box,
    setMaximized: (v: boolean) => {
      maximized = v;
    },
  };
}

/** The seam lines the machine works on (the real planner's). */
const lines = (tree: DockTree): Line[] => seamLines(tree, AREA, GAP);
const hLine = (tree: DockTree, pos: (l: Line) => boolean) =>
  lines(tree).find((l) => l.o === "h" && pos(l)) as Line;
/** The seam between the top row and the Timeline in Edit and Compact. */
const yTopOf = (tree: DockTree) =>
  hLine(tree, (l) => l.pos > AREA.y + 10 && l.pos < AREA.y + AREA.h - 10).pos;
/** The seam between Problems and Preview (Edit), as a vertical line. */
const xSeam = (tree: DockTree) =>
  (lines(tree).find((l) => l.o === "v" && l.pos > AREA.x + 10 && l.pos < AREA.x + 400) as Line).pos;
const inside = (r: Rect, x: number, y: number) =>
  x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
const overlap = (a: Rect, b: Rect) =>
  Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.5 &&
  Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.5;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("drag: starting", () => {
  it("the threshold is 4 px for a mouse and 6 px for touch or pen", () => {
    expect(DRAG_THRESHOLD).toEqual({ mouse: 4, touch: 6 });
    for (const touch of [false, true]) {
      const t = setup(edit(), { touch });
      const need = touch ? 6 : 4;
      t.m.press(t.pt(100, 50), "problems", {} as HTMLElement);
      t.m.move(t.pt(100 + need - 0.1, 50));
      expect(t.m.state().kind, `touch ${touch}`).toBe("pressed");
      expect(t.deps.begin).not.toHaveBeenCalled();
      t.m.move(t.pt(100 + need, 50));
      expect(t.m.state().kind, `touch ${touch}`).toBe("dragging");
      expect(t.deps.begin).toHaveBeenCalledTimes(1);
    }
  });

  it("a pen counts as touch; a pointer with no type as a mouse", () => {
    const t = setup(edit(), { touch: true });
    t.m.press(
      { pointerId: 1, pointerType: "pen", clientX: 100, clientY: 50 },
      "problems",
      {} as HTMLElement,
    );
    t.m.move({ pointerId: 1, pointerType: "pen", clientX: 105, clientY: 50 });
    expect(t.m.state().kind).toBe("pressed");
    const u = setup();
    u.m.press({ pointerId: 1, clientX: 100, clientY: 50 }, "problems", {} as HTMLElement);
    u.m.move({ pointerId: 1, clientX: 104, clientY: 50 });
    expect(u.m.state().kind).toBe("dragging");
  });

  it("under the threshold a release is a click: nothing begins, renders or ends", () => {
    const t = setup();
    t.m.press(t.pt(100, 50), "problems", {} as HTMLElement);
    t.m.move(t.pt(102, 51));
    t.m.release(t.pt(102, 51));
    expect(t.m.state().kind).toBe("idle");
    expect(t.deps.begin).not.toHaveBeenCalled();
    expect(t.views).toEqual([]);
    expect(t.ends).toEqual([]);
    expect(t.off).toHaveBeenCalled();
  });

  it("a tab press in a maximised group never drags", () => {
    const t = setup();
    t.setMaximized(true);
    t.m.press(t.pt(100, 50), "problems", {} as HTMLElement);
    t.m.move(t.pt(300, 300));
    t.m.release(t.pt(300, 300));
    expect(t.m.state().kind).toBe("idle");
    expect(t.deps.begin).not.toHaveBeenCalled();
    expect(t.views).toEqual([]);
    expect(t.ends).toEqual([]);
  });

  it("at pick-up: a scrim over each body below its strip, the dashed home 2 px inside the own group", () => {
    const t = setup();
    t.pick("preview");
    const v = t.view() as OverlayView;
    const g1 = t.box("g1");
    expect(v.scrims).toHaveLength(4);
    expect(v.scrims).toContainEqual({ x: g1.x, y: g1.y + STRIP_H, w: g1.w, h: g1.h - STRIP_H });
    expect(v.home).toEqual({ x: g1.x + 2, y: g1.y + 2, w: g1.w - 4, h: g1.h - 4, on: true });
    expect(v.ghost).toMatchObject({ title: "Preview", void: false });
  });

  it("the ghost follows the pointer (mouse: right and down; touch: centred above the finger), clamped to the window", () => {
    const t = setup();
    t.pick("preview");
    t.m.move(t.pt(600, 300));
    expect(t.view()?.ghost).toMatchObject({ x: 600 + GHOST_OFFSET.x, y: 300 + GHOST_OFFSET.y });
    t.m.move(t.pt(1279, 799));
    expect(t.view()?.ghost).toMatchObject({ x: 1280 - TAB_W - 2, y: 800 - STRIP_H - 2 });
    const u = setup(edit(), { touch: true });
    u.pick("preview");
    u.m.move(u.pt(600, 300));
    expect(u.view()?.ghost).toMatchObject({
      x: 600 - TAB_W / 2,
      y: 300 - STRIP_H - GHOST_OFFSET_TOUCH.above,
    });
  });
});

describe("drag: what is drawn at pick-up", () => {
  it("bands never overlap a tab strip or the gutter beside it", () => {
    for (const [name, tree] of [
      ["edit", edit()],
      ["compact", compact()],
    ] as const) {
      for (const pid of leavesOf(tree).flatMap((l) => l.tabs)) {
        const t = setup(tree);
        t.pick(pid);
        const v = t.view() as OverlayView;
        expect(v.bands.length, `${name} ${pid}`).toBeGreaterThan(0);
        for (const s of t.geo.strips) {
          const cut = {
            x: s.rect.x - GAP - 1.5,
            y: s.rect.y,
            w: s.rect.w + 2 * GAP + 3,
            h: s.rect.h,
          };
          for (const b of v.bands) expect(overlap(b.rect, cut), `${name} ${pid}`).toBe(false);
        }
      }
    }
  });

  it("the top dock edge has no track and no band", () => {
    const t = setup();
    t.pick("timeline");
    const v = t.view() as OverlayView;
    expect(v.tracks.filter((k) => k.o === "h" && k.line.y < AREA.y + 2)).toEqual([]);
    // the top gutter, in the middle of the dock: nothing to aim at
    t.m.move(t.pt(640, AREA.y - 2));
    expect(t.target()).toEqual({ k: "none" });
  });

  it("touch comes from the press alone, whatever the measured geometry says", () => {
    // the geometry is measured for a mouse; the press is a pen: the bands are the touch ones
    const t = setup(edit(), { touch: false });
    const g = t.box("g4");
    const y = g.y + STRIP_H / 2;
    t.m.press(
      { pointerId: 1, pointerType: "pen", clientX: g.x + 20, clientY: y },
      "timeline",
      {} as HTMLElement,
    );
    t.m.move({ pointerId: 1, pointerType: "pen", clientX: g.x + 30, clientY: y });
    const x = xSeam(edit());
    const b = (t.view() as OverlayView).bands.find(
      (p) => p.rect.w < p.rect.h && inside(p.rect, x, 300),
    );
    expect(b?.rect.w).toBe(2 * BAND_HALF.touch);
  });

  it("bands are ±9 px for a mouse and ±14 px for touch", () => {
    expect(BAND_HALF).toEqual({ mouse: 9, touch: 14 });
    for (const touch of [false, true]) {
      const t = setup(edit(), { touch });
      t.pick("timeline");
      const x = xSeam(edit());
      const v = t.view() as OverlayView;
      const b = v.bands.find((p) => p.rect.w < p.rect.h && inside(p.rect, x, 300)) as {
        rect: Rect;
      };
      expect(b.rect.w).toBe(2 * (touch ? 14 : 9));
      expect(b.rect.x).toBe(x - (touch ? 14 : 9));
    }
  });

  it("an unchanged frame does not render again", () => {
    const t = setup();
    t.pick("timeline");
    t.m.move(t.pt(500, 300));
    const n = (t.deps.render as ReturnType<typeof vi.fn>).mock.calls.length;
    t.m.move(t.pt(500, 300));
    expect(t.deps.render).toHaveBeenCalledTimes(n);
  });

  it("static layers keep their identity from frame to frame", () => {
    const t = setup();
    t.pick("timeline");
    const a = t.view() as OverlayView;
    t.m.move(t.pt(500, 300));
    const b = t.view() as OverlayView;
    expect(b.scrims).toBe(a.scrims);
    expect(b.tracks).toBe(a.tracks);
  });
});

describe("drag: hit order", () => {
  it("outside the dock: none, and the ghost goes void", () => {
    const t = setup();
    t.pick("timeline");
    t.m.move(t.pt(640, 10));
    expect(t.target()).toEqual({ k: "none" });
    expect(t.view()?.ghost?.void).toBe(true);
    expect(t.view()?.home.on).toBe(false);
  });

  it("the own strip is home; another strip is a tab target, its index from the midpoints", () => {
    const tree = compact();
    const t = setup(tree);
    t.pick("timeline");
    const g4 = t.box("g4");
    t.m.move(t.pt(g4.x + 300, g4.y + 5));
    expect(t.target()).toEqual({ k: "home" });
    expect(t.view()?.home.on).toBe(true);
    const g2 = t.box("g2");
    // problems | inspector: mids at +40 and +120
    t.m.move(t.pt(g2.x + 20, g2.y + 10));
    expect(t.target()).toEqual({ k: "tab", group: "g2", index: 0 });
    t.m.move(t.pt(g2.x + 60, g2.y + 10));
    expect(t.target()).toEqual({ k: "tab", group: "g2", index: 1 });
    t.m.move(t.pt(g2.x + 200, g2.y + 10));
    expect(t.target()).toEqual({ k: "tab", group: "g2", index: 2 });
    const v = t.view() as OverlayView;
    expect(v.chip).toEqual({ group: "g2", index: 2, title: "Timeline", w: TAB_W });
    expect(v.wash).toEqual({ x: g2.x, y: g2.y + STRIP_H, w: g2.w, h: g2.h - STRIP_H });
    expect(v.slot).toBeNull();
    expect(v.bar).toBeNull();
  });

  it("the own strip of a group of two: another place is a reorder, the tab's own place is home", () => {
    const tree = compact();
    const t = setup(tree);
    const g2 = t.box("g2");
    // problems | inspector: mids at +40 and +120; Inspector is lifted, so only Problems' mid counts
    t.pick("inspector");
    t.m.move(t.pt(g2.x + 20, g2.y + 10));
    expect(t.target()).toEqual({ k: "tab", group: "g2", index: 0 });
    let v = t.view() as OverlayView;
    // the chip and the room are the cross-group ones; drawn before Problems (strip slot 0)
    expect(v.chip).toEqual({ group: "g2", index: 0, title: "Inspector", w: TAB_W });
    expect(v.home.on).toBe(false);
    expect(v.wash).toEqual({ x: g2.x, y: g2.y + STRIP_H, w: g2.w, h: g2.h - STRIP_H });
    // over its own place (after Problems): home, no chip
    t.m.move(t.pt(g2.x + 60, g2.y + 10));
    expect(t.target()).toEqual({ k: "home" });
    t.m.move(t.pt(g2.x + 200, g2.y + 10));
    expect(t.target()).toEqual({ k: "home" });
    expect(t.view()?.chip).toBeNull();
    expect(t.view()?.home.on).toBe(true);
    t.m.release(t.pt(g2.x + 200, g2.y + 10));
    expect(t.ends.at(-1)).toEqual({ kind: "cancel", panelId: "inspector", reason: "home" });

    // Problems, first: left of Inspector's mid is its own place; past it is after Inspector
    const u = setup(tree);
    u.pick("problems");
    u.m.move(u.pt(g2.x + 100, g2.y + 10));
    expect(u.target()).toEqual({ k: "home" });
    u.m.move(u.pt(g2.x + 200, g2.y + 10));
    expect(u.target()).toEqual({ k: "tab", group: "g2", index: 1 });
    v = u.view() as OverlayView;
    // the drop index counts the tabs without Problems; the chip sits after Inspector (strip slot 2)
    expect(v.chip).toEqual({ group: "g2", index: 2, title: "Problems", w: TAB_W });
    u.m.release(u.pt(g2.x + 200, g2.y + 10));
    expect(u.ends.at(-1)).toEqual({
      kind: "apply",
      panelId: "problems",
      drop: { k: "tab", group: "g2", index: 1 },
    });
  });

  it("the own strip of a group of three: the index skips the lifted tab, the chip's slot counts it", () => {
    const tree = split(
      "col",
      [
        split(
          "row",
          [leaf("g2", ["problems", "inspector", "checks"]), leaf("g1", ["preview"])],
          [0.3, 0.7],
        ),
        leaf("g4", ["timeline"]),
      ],
      [0.68, 0.32],
    );
    const t = setup(tree);
    const g2 = t.box("g2");
    const y = g2.y + 10;
    // problems | inspector | checks: mids at +40, +120 and +200; Inspector (the middle) is lifted
    t.pick("inspector");
    // past Checks' mid: after Checks (index 2 without Inspector), the chip at the strip's end
    t.m.move(t.pt(g2.x + 220, y));
    expect(t.target()).toEqual({ k: "tab", group: "g2", index: 2 });
    expect(t.view()?.chip).toEqual({ group: "g2", index: 3, title: "Inspector", w: TAB_W });
    // between Problems and Inspector, and between Inspector and Checks: its own place, home
    t.m.move(t.pt(g2.x + 80, y));
    expect(t.target()).toEqual({ k: "home" });
    expect(t.view()?.chip).toBeNull();
    t.m.move(t.pt(g2.x + 180, y));
    expect(t.target()).toEqual({ k: "home" });
    // before Problems: first, the chip before Problems
    t.m.move(t.pt(g2.x + 20, y));
    expect(t.target()).toEqual({ k: "tab", group: "g2", index: 0 });
    expect(t.view()?.chip).toEqual({ group: "g2", index: 0, title: "Inspector", w: TAB_W });
    t.m.release(t.pt(g2.x + 20, y));
    expect(t.ends.at(-1)).toEqual({
      kind: "apply",
      panelId: "inspector",
      drop: { k: "tab", group: "g2", index: 0 },
    });

    // Problems (first) between Inspector and Checks: index 1 without it, the chip mid-strip at
    // slot 2 (Problems is still drawn, dashed, at slot 0)
    const u = setup(tree);
    u.pick("problems");
    u.m.move(u.pt(g2.x + 160, y));
    expect(u.target()).toEqual({ k: "tab", group: "g2", index: 1 });
    expect(u.view()?.chip).toEqual({ group: "g2", index: 2, title: "Problems", w: TAB_W });
    u.m.release(u.pt(g2.x + 160, y));
    expect(u.ends.at(-1)).toEqual({
      kind: "apply",
      panelId: "problems",
      drop: { k: "tab", group: "g2", index: 1 },
    });
  });

  it("a band beats the panel body under it", () => {
    const t = setup();
    t.pick("timeline");
    const x = xSeam(edit());
    t.m.move(t.pt(x + 6, 300)); // inside Preview's box, within 9 px of the seam
    const tg = t.target();
    expect(tg.k).toBe("seam");
    expect(tg.k === "seam" && tg.line.o).toBe("v");
  });

  it("another panel's body adds it as that group's last tab", () => {
    const t = setup();
    t.pick("timeline");
    t.m.move(t.pt(640, 300)); // the middle of Preview
    expect(t.target()).toEqual({ k: "tab", group: "g1", index: 1 });
    expect(t.view()?.chip).toEqual({ group: "g1", index: 1, title: "Timeline", w: TAB_W });
  });

  it("the own body is home, with 8 px of hysteresis before it is left", () => {
    expect(HOME_HYSTERESIS).toBe(8);
    const t = setup(lone());
    t.pick("preview");
    t.m.move(t.pt(640, 400));
    expect(t.target()).toEqual({ k: "home" });
    t.m.move(t.pt(AREA.x - 3, 400)); // the outer gutter: still home
    expect(t.target()).toEqual({ k: "home" });
    // entered fresh, the same point is nothing
    const u = setup(lone());
    u.pick("preview");
    u.m.move(u.pt(640, 10)); // outside
    u.m.move(u.pt(AREA.x - 3, 400));
    expect(u.target()).toEqual({ k: "none" });
  });

  it("a lone dock only ever shows home: no bands, no tracks", () => {
    const t = setup(lone());
    t.pick("preview");
    const v = t.view() as OverlayView;
    expect(v.bands).toEqual([]);
    expect(v.tracks).toEqual([]);
  });

  it("a gutter beside a strip is nothing", () => {
    const t = setup();
    t.pick("timeline");
    t.m.move(t.pt(xSeam(edit()), AREA.y + 10));
    expect(t.target()).toEqual({ k: "none" });
  });
});

describe("drag: seams", () => {
  const tree = edit();
  const yTop = yTopOf(tree);
  const y = yTop - 3; // the upper half of the band (the lower half is cut by Timeline's strip)

  it("where two bands cross, a fresh entry takes the nearer line", () => {
    const t = setup(tree);
    t.pick("timeline");
    t.m.move(t.pt(xSeam(tree), y));
    const tg = t.target();
    expect(tg.k === "seam" && tg.line.o).toBe("v");
  });

  it("where two bands cross, the seam being slid along wins", () => {
    const t = setup(tree);
    t.pick("timeline");
    t.m.move(t.pt(500, y));
    t.m.move(t.pt(xSeam(tree), y));
    const tg = t.target();
    expect(tg.k === "seam" && tg.line.o).toBe("h");
  });

  it("sliding through a strip's notch keeps the entry point (the strip still wins there)", () => {
    const t = setup(tree);
    t.pick("problems");
    const right = AREA.x + AREA.w;
    const x = right - 5;
    const g3 = t.box("g3");
    const g4 = t.box("g4");
    t.m.move(t.pt(x, g3.y + g3.h / 2)); // right edge, beside Inspector
    const a = t.target();
    expect(a.k === "seam" && a.sel.anchor).toBe(0);
    t.m.move(t.pt(x, g4.y + 10)); // Timeline's strip: a tab target
    expect(t.target()).toMatchObject({ k: "tab", group: "g4" });
    t.m.move(t.pt(x, g4.y + g4.h / 2)); // back on the band below the notch
    const b = t.target();
    expect(b.k === "seam" && b.sel).toMatchObject({ anchor: 0, lo: 0, hi: 1 });
    // a fresh entry there anchors on its own segment
    const u = setup(tree);
    u.pick("problems");
    u.m.move(u.pt(x, g4.y + g4.h / 2));
    const c = u.target();
    expect(c.k === "seam" && c.sel.anchor).toBe(1);
  });

  it("pointer side: picked on entry, kept within half a band, switched past it", () => {
    const t = setup(tree);
    t.pick("timeline");
    const x = xSeam(tree);
    const side = () => {
      const tg = t.target();
      return tg.k === "seam" ? tg.sel.side : undefined;
    };
    t.m.move(t.pt(x - 3, 300));
    expect(side()).toBe(-1);
    t.m.move(t.pt(x + 3, 300)); // within half a band (4.5 px) of the other side
    expect(side()).toBe(-1);
    t.m.move(t.pt(x + 6, 300));
    expect(side()).toBe(1);
  });

  it("slide selection runs from the entry segment to the pointer's, with no memory past the anchor", () => {
    const t = setup(tree);
    t.pick("timeline");
    t.m.move(t.pt(500, y)); // under Preview
    const sel = () => {
      const tg = t.target();
      return tg.k === "seam" ? { anchor: tg.sel.anchor, lo: tg.lo, hi: tg.hi } : null;
    };
    expect(sel()).toEqual({ anchor: 1, lo: 1, hi: 1 });
    t.m.move(t.pt(1100, y));
    expect(sel()).toEqual({ anchor: 1, lo: 1, hi: 2 });
    t.m.move(t.pt(100, y));
    expect(sel()).toEqual({ anchor: 1, lo: 0, hi: 1 });
  });

  it("on a seam: the bar on the track, the slot growing out of it, the neighbours' hairlines", () => {
    const t = setup(tree);
    t.pick("timeline");
    t.m.move(t.pt(500, y));
    const tg = t.target();
    if (tg.k !== "seam" || tg.at !== "split") throw new Error("expected a split");
    expect(shape(tg.plan)).not.toBe(shape(tree));
    const v = t.view() as OverlayView;
    const R = layoutRects(tg.plan, AREA, GAP);
    const s = R.get(tg.newId) as Rect;
    expect(v.slot).toMatchObject({ ...s, edge: "top", fresh: true });
    // the bar is as thick as the gutter (at least 4 px), centred on the seam, over Preview's stretch
    const g1 = t.box("g1");
    // (seams sit on a half-px grid, so the bar's ends are within half a px of the panel's edges)
    const bar = v.bar as NonNullable<OverlayView["bar"]>;
    expect(bar).toMatchObject({ y: yTop - 2, h: 4, o: "h", bump: 0, bumps: 0 });
    expect(Math.abs(bar.x - g1.x)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(bar.x + bar.w - (g1.x + g1.w))).toBeLessThanOrEqual(0.5);
    expect(v.keep).toBeNull();
    expect(v.home.on).toBe(false);
    // the slot fills the space Timeline leaves: no neighbour's edge moves in, so no hairline
    expect(v.afters).toEqual([]);
    // the hovered band is on; its reach is drawn with caps
    expect(v.bands.some((b) => b.on)).toBe(true);
    expect(v.reach?.length).toBeGreaterThan(0);
    for (const r of v.reach ?? []) expect(r.caps).toHaveLength(2);
    for (const r of v.tracks) expect(r.caps).toEqual([]);
    // sliding on: the slot is no longer fresh
    t.m.move(t.pt(1100, y));
    expect(t.view()?.slot?.fresh).toBe(false);
  });

  it("a slot that opens into a neighbour draws a hairline at that neighbour's new edge", () => {
    const t = setup(tree);
    t.pick("inspector");
    t.m.move(t.pt(500, y)); // above the seam under Preview: the slot opens into Preview
    const tg = t.target();
    if (tg.k !== "seam" || tg.at !== "split") throw new Error("expected a split");
    const v = t.view() as OverlayView;
    expect(v.slot?.edge).toBe("bottom");
    const P = layoutRects(tg.plan, AREA, GAP);
    const pv = P.get("g1") as Rect;
    expect(pv.y + pv.h).toBeLessThan(t.box("g1").y + t.box("g1").h - 1);
    expect(v.afters).toContainEqual({ x: pv.x, y: pv.y + pv.h - 1, w: pv.w, h: 1, o: "h" });
    // and only edges that moved in get one
    for (const a of v.afters) expect(a.w === 1 || a.h === 1).toBe(true);
  });

  it("dashed keep exactly when the span is today's layout", () => {
    const t = setup(tree);
    t.pick("timeline");
    t.m.move(t.pt(100, y));
    expect(t.view()?.keep).toBeNull();
    t.m.move(t.pt(500, y));
    expect(t.view()?.keep).toBeNull();
    t.m.move(t.pt(1100, y)); // full width: today's layout
    const tg = t.target();
    expect(tg.k === "seam" && tg.at).toBe("keep");
    const v = t.view() as OverlayView;
    expect(v.keep).toMatchObject({ o: "h", h: 2 });
    expect(v.slot).toBeNull();
    expect(v.bar).toBeNull();
    expect(v.home.on).toBe(true);
  });

  it("pending: a band where nothing opens from this entry point lights only the band", () => {
    // Timeline needs 400 px of width: under Problems alone is too narrow, Problems + Preview is not
    const minOf: MinOf = (p) => ({ width: p === "timeline" ? 400 : 60, height: 60 });
    const t = setup(tree, { minOf });
    t.pick("timeline");
    t.m.move(t.pt(100, y));
    const tg = t.target();
    expect(tg.k === "seam" && tg.at).toBe("pending");
    const v = t.view() as OverlayView;
    expect(v.bands.some((b) => b.on)).toBe(true);
    expect(v.slot).toBeNull();
    expect(v.bar).toBeNull();
    expect(v.keep).toBeNull();
    expect(v.ghost?.void).toBe(true);
  });
});

describe("drag: the outer span line's taller hit lane (#94)", () => {
  const tree = edit();
  /** The whole dock, outer gutter included. */
  const HOST = {
    x: AREA.x - GAP,
    y: AREA.y - GAP,
    r: AREA.x + AREA.w + GAP,
    b: AREA.y + AREA.h + GAP,
  };
  const yTop = yTopOf(tree);
  const lineOf = (t: ReturnType<typeof setup>) => {
    const tg = t.target();
    if (tg.k !== "seam") throw new Error(`expected a seam, got ${JSON.stringify(tg)}`);
    return tg.line;
  };
  const leftEdge = (l: Line) => l.o === "v" && l.pos <= AREA.x + 1;
  const bottomEdge = (l: Line) => l.o === "h" && l.pos >= AREA.y + AREA.h - 1;

  it("the lane is the --k-dock-edge-hit token for a mouse, scaled for touch, and at least a seam's band", () => {
    expect(EDGE_HIT).toBeGreaterThanOrEqual(2 * BAND_HALF.mouse);
    expect(EDGE_HIT_TOUCH_SCALE).toBe(BAND_HALF.touch / BAND_HALF.mouse);
  });

  it("the left, right and bottom edges' bands grow inward from the window's dock edge to the lane", () => {
    for (const touch of [false, true]) {
      const lane = touch ? Math.round(EDGE_HIT * EDGE_HIT_TOUCH_SCALE) : EDGE_HIT;
      const t = setup(tree, { touch });
      t.pick("inspector");
      const bands = (t.view() as OverlayView).bands.map((b) => b.rect);
      const left = bands.filter((b) => b.h > b.w && b.x === HOST.x);
      const right = bands.filter((b) => b.h > b.w && b.x + b.w === HOST.r);
      const bottom = bands.filter((b) => b.w > b.h && b.y + b.h === HOST.b);
      for (const [name, side] of [
        ["left", left],
        ["right", right],
        ["bottom", bottom],
      ] as const) {
        expect(side.length, `${name} ${touch}`).toBeGreaterThan(0);
        for (const b of side) expect(name === "bottom" ? b.h : b.w, `${name} ${touch}`).toBe(lane);
      }
      // an inner seam's band keeps its size
      const x = xSeam(tree);
      const inner = bands.find((b) => b.w < b.h && inside(b, x, 300)) as Rect;
      expect(inner.w).toBe(2 * (touch ? BAND_HALF.touch : BAND_HALF.mouse));
    }
  });

  it("deep in the lane (past the old 18 px) is the edge line, with the same drop as near the edge", () => {
    const t = setup(tree);
    t.pick("inspector");
    t.m.move(t.pt(HOST.x + 10, 300));
    const near = t.target();
    expect(leftEdge(lineOf(t))).toBe(true);
    const u = setup(tree);
    u.pick("inspector");
    u.m.move(u.pt(HOST.x + EDGE_HIT - 2, 300));
    expect(leftEdge(lineOf(u))).toBe(true);
    expect(u.target()).toEqual(near);
    // just past the lane: Problems' body again
    const w = setup(tree);
    w.pick("inspector");
    w.m.move(w.pt(HOST.x + EDGE_HIT + 2, 300));
    expect(w.target()).toEqual({ k: "tab", group: "g2", index: 1 });
    // the bottom edge, deep in its lane over Timeline's body
    const b = setup(tree);
    b.pick("inspector");
    b.m.move(b.pt(640, HOST.b - EDGE_HIT + 2));
    expect(bottomEdge(lineOf(b))).toBe(true);
  });

  it("the drawn marks do not change with the lane: the same tracks for any lane size", () => {
    const views = [2 * BAND_HALF.mouse, EDGE_HIT].map((edgeHit) => {
      const t = setup(tree, { edgeHit });
      t.pick("inspector");
      t.m.move(t.pt(HOST.x + 10, 300));
      return t.view() as OverlayView;
    });
    const [a, b] = views as [OverlayView, OverlayView];
    expect(b.tracks).toEqual(a.tracks);
    expect(b.reach).toEqual(a.reach);
    expect(b.bar).toEqual(a.bar);
    expect(b.slot).toEqual(a.slot);
  });

  /** In the crossing of the left lane and the seam above Timeline, 3 px above the seam and well
      away from the edge's drawn line (the middle of the outer gutter), whatever the lane's size. */
  const nearSeam = () => ({ x: HOST.x + EDGE_HIT - 6, y: yTop - 3 });
  /** In the same crossing, ~1 px from the edge's drawn line and 8 px above the seam. */
  const nearEdge = { x: HOST.x + 3, y: yTop - 8 };
  /** The point lies in both a left-lane piece and a band of the seam above Timeline (no vacuous pass). */
  const inBoth = (t: ReturnType<typeof setup>, p: { x: number; y: number }) => {
    const bands = (t.view() as OverlayView).bands.map((b) => b.rect);
    const lane = bands.some((b) => b.h > b.w && b.x === HOST.x && inside(b, p.x, p.y));
    const seam = bands.some(
      (b) => b.w > b.h && b.x === HOST.x && b.w > EDGE_HIT && inside(b, p.x, p.y),
    );
    return lane && seam;
  };

  it("where the lane crosses a seam's band, a fresh entry takes the nearer line", () => {
    // the left lane crosses the band of the seam above Timeline (its upper half: Timeline's strip
    // is cut out below it)
    const t = setup(tree);
    t.pick("inspector");
    const p = nearSeam();
    expect(inBoth(t, p)).toBe(true);
    expect(inBoth(t, nearEdge)).toBe(true);
    t.m.move(t.pt(p.x, p.y));
    expect(lineOf(t).o).toBe("h");
    expect(lineOf(t).pos).toBe(yTop);
    const u = setup(tree);
    u.pick("inspector");
    u.m.move(u.pt(nearEdge.x, nearEdge.y));
    expect(leftEdge(lineOf(u))).toBe(true);
  });

  it("where the lane crosses a seam's band, the line being slid along keeps it", () => {
    // down the left edge into the crossing, near the seam: still the edge
    const t = setup(tree);
    t.pick("inspector");
    t.m.move(t.pt(HOST.x + EDGE_HIT / 2, 300));
    t.m.move(t.pt(nearSeam().x, nearSeam().y));
    expect(leftEdge(lineOf(t))).toBe(true);
    // along the seam into the crossing, near the edge: still the seam
    const u = setup(tree);
    u.pick("inspector");
    u.m.move(u.pt(500, yTop - 3));
    u.m.move(u.pt(nearEdge.x, nearEdge.y));
    expect(lineOf(u).o).toBe("h");
  });
});

describe("drag: bump", () => {
  // Problems beside a column of Preview, Inspector and Output, with Timeline under both. On the
  // right dock edge, Inspector + Output can take a column, but Inspector + Output + Timeline is
  // no run of siblings: a slide from Inspector down to Timeline runs past what the tree can make.
  const stacked = () =>
    split(
      "col",
      [
        split(
          "row",
          [
            leaf("g1", ["problems"]),
            split(
              "col",
              [leaf("g2", ["preview"]), leaf("g3", ["inspector"]), leaf("g4", ["output"])],
              [0.28, 0.41, 0.31],
            ),
          ],
          [0.28, 0.72],
        ),
        leaf("g5", ["timeline"]),
      ],
      [0.67, 0.33],
    );

  it("the bar nudges toward where the selection runs past what can be made, and stays at the widest", () => {
    const t = setup(stacked());
    t.pick("problems");
    const x = AREA.x + AREA.w - 5;
    const g3 = t.box("g3");
    const g4 = t.box("g4");
    const g5 = t.box("g5");
    t.m.move(t.pt(x, g3.y + g3.h / 2)); // beside Inspector
    expect(t.view()?.bar).toMatchObject({ bump: 0, bumps: 0 });
    t.m.move(t.pt(x, g4.y + g4.h / 2)); // beside Output: Inspector + Output
    const a = t.target();
    expect(a.k === "seam" && a.at === "split" && a.over).toBe(0);
    t.m.move(t.pt(x, g5.y + g5.h / 2)); // beside Timeline: past what can be made
    const b = t.target();
    expect(b.k === "seam" && b.at === "split" && b.over).toBe(1);
    const v = t.view() as OverlayView;
    // the right dock edge is a vertical seam: the nudge runs down it (the overlay's direction)
    expect(v.bar).toMatchObject({ o: "v", bump: 1, bumps: 1 });
    // the bar stays on the widest makeable span: Inspector + Output
    expect(Math.abs((v.bar?.y ?? 0) - g3.y)).toBeLessThanOrEqual(0.5);
    expect(Math.abs((v.bar?.y ?? 0) + (v.bar?.h ?? 0) - (g4.y + g4.h))).toBeLessThanOrEqual(0.5);
    // a move that changes nothing keeps the bump; a new slide past the end is a new bump
    t.m.move(t.pt(x, g5.y + g5.h / 2 + 5));
    expect(t.view()?.bar).toMatchObject({ bump: 1, bumps: 1 });
    t.m.move(t.pt(x, g4.y + g4.h / 2));
    expect(t.view()?.bar).toMatchObject({ bump: 0 });
    t.m.move(t.pt(x, g5.y + g5.h / 2));
    expect(t.view()?.bar).toMatchObject({ bump: 1, bumps: 2 });
  });

  // Issue #122: the slide from Output down to Timeline crosses Timeline's tab strip, where the
  // strip wins (a tab target). Whether a pointer sample lands there depends on how many moves the
  // page gets (Chromium merges moves on a busy frame). The bump must not: it is judged against the
  // selection being slid (kept across the notch), not against the last sample's target.
  it("bumps the same whether or not a move lands in a tab strip's notch on the way (#122)", () => {
    const bars = [true, false].map((throughStrip) => {
      const t = setup(stacked());
      t.pick("problems");
      const x = AREA.x + AREA.w - 5;
      const g3 = t.box("g3");
      const g4 = t.box("g4");
      const g5 = t.box("g5");
      t.m.move(t.pt(x, g3.y + g3.h / 2));
      t.m.move(t.pt(x, g4.y + g4.h / 2));
      if (throughStrip) {
        t.m.move(t.pt(x, g5.y + STRIP_H / 2));
        expect(t.target().k).toBe("tab");
      }
      t.m.move(t.pt(x, g5.y + g5.h / 2));
      return t.view()?.bar;
    });
    expect(bars[0]).toMatchObject({ o: "v", bump: 1, bumps: 1 });
    expect(bars[0]).toEqual(bars[1]);
  });

  // The guard for #122's class: what a slide shows may depend on where it went, never on how
  // many pointer samples the page got on the way (a busy frame merges moves into one). Seeded
  // slides along every seam (both halves of its band) and every edge the drag offers, down the
  // vertical ones and across the horizontal ones, each sample kept or merged at random: the last
  // view's bar (its bump too), slot and target must be the same as with every sample.
  it("a slide shows the same whether its moves come one by one or merged (#122)", () => {
    const tree = stacked();
    const R = layoutRects(tree, AREA, GAP);
    const right = AREA.x + AREA.w;
    const bottom = AREA.y + AREA.h;
    // [orientation, the fixed coordinate]: inner seams on both halves of their band, and each
    // edge's lane both inside the dock and in its outer gutter (the drag hits the whole dock,
    // outer gutter included: hostOf; the pointer in app-drag.test.ts slides there, past the tab
    // strips' ends)
    const lines: ["v" | "h", number][] = [
      ["v", AREA.x + 5],
      ["v", AREA.x - GAP / 2],
      ["v", right - 5],
      ["v", right + GAP / 2],
      ["h", bottom - 5],
      ["h", bottom + GAP / 2],
    ];
    for (const r of R.values()) {
      if (r.x + r.w < right - 1)
        for (const d of [-1, 1]) lines.push(["v", r.x + r.w + GAP / 2 + d]);
      if (r.y + r.h < bottom - 1)
        for (const d of [-1, 1]) lines.push(["h", r.y + r.h + GAP / 2 + d]);
    }
    // a seeded random number in [0, 1) (mulberry32), so a failing slide can be replayed
    let seed = 122;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const along = (o: "v" | "h") => {
      const out: number[] = [];
      if (o === "v") for (let y = AREA.y + STRIP_H + 4; y < bottom - 4; y += 3) out.push(y);
      else for (let x = AREA.x + 4; x < right - 4; x += 3) out.push(x);
      return out;
    };
    for (const [o, at] of lines) {
      const steps = along(o);
      const pt = (q: number): [number, number] => (o === "v" ? [at, q] : [q, at]);
      for (let run = 0; run < 8; run++) {
        const from = Math.floor(rand() * (steps.length - 2));
        const to = from + 1 + Math.floor(rand() * (steps.length - from - 1));
        const all = steps.slice(from, to + 1);
        const some = all.filter((_, i) => i === 0 || i === all.length - 1 || rand() < 0.3);
        const shown = (path: number[]) => {
          const t = setup(tree);
          t.pick("problems");
          for (const q of path) t.m.move(t.pt(...pt(q)));
          const v = t.view();
          const k = t.target();
          return {
            bar: v?.bar ?? null,
            slot: v?.slot ? { ...v.slot, fresh: undefined } : null,
            target: k.k === "seam" ? `${k.k}:${k.at}:${k.lo}-${k.hi}` : k.k,
          };
        };
        expect(shown(some), `${o} ${at}, ${some.join(" ")}`).toEqual(shown(all));
      }
    }
  });
});

describe("drag: a second press", () => {
  it("is ignored while a drag is live (the prototype's rule); the first drag goes on and drops", () => {
    const t = setup();
    t.pick("timeline");
    const x = xSeam(edit());
    t.m.move(t.pt(x, 300));
    const before = t.target();
    expect(before.k).toBe("seam");
    // a second finger on another tab
    t.m.press(t.pt(700, 50, 2), "inspector", {} as HTMLElement);
    expect(t.ends).toEqual([]);
    expect(t.m.state()).toEqual({ kind: "dragging", target: before });
    // the second pointer's moves and release do nothing
    t.m.move(t.pt(900, 400, 2));
    t.m.release(t.pt(900, 400, 2));
    expect(t.ends).toEqual([]);
    t.m.release(t.pt(x, 300));
    expect(t.ends).toHaveLength(1);
    expect(t.ends[0]).toMatchObject({ kind: "apply", panelId: "timeline" });
  });

  it("before the threshold, replaces the first press quietly", () => {
    const t = setup();
    t.m.press(t.pt(100, 50), "problems", {} as HTMLElement);
    t.m.press(t.pt(700, 50, 2), "inspector", {} as HTMLElement);
    expect(t.ends).toEqual([]);
    t.m.move(t.pt(720, 50, 2));
    expect(t.m.state().kind).toBe("dragging");
    expect(t.deps.begin).toHaveBeenCalledWith("inspector", expect.anything());
  });
});

describe("drag: ending", () => {
  const tree = edit();
  const y = yTopOf(tree) - 3;

  it("a release on a seam applies that plan", () => {
    const t = setup(tree);
    t.pick("timeline");
    t.m.move(t.pt(500, y));
    t.m.move(t.pt(1100, y));
    const tg = t.target();
    if (tg.k !== "seam" || tg.at !== "split") throw new Error("expected a split");
    t.m.release(t.pt(1100, y));
    expect(t.ends).toEqual([
      {
        kind: "apply",
        panelId: "timeline",
        drop: { k: "split", plan: tg.plan, newId: tg.newId, cand: tg.cand },
      },
    ]);
    expect(t.m.state().kind).toBe("idle");
    expect(t.off).toHaveBeenCalled();
  });

  it("a release on a strip applies the tab drop at that index", () => {
    const t = setup(tree);
    t.pick("timeline");
    const g1 = t.box("g1");
    t.m.move(t.pt(g1.x + 10, g1.y + 10));
    t.m.release(t.pt(g1.x + 10, g1.y + 10));
    expect(t.ends).toEqual([
      { kind: "apply", panelId: "timeline", drop: { k: "tab", group: "g1", index: 0 } },
    ]);
  });

  it("a release on home, on a keep or on a pending band changes nothing", () => {
    const t = setup(tree);
    t.pick("timeline");
    t.m.release(t.pt(600, t.box("g4").y + 10));
    expect(t.ends).toEqual([{ kind: "cancel", panelId: "timeline", reason: "home" }]);
    const u = setup(tree);
    u.pick("timeline");
    u.m.move(u.pt(100, y));
    u.m.move(u.pt(1100, y));
    u.m.release(u.pt(1100, y));
    expect(u.ends).toEqual([{ kind: "cancel", panelId: "timeline", reason: "home" }]);
  });

  it("a release on none cancels", () => {
    const t = setup(tree);
    t.pick("timeline");
    t.m.move(t.pt(640, 10));
    t.m.release(t.pt(640, 10));
    expect(t.ends).toEqual([{ kind: "cancel", panelId: "timeline", reason: "no-target" }]);
  });

  it.each([
    ["Esc", (h: DragHandlers) => h.key({ key: "Escape" } as KeyboardEvent), "esc"],
    ["blur", (h: DragHandlers) => h.blur(), "blur"],
    [
      "pointercancel",
      (h: DragHandlers) => h.cancel({ pointerId: 1 } as PointerEvent),
      "pointercancel",
    ],
    ["changed()", (h: DragHandlers) => h.changed(), "layout-changed"],
  ] as const)("%s → cancel", (_name, fire, reason) => {
    const t = setup(tree);
    t.pick("timeline");
    t.m.move(t.pt(500, y));
    fire(t.h());
    expect(t.ends).toEqual([{ kind: "cancel", panelId: "timeline", reason }]);
    expect(t.m.state().kind).toBe("idle");
    expect(t.off).toHaveBeenCalled();
    // a late release does nothing
    t.m.release(t.pt(500, y));
    expect(t.ends).toHaveLength(1);
  });

  it("before the threshold a layout change is ignored and other keys or pointers do nothing", () => {
    const t = setup(tree);
    t.m.press(t.pt(100, 50), "problems", {} as HTMLElement);
    t.h().changed(); // e.g. the pressed tab becoming active
    expect(t.m.state().kind).toBe("pressed");
    t.m.move(t.pt(300, 300, 2));
    expect(t.m.state().kind).toBe("pressed");
    t.m.move(t.pt(300, 300));
    t.h().key({ key: "Shift" } as KeyboardEvent);
    expect(t.m.state().kind).toBe("dragging");
  });

  it("a cancel before the drag starts ends quietly", () => {
    const t = setup(tree);
    t.m.press(t.pt(100, 50), "problems", {} as HTMLElement);
    t.h().blur();
    expect(t.m.state().kind).toBe("idle");
    expect(t.ends).toEqual([]);
  });
});

describe("drag: an error inside the drag ends it cleanly", () => {
  const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});

  it("a throw in begin: the drag ends with a cancel, stops listening, and the next press works", () => {
    const err = quiet();
    const t = setup();
    (t.deps.begin as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
      throw new Error("boom");
    });
    expect(() => t.pick("timeline")).not.toThrow();
    expect(t.ends).toEqual([{ kind: "cancel", panelId: "timeline", reason: "error" }]);
    expect(t.off).toHaveBeenCalled();
    expect(t.m.state().kind).toBe("idle");
    expect(err).toHaveBeenCalledTimes(1);
    t.m.move(t.pt(500, 300));
    expect(t.ends).toHaveLength(1);
    t.pick("timeline");
    expect(t.target()).toEqual({ k: "home" });
  });

  it("a throw in render or on release ends it the same way", () => {
    const err = quiet();
    for (const where of ["render", "release"] as const) {
      const t = setup();
      t.pick("timeline");
      if (where === "render") {
        t.deps.render = () => {
          throw new Error("render");
        };
        expect(() => t.m.move(t.pt(640, 300))).not.toThrow();
      } else {
        t.m.move(t.pt(640, 300));
        t.deps.end = vi.fn((e: DragEnd) => {
          if (e.kind === "apply") throw new Error("apply");
          t.ends.push(e);
        });
        expect(() => t.m.release(t.pt(640, 300))).not.toThrow();
      }
      expect(t.m.state().kind, where).toBe("idle");
      expect(t.off, where).toHaveBeenCalled();
      expect(t.ends.at(-1), where).toEqual({
        kind: "cancel",
        panelId: "timeline",
        reason: "error",
      });
    }
    err.mockRestore();
  });

  it("a tree changed in place after planning ends the drag as a cancel", () => {
    const err = quiet();
    const tree = edit();
    const t = setup(tree);
    t.pick("timeline");
    (tree.sizes as number[])[0] = 0.5; // breaks the planner's contract
    expect(() => t.m.move(t.pt(500, yTopOf(edit()) - 3))).not.toThrow();
    expect(t.m.state().kind).toBe("idle");
    expect(t.ends.at(-1)).toEqual({ kind: "cancel", panelId: "timeline", reason: "error" });
    err.mockRestore();
  });

  it("handlers a failed detach left behind do nothing to a later drag", () => {
    const err = quiet();
    const t = setup();
    t.pick("timeline");
    const stale = t.h();
    t.off.mockImplementationOnce(() => {
      throw new Error("off");
    });
    t.m.cancel("esc");
    const ended = t.ends.length;
    t.pick("timeline");
    expect(t.target()).toEqual({ k: "home" });
    stale.key({ key: "Escape" } as KeyboardEvent);
    stale.blur();
    stale.cancel(t.pt(30, 40));
    stale.changed();
    stale.move(t.pt(640, 300));
    stale.up(t.pt(640, 300));
    expect(t.target()).toEqual({ k: "home" });
    expect(t.ends).toHaveLength(ended);
    err.mockRestore();
  });

  it("a throw while the listeners detach still ends the drag", () => {
    const err = quiet();
    const t = setup();
    t.pick("timeline");
    t.off.mockImplementationOnce(() => {
      throw new Error("off");
    });
    expect(() => t.m.cancel("esc")).not.toThrow();
    expect(t.m.state().kind).toBe("idle");
    expect(t.ends.at(-1)).toEqual({ kind: "cancel", panelId: "timeline", reason: "error" });
    err.mockRestore();
  });
});
