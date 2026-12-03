/**
 * The drag overlay (design §5.5) draws the track grammar's view and nothing else. Views come from
 * the real drag machine on the prototype's Edit tree (fake geometry, as in layout-drag.test.ts),
 * and the overlay's markup is checked with the server renderer: there is no DOM here. What runs
 * after a render (the slot's grow, the tabs making room) is checked through its small helpers,
 * on fake elements.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type DockLeaf,
  type DockSplit,
  type DockTree,
  layoutRects,
  leavesOf,
  type Rect,
} from "../../src/ui/layout/dock-tree.js";
import {
  createDragMachine,
  type DragDeps,
  type OverlayView,
  type Target,
} from "../../src/ui/layout/drag.js";
import { cssDeclarations, tokenPx, UI_DIR } from "./look-scan.js";

let reduced = false;
vi.mock("../../src/ui/look/motion.js", () => ({
  reducedMotion: () => reduced,
  motionMs: () => 180,
}));

type Get = () => { view: unknown; returning: boolean; said: string };
let get: Get | undefined;
vi.mock("react-dom/client", () => ({
  createRoot: () => ({
    render: (el: { props: { get: Get } }) => {
      get = el.props.get;
    },
    unmount: () => {},
  }),
}));

const { boxStyle, DragLayer, growStart, makeRoom, replay, slotStart, createOverlay } = await import(
  "../../src/ui/layout/Overlay.js"
);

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
const GAP = 4;
const AREA: Rect = { x: 4, y: 36, w: 1272, h: 720 };
const STRIP_H = 28;
const TAB_W = 80;

/** Drags `panelId` over a grid of points and keeps the first view of each kind of target. */
function views(panelId = "timeline"): Record<string, OverlayView> {
  const tree = edit();
  const R = layoutRects(tree, AREA, GAP);
  const out: Record<string, OverlayView> = {};
  let last: OverlayView | null = null;
  const deps: DragDeps = {
    begin: () => ({
      dock: AREA,
      tree,
      gap: GAP,
      edgeHit: tokenPx("--k-dock-edge-hit"),
      strips: leavesOf(tree).map((l) => {
        const b = R.get(l.id) as Rect;
        return {
          group: l.id,
          rect: { x: b.x, y: b.y, w: b.w, h: STRIP_H },
          mids: l.tabs.map((_, i) => b.x + TAB_W / 2 + TAB_W * i),
        };
      }),
      minOf: () => ({ width: 60, height: 60 }),
      tab: { w: TAB_W, h: STRIP_H },
      viewport: { w: 1280, h: 800 },
    }),
    title: (id) => id[0]?.toUpperCase() + id.slice(1),
    isMaximized: () => false,
    render: (v) => {
      last = v;
    },
    end: () => {},
    listen: () => () => {},
  };
  const m = createDragMachine(deps);
  const home = R.get("g4") as Rect;
  const pt = (x: number, y: number) => ({
    pointerId: 1,
    pointerType: "mouse",
    clientX: x,
    clientY: y,
  });
  m.press(pt(home.x + 20, home.y + 10), panelId, {} as HTMLElement);
  m.move(pt(home.x + 30, home.y + 10));
  out.pickup = last as unknown as OverlayView;
  const kind = (t: Target) => (t.k === "seam" ? `seam-${t.at}` : t.k);
  for (let y = AREA.y - 10; y < AREA.y + AREA.h + 10; y += 3)
    for (let x = AREA.x - 10; x < AREA.x + AREA.w + 10; x += 7) {
      m.move(pt(x, y));
      const s = m.state();
      if (s.kind !== "dragging") continue;
      const k = kind(s.target);
      if (!out[k] && last) out[k] = last;
    }
  m.cancel("esc");
  return out;
}

interface El {
  tag: string;
  cls: string[];
  attrs: Record<string, string>;
  style: string;
}
/** The opening tags of `html`, in document order. */
function tags(html: string): El[] {
  return [...html.matchAll(/<(\w+)([^>]*)>/g)].map((m) => {
    const attrs: Record<string, string> = {};
    for (const a of (m[2] ?? "").matchAll(/([\w-]+)="([^"]*)"/g))
      attrs[a[1] as string] = a[2] as string;
    return {
      tag: m[1] as string,
      cls: (attrs.class ?? "").split(" "),
      attrs,
      style: attrs.style ?? "",
    };
  });
}
const render = (view: unknown, more: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    createElement(DragLayer, { view, returning: false, said: "", ...more } as never),
  );
