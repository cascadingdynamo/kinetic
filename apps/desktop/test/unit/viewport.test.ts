/**
 * The kit Viewport's maths (kit/viewport-math.ts): zoom around a point, the scale's limits, fit,
 * where the content may sit (pan limits), what a wheel event means, and a two-finger pinch.
 */
import { describe, expect, it, vi } from "vitest";
import { wireScrub } from "../../src/ui/look/kit/number-scrub.js";
import {
  canPan,
  centerOf,
  clampView,
  contentAt,
  fitScale,
  fitView,
  NOTCH_ZOOM,
  panView,
  pinchView,
  pressPans,
  screenOf,
  stepView,
  type View,
  viewAt,
  viewChange,
  WHEEL_LINE_PX,
  wheelIntent,
  zoomScale,
  zoomView,
} from "../../src/ui/look/kit/viewport-math.js";

const port = { w: 800, h: 600 };
const video = { w: 1920, h: 1080 };
const lim = { axis: "xy" as const, min: 0.05, max: 4 };

describe("screenOf and contentAt: content point c is on screen at offset + c × scale", () => {
  const v: View = { scale: 2, offset: { x: 10, y: -4 } };
  it("maps both ways", () => {
    expect(screenOf(v, { x: 5, y: 3 })).toEqual({ x: 20, y: 2 });
    expect(contentAt(v, { x: 20, y: 2 })).toEqual({ x: 5, y: 3 });
  });
});

describe("zoomView: the point under the pointer stays put", () => {
  it("after one zoom and the pan limits, within 0.5 px", () => {
    const start = fitView(port, video, 24, "xy");
    const p = { x: 410, y: 290 };
    const c = contentAt(start, p);
    const next = clampView(zoomView(start, p, 3, lim), port, video, "xy");
    expect(next.scale).toBeCloseTo(start.scale * 3, 9);
    const at = screenOf(next, c);
    expect(Math.abs(at.x - p.x)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(at.y - p.y)).toBeLessThanOrEqual(0.5);
  });

  it("through many small zooms in and out (a trackpad pinch), within 0.5 px", () => {
    let v = clampView({ scale: 1, offset: { x: -500, y: -200 } }, port, video, "xy");
    const p = { x: 333, y: 222 };
    const c = contentAt(v, p);
    for (let i = 0; i < 40; i++) v = clampView(zoomView(v, p, 1.03, lim), port, video, "xy");
    for (let i = 0; i < 25; i++) v = clampView(zoomView(v, p, 0.98, lim), port, video, "xy");
    const at = screenOf(v, c);
    expect(Math.abs(at.x - p.x)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(at.y - p.y)).toBeLessThanOrEqual(0.5);
  });

  it("on axis x only the x scale and offset move", () => {
    const v: View = { scale: 2, offset: { x: -100, y: 0 } };
    const next = zoomView(v, { x: 300, y: 50 }, 2, { axis: "x", min: 0.1, max: 10 });
    expect(next.scale).toBe(4);
    expect(next.offset.y).toBe(0);
    expect(screenOf(next, contentAt(v, { x: 300, y: 0 })).x).toBeCloseTo(300, 9);
  });
});

describe("zoomScale: the limits", () => {
  it("keeps a zoom inside min..max", () => {
    expect(zoomScale(3, 2, 0.05, 4)).toBe(4);
    expect(zoomScale(0.06, 0.5, 0.05, 4)).toBe(0.05);
    expect(zoomScale(1, 1.5, 0.05, 4)).toBe(1.5);
  });
  it("from outside the limits (a fit in a tiny panel) never jumps the wrong way", () => {
    // fit put it at 0.02, below min: zooming out stays, zooming in goes up from there
    expect(zoomScale(0.02, 0.5, 0.05, 4)).toBe(0.02);
    expect(zoomScale(0.02, 1.5, 0.05, 4)).toBeCloseTo(0.03, 9);
    expect(zoomScale(6, 2, 0.05, 4)).toBe(6);
    expect(zoomScale(6, 0.5, 0.05, 4)).toBe(3);
  });
  it("zoomView uses it", () => {
    const v = zoomView({ scale: 3, offset: { x: 0, y: 0 } }, { x: 0, y: 0 }, 10, lim);
    expect(v.scale).toBe(4);
  });
});

