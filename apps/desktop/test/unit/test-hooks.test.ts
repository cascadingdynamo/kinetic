import { describe, expect, it } from "vitest";
import { testHooksFromArgv } from "../../src/shared/test-hooks-arg.js";
import { BARRIER_KEY, exposeForTests, installTestInput } from "../../src/ui/test-hooks.js";

describe("exposeForTests", () => {
  it("exposes nothing when testHooks is off", () => {
    const w: Record<string, unknown> = { kinetic: { app: { testHooks: false } } };
    exposeForTests("__kineticLayout", 1, w);
    expect("__kineticLayout" in w).toBe(false);
  });
  it("exposes nothing when there is no bridge", () => {
    const w: Record<string, unknown> = {};
    exposeForTests("__kineticPreview", 1, w);
    expect("__kineticPreview" in w).toBe(false);
  });
  it("exposes the handle when testHooks is on", () => {
    const w: Record<string, unknown> = { kinetic: { app: { testHooks: true } } };
    exposeForTests("__kineticTest", 7, w);
    expect(w.__kineticTest).toBe(7);
  });
});

describe("testHooksFromArgv", () => {
  it("reads --kinetic-test-hooks, off by default", () => {
    expect(testHooksFromArgv(["a", "--kinetic-test-hooks"])).toBe(true);
    expect(testHooksFromArgv(["a", "--kinetic-version=1"])).toBe(false);
  });
});

/** A window stand-in: a real EventTarget, frames that run on the next timer tick. */
function fakeWindow(testHooks: boolean) {
  return Object.assign(new EventTarget(), {
    kinetic: { app: { testHooks } },
    requestAnimationFrame: (cb: (t: number) => void) => setTimeout(() => cb(0), 0) as never,
    setTimeout: ((f: () => void, ms: number) => setTimeout(f, ms)) as never,
    clearTimeout: ((t: never) => clearTimeout(t)) as never,
  });
}
const key = (type: string, k: string, location = 0) =>
  Object.assign(new Event(type, { cancelable: true }), { key: k, location });
const marker = (type: string) => key(type, BARRIER_KEY.key, BARRIER_KEY.location);

describe("installTestInput", () => {
  it("installs nothing when testHooks is off", () => {
    const w = fakeWindow(false);
    expect(installTestInput(w as never)).toBeNull();
    const seen: string[] = [];
    w.addEventListener("keydown", () => seen.push("app"), true);
    w.dispatchEvent(marker("keydown"));
    expect(seen).toEqual(["app"]);
  });

  it("swallows the marker before later listeners and counts it", async () => {
    const w = fakeWindow(true);
    const input = installTestInput(w as never);
    const seen: string[] = [];
    for (const t of ["keydown", "keypress", "keyup"]) {
      w.addEventListener(t, (e) => seen.push(`${t}:${(e as Event & { key: string }).key}`), true);
    }
    const down = marker("keydown");
    w.dispatchEvent(down);
    w.dispatchEvent(marker("keyup"));
    w.dispatchEvent(key("keydown", "a"));
    w.dispatchEvent(key("keydown", "Control")); // a real Ctrl press is not the marker
    expect(down.defaultPrevented).toBe(true);
    expect(seen).toEqual(["keydown:a", "keydown:Control"]);
    expect(input?.markers).toBe(1);
    await expect(input?.whenMarker(1)).resolves.toBe(1);
  });

  it("whenMarker waits for a marker still to come, and times out loudly", async () => {
    const w = fakeWindow(true);
    const input = installTestInput(w as never);
    const later = input?.whenMarker(1);
    w.dispatchEvent(marker("keydown"));
    await expect(later).resolves.toBe(1);
    await expect(input?.whenMarker(2, 20)).rejects.toThrow(/marker 2 not seen after 20ms/);
  });

  it("records the last pointer position, and where it was at the marker", () => {
    const w = fakeWindow(true);
    const input = installTestInput(w as never);
    expect(input?.lastPointer).toBeNull();
    w.dispatchEvent(Object.assign(new Event("pointermove"), { clientX: 3, clientY: 4 }));
    expect(input?.lastPointer).toEqual({ x: 3, y: 4 });
    w.dispatchEvent(marker("keydown"));
    w.dispatchEvent(Object.assign(new Event("pointermove"), { clientX: 5, clientY: 6 }));
    expect(input?.pointerAtMarker).toEqual({ x: 3, y: 4 });
  });
});
