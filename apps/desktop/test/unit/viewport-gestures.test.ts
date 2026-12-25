/**
 * The kit Viewport's running pan and pinch when the content's unit changes under them (the
 * Timeline's frame rate, changed from elsewhere), and moves asked for before the last one has
 * rendered (a busy computer). There is no DOM here: React's hooks are replaced by a small
 * stand-in, and the surface is an event target.
 */
import { beforeEach, expect, it, vi } from "vitest";
import { useViewport } from "../../src/ui/look/kit/Viewport.js";

type Hook = { value?: unknown; deps?: unknown[] };
const page = vi.hoisted(() => ({ hooks: [] as unknown[], at: 0, effects: [] as (() => void)[] }));
vi.mock("react", async (original) => {
  const hook = (first: () => Hook) => {
    page.hooks[page.at] ??= first();
    return page.hooks[page.at++] as Hook;
  };
  const useEffect = (run: () => void, deps: unknown[]) => {
    const h = hook(() => ({}));
    if (h.deps && deps.every((d, i) => Object.is(d, h.deps?.[i]))) return;
    h.deps = deps;
    page.effects.push(run);
  };
  return {
    ...(await original<object>()),
    useState(first: unknown) {
      const h = hook(() => ({ value: first }));
      return [h.value, (v: unknown) => (h.value = v)];
    },
    useRef: (current: unknown) => hook(() => ({ value: { current } })).value,
    useCallback: (f: unknown) => hook(() => ({ value: f })).value,
    useEffect,
    useLayoutEffect: useEffect,
  };
});
const keys = new EventTarget();
vi.mock("../../src/ui/look/kit/host-window.js", () => ({
  isNode: () => true,
  hostWindow: () =>
    Object.assign(keys, {
      getComputedStyle: () => ({ getPropertyValue: () => "0" }),
      ResizeObserver: class {
        observe() {}
        disconnect() {}
      },
    }),
}));

/** 1000 px wide, over 10 s at 200 px a second: the caller keeps its view in time. */
let fps: number;
let view: { scale: number | "fit"; middle: number };
let surface: EventTarget;
function render() {
  page.at = 0;
  // biome-ignore lint/correctness/useHookAtTopLevel: the stand-in's own render
  const api = useViewport({
    axis: "x",
    min: 0.01,
    max: 64,
    content: { w: 10 * fps, h: 1 },
    unit: fps,
    scale: view.scale === "fit" ? "fit" : view.scale / fps,
    onScale: (s) => (view.scale = s === "fit" ? s : s * fps),
    center: { x: view.middle * fps, y: 0 },
    onCenter: (c) => (view.middle = (c?.x ?? 0) / fps),
  });
  for (const run of page.effects.splice(0)) run();
  return api;
}
const at = (pointerId: number, x: number, more = {}) =>
  ({
    pointerId,
    clientX: x,
    clientY: 0,
    target: surface,
    currentTarget: surface,
    ...more,
  }) as never;
const send = (type: string, pointerId: number, x: number, buttons: number) =>
  surface.dispatchEvent(
    Object.assign(new Event(type), { pointerId, clientX: x, clientY: 0, buttons }),
  );

beforeEach(() => {
  Object.assign(page, { hooks: [], effects: [] });
  fps = 30;
  view = { scale: 200, middle: 5 };
  surface = Object.assign(new EventTarget(), {
    clientWidth: 1000,
    clientHeight: 100,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
  });
  render().bind.ref(surface as never);
});

it("a pan ends where the view is when the unit changes: neither a move nor Esc jumps", () => {
  const press = { pointerType: "mouse", button: 1, preventDefault() {} };
  render().bind.onPointerDown(at(1, 500, press));
  send("pointermove", 1, 400, 4);
  expect(view).toEqual({ scale: 200, middle: 5.5 });
  expect(render().panning).toBe(true);
  // the same unit again ends nothing
  send("pointermove", 1, 300, 4);
  expect(view).toEqual({ scale: 200, middle: 6 });
  fps = 60;
  render();
  expect(render().panning).toBe(false);
  send("pointermove", 1, 299, 4);
  keys.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
  send("pointerup", 1, 299, 0);
  expect(view).toEqual({ scale: 200, middle: 6 });
  // the next one pans as ever
  render().bind.onPointerDown(at(1, 500, press));
  send("pointermove", 1, 400, 4);
  expect(view.middle).toBeCloseTo(6.5, 9);
});

it("a pinch ends where the view is, too", () => {
  const touch = { pointerType: "touch", button: 0 };
  const { bind } = render();
  bind.onPointerDown(at(1, 400, touch));
  bind.onPointerDown(at(2, 600, touch));
  bind.onPointerMove(at(2, 700, touch));
  expect(view.scale).toBeCloseTo(300, 9);
  const pinched = { ...view };
  fps = 60;
  render();
  render().bind.onPointerMove(at(2, 701, touch));
  expect(view).toEqual(pinched);
});

it("showing a place again before a render moves nothing more, and a zoom before it counts", () => {
  view = { scale: 800, middle: 5 };
  const api = render();
  // from 2 s to 3 s, which goes from -1900 px on
  api.showX(60, 90, 20);
  expect(view.middle).toBeCloseTo(2, 9);
  api.showX(60, 90, 20);
  expect(view.middle).toBeCloseTo(2, 9);

  view = { scale: 800, middle: 5 };
  const next = render();
  next.zoomBy(2);
  next.showX(60, 90, 20);
  expect(view.scale).toBeCloseTo(1600, 9);
  expect(view.middle).toBeCloseTo(2, 9);
});

it("showing a place moves nothing when enough of it shows, a sliver not being enough", () => {
  view = { scale: 200, middle: 5 }; // 2.5 s to 7.5 s shows
  render().showX(0, 78, 20); // up to 2.6 s: 20 px
  expect(view.middle).toBe(5);
  render().showX(210, 210, 20); // a single frame
  expect(view.middle).toBe(5);
  render().showX(0, 77, 20);
  expect(view.middle).toBe(2.5); // the limit: nothing before the start
});

it("a zoom right after Fit, before a render, starts from Fit", () => {
  view = { scale: 800, middle: 5 };
  const api = render();
  api.fit();
  api.zoomBy(2);
  expect(view.scale).toBeCloseTo(200, 9); // Fit is 100
});