describe("clampView: where the content may sit", () => {
  it("centres content smaller than the viewport (xy)", () => {
    const v = clampView({ scale: 0.25, offset: { x: -999, y: 999 } }, port, video, "xy");
    expect(v.offset).toEqual({ x: (800 - 480) / 2, y: (600 - 270) / 2 });
  });
  it("keeps bigger content covering the viewport: no empty edge can be dragged in", () => {
    const right = clampView({ scale: 1, offset: { x: 50, y: 40 } }, port, video, "xy");
    expect(right.offset).toEqual({ x: 0, y: 0 });
    const left = clampView({ scale: 1, offset: { x: -5000, y: -5000 } }, port, video, "xy");
    expect(left.offset).toEqual({ x: 800 - 1920, y: 600 - 1080 });
  });
  it("on axis x, short content starts at the left and y stays 0", () => {
    const v = clampView({ scale: 0.1, offset: { x: 70, y: 30 } }, port, video, "x");
    expect(v.offset).toEqual({ x: 0, y: 0 });
  });
});

describe("fit", () => {
  it("fits the content inside the viewport less the padding, centred", () => {
    expect(fitScale(port, video, 24, "xy")).toBeCloseTo((800 - 48) / 1920, 9);
    const tall = { w: 1080, h: 1920 };
    expect(fitScale(port, tall, 24, "xy")).toBeCloseTo((600 - 48) / 1920, 9);
    const v = fitView(port, tall, 24, "xy");
    const s = (600 - 48) / 1920;
    expect(v.offset.x).toBeCloseTo((800 - 1080 * s) / 2, 9);
    expect(v.offset.y).toBeCloseTo(24, 9);
  });
  it("on axis x fits the width only", () => {
    expect(fitScale(port, { w: 4000, h: 9999 }, 0, "x")).toBeCloseTo(800 / 4000, 9);
  });
  it("on axis x fits edge to edge, where the pan limits hold it: leaving Fit moves nothing", () => {
    const content = { w: 4000, h: 1 };
    expect(fitScale(port, content, 24, "x")).toBeCloseTo(800 / 4000, 9);
    const v = fitView(port, content, 24, "x");
    expect(v.offset).toEqual({ x: 0, y: 0 });
    // the same scale outside Fit, with the content now bigger than the box (it grew): same place
    expect(clampView(v, port, { w: 6000, h: 1 }, "x")).toEqual(v);
  });
  it("on axis x fits content of any length whole; both ways it stops at 0.01", () => {
    // half an hour at 30, 60 and 120 fps: the same time in the same box
    for (const w of [54_000, 108_000, 216_000])
      expect(fitScale({ w: 900, h: 1 }, { w, h: 1 }, 0, "x") * w).toBeCloseTo(900, 9);
    expect(fitScale(port, { w: 216_000, h: 216_000 }, 0, "xy")).toBe(0.01);
  });
  it("an unmeasured viewport or empty content gives a small positive scale, never 0 or NaN", () => {
    expect(fitScale({ w: 0, h: 0 }, video, 24, "xy")).toBeGreaterThan(0);
    expect(fitScale(port, { w: 0, h: 0 }, 24, "xy")).toBeGreaterThan(0);
    for (const [box, w] of [
      [0, 1920],
      [800, 0],
      [0, 0],
    ] as const)
      expect(fitScale({ w: box, h: 0 }, { w, h: 1 }, 24, "x")).toBe(0.01);
  });
});

