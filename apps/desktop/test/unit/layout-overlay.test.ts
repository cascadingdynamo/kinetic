/**
 * The drag overlay's snap-back reads its duration before it marks the ghost as returning, so a
 * missing motion token throws with the ghost still in its normal state (not stuck on screen).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

type Get = () => { view: unknown; returning: boolean };
let get: Get | undefined;

vi.mock("react-dom/client", () => ({
  createRoot: () => ({
    render: (el: { props: { get: Get } }) => {
      get = el.props.get;
    },
    unmount: () => {},
  }),
}));

const view = {
  scrim: null,
  boxes: [],
  compass: null,
  ghost: { x: 1, y: 2, title: "Preview", hint: "drop" },
};

function stubDom(tokenValue: string): void {
  vi.stubGlobal("document", {
    createElement: () => ({ className: "", remove: () => {} }),
    body: { append: () => {} },
    documentElement: {},
  });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => tokenValue }));
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  get = undefined;
});

describe("overlay snapBack", () => {
  it("leaves the ghost un-returning when the snap token is missing", async () => {
    stubDom("");
    const { createOverlay } = await import("../../src/ui/layout/Overlay.js");
    const overlay = createOverlay();
    overlay.render(view as never);
    expect(() => overlay.snapBack({ x: 5, y: 6 })).toThrow(/--k-dur-snap/);
    expect(get?.().returning).toBe(false);
    expect((get?.().view as typeof view | undefined)?.ghost.x).toBe(1);
  });

  it("marks the ghost returning and removes it after the snap when the token is there", async () => {
    vi.useFakeTimers();
    stubDom("180ms");
    const { createOverlay } = await import("../../src/ui/layout/Overlay.js");
    const overlay = createOverlay();
    overlay.render(view as never);
    overlay.snapBack({ x: 5, y: 6 });
    expect(get?.().returning).toBe(true);
    vi.advanceTimersByTime(189);
    expect(get?.().returning).toBe(true);
    vi.advanceTimersByTime(2);
    expect(get?.().view).toBeNull();
  });
});
