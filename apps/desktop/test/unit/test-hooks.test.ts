import { describe, expect, it } from "vitest";
import { testHooksFromArgv } from "../../src/shared/test-hooks-arg.js";
import {
  BARRIER_KEY,
  barrierIds,
  exposeForTests,
  installTestInput,
} from "../../src/ui/test-hooks.js";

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
function fakeWindow(testHooks: boolean, frames = true) {
  return Object.assign(new EventTarget(), {
    kinetic: { app: { testHooks } },
    // frames = false: a window that never draws (throttled or occluded)
    requestAnimationFrame: (cb: (t: number) => void) =>
      (frames ? setTimeout(() => cb(0), 0) : 0) as never,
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

describe("the barrier's frame wait", () => {
  it("fails loudly, naming settle, when no frame comes after the marker", async () => {
    const w = fakeWindow(true, false);
    const input = installTestInput(w as never);
    w.dispatchEvent(marker("keydown"));
    await expect(input?.whenMarker(1, 30)).rejects.toThrow(
      /settle: barrier marker 1 was handled but no frame was drawn within 30ms/,
    );
    // and for a marker still to come
    const later = input?.whenMarker(2, 30);
    w.dispatchEvent(marker("keydown"));
    await expect(later).rejects.toThrow(/settle: barrier marker 2 was handled but no frame/);
  });
});

describe("the barrier's two bounds", () => {
  it("bounds the marker by timeoutMs and the frames by framesMs (default: timeoutMs)", async () => {
    const w = fakeWindow(true, false);
    const input = installTestInput(w as never);
    await expect(input?.whenMarker(1, 20, 1000)).rejects.toThrow(/marker 1 not seen after 20ms/);
    w.dispatchEvent(marker("keydown"));
    await expect(input?.whenMarker(1, 20, 40)).rejects.toThrow(
      /marker 1 was handled but no frame was drawn within 40ms/,
    );
    const later = input?.whenMarker(2, 1000, 30);
    w.dispatchEvent(marker("keydown"));
    await expect(later).rejects.toThrow(/marker 2 was handled but no frame was drawn within 30ms/);
  });
});

describe("the barrier without frames (the harness's read after input)", () => {
  it("framesMs null: resolves once the marker is handled, with no frame drawn", async () => {
    const w = fakeWindow(true, false); // a window that never draws
    const input = installTestInput(w as never);
    const later = input?.whenMarker(1, 1000, null);
    w.dispatchEvent(marker("keydown"));
    await expect(later).resolves.toBe(1);
    // a marker already handled answers at once too
    await expect(input?.whenMarker(1, 1000, null)).resolves.toBe(1);
    // and the marker is still bounded
    await expect(input?.whenMarker(2, 20, null)).rejects.toThrow(/marker 2 not seen after 20ms/);
  });
});

describe("barrierIds", () => {
  it("numbers each barrier's marker by what was sent, not by what the page has seen", () => {
    const ids = barrierIds();
    expect(ids.next({ page: "a", markers: 0 })).toBe(1);
    // Barrier 1 timed out: its marker has not been seen yet, and may still arrive. The next
    // barrier must wait for its own marker (2), or the late one would satisfy it.
    expect(ids.next({ page: "a", markers: 0 })).toBe(2);
    expect(ids.next({ page: "a", markers: 2 })).toBe(3);
  });
  it("starts again on a new page (a reload), whose count starts at its own markers", () => {
    const ids = barrierIds();
    expect(ids.next({ page: "a", markers: 0 })).toBe(1);
    expect(ids.next({ page: "a", markers: 0 })).toBe(2);
    expect(ids.next({ page: "b", markers: 0 })).toBe(1);
    expect(ids.next({ page: "c", markers: 4 })).toBe(5);
  });
  it("each page gets its own token", () => {
    const a = installTestInput(fakeWindow(true) as never);
    const b = installTestInput(fakeWindow(true) as never);
    expect(a?.page).toBeTruthy();
    expect(a?.page).not.toBe(b?.page);
  });
});