describe("panView and canPan", () => {
  it("moves by the drag, x only on axis x", () => {
    const v: View = { scale: 1, offset: { x: -10, y: -20 } };
    expect(panView(v, 5, -7, "xy").offset).toEqual({ x: -5, y: -27 });
    expect(panView(v, 5, -7, "x").offset).toEqual({ x: -5, y: -20 });
  });
  it("can pan only when the content is bigger than the viewport on a moving axis", () => {
    expect(canPan(fitView(port, video, 24, "xy"), port, video, "xy")).toBe(false);
    expect(canPan({ scale: 1, offset: { x: 0, y: 0 } }, port, video, "xy")).toBe(true);
    expect(canPan({ scale: 0.5, offset: { x: 0, y: 0 } }, port, video, "xy")).toBe(true);
    expect(canPan({ scale: 0.5, offset: { x: 0, y: 0 } }, port, { w: 1000, h: 9999 }, "x")).toBe(
      false,
    );
  });
});

describe("wheelIntent: what a wheel event means", () => {
  const ev = (o: Partial<Parameters<typeof wheelIntent>[0]>) => ({
    deltaX: 0,
    deltaY: 0,
    deltaMode: 0,
    ctrlKey: false,
    shiftKey: false,
    ...o,
  });
  it("Ctrl+wheel and a trackpad pinch (Chromium sends ctrlKey) zoom: up in, down out", () => {
    const zin = wheelIntent(ev({ deltaY: -10, ctrlKey: true }), "xy", port);
    const zout = wheelIntent(ev({ deltaY: 10, ctrlKey: true }), "xy", port);
    expect(zin && "zoom" in zin && zin.zoom).toBeGreaterThan(1);
    expect(zout && "zoom" in zout && zout.zoom).toBeLessThan(1);
  });
  it("Cmd+wheel zooms as Ctrl+wheel does (macOS: Cmd is the shortcut key)", () => {
    const z = wheelIntent(ev({ deltaY: -10, metaKey: true }), "xy", port);
    expect(z && "zoom" in z && z.zoom).toBeGreaterThan(1);
  });
  it("a mouse notch with Ctrl is one comfortable step, not a jump", () => {
    const notch = wheelIntent(ev({ deltaY: -120, ctrlKey: true }), "xy", port);
    const z = notch && "zoom" in notch ? notch.zoom : 0;
    expect(z).toBeGreaterThan(1.1);
    expect(z).toBeLessThan(1.4);
    const line = wheelIntent(ev({ deltaY: -3, deltaMode: 1, ctrlKey: true }), "xy", port);
    const l = line && "zoom" in line ? line.zoom : 0;
    expect(l).toBeGreaterThan(1.1);
    expect(l).toBeLessThan(1.4);
  });
  it("a pinch follows the fingers: Chromium's deltas sum to e^(-deltaY/100)", () => {
    const zoomOf = (deltas: number[]) =>
      deltas.reduce((z, d) => {
        const w = wheelIntent(ev({ deltaY: d, ctrlKey: true }), "xy", port);
        return z * (w && "zoom" in w ? w.zoom : Number.NaN);
      }, 1);
    // spreading the fingers to twice the distance: about 70 px of delta in small events
    expect(zoomOf(Array(14).fill(-5))).toBeCloseTo(Math.exp(0.7), 9);
    expect(zoomOf(Array(14).fill(-5))).toBeCloseTo(2, 1);
    expect(zoomOf([-2.5, -7.25, -0.25])).toBeCloseTo(Math.exp(0.1), 9);
  });
  it("a mouse notch (120 px) is capped at one step of e^0.25, the Zoom In command's", () => {
    const w = wheelIntent(ev({ deltaY: -120, ctrlKey: true }), "xy", port);
    expect(w && "zoom" in w ? w.zoom : 0).toBeCloseTo(NOTCH_ZOOM, 9);
    const out = wheelIntent(ev({ deltaY: 960, ctrlKey: true }), "xy", port);
    expect(out && "zoom" in out ? out.zoom : 0).toBeCloseTo(1 / NOTCH_ZOOM, 9);
  });
  it("the trade-off: a high-resolution wheel's split notch zooms more than a whole one", () => {
    // its pieces are pinch-sized, and the app cannot tell them from a pinch
    const split = Array(8)
      .fill(-15)
      .reduce((z: number, d: number) => {
        const w = wheelIntent(ev({ deltaY: d, ctrlKey: true }), "xy", port);
        return z * (w && "zoom" in w ? w.zoom : Number.NaN);
      }, 1);
    expect(split).toBeCloseTo(Math.exp(1.2), 9);
  });
  it("a two-finger scroll or plain wheel pans, the content following the fingers", () => {
    expect(wheelIntent(ev({ deltaX: 4, deltaY: -6 }), "xy", port)).toEqual({
      pan: { x: -4, y: 6 },
    });
    expect(wheelIntent(ev({ deltaY: 2, deltaMode: 1 }), "xy", port)).toEqual({
      pan: { x: 0, y: -2 * WHEEL_LINE_PX },
    });
    expect(wheelIntent(ev({ deltaY: 1, deltaMode: 2 }), "xy", port)).toEqual({
      pan: { x: 0, y: -600 },
    });
  });
  it("Shift+wheel pans sideways", () => {
    expect(wheelIntent(ev({ deltaY: 30, shiftKey: true }), "xy", port)).toEqual({
      pan: { x: -30, y: 0 },
    });
  });
  it("on axis x, a vertical scroll is left to the page (null), a sideways one pans", () => {
    expect(wheelIntent(ev({ deltaY: 30 }), "x", port)).toBeNull();
    expect(wheelIntent(ev({ deltaX: 12, deltaY: 3 }), "x", port)).toEqual({
      pan: { x: -12, y: 0 },
    });
  });
  it("nothing to pan to means null: no preventDefault, no re-render", () => {
    const none = { x: false, y: false };
    expect(wheelIntent(ev({ deltaX: 4, deltaY: -6 }), "xy", port, none)).toBeNull();
    // only the axis that can move moves
    expect(wheelIntent(ev({ deltaX: 4, deltaY: -6 }), "xy", port, { x: false, y: true })).toEqual({
      pan: { x: 0, y: 6 },
    });
    expect(wheelIntent(ev({ deltaY: -6 }), "xy", port, { x: true, y: false })).toBeNull();
    // a zoom does not need room to pan
    const z = wheelIntent(ev({ deltaY: -6, ctrlKey: true }), "xy", port, none);
    expect(z && "zoom" in z).toBe(true);
  });
  it("no movement means nothing", () => {
    expect(wheelIntent(ev({}), "xy", port)).toBeNull();
    expect(wheelIntent(ev({ ctrlKey: true }), "xy", port)).toBeNull();
  });
});

