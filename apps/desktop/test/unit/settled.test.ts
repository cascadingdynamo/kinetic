import { describe, expect, it } from "vitest";
import { createSettled } from "../../src/ui/settled.js";

type Anim = { playState: string; iterations: number; name: string };

/** A window stand-in: frames run on the next timer tick; animations are set by the test. */
function fakeWindow(testHooks: boolean, frames = true) {
  const w = {
    kinetic: { app: { testHooks } },
    anims: [] as Anim[],
    document: {
      getAnimations: () =>
        w.anims.map((a) => ({
          playState: a.playState,
          animationName: a.name,
          effect: { getComputedTiming: () => ({ iterations: a.iterations }) },
        })),
    },
    requestAnimationFrame: (cb: (t: number) => void) =>
      (frames ? setTimeout(() => cb(0), 0) : 0) as never,
    setTimeout: ((f: () => void, ms: number) => setTimeout(f, ms)) as never,
    clearTimeout: ((t: never) => clearTimeout(t)) as never,
  };
  return w;
}

describe("createSettled", () => {
  it("tracks nothing when test hooks are off", () => {
    const s = createSettled(fakeWindow(false) as never);
    s.begin("layout autosave");
    s.probe(() => "preview render");
    expect(s.busy()).toEqual([]);
  });

  it("lists open work and busy probes until they end", () => {
    const s = createSettled(fakeWindow(true) as never);
    const end = s.begin("layout autosave");
    let rendering = true;
    const off = s.probe(() => (rendering ? "preview render" : null));
    expect(s.busy()).toEqual(["layout autosave", "preview render"]);
    end();
    end(); // ending twice is harmless
    rendering = false;
    expect(s.busy()).toEqual([]);
    rendering = true;
    off();
    expect(s.busy()).toEqual([]);
  });

  it("counts the running animations of an extra window's document while it is watched", () => {
    const w = fakeWindow(true);
    const child = fakeWindow(true);
    const s = createSettled(w as never);
    const off = s.watchDocument(child.document as never);
    child.anims = [{ playState: "running", iterations: 1, name: "k-slide" }];
    expect(s.busy()).toEqual(["animation k-slide"]);
    off();
    expect(s.busy()).toEqual([]);
  });

  it("an extra window that is hidden (the ending hid it) draws no frames: its animations never end, so they don't count", () => {
    const w = fakeWindow(true);
    const child = fakeWindow(true);
    const doc = { ...child.document, visibilityState: "visible" };
    const s = createSettled(w as never);
    s.watchDocument(doc as never);
    child.anims = [{ playState: "running", iterations: 1, name: "k-fade" }];
    expect(s.busy()).toEqual(["animation k-fade"]);
    doc.visibilityState = "hidden";
    expect(s.busy()).toEqual([]);
  });

  it("counts running finite animations, not infinite ones (a spinner) or finished ones", () => {
    const w = fakeWindow(true);
    const s = createSettled(w as never);
    w.anims = [
      { playState: "running", iterations: Number.POSITIVE_INFINITY, name: "spin" },
      { playState: "finished", iterations: 1, name: "done" },
    ];
    expect(s.busy()).toEqual([]);
    w.anims.push({ playState: "running", iterations: 1, name: "k-fade" });
    expect(s.busy()).toEqual(["animation k-fade"]);
  });

  it("whenSettled resolves once nothing is busy for two frames in a row", async () => {
    const s = createSettled(fakeWindow(true) as never);
    const end = s.begin("dock slide");
    let done = false;
    const p = s.whenSettled(2000).then((r) => {
      done = true;
      return r;
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(done).toBe(false);
    end();
    expect(await p).toEqual({ ok: true });
  });

  it("whenSettled answers with what is still busy when its bound passes", async () => {
    const s = createSettled(fakeWindow(true) as never);
    s.begin("layout autosave");
    expect(await s.whenSettled(30)).toEqual({ ok: false, busy: ["layout autosave"] });
  });

  it("whenSettled is bounded on a page that draws no frames", async () => {
    const s = createSettled(fakeWindow(true, false) as never);
    expect(await s.whenSettled(30)).toEqual({ ok: false, busy: ["(no frame drawn)"] });
  });
});
