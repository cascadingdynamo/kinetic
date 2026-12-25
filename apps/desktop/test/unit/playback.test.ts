/**
 * The preview engine's playback loop with a fake worker, a fake clock and hand-stepped animation
 * frames: loop wraps and seeks are not "dropping frames", turning loop off keeps playing from where
 * it is, and one failed frame does not stop drawing.
 */
import { type ClipError, defaultTransform, quoted, say } from "@kinetic/engine";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PLAY_RANGE_ID,
  PREVIEW_MUTED_ID,
  TIMELINE_SOLO_ID,
} from "../../src/shared/settings/core.js";
import { registerPlaybackCommands } from "../../src/ui/panels/preview/commands.js";
import { loadSettings, setLocalValues } from "../../src/ui/settings/registry.js";

interface Pending {
  frame: number;
  resolve: (clipErrors?: ClipError[]) => void;
  reject: (e: Error) => void;
}
const pending: Pending[] = [];
/** What the fake worker's next load answers (or the error it fails with). */
let loadAnswer: () => Promise<unknown> = () => Promise.resolve({ problems: [], components: {} });
/** What the page published to main: [dir, components]. */
const published: unknown[][] = [];
const skips: Set<string>[] = [];
/** What the workers were told, but for frames. */
const asked: ("load" | "forget")[] = [];
/** A new GPU process has replaced one that ended, as the app's own canvas hears it. */
let gpuBack: () => void = () => {};

vi.mock("../../src/ui/panels/preview/gpu-back.js", () => ({
  onGpuBack: (_doc: Document, back: () => void) => {
    gpuBack = back;
    return () => {
      gpuBack = () => {};
    };
  },
}));
vi.mock("../../src/ui/preview/worker-client.js", () => ({
  isSuperseded: (e: Error) => e.name === "SupersededError",
  PreviewWorker: class {
    readonly disabled = new Set<string>();
    constructor() {
      skips.push(this.disabled);
    }
    retry(id?: string) {
      const retried = [...this.disabled].filter((clip) => id === undefined || clip === id);
      for (const clip of retried) this.disabled.delete(clip);
      return retried;
    }
    load() {
      asked.push("load");
      return loadAnswer();
    }
    forget() {
      asked.push("forget");
    }
    frame(n: number) {
      return new Promise((resolve, reject) => {
        pending.push({
          frame: n,
          resolve: (clipErrors = []) =>
            resolve({
              bitmap: { width: 1080, height: 1920, close() {} },
              clipErrors,
              clips: [{ clipId: "box", transform: defaultTransform(1080, 1920), bounds: null }],
            }),
          reject,
        });
      });
    }
    dispose() {}
  },
}));

const { applyBatch, beginGesture, cancelGesture, clearHistory, endGestureFirst, gatePayload } =
  await import("../../src/ui/history.js");
const { useStore } = await import("../../src/ui/store.js");
const {
  attachCanvas,
  getPreviewGeometry,
  getPreviewUi,
  startPlayback,
  retryPreview,
  canRetryPreview,
  sound,
} = await import("../../src/ui/panels/preview/playback.js");

const transfer = vi.fn();
let now = 0;
let rafs: (() => void)[] = [];
let stop: () => void = () => {};
const st = () => useStore.getState();
const flush = () => new Promise((r) => setTimeout(r, 0));

/** Answers whatever is in flight (draws it), then lets the engine ask for the next frame. */
async function answer(clipErrors: ClipError[] = []) {
  while (pending.length > 0) {
    pending.shift()?.resolve(clipErrors);
    await flush();
  }
}
/** Moves time on by `ms` and runs one animation frame. */
async function step(ms: number) {
  now += ms;
  const due = rafs;
  rafs = [];
  for (const f of due) f();
  await flush();
}

beforeEach(async () => {
  loadAnswer = () => Promise.resolve({ problems: [], components: {} });
  published.length = 0;
  skips.length = 0;
  vi.stubGlobal("window", {
    kinetic: { project: { publishComponents: (...a: unknown[]) => published.push(a) } },
  });
  now = 1000;
  rafs = [];
  pending.length = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => {
    rafs.push(f);
    return rafs.length;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {
    rafs = [];
  });
  st().applyPayload({
    dir: "/p",
    name: "p",
    load: {
      project: { settings: { fps: 30, durationFrames: 450 } },
      componentCode: "",
      assets: [],
    },
    problems: [],
    changed: [],
    reason: "open",
  });
  stop = startPlayback();
  attachCanvas({
    width: 0,
    height: 0,
    dataset: {},
    getContext: () => ({ transferFromImageBitmap: transfer }),
  } as unknown as HTMLCanvasElement);
  await flush();
  await answer();
  transfer.mockClear();
});