describe("pinchView: two fingers zoom and move the content with them", () => {
  it("keeps the content point under the fingers' midpoint", () => {
    const view: View = { scale: 1, offset: { x: -400, y: -200 } };
    const start = { view, mid: { x: 300, y: 300 }, dist: 100 };
    const c = contentAt(view, start.mid);
    const v = pinchView(start, { x: 340, y: 280 }, 150, lim);
    expect(v.scale).toBeCloseTo(1.5, 9);
    const at = screenOf(v, c);
    expect(at.x).toBeCloseTo(340, 9);
    expect(at.y).toBeCloseTo(280, 9);
  });
  it("stays inside the limits", () => {
    const start = { view: { scale: 3, offset: { x: 0, y: 0 } }, mid: { x: 0, y: 0 }, dist: 10 };
    expect(pinchView(start, { x: 0, y: 0 }, 1000, lim).scale).toBe(4);
  });
});

describe("the pan drag shares the scrub gesture (wireScrub)", () => {
  it("each move hands the scrub the pointer's y too, for a drag in two directions", () => {
    const el = new EventTarget();
    const pan = { started: true, move: vi.fn(), end: vi.fn(), cancel: vi.fn() };
    wireScrub({ target: el, keys: new EventTarget(), scrub: pan });
    el.dispatchEvent(
      Object.assign(new Event("pointermove"), {
        clientX: 12,
        clientY: 34,
        shiftKey: false,
        ctrlKey: false,
      }),
    );
    expect(pan.move).toHaveBeenCalledWith(12, expect.anything(), 34);
  });
});