const has = (e: El, c: string) => e.cls.includes(c);
const rectAttr = (r: Rect) => `${r.x},${r.y},${r.w},${r.h}`;

let V: Record<string, OverlayView>;
beforeEach(() => {
  reduced = false;
  V ??= views();
});
afterEach(() => {
  vi.useRealTimers();
  get = undefined;
});

describe("overlay: the view's layers", () => {
  it("the fixtures cover every target kind", () => {
    expect(Object.keys(V).sort()).toEqual(
      expect.arrayContaining(["home", "none", "pickup", "seam-keep", "seam-split", "tab"]),
    );
  });

  it("draws the layers bottom to top, each with its data-rect", () => {
    const v = V["seam-split"] as OverlayView;
    const els = tags(render(v)).filter(
      (e) => e.attrs["data-rect"] !== undefined || has(e, "k-drag-ghost"),
    );
    const order = [
      "k-drag-scrim",
      "k-seam-band",
      "k-seam-line",
      "k-drag-home",
      "k-drag-slot",
      "k-drag-after",
      "k-drag-bar",
      "k-drag-ghost",
    ];
    const first = order.map((c) => els.findIndex((e) => has(e, c)));
    expect(first.every((i) => i >= 0)).toBe(true);
    expect([...first].sort((a, b) => a - b)).toEqual(first);
    // every scrim, band and hairline is there, at the view's own boxes
    const at = (c: string) => els.filter((e) => has(e, c)).map((e) => e.attrs["data-rect"]);
    expect(at("k-drag-scrim")).toEqual(v.scrims.map(rectAttr));
    expect(at("k-seam-band")).toEqual(v.bands.map((b) => rectAttr(b.rect)));
    expect(at("k-drag-after")).toEqual(v.afters.map(rectAttr));
    expect(at("k-drag-bar")).toEqual([rectAttr(v.bar as Rect)]);
  });

  it("the overlay is hidden from assistive tech; the result sentence is announced outside it", () => {
    const html = render(V.pickup, { said: "Timeline now sits under Preview" });
    const els = tags(html);
    expect(els[0]).toMatchObject({ attrs: { class: "k-drag-overlay", "aria-hidden": "true" } });
    const status = els.find((e) => e.attrs.role === "status");
    expect(status).toBeDefined();
    // the live region is not inside the hidden overlay
    const overlayEnd = html.indexOf("</div>", html.lastIndexOf("k-drag-ghost"));
    expect(html.indexOf('role="status"')).toBeGreaterThan(overlayEnd);
    expect(html).toContain("Timeline now sits under Preview");
    // no view: still the live region, so a screen reader notices its text change
    expect(tags(render(null)).some((e) => e.attrs.role === "status")).toBe(true);
    expect(render(null)).not.toContain("k-drag-overlay");
  });

  it("the hovered band is on; the others are not", () => {
    const v = V["seam-split"] as OverlayView;
    const bands = tags(render(v)).filter((e) => has(e, "k-seam-band"));
    expect(bands.map((b) => has(b, "is-on"))).toEqual(v.bands.map((b) => b.on));
    expect(bands.some((b) => has(b, "is-on"))).toBe(true);
    expect(tags(render(V.pickup)).filter((e) => has(e, "k-seam-band") && has(e, "is-on"))).toEqual(
      [],
    );
  });

  it("caps only on the reach track", () => {
    const pick = tags(render(V.pickup));
    expect(pick.some((e) => has(e, "k-seam-cap"))).toBe(false);
    expect(pick.some((e) => has(e, "k-seam-reach"))).toBe(false);
    const html = render(V["seam-split"]);
    const reachAt = html.indexOf("k-seam-reach");
    expect(reachAt).toBeGreaterThan(-1);
    const caps = [...html.matchAll(/k-seam-cap/g)].map((m) => m.index ?? 0);
    expect(caps.length).toBeGreaterThan(0);
    expect(caps.every((i) => i > reachAt)).toBe(true);
    const tracks = tags(html).filter((e) => has(e, "k-seam-track"));
    expect(tracks.length).toBe((V["seam-split"] as OverlayView).tracks.length);
  });

  it("the slot carries its edge on the seam, the bar its orientation", () => {
    const v = V["seam-split"] as OverlayView;
    const els = tags(render(v));
    const slot = els.find((e) => has(e, "k-drag-slot")) as El;
    expect(slot.attrs["data-edge"]).toBe(v.slot?.edge);
    expect(slot.attrs["data-rect"]).toBe(rectAttr(v.slot as Rect));
    const bar = els.find((e) => has(e, "k-drag-bar")) as El;
    expect(bar.attrs["data-o"]).toBe(v.bar?.o);
    for (const a of els.filter((e) => has(e, "k-drag-after")))
      expect(["h", "v"]).toContain(a.attrs["data-o"]);
  });

  it("keeping: a dashed keep, the home lit, and no slot or bar", () => {
    const v = V["seam-keep"] as OverlayView;
    const els = tags(render(v));
    const keep = els.find((e) => has(e, "k-drag-keep")) as El;
    expect(keep.attrs["data-o"]).toBe(v.keep?.o);
    expect(keep.attrs["data-rect"]).toBe(rectAttr(v.keep as Rect));
    expect(els.some((e) => has(e, "k-drag-slot") || has(e, "k-drag-bar"))).toBe(false);
    const home = els.find((e) => has(e, "k-drag-home")) as El;
    expect(has(home, "is-on")).toBe(true);
  });

  it("a tab target: the wash over the body and the chip, no slot", () => {
    const v = V.tab as OverlayView;
    const els = tags(render(v));
    expect(els.find((e) => has(e, "k-drag-wash"))?.attrs["data-rect"]).toBe(
      rectAttr(v.wash as Rect),
    );
    const chip = els.find((e) => has(e, "k-drag-chip")) as El;
    expect(chip.attrs).toMatchObject({
      "data-group": v.chip?.group,
      "data-index": String(v.chip?.index),
    });
    expect(els.some((e) => has(e, "k-drag-slot"))).toBe(false);
  });

  it("the ghost keeps data-at, and goes void over nothing", () => {
    const g = (v: unknown) => tags(render(v)).find((e) => has(e, "k-drag-ghost")) as El;
    const none = V.none as OverlayView;
    expect(g(none).attrs["data-at"]).toBe(`${none.ghost?.x},${none.ghost?.y}`);
    expect(has(g(none), "is-void")).toBe(true);
    expect(has(g(V["seam-split"]), "is-void")).toBe(false);
    expect(
      has(
        tags(render(V.none, { returning: true })).find((e) => has(e, "k-drag-ghost")) as El,
        "is-returning",
      ),
    ).toBe(true);
  });

  it("the ghost has no words but the panel's title", () => {
    const ghost = /<div[^>]*k-drag-ghost[^>]*>(.*?)<\/div>/.exec(render(V.none))?.[1];
    expect(ghost).toBe("Timeline");
  });
});