afterEach(() => {
  endGestureFirst();
  stop();
  setLocalValues({});
  st().closeProject();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("preview playback engine", () => {
  it("loads no worker while paused and cannot retry twice before main grants a resume", async () => {
    const retryRender = vi.fn(async () => true);
    vi.stubGlobal("window", { kinetic: { project: { retryRender, publishComponents: vi.fn() } } });
    const load = st().project?.load;
    if (!load) throw new Error("no project");
    st().applyPayload({
      dir: "/p",
      name: "p",
      reason: "open",
      changed: [],
      problems: [],
      load: { ...load, previewId: 1, recovery: { revision: "one", crashes: [], unknown: 2 } },
    });
    expect(pending).toEqual([]);
    expect(st().checksSettled).toBe(true);
    expect(st().workerProblems).toMatchObject([{ code: "crashed", severity: "error" }]);
    expect(retryPreview(null)).toBe(true);
    expect(retryPreview(null)).toBe(false);
    expect(retryRender).toHaveBeenCalledExactlyOnceWith(1, "one", null);
    expect(pending).toEqual([]);
    st().setRenderState(1, { revision: "two", crashes: [], unknown: 0 });
    expect(pending.map((p) => p.frame)).toEqual([0]);
    await answer();
    expect(canRetryPreview()).toBe(false);
  });
  it("retries crashed and timed-out clips together only after main accepts the palette action", async () => {
    const retryRender = vi.fn(async () => true);
    vi.stubGlobal("window", { kinetic: { project: { retryRender, publishComponents: vi.fn() } } });
    const load = st().project?.load;
    if (!load) throw new Error("no project");
    const crash = { clipId: "failed", frame: 0, component: "Boom" };
    st().applyPayload({
      dir: "/p",
      name: "p",
      reason: "open",
      changed: [],
      problems: [],
      load: { ...load, previewId: 1, recovery: { revision: "a", crashes: [crash], unknown: 0 } },
    });
    await answer();
    const timedOut = skips.at(-1);
    if (!timedOut) throw new Error("no worker");
    timedOut.add("slow");
    expect(retryPreview()).toBe(true);
    expect(timedOut.has("slow")).toBe(true);
    expect(retryPreview()).toBe(false);
    st().setRenderState(1, { revision: "b", crashes: [], unknown: 0 });
    await answer();
    expect(timedOut.has("slow")).toBe(false);
    expect(retryRender).toHaveBeenCalledOnce();
  });
  it("Checks clears watchdog skips on all instances of the retried component only after main accepts", async () => {
    const retryRender = vi.fn(async () => true);
    vi.stubGlobal("window", { kinetic: { project: { retryRender, publishComponents: vi.fn() } } });
    const crash = { clipId: "box", frame: 0, component: "Box" };
    st().applyPayload({
      dir: "/p",
      name: "p",
      reason: "open",
      changed: [],
      problems: [],
      load: {
        componentCode: "code",
        assets: [],
        previewId: 1,
        recovery: { revision: "a", crashes: [crash], unknown: 0 },
        project: {
          schemaVersion: 3,
          assets: [],
          settings: {
            width: 1080,
            height: 1920,
            fps: 30,
            durationFrames: 30,
            background: "#000000",
          },
          tracks: [
            {
              id: "t",
              name: "T",
              kind: "visual",
              clips: ["box", "same", "other"].map((id) => ({
                id,
                component: id === "other" ? "Label" : "Box",
                from: 0,
                duration: 30,
                props: {},
              })),
            },
          ],
        },
      },
    });
    await answer();
    const timedOut = skips.at(-1);
    if (!timedOut) throw new Error("no worker");
    for (const id of ["box", "same", "other"]) timedOut.add(id);
    expect(retryPreview("box")).toBe(true);
    expect(retryRender).toHaveBeenCalledExactlyOnceWith(1, "a", "box");
    expect([...timedOut]).toEqual(["box", "same", "other"]);
    st().setRenderState(2, { revision: "b", crashes: [], unknown: 0 });
    expect([...timedOut]).toEqual(["box", "same", "other"]);
    st().setRenderState(1, { revision: "b", crashes: [], unknown: 0 });
    await answer();
    expect([...timedOut]).toEqual(["other"]);
    timedOut.add("box");
    st().setRenderState(1, { revision: "c", crashes: [crash], unknown: 0 });
    await answer();
    retryRender.mockResolvedValueOnce(false);
    expect(retryPreview("box")).toBe(true);
    await flush();
    expect([...timedOut]).toEqual(["other", "box"]);
    expect(canRetryPreview("box")).toBe(true);
  });

  it("a human palette retry names a current timed-out clip even after a previous one was deleted", async () => {
    const retryRender = vi.fn(async () => true);
    vi.stubGlobal("window", { kinetic: { project: { retryRender, publishComponents: vi.fn() } } });
    const { registerPlaybackCommands } = await import("../../src/ui/panels/preview/commands.js");
    const { runCommand } = await import("../../src/ui/commands/registry.js");
    const off = registerPlaybackCommands();
    try {
      const load = st().project?.load;
      if (!load) throw new Error("missing load");
      st().applyPayload({
        dir: "/p",
        name: "p",
        reason: "open",
        changed: [],
        problems: [],
        load: {
          ...load,
          previewId: 2,
          project: {
            schemaVersion: 3,
            settings: { width: 16, height: 16, fps: 30, durationFrames: 30, background: "#000000" },
            assets: [],
            tracks: [
              {
                id: "t",
                name: "T",
                kind: "visual",
                clips: [{ id: "box", component: "Box", from: 0, duration: 30, props: {} }],
              },
            ],
          },
        },
      });
      await answer();
      const timedOut = skips.at(-1);
      if (!timedOut) throw new Error("missing worker");
      timedOut.add("deleted");
      expect(canRetryPreview()).toBe(false);
      expect(retryPreview()).toBe(false);
      timedOut.add("box");
      const id = "render.retryDisabled";
      await runCommand(id, { by: "agent:test" });
      await runCommand(id, { by: "extension:test" });
      expect(retryRender).not.toHaveBeenCalled();
      await runCommand(id, { via: "palette" });
      expect(retryRender).toHaveBeenCalledExactlyOnceWith(2, undefined, { timedOut: "box" });
      expect(timedOut.has("box")).toBe(true);
      expect(canRetryPreview()).toBe(false);
      st().setRenderState(2, {
        revision: "a",
        crashes: [],
        unknown: 0,
        retries: [{ component: null, revision: "a" }],
      });
      expect(pending.map((p) => p.frame)).toEqual([0]);
      await answer();
      expect(timedOut.has("box")).toBe(false);
      expect(timedOut.has("deleted")).toBe(false);
    } finally {
      off();
    }
  });

  it("never carries disabled clips or late frames across opens of the same code", async () => {
    const project = st().project;
    if (!project) throw new Error("no project");
    skips[0]?.add("box");
    move();
    await answer();
    expect(skips).toHaveLength(1);
    expect(skips[0]?.has("box")).toBe(true);
    for (const dir of ["/p", "/next"]) {
      st().setFrame(10);
      const stale = pending.shift();
      expect(stale?.frame).toBe(10);
      transfer.mockClear();
      st().applyPayload({
        dir,
        name: "p",
        load: project.load,
        problems: [],
        changed: [],
        reason: "open",
      });
      expect(skips.at(-1)?.size).toBe(0);
      expect(pending[0]?.frame).toBe(0);
      stale?.resolve();
      await flush();
      expect(transfer).toHaveBeenCalledExactlyOnceWith(null); // clear only, no previous pixels
      await answer();
      expect(getPreviewGeometry()?.frame).toBe(0);
      skips.at(-1)?.add("box");
    }
  });

  it("retries a paused frame once and discards an earlier answer or failure", async () => {
    const disabled = skips[0] as Set<string>;
    disabled.add("box");
    expect(retryPreview("other")).toBe(false);
    expect(canRetryPreview("box")).toBe(true);
    expect(retryPreview("box")).toBe(true);
    expect(retryPreview("box")).toBe(false);
    expect(pending.map((p) => p.frame)).toEqual([0]);
    await answer();
    for (const n of [1, 2]) {
      disabled.add("box");
      st().setFrame(n);
      const stale = pending.shift();
      transfer.mockClear();
      expect(retryPreview()).toBe(true);
      expect(canRetryPreview()).toBe(false);
      if (n === 1) stale?.resolve();
      else stale?.reject(new Error("old frame"));
      await flush();
      expect(transfer).not.toHaveBeenCalled();
      expect(pending.map((p) => p.frame)).toEqual([n]);
      await answer();
      expect(transfer).toHaveBeenCalledOnce();
    }
  });

  it("only the user can retry disabled clips, even when they are off the current frame", async () => {
    const { registerPlaybackCommands, retryDisabled } = await import(
      "../../src/ui/panels/preview/commands.js"
    );
    const { availableCommands, runCommand } = await import("../../src/ui/commands/registry.js");
    const off = registerPlaybackCommands();
    try {
      const id = "render.retryDisabled";
      const offered = () => availableCommands().some((c) => c.id === id);
      const disabled = skips[0] as Set<string>;
      expect(offered()).toBe(false);
      disabled.add("first");
      disabled.add("second");
      expect(st().clipErrors).toEqual([]);
      expect(offered()).toBe(true);
      await runCommand(id, { by: "agent:test" });
      await runCommand(id, { by: "extension:test" });
      expect([...disabled]).toEqual(["first", "second"]);
      expect(pending).toHaveLength(0);
      expect(retryDisabled("first")).toBe(true);
      expect([...disabled]).toEqual(["second"]);
      await answer();
      await runCommand(id, { via: "palette" });
      expect(offered()).toBe(false);
      expect(pending).toHaveLength(1);
      await answer();
    } finally {
      off();
    }
  });

  it("does not offer the same retry again until that frame has answered", async () => {
    const disabled = skips[0] as Set<string>;
    disabled.add("box");
    expect(retryPreview("box")).toBe(true);
    // The watchdog has stopped the clip again but the replacement worker is still loading.
    disabled.add("box");
    expect(canRetryPreview()).toBe(false);
    expect(retryPreview("box")).toBe(false);
    expect(retryPreview()).toBe(false);
    await answer();
    expect(canRetryPreview("box")).toBe(true);
    expect(canRetryPreview()).toBe(true);
  });

  it("publishes only the geometry of the bitmap on the paused canvas", async () => {
    st().setFrame(11);
    expect(getPreviewGeometry()?.frame).toBe(0);
    await answer();
    expect(getPreviewGeometry()).toEqual({
      frame: 11,
      clips: [{ clipId: "box", transform: defaultTransform(1080, 1920), bounds: null }],
    });
    const detach = attachCanvas({
      dataset: {},
      getContext: () => ({ transferFromImageBitmap() {} }),
    } as unknown as HTMLCanvasElement);
    expect(getPreviewGeometry()).toBeNull();
    detach();
    await answer();
    expect(getPreviewGeometry()).toBeNull();
  });

  it("keeps grips through a document echo, redraws, and drops grips on a media change", async () => {
    const project = st().project;
    if (!project) throw new Error("no project");
    const reload = (path: string) =>
      st().applyPayload({
        dir: project.dir,
        name: project.name,
        load: structuredClone(project.load),
        problems: [],
        changed: [path],
        reason: "reload",
      });
    const shown = getPreviewGeometry();
    expect(shown?.frame).toBe(0);
    reload("project.json");
    expect(getPreviewGeometry()).toBe(shown);
    await answer();
    expect(transfer).toHaveBeenCalledTimes(1);
    expect(getPreviewGeometry()).not.toBe(shown);
    reload("assets/card.png");
    expect(getPreviewGeometry()).toBeNull();
    await answer();
    expect(getPreviewGeometry()?.frame).toBe(0);
  });

  it("redraws the frame on screen when its canvas lost it, and keeps the grips meanwhile", async () => {
    const shown = getPreviewGeometry();
    gpuBack();
    expect(getPreviewGeometry()).toBe(shown);
    expect(pending.map((p) => p.frame)).toEqual([0]);
    await answer();
    expect(transfer).toHaveBeenCalledTimes(1);
  });

  it("asks again for a frame that was drawn, or failed, while the canvas was lost", async () => {
    st().setFrame(3);
    gpuBack();
    pending.shift()?.resolve();
    await flush();
    expect(transfer).not.toHaveBeenCalled();
    expect(pending.map((p) => p.frame)).toEqual([3]);
    await answer();
    transfer.mockClear();
    st().setFrame(4);
    pending.shift()?.reject(new Error("no canvas"));
    await flush();
    expect(pending).toEqual([]);
    gpuBack();
    expect(pending.map((p) => p.frame)).toEqual([4]);
    await answer();
    expect(transfer).toHaveBeenCalledTimes(1);
    expect(getPreviewUi().error).toBeNull();
  });

  it("redraws a frame by itself once: it may be what ends the GPU process", async () => {
    gpuBack();
    expect(pending.map((p) => p.frame)).toEqual([0]);
    gpuBack(); // lost again, before the answer
    await answer();
    expect(transfer).toHaveBeenCalledTimes(1);
    gpuBack(); // and after it
    expect(pending).toEqual([]);

    // a move draws as always, and so does the way back; each may be redrawn once more
    for (const frame of [1, 0]) {
      st().setFrame(frame);
      expect(pending.map((p) => p.frame)).toEqual([frame]);
      await answer();
      gpuBack();
      expect(pending.map((p) => p.frame)).toEqual([frame]);
      await answer();
      gpuBack();
      expect(pending).toEqual([]);
    }
  });

  it("loads everything again after a loss: a component's own canvases are lost as well", async () => {
    asked.length = 0;
    gpuBack();
    expect(asked).toEqual(["forget", "load"]);
    await answer();
    // not drawn by itself again: the next picture, of another frame, has to bring everything
    gpuBack();
    expect(pending).toEqual([]);
    st().setFrame(1);
    expect(asked).toEqual(["forget", "load", "forget", "load"]);
    expect(pending.map((p) => p.frame)).toEqual([1]);
    await answer();
    // and only that one: the frames after it have it all
    st().setFrame(2);
    expect(pending.map((p) => p.frame)).toEqual([2]);
    await answer();
    expect(asked).toEqual(["forget", "load", "forget", "load"]);
  });

  it("loads everything after a loss without a canvas too, and nothing for a new canvas alone", async () => {
    const canvas = () =>
      ({
        dataset: {},
        getContext: () => ({ transferFromImageBitmap() {} }),
      }) as unknown as HTMLCanvasElement;
    asked.length = 0;
    attachCanvas(canvas())();
    const detach = attachCanvas(canvas());
    await answer();
    expect(asked).toEqual([]);

    detach();
    gpuBack();
    expect(asked).toEqual(["forget", "load"]);
    expect(pending).toEqual([]);
    attachCanvas(canvas());
    expect(pending.map((p) => p.frame)).toEqual([0]);
    await answer();
    expect(asked).toEqual(["forget", "load"]);

    // opening the Preview drew it, no loss did: it is still redrawn by itself once
    gpuBack();
    expect(pending.map((p) => p.frame)).toEqual([0]);
    await answer();
    gpuBack();
    expect(pending).toEqual([]);
  });

  it.each(["open", "closed"])(
    "a load that ends the GPU process before it answers is not repeated (Preview %s)",
    async (preview) => {
      if (preview === "closed")
        attachCanvas({
          dataset: {},
          getContext: () => ({ transferFromImageBitmap() {} }),
        } as unknown as HTMLCanvasElement)();
      const loads = () => asked.filter((a) => a === "load").length;
      loadAnswer = async () => {
        await Promise.resolve();
        if (loads() < 9) gpuBack(); // 9: a repeated load must not hang the test
        return { problems: [], components: {} };
      };
      asked.length = 0;
      gpuBack();
      await flush();
      await answer();
      st().setZoom("fit"); // nor does any other change of the store repeat it
      expect(loads()).toBe(1);
    },
  );

  it("redraws a frame by itself again after a move away and back", async () => {
    gpuBack();
    await answer();
    for (const frame of [1, 0]) {
      st().setFrame(frame);
      await answer();
    }
    gpuBack();
    expect(pending.map((p) => p.frame)).toEqual([0]);
    await answer();
  });

  it("draws an edit of a frame it no longer redraws by itself", async () => {
    gpuBack();
    await answer();
    const load = st().project?.load;
    if (!load) throw new Error("no project");
    st().applyPayload({
      dir: "/p",
      name: "p",
      load: { ...load },
      problems: [],
      changed: [],
      reason: "reload",
    });
    expect(pending.map((p) => p.frame)).toEqual([0]);
    await answer();
    gpuBack();
    expect(pending.map((p) => p.frame)).toEqual([0]);
    await answer();
  });

  it("leaves an unusable canvas empty and draws again on a working canvas", async () => {
    attachCanvas({ dataset: {}, getContext: () => null } as unknown as HTMLCanvasElement);
    await answer();
    expect(getPreviewGeometry()).toBeNull();
    attachCanvas({
      dataset: {},
      getContext: () => ({ transferFromImageBitmap() {} }),
    } as unknown as HTMLCanvasElement);
    await answer();
    expect(getPreviewGeometry()?.frame).toBe(0);
  });

  const move = () => st().showDocument({ settings: { fps: 30, durationFrames: 450 }, tracks: [] });

  it("keeps painting during continuous drags without publishing obsolete hit targets", async () => {
    const loads = vi.fn(loadAnswer);
    loadAnswer = loads;
    beginGesture();
    move();
    for (let n = 1; n <= 3; n++) {
      move();
      move();
      pending.shift()?.resolve();
      await flush();
      expect(transfer).toHaveBeenCalledTimes(n);
      expect(getPreviewGeometry()).toBeNull();
      expect(loads).toHaveBeenCalledTimes(n + 1);
      expect(pending).toHaveLength(1);
    }
    await answer();
    expect(transfer).toHaveBeenCalledTimes(4);
    expect(getPreviewGeometry()?.frame).toBe(0);
  });

  it("reports the same draw error again after a reload, and clears it after a repair", async () => {
    const project = st().project;
    if (!project) throw new Error("no project");
    const reload = (componentCode: string) =>
      st().applyPayload({
        dir: project.dir,
        name: project.name,
        load: { ...project.load, componentCode },
        problems: [],
        changed: ["components/Box.ts"],
        reason: "reload",
      });
    const error: ClipError = {
      clipId: "box",
      component: "Box",
      frame: 0,
      kind: "draw-threw",
      message: say`failed`,
      location: { file: "components/Box.ts", line: 2, column: 1 },
    };
    for (let save = 0; save < 2; save++) {
      reload("throw Error('failed')");
      expect(st().clipErrors).toEqual([]);
      await answer([{ ...error }]);
      expect(st().clipErrors).toEqual([error]);
    }
    reload("// repaired");
    await answer();
    expect(st().clipErrors).toEqual([]);
  });

  it("immediately forwards a code reload during a slow drag and drops the old pixels", async () => {
    const loads = vi.fn(loadAnswer);
    loadAnswer = loads;
    beginGesture();
    move();
    const project = st().project;
    if (!project) throw new Error("no project");
    st().applyPayload({
      dir: project.dir,
      name: project.name,
      load: { ...project.load, componentCode: "// fixed" },
      problems: [],
      changed: ["components/Box.ts"],
      reason: "reload",
    });
    expect(loads).toHaveBeenCalledTimes(2);
    pending.shift()?.resolve();
    await flush();
    expect(transfer).not.toHaveBeenCalled();
    await answer();
    expect(transfer).toHaveBeenCalledTimes(1);
  });

  it("cannot paint an intermediate bitmap from a previous drag", async () => {
    const id = beginGesture();
    move();
    move();
    cancelGesture(id);
    beginGesture();
    move();
    pending.shift()?.resolve();
    await flush();
    expect(transfer).not.toHaveBeenCalled();
    expect(getPreviewGeometry()).toBeNull();
    await answer();
    expect(transfer).toHaveBeenCalledTimes(1);
  });

  it("discards a late bitmap after an optimistic edit and redraws the same frame", async () => {
    st().setFrame(9);
    st().showDocument({ settings: { fps: 30, durationFrames: 450 }, tracks: [] });
    expect(getPreviewGeometry()).toBeNull();
    pending.shift()?.resolve();
    await flush();
    expect(getPreviewGeometry()).toBeNull();
    expect(pending[0]?.frame).toBe(9);
    await answer();
    expect(getPreviewGeometry()?.frame).toBe(9);
    st().closeProject();
    expect(getPreviewGeometry()).toBeNull();
  });

  it("recovers the previous frame's geometry after a failed seek", async () => {
    st().setFrame(1);
    pending.shift()?.reject(new Error("boom"));
    await flush();
    expect(getPreviewGeometry()).toBeNull();
    st().setFrame(0);
    await answer();
    expect(getPreviewGeometry()?.frame).toBe(0);
  });

  it("a loop wrap is not counted as dropping frames", async () => {
    st().setLoop(true);
    st().setFrame(440);
    await answer();
    st().play();
    // 60 Hz, each frame drawn before the next animation frame: never behind.
    for (let i = 0; i < 60; i++) {
      await step(1000 / 60);
      await answer();
      expect(st().playback.dropping).toBe(false);
    }
    expect(st().playback.frame).toBeLessThan(440); // it wrapped
    expect(st().playback.playing).toBe(true);
  });

  it("a seek while a frame is being drawn is not counted as dropping frames", async () => {
    st().play();
    await step(1000 / 30);
    expect(pending.length).toBe(1);
    st().setFrame(300); // Home/End/G/scrub while playing
    await answer();
    expect(st().playback.dropping).toBe(false);
  });

  it.each([
    { dir: 1, seek: 0, edge: 300 },
    { dir: -1, seek: 449, edge: 360 },
  ] as const)(
    "a running seek to $seek continues from $edge without waiting",
    async ({ dir, seek, edge }) => {
      setLocalValues({ [PLAY_RANGE_ID]: { in: 300, out: 360 } });
      st().setLoop(false);
      st().setFrame(330);
      st().shuttle(dir);
      st().setFrame(seek);
      expect(st().playback.frame).toBe(edge);
      await step(1000 / 30);
      expect(st().playback).toMatchObject({ frame: edge + dir, playing: true });
    },
  );

  it.each([
    { change: "clearing", range: null, next: 121 },
    { change: "widening", range: { in: 100, out: 170 }, next: 121 },
    { change: "moving", range: { in: 300, out: 360 }, next: 301 },
  ])(
    "$change a range after a wrap counts from the visible frame or the new in point",
    async ({ range, next }) => {
      setLocalValues({ [PLAY_RANGE_ID]: { in: 100, out: 129 } });
      st().setLoop(true);
      st().setFrame(120);
      st().play();
      await step(1000);
      expect(st().playback.frame).toBe(120); // unwrapped clock is at 150
      setLocalValues({ [PLAY_RANGE_ID]: range });
      await step(1000 / 30);
      expect(st().playback.frame).toBe(next);
    },
  );

  it("an unchanged range keeps partial frame time and marking Out stops at that frame", async () => {
    const range = { in: 100, out: 129 };
    setLocalValues({ [PLAY_RANGE_ID]: range });
    st().setLoop(false);
    st().setFrame(120);
    st().play();
    await step(20);
    setLocalValues({ [PLAY_RANGE_ID]: { ...range } });
    await step(20);
    expect(st().playback.frame).toBe(121);
    setLocalValues({ [PLAY_RANGE_ID]: { ...range, out: 121 } });
    await step(1000 / 30);
    expect(st().playback).toMatchObject({ frame: 121, playing: false });
  });

  it("a slow frame is counted as dropping frames", async () => {
    st().play();
    await step(1000 / 30);
    expect(pending.length).toBe(1);
    for (let i = 0; i < 6; i++) await step(1000 / 30); // the clock moves on 6 frames
    await answer();
    expect(st().playback.dropping).toBe(true);
  });

  it("turning loop off after a wrap keeps playing from the current frame", async () => {
    st().setLoop(true);
    st().setFrame(440);
    await answer();
    st().play();
    for (let i = 0; i < 30; i++) {
      await step(1000 / 30);
      await answer();
    }
    const at = st().playback.frame;
    expect(at).toBeLessThan(440);
    st().setLoop(false);
    await step(1000 / 30);
    await answer();
    expect(st().playback.playing).toBe(true);
    expect(st().playback.frame).toBeGreaterThanOrEqual(at);
    expect(st().playback.frame).toBeLessThan(at + 3);
  });

  it("waits for a newer load when main has already retired the frame's document", async () => {
    st().setFrame(3);
    const stale = pending.shift();
    expect(stale?.frame).toBe(3);
    stale?.reject(Object.assign(new Error(), { name: "SupersededError" }));
    await flush();
    expect(pending).toHaveLength(0);
    expect(getPreviewUi().error).toBeNull();
    move();
    expect(pending.map((p) => p.frame)).toEqual([3]);
    await answer();
  });

  it("one failed frame does not stop drawing during playback", async () => {
    st().play();
    await step(1000 / 30);
    pending.shift()?.reject(new Error("boom"));
    await flush();
    await step(1000 / 30);
    expect(pending.length).toBe(1); // the next frame is asked for
    const want = pending[0]?.frame;
    await answer();
    expect(want).toBeGreaterThan(1);
  });
});

describe("the project's sound", () => {
  const clip = (id: string) => ({ id, asset: "s", from: 0, duration: 300, volume: 0.5 });
  const audio = (id: string, more = {}) => ({
    id,
    name: id,
    kind: "audio",
    clips: [clip(id)],
    ...more,
  });
  /** Shows a project with `tracks`; the player only notes what it is told. */
  const withSound = async (...tracks: unknown[]) => {
    const { player } = sound;
    const noted = {
      anchor: vi.spyOn(player, "anchor").mockImplementation(() => {}),
      setSound: vi.spyOn(player, "setSound").mockImplementation(() => {}),
      stop: vi.spyOn(player, "stop"),
      letOut: vi.spyOn(player, "letOut"),
      elapsed: vi.spyOn(player, "elapsed").mockImplementation(() => now - 1000),
    };
    st().showDocument({ settings: { fps: 30, durationFrames: 450 }, tracks });
    await answer();
    return noted;
  };
  const heard = (calls: { mock: { calls: Parameters<typeof sound.player.setSound>[] } }) =>
    calls.mock.calls.at(-1)?.[0].items.map((i) => i.clipId);

  it("is what the Preview shows of it: mute, solo and what a check refuses are left out", async () => {
    const broken = { ...audio("x"), clips: [{ ...clip("x"), from: "soon" }] };
    const { setSound } = await withSound(
      audio("a"),
      audio("b"),
      audio("c", { muted: true }),
      broken,
    );
    expect(heard(setSound)).toEqual(["a", "b"]);
    setLocalValues({ [TIMELINE_SOLO_ID]: ["b"] });
    expect(heard(setSound)).toEqual(["b"]);
    // a change of the picture's alone leaves the sound as it is
    const times = setSound.mock.calls.length;
    const doc = st().project?.load.project as { settings: object };
    st().showDocument({ ...doc, settings: { ...doc.settings, background: "#ffffff" } });
    expect(setSound.mock.calls).toHaveLength(times);
  });

  it("Mute Preview Sound silences only the output: no edit, no new mix, kept on this computer", async () => {
    const { runCommand, getCommands } = await import("../../src/ui/commands/registry.js");
    const { historyEntries } = await import("../../src/ui/history.js");
    const kept: Record<"user" | "machine", Record<string, unknown>> = { user: {}, machine: {} };
    const set = vi.fn(async (scope: "user" | "machine", id: string, value: unknown) => {
      kept[scope][id] = value;
    });
    const settings = { all: async () => structuredClone(kept), set, onChanged: () => () => {} };
    vi.stubGlobal("window", {
      kinetic: { settings, window: { setZoom: async () => {} }, project: window.kinetic.project },
    });
    await loadSettings();
    const off = registerPlaybackCommands();
    const muted = vi.spyOn(sound.player, "setMuted").mockImplementation(() => {});
    const { setSound } = await withSound(audio("a"));
    const before = {
      doc: st().project?.load.project,
      mixes: setSound.mock.calls.length,
      history: historyEntries().length,
    };
    const checked = () =>
      getCommands()
        .find((c) => c.id === "playback.mute")
        ?.checked?.();
    const tell = (sound.player as unknown as { tell: (f: unknown, no: boolean) => void }).tell;
    const codes = () => st().soundProblems.map((p) => p.code);
    try {
      expect(checked()).toBe(false);
      tell(new Map(), true);
      expect(codes()).toEqual(["no-sound-output"]);
      await runCommand("playback.mute");
      expect(checked()).toBe(true);
      expect(muted).toHaveBeenLastCalledWith(true);
      expect(kept).toEqual({ user: {}, machine: { [PREVIEW_MUTED_ID]: true } });
      // nothing would be heard, so a missing output is no news
      expect(codes()).toEqual([]);
      expect(st().project?.load.project).toBe(before.doc);
      expect(setSound.mock.calls).toHaveLength(before.mixes);
      expect(historyEntries()).toHaveLength(before.history);
      await runCommand("playback.mute");
      expect(checked()).toBe(false);
      expect(muted).toHaveBeenLastCalledWith(false);
      expect(codes()).toEqual(["no-sound-output"]);
    } finally {
      tell(new Map(), false);
      off();
    }
  });

  it("checks each sound a clip uses, heard or not, and none that is on no clip", async () => {
    const other = (id: string, asset: string) => ({
      ...audio(id),
      clips: [{ ...clip(id), asset }],
    });
    useStore.setState((s) => ({
      project: s.project && {
        ...s.project,
        waveSources: { s: "file-s", quiet: "file-q", spare: "file-x" },
      },
    }));
    const { setSound } = await withSound(audio("a"), { ...other("b", "quiet"), muted: true });
    const names = () => Object.values(setSound.mock.calls.at(-1)?.[0].sources ?? {});
    expect(names()).toEqual(["file-s", "file-q"]);
    const tell = (sound.player as unknown as { tell: (f: unknown, no: boolean) => void }).tell;
    tell(
      new Map([
        ["file-x", { problem: "unreadable" }],
        ["file-q", { problem: "slow" }],
      ]),
      false,
    );
    const doc = st().project?.load.project as object;
    const assets = ["s", "quiet", "spare"].map((id) => ({ id, path: `${id}.wav`, type: "audio" }));
    const wrong = () => st().soundProblems.map((p) => p.path[1]);
    st().showDocument({ ...doc, assets });
    expect(wrong()).toEqual([1]);
    // on a clip from now on: what is known of it counts
    st().showDocument({ ...doc, assets, tracks: [audio("a"), other("b", "spare")] });
    expect(wrong()).toEqual([2]);
    st().showDocument({ ...doc, assets, tracks: [] });
    expect(wrong()).toEqual([]);
  });

  it("starts anew at the same time when the frame rate changes while it plays", async () => {
    const { anchor } = await withSound(audio("a"));
    st().play();
    await step(1000);
    anchor.mockClear();
    st().showDocument({ settings: { fps: 60, durationFrames: 450 }, tracks: [audio("a")] });
    expect(anchor).toHaveBeenLastCalledWith({ frame: 60, lo: 0, hi: 449, loop: false, fps: 60 });
  });

  it("no output is told in Live Checks, as long as there is something to hear", async () => {
    const { player } = sound;
    await withSound(audio("a"));
    const codes = () => st().soundProblems.map((p) => p.code);
    // what the player says when it finds none
    Object.assign(player, { noDevice: true });
    (player as unknown as { tellMissing(): void }).tellMissing();
    expect(codes()).toEqual(["no-sound-output"]);
    st().showDocument({ settings: { fps: 30, durationFrames: 450 }, tracks: [] });
    expect(codes()).toEqual([]);
  });

  it("plays at 1x only, anew from each jump, and lets the last frame be heard", async () => {
    const { anchor, stop: cut, letOut } = await withSound(audio("a"));
    st().play();
    expect(anchor).toHaveBeenLastCalledWith({ frame: 0, lo: 0, hi: 449, loop: false, fps: 30 });
    st().setFrame(100);
    expect(anchor).toHaveBeenLastCalledWith(expect.objectContaining({ frame: 100 }));
    st().shuttle(1);
    expect(anchor).toHaveBeenLastCalledWith(null);
    st().pause();
    expect(cut).toHaveBeenCalled();
    expect(letOut).not.toHaveBeenCalled();
    setLocalValues({ [PLAY_RANGE_ID]: { in: 100, out: 129 } });
    st().setLoop(true);
    st().play();
    expect(anchor).toHaveBeenLastCalledWith({ frame: 100, lo: 100, hi: 129, loop: true, fps: 30 });
    st().setLoop(false);
    await step(2000);
    expect(st().playback).toMatchObject({ playing: false, frame: 129 });
    expect(letOut).toHaveBeenCalledOnce();
    cut.mockClear();
    st().setFrame(5);
    expect(cut).toHaveBeenCalled();
  });
});

describe("an asset's own sound", () => {
  it("and the Preview never play together, and moving the playhead leaves it alone", () => {
    const cut = vi.spyOn(sound.player, "stop");
    vi.stubGlobal("window", {
      kinetic: { project: { publishComponents() {}, soundPiece: async () => null } },
    });
    useStore.setState((s) => ({
      project: s.project && { ...s.project, waveSources: { s: "file-s" }, sessionId: 1 },
    }));
    st().shuttle(1);
    st().shuttle(1);
    st().playAsset("s");
    expect(st()).toMatchObject({ playingAsset: "s", playback: { playing: false, speed: 1 } });
    cut.mockClear();
    st().setFrame(20);
    expect(cut).not.toHaveBeenCalled();
    expect(st().playingAsset).toBe("s");
    for (const play of [() => st().play(), () => st().shuttle(-1)]) {
      st().playAsset("s");
      play();
      expect(st()).toMatchObject({ playingAsset: null, playback: { playing: true } });
    }
    // Stop (K), what a dialog calls as it opens, and Stop and Return
    for (const stop of [() => st().shuttle(0), () => st().pause(), () => st().stopAndReturn()]) {
      st().playAsset("s");
      stop();
      expect(st()).toMatchObject({ playingAsset: null, playback: { playing: false } });
    }
    st().playAsset("s");
    st().closeProject();
    expect(st().playingAsset).toBeNull();
  });
});

describe("a file on its way (an asset an edit just added)", () => {
  const FONT = { id: "a1", type: "font", path: "assets/fonts/f.ttf" };
  const doc = (assets: unknown[]) => ({
    schemaVersion: 3,
    settings: { width: 1080, height: 1920, fps: 30, durationFrames: 450, background: "#000000" },
    assets,
    tracks: [],
  });
  const read = (project: unknown, o: { reason: "open" | "reload"; writes: number }) =>
    gatePayload(
      {
        dir: "/p",
        name: "p",
        load: { project, componentCode: "", assets: [] },
        problems: [],
        changed: ["project.json"],
        ...o,
      },
      st().applyPayload,
    );
  const lacks = (id: string): ClipError => ({
    clipId: "text",
    component: "Text",
    frame: 0,
    kind: "missing-asset",
    message: say`Missing asset: ${quoted(id)}`,
  });
  const messages = () => st().clipErrors.map((e) => e.message);
  beforeEach(async () => {
    clearHistory();
    read(doc([]), { reason: "open", writes: 0 });
    await flush();
    await answer();
    transfer.mockClear();
  });
  afterEach(clearHistory);

  it("keeps the last picture and tells no error until main has read the files", async () => {
    st().showDocument(doc([FONT]));
    await answer([lacks("a1")]);
    expect(transfer).not.toHaveBeenCalled();
    expect(messages()).toEqual([]);
    expect(pending).toHaveLength(0); // not asked again and again

    // main looked, and the file isn't there: told at once
    read(doc([FONT]), { reason: "reload", writes: 0 });
    await answer([lacks("a1")]);
    expect(transfer).toHaveBeenCalledTimes(1);
    expect(messages()).toEqual(['Missing asset: "a1"']);
  });

  it("still draws and tells what lacks a file main has looked for", async () => {
    st().showDocument(doc([FONT]));
    await answer([lacks("gone")]);
    expect(transfer).toHaveBeenCalledTimes(1);
    expect(messages()).toEqual(['Missing asset: "gone"']);
  });

  it.each([undefined, 1])("ends the wait when the read fails (writes: %s)", async (writes) => {
    const applyBatch_ = vi.fn(async () => ({ inverse: [], touched: [], write: 1 }));
    window.kinetic.project.applyBatch = applyBatch_ as never;
    await applyBatch([{ type: "addAsset", payload: { asset: FONT } }], { by: "you" });
    await answer([lacks("a1")]);
    expect(messages()).toEqual([]);
    gatePayload(
      {
        dir: "/p",
        name: "p",
        load: null,
        problems: [],
        changed: [],
        reason: "reload",
        ...(writes === undefined ? {} : { writes }),
      },
      st().applyPayload,
    );
    await answer([lacks("a1")]);
    expect(messages()).toEqual(['Missing asset: "a1"']);
  });

  it("ends the wait when the disk refused the change, since no read follows", async () => {
    const answered = Promise.withResolvers<unknown>();
    window.kinetic.project.applyBatch = (() => answered.promise) as never;
    const written = applyBatch([{ type: "addAsset", payload: { asset: FONT } }], { by: "you" });
    await answer([lacks("a1")]);
    expect(messages()).toEqual([]);
    answered.resolve({ problem: { key: "project.write.diskFull" }, code: "ENOSPC" });
    await written;
    await answer([lacks("a1")]);
    expect(messages()).toEqual(['Missing asset: "a1"']);
  });
});

describe("the component table the Preview publishes to main (spec §4.1)", () => {
  const box = { Box: { source: "project", props: {}, file: "components/B.ts" } };
  const reload = async () => {
    st().applyPayload({
      dir: "/p",
      name: "p",
      load: {
        project: { settings: { fps: 30, durationFrames: 450 } },
        componentCode: "// changed",
        assets: [],
      },
      problems: [],
      changed: ["components/Box.ts"],
      reason: "reload",
    });
    await flush();
  };

  it("publishes each load's component descriptions for the open project", async () => {
    loadAnswer = () => Promise.resolve({ problems: [], components: box });
    await reload();
    expect(published.at(-1)).toEqual(["/p", box, true]);
  });

  it("shares good source files but disables prop edits on a partial build", async () => {
    const page = await import("../../src/ui/page-components.js");
    page.setPageComponents(null); // a project just opened: no table before this one either
    const problem = { severity: "error", code: "component-build", message: "x", path: [] };
    loadAnswer = () => Promise.resolve({ problems: [problem], components: box });
    await reload();
    expect(published.at(-1)).toEqual(["/p", box, false]);
    expect(page.pageComponents()).toBeNull();
    expect(page.pageComponentFiles()?.get("Box")).toBe("components/B.ts");
  });

  it("publishes a table once, however many edits come after it, and again after a failure", async () => {
    const page = await import("../../src/ui/page-components.js");
    const heard = vi.fn();
    const off = page.subscribePageComponents(heard);
    const loads = asked.length;
    published.length = 0;
    loadAnswer = () => Promise.resolve({ problems: [], components: box });
    for (let i = 0; i < 5; i++) await reload();
    expect(asked.length - loads).toBe(5);
    expect(published).toEqual([["/p", box, true]]);
    expect(heard).toHaveBeenCalledTimes(1);
    const problem = { severity: "error", code: "component-build", message: "x", path: [] };
    loadAnswer = () => Promise.resolve({ problems: [problem], components: box });
    for (let i = 0; i < 5; i++) await reload();
    expect(published.slice(1)).toEqual([["/p", box, false]]);
    expect(heard).toHaveBeenCalledTimes(2);
    loadAnswer = () => Promise.reject(new Error("stalled"));
    await reload();
    loadAnswer = () => Promise.resolve({ problems: [], components: box });
    await reload();
    expect(published.slice(2)).toEqual([
      ["/p", null, false],
      ["/p", box, true],
    ]);
    expect(page.pageComponents()?.has("Box")).toBe(true);
    off();
  });

  it("publishes none when the load fails", async () => {
    loadAnswer = () => Promise.reject(new Error("stalled"));
    await reload();
    expect(published.at(-1)).toEqual(["/p", null, false]);
  });
});