describe("pressPans: which press starts a pan drag", () => {
  const press = (o: Partial<Parameters<typeof pressPans>[0]> = {}) =>
    pressPans({
      pointerType: "mouse",
      button: 0,
      defaultPrevented: false,
      noDrag: false,
      leftDrag: true,
      ...o,
    });
  it("the middle button always pans; the left one only where the caller turns it on", () => {
    expect(press({ button: 1, leftDrag: false })).toBe(true);
    expect(press({ button: 0, leftDrag: false })).toBe(false);
    expect(press({ button: 0 })).toBe(true);
    expect(press({ button: 2 })).toBe(false);
  });
  it("touch and pen pan as the left button does", () => {
    expect(press({ pointerType: "touch" })).toBe(true);
    expect(press({ pointerType: "pen", leftDrag: false })).toBe(false);
  });
  it("an inner part can claim the press: handled first, or inside [data-viewport-nodrag]", () => {
    expect(press({ defaultPrevented: true })).toBe(false);
    expect(press({ noDrag: true })).toBe(false);
    expect(press({ button: 1, noDrag: true })).toBe(false);
  });
});

describe("viewAt and centerOf: the pan kept as the content point at the box's centre", () => {
  it("null is the content's centre; a point stays at the box's centre at any scale", () => {
    const v = viewAt(1, null, port, video, "xy");
    expect(centerOf(v, port)).toEqual({ x: 960, y: 540 });
    const at = viewAt(2, { x: 500, y: 300 }, port, video, "xy");
    expect(screenOf(at, { x: 500, y: 300 })).toEqual({ x: 400, y: 300 });
  });
  it("survives a resize: the same point is at the new centre", () => {
    const wide = { w: 1000, h: 700 };
    const at = viewAt(2, { x: 500, y: 300 }, wide, video, "xy");
    expect(screenOf(at, { x: 500, y: 300 })).toEqual({ x: 500, y: 350 });
  });
  it("keeps the pan limits: a centre too near an edge is clamped", () => {
    const at = viewAt(1, { x: 0, y: 0 }, port, video, "xy");
    expect(at.offset).toEqual({ x: 0, y: 0 });
  });
  it("round-trips through centerOf", () => {
    const v = clampView({ scale: 1.5, offset: { x: -700, y: -300 } }, port, video, "xy");
    expect(viewAt(1.5, centerOf(v, port), port, video, "xy")).toEqual(v);
  });
});

describe("stepView: keyboard pan by parts of the box", () => {
  it("a quarter of the box: right shows what is to the right (the content moves left)", () => {
    const v: View = { scale: 1, offset: { x: -500, y: -200 } };
    expect(stepView(v, 0.25, 0, port, "xy").offset).toEqual({ x: -700, y: -200 });
    expect(stepView(v, 0, -0.25, port, "xy").offset).toEqual({ x: -500, y: -50 });
    expect(stepView(v, 1, 0, port, "xy").offset).toEqual({ x: -1300, y: -200 });
  });
  it("on axis x, up and down do nothing", () => {
    const v: View = { scale: 1, offset: { x: -500, y: 0 } };
    expect(stepView(v, 0, 1, port, "x").offset).toEqual({ x: -500, y: 0 });
  });
});

describe("viewChange: what a gesture hands back to the caller", () => {
  it("only what moved: a pan in Fit that the limits undo hands back nothing (Fit stays)", () => {
    const fit = fitView(port, video, 24, "xy");
    const stepped = clampView(stepView(fit, 0.25, 0, port, "xy"), port, video, "xy");
    expect(viewChange(fit, stepped, port)).toEqual({});
  });
  it("a pan hands back the centre only; a zoom the scale and the centre", () => {
    const v = clampView({ scale: 1, offset: { x: -500, y: -200 } }, port, video, "xy");
    const panned = clampView(panView(v, -40, 0, "xy"), port, video, "xy");
    expect(viewChange(v, panned, port)).toEqual({ center: centerOf(panned, port) });
    const zoomed = clampView(zoomView(v, { x: 10, y: 10 }, 1.5, lim), port, video, "xy");
    expect(viewChange(v, zoomed, port)).toEqual({
      scale: zoomed.scale,
      center: centerOf(zoomed, port),
    });
  });
});