describe("overlay: motion", () => {
  it("a fresh slot starts as a sliver on the bar's line and grows; a slot that is not fresh is drawn at full size", () => {
    const v = V["seam-split"] as OverlayView;
    const slot = v.slot as NonNullable<OverlayView["slot"]>;
    expect(slot.fresh).toBe(true);
    const start = slotStart(slot);
    const along = slot.edge === "top" || slot.edge === "bottom";
    expect(along ? start.h : start.w).toBe(0);
    const s = tags(render(v)).find((e) => has(e, "k-drag-slot")) as El;
    expect(s.style).toContain(`translate(${start.x}px, ${start.y}px)`);
    expect(has(s, "is-live")).toBe(false);
    const settled = { ...v, slot: { ...slot, fresh: false } };
    const t = tags(render(settled)).find((e) => has(e, "k-drag-slot")) as El;
    expect(t.style).toContain(`translate(${slot.x}px, ${slot.y}px)`);
    expect(has(t, "is-live")).toBe(true);
  });

  it("a still view (a menu's preview) draws the slot and the bar without transitions: they jump", () => {
    const v = V["seam-split"] as OverlayView;
    const slot = v.slot as NonNullable<OverlayView["slot"]>;
    const still = { ...v, home: null, slot: { ...slot, fresh: false }, still: true };
    const els = tags(render(still));
    const s = els.find((e) => has(e, "k-drag-slot")) as El;
    const b = els.find((e) => has(e, "k-drag-bar")) as El;
    expect(s.style).toContain(`translate(${slot.x}px, ${slot.y}px)`);
    expect(has(s, "is-live")).toBe(false);
    expect(has(b, "is-live")).toBe(false);
  });

  it("the grow starts once per slot object: a ghost-only frame reuses the slot and doesn't restart it", () => {
    const v = V["seam-split"] as OverlayView;
    const slot = v.slot as NonNullable<OverlayView["slot"]>;
    const seen = { current: null as object | null };
    expect(growStart(seen, slot)).toBe(true);
    seen.current = slot; // the overlay marks it once drawn
    // the machine moves only the ghost: the same slot object, `fresh` still true
    expect(growStart(seen, slot)).toBe(false);
    // a new slot on another seam grows again; a slide (not fresh) doesn't
    expect(growStart(seen, { ...slot })).toBe(true);
    expect(growStart(seen, { ...slot, fresh: false })).toBe(false);
  });

  it("under reduced motion: no start box, no is-bump", () => {
    reduced = true;
    const v = V["seam-split"] as OverlayView;
    const slot = v.slot as NonNullable<OverlayView["slot"]>;
    expect(growStart({ current: null }, slot)).toBe(false);
    const s = tags(render(v)).find((e) => has(e, "k-drag-slot")) as El;
    expect(s.style).toContain(`translate(${slot.x}px, ${slot.y}px)`);
    const bumped = {
      ...v,
      bar: { ...(v.bar as NonNullable<OverlayView["bar"]>), bump: 1, bumps: 1 },
    };
    const bar = tags(render(bumped)).find((e) => has(e, "k-drag-bar")) as El;
    expect(has(bar, "is-bump")).toBe(false);
  });

  it("a bump adds is-bump with its direction, along the bar", () => {
    const v = V["seam-split"] as OverlayView;
    const bumped = {
      ...v,
      bar: { ...(v.bar as NonNullable<OverlayView["bar"]>), bump: -1, bumps: 3 },
    };
    const bar = tags(render(bumped)).find((e) => has(e, "k-drag-bar")) as El;
    expect(has(bar, "is-bump")).toBe(true);
    expect(bar.attrs).toMatchObject({ "data-bump": "-1", "data-o": v.bar?.o });
    const calm = tags(render(v)).find((e) => has(e, "k-drag-bar")) as El;
    expect(has(calm, "is-bump")).toBe(false);
  });

  it("a new bump replays the nudge on the same bar element (it keeps its transition)", () => {
    const log: string[] = [];
    const el = {
      classList: {
        remove: (c: string) => log.push(`-${c}`),
        add: (c: string) => log.push(`+${c}`),
      },
      get offsetWidth() {
        log.push("layout");
        return 10;
      },
    };
    replay(el, "is-bump");
    // off, a layout in between so the browser sees the class leave, then on again
    expect(log).toEqual(["-is-bump", "layout", "+is-bump"]);
  });

  it("snapBack hides at once under reduced motion", () => {
    reduced = true;
    vi.stubGlobal("document", {
      createElement: () => ({ className: "", remove: () => {} }),
      body: { append: () => {} },
    });
    try {
      const o = createOverlay();
      o.render(V.none as OverlayView);
      o.snapBack({ x: 5, y: 6 });
      expect(get?.().view).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("snapBack flies the ghost alone back, then removes it", () => {
    vi.useFakeTimers();
    vi.stubGlobal("document", {
      createElement: () => ({ className: "", remove: () => {} }),
      body: { append: () => {} },
    });
    try {
      const o = createOverlay();
      o.render(V["seam-split"] as OverlayView);
      o.snapBack({ x: 5, y: 6 });
      const s = get?.();
      expect(s?.returning).toBe(true);
      const view = s?.view as OverlayView;
      expect(view.ghost).toMatchObject({ x: 5, y: 6 });
      expect([view.slot, view.bar, view.home, view.reach]).toEqual([null, null, null, null]);
      expect([view.bands, view.tracks, view.scrims]).toEqual([[], [], []]);
      vi.advanceTimersByTime(200);
      expect(get?.().view).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("dropChip takes the chip (and the room it made) out of the view now; the rest stays", () => {
    vi.stubGlobal("document", {
      createElement: () => ({ className: "", remove: () => {} }),
      body: { append: () => {} },
    });
    try {
      const o = createOverlay();
      const v = V.tab as OverlayView;
      expect(v.chip).not.toBeNull();
      o.render(v);
      o.dropChip();
      expect(get?.().view).toEqual({ ...v, chip: null });
      o.render(null);
      o.dropChip(); // nothing drawn: stays nothing
      expect(get?.().view).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("announce feeds the live region", () => {
    vi.stubGlobal("document", {
      createElement: () => ({ className: "", remove: () => {} }),
      body: { append: () => {} },
    });
    try {
      const o = createOverlay();
      o.announce("Timeline now sits under Preview");
      expect(get?.().said).toBe("Timeline now sits under Preview");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("overlay: the tabs make room for the chip", () => {
  function tab() {
    const classes = new Set<string>();
    const props = new Map<string, string>();
    return {
      classList: {
        add: (c: string) => {
          classes.add(c);
        },
        remove: (c: string) => {
          classes.delete(c);
        },
      },
      style: {
        setProperty: (k: string, v: string) => {
          props.set(k, v);
        },
        removeProperty: (k: string) => {
          props.delete(k);
          return "";
        },
      },
      classes,
      props,
    };
  }

  it("the tabs from the index on get is-making-room and a shift of the chip's width; undo puts them back", () => {
    const tabs = [tab(), tab(), tab()];
    const undo = makeRoom(tabs.slice(1), 80);
    expect(tabs.map((t) => t.classes.has("is-making-room"))).toEqual([false, true, true]);
    expect([...(tabs[1]?.props.entries() ?? [])]).toEqual([["--k-room", "translate(80px, 0px)"]]);
    expect(tabs[0]?.props.size).toBe(0);
    undo();
    expect(tabs.every((t) => t.classes.size === 0 && t.props.size === 0)).toBe(true);
  });

  it("making room is a transform only: the tabs' layout boxes never change", () => {
    const css = readFileSync(join(UI_DIR, "layout", "layout.css"), "utf8");
    const rule = /([^{}]*\.is-making-room[^{}]*)\{([^}]*)\}/.exec(css);
    expect(rule).not.toBeNull();
    const props = cssDeclarations(`a{${rule?.[2]}}`).map((d) => d.prop);
    expect(props.sort()).toEqual(["transform", "transition"]);
  });
});

describe("overlay: one measured line", () => {
  it("boxStyle is a transform and a size", () => {
    expect(boxStyle({ x: 1, y: 2, w: 3, h: 4 })).toEqual({
      transform: "translate(1px, 2px)",
      width: 3,
      height: 4,
    });
  });
});

describe("overlay: the compass is gone", () => {
  it("no compass token, no regions.ts, no compass icons", () => {
    const tokens = readFileSync(join(UI_DIR, "look", "tokens.css"), "utf8");
    expect(tokens).not.toMatch(/--k-compass/);
    expect(() => readFileSync(join(UI_DIR, "layout", "regions.ts"))).toThrow();
    expect(readFileSync(join(UI_DIR, "look", "icons.tsx"), "utf8")).not.toMatch(
      /Dock(Side|Stack)Icon/,
    );
  });

  it("the overlay has exactly one measured-geometry opt-out: the boxStyle line", () => {
    const units = readFileSync(
      join(UI_DIR, "..", "..", "test", "unit", "look-units.test.ts"),
      "utf8",
    );
    const lines = [...units.matchAll(/"layout\/Overlay\.tsx: ([^"]*)"/g)].map((m) => m[1]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^transform: `translate\(\$\{r\.x\}px, \$\{r\.y\}px\)`,$/);
  });
});

describe("overlay: every mark is theme-able", () => {
  const css = readFileSync(join(UI_DIR, "layout", "layout.css"), "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    "",
  );
  /** The overlay's rules: every rule whose selector names a .k-drag-* or .k-seam-* class. */
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => /\.k-(drag|seam)-/.test(m[1] as string))
    .map((m) => ({ sel: (m[1] as string).trim(), decls: cssDeclarations(`a{${m[2]}}`) }));
  const PAINT =
    /^(color|background(-color)?|border(-(top|right|bottom|left))?(-color)?|box-shadow|outline(-color)?|fill|stroke)$/;
  /** A drag token (a theme recolours the drag alone through these), or a line width. */
  const DRAG_TOKEN =
    /^--k-(drag-[\w-]+|seam-[\w-]+|track(-[\w-]+)?|reach(-[\w-]+)?|keep|slot-[\w-]+|after|shadow-drag-[\w-]+|line-w(-[\w-]+)?)$/;

  it("each colour, background, border colour and shadow is a drag token", () => {
    const paint = rules.flatMap((r) =>
      r.decls.filter((d) => PAINT.test(d.prop)).map((d) => ({ sel: r.sel, ...d })),
    );
    expect(paint.length).toBeGreaterThan(20);
    const bad = paint.filter((d) => {
      const vars = [...d.value.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1] as string);
      const rest = d.value
        .replace(/var\([^)]*\)/g, "")
        .replace(/\b(solid|dashed|none|0|inset)\b/g, "");
      return vars.some((v) => !DRAG_TOKEN.test(v)) || /[#(]|\b[a-z]{3,}\b/i.test(rest);
    });
    expect(bad.map((d) => `${d.sel} { ${d.prop}: ${d.value} }`)).toEqual([]);
  });

  it("the drag tokens are listed in look.md as theme-able", () => {
    const tokens = readFileSync(join(UI_DIR, "look", "tokens.css"), "utf8");
    const names = [...tokens.matchAll(/^\s*(--k-[\w-]+)\s*:/gm)]
      .map((m) => m[1] as string)
      .filter((n) => DRAG_TOKEN.test(n) && !n.startsWith("--k-line-w") && n !== "--k-drag-bump");
    const used = new Set([...css.matchAll(/var\(\s*(--k-[\w-]+)/g)].map((m) => m[1]));
    const guide = readFileSync(
      join(UI_DIR, "..", "..", "..", "..", "docs", "guide", "look.md"),
      "utf8",
    );
    for (const n of names) {
      expect(used.has(n) || tokens.includes(`var(${n})`), `${n} is used`).toBe(true);
      expect(guide, `${n} in look.md`).toContain(`\`${n}\``);
    }
  });
});

describe("overlay: the marks that must be seen meet 3:1 (WCAG 1.4.11)", () => {
  const tokens = readFileSync(join(UI_DIR, "look", "tokens.css"), "utf8");
  const raw = (name: string): string => {
    const m = new RegExp(`${name}:\\s*([^;]+);`).exec(tokens);
    if (!m) throw new Error(`no token ${name}`);
    return (m[1] as string).replace(/\s+/g, " ").trim();
  };
  type Rgba = { r: number; g: number; b: number; a: number };
  /** A token as a colour: a base hex, an alias, or a mix with transparent (an alpha). */
  const colour = (name: string): Rgba => {
    const v = raw(name);
    const hex = /^#([0-9a-f]{6})$/i.exec(v);
    if (hex) {
      const n = Number.parseInt(hex[1] as string, 16);
      return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
    }
    const alias = /^var\((--k-[\w-]+)\)$/.exec(v);
    if (alias) return colour(alias[1] as string);
    const mix = /^color-mix\(in oklab, var\((--k-[\w-]+)\) ([\d.]+)%, transparent\)$/.exec(v);
    if (mix) return { ...colour(mix[1] as string), a: Number(mix[2]) / 100 };
    throw new Error(`can't read ${name}: ${v}`);
  };
  const over = (fg: Rgba, bg: Rgba): Rgba => ({
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  });
  const lum = ({ r, g, b }: Rgba) => {
    const f = (c: number) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const contrast = (a: Rgba, b: Rgba) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
    return (hi + 0.05) / (lo + 0.05);
  };

  it("reach, bar, keep, home (at rest and lit) and the slot's edge on every surface they lie on", () => {
    const scrim = colour("--k-drag-scrim");
    const grounds: Record<string, Rgba> = {
      bg: colour("--k-bg"),
      panel: colour("--k-panel"),
      "panel-2": colour("--k-panel-2"),
      "dimmed panel": over(scrim, colour("--k-panel")),
      "dimmed panel-2": over(scrim, colour("--k-panel-2")),
      "lit band on a dimmed panel": over(
        colour("--k-seam-band-on"),
        over(scrim, colour("--k-panel")),
      ),
    };
    const low: string[] = [];
    for (const mark of [
      "--k-reach",
      "--k-drag-bar",
      "--k-keep",
      "--k-drag-home",
      "--k-drag-home-on",
      "--k-drag-slot-edge",
    ])
      for (const [g, ground] of Object.entries(grounds)) {
        const c = contrast(over(colour(mark), ground), ground);
        if (c < 3) low.push(`${mark} on ${g}: ${c.toFixed(2)}`);
      }
    expect(low).toEqual([]);
  });
});
