import { afterEach, expect, it, vi } from "vitest";
import type { SnapshotPreview } from "../../src/shared/bridge.js";
import { snapshotLabels } from "../../src/ui/snapshots/labels.js";
import { previewFrame } from "../../src/ui/snapshots/preview.js";

const testWorker = vi.hoisted(() => ({
  load: vi.fn(async () => ({ problems: [] })),
  frame: vi.fn(async (n: number) => ({
    bitmap: { width: 20, height: 10, close: vi.fn() },
    clipErrors: [],
    n,
  })),
  dispose: vi.fn(),
}));
vi.mock("../../src/ui/preview/worker-client.js", () => ({
  PreviewWorker: class {
    load = testWorker.load;
    frame = testWorker.frame;
    dispose = testWorker.dispose;
  },
}));

const loaded = {
  token: "chosen",
  load: {
    previewId: 7,
    project: { settings: { fps: 30, durationFrames: 12 } },
    componentCode: "",
    assets: [],
  },
} satisfies SnapshotPreview;
function bridge() {
  const project = {
    previewSnapshot: vi.fn(async (): Promise<SnapshotPreview> => loaded),
    beginSnapshot: vi.fn(async () => true),
    endSnapshot: vi.fn(),
  };
  vi.stubGlobal("window", { kinetic: { project } });
  return project;
}
const transferFromImageBitmap = vi.fn();
const canvas = {
  getContext: (kind: string) => (kind === "bitmaprenderer" ? { transferFromImageBitmap } : null),
} as unknown as HTMLCanvasElement;

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
it("renders only the selected snapshot, at the playhead or its last frame, then releases it", async () => {
  const project = bridge();
  for (const frame of [6, 99]) {
    const result = await previewFrame(
      "one",
      { frame, fps: 30 },
      canvas,
      new AbortController().signal,
    );
    expect(result).toEqual({ token: "chosen", drawn: true });
    expect(project.beginSnapshot).toHaveBeenLastCalledWith(7, frame === 6 ? 6 : 11);
    expect(project.endSnapshot).toHaveBeenLastCalledWith(7);
    expect(testWorker.frame).toHaveBeenLastCalledWith(frame === 6 ? 6 : 11);
    const drawn = await testWorker.frame.mock.results.at(-1)?.value;
    expect(transferFromImageBitmap).toHaveBeenLastCalledWith(drawn?.bitmap);
    expect(canvas).toMatchObject({ width: 20, height: 10 });
    expect(drawn?.bitmap.close).toHaveBeenCalledOnce();
  }
  expect(transferFromImageBitmap).toHaveBeenCalledTimes(2);
  expect(transferFromImageBitmap).toHaveBeenCalledBefore(testWorker.dispose);
  expect(testWorker.dispose).toHaveBeenCalledTimes(2);
  expect(project.beginSnapshot).toHaveBeenCalledBefore(testWorker.load);
  expect(testWorker.dispose).toHaveBeenCalledBefore(project.endSnapshot);
});
it("shows the moment the playhead is on when the snapshot has another frame rate", async () => {
  const project = bridge();
  for (const [frame, drawn] of [
    [10, 5],
    // past its end: its last frame
    [99, 11],
  ] as const) {
    await previewFrame("one", { frame, fps: 60 }, canvas, new AbortController().signal);
    expect(project.beginSnapshot).toHaveBeenLastCalledWith(7, drawn);
    expect(testWorker.frame).toHaveBeenLastCalledWith(drawn);
  }
});
it("keeps Restore available and releases the frame when no bitmap context is available", async () => {
  const project = bridge();
  const unavailable = { getContext: () => null } as unknown as HTMLCanvasElement;
  const result = await previewFrame(
    "one",
    { frame: 4, fps: 30 },
    unavailable,
    new AbortController().signal,
  );
  expect(result).toEqual({ token: "chosen", drawn: false });
  const frame = await testWorker.frame.mock.results[0]?.value;
  expect(frame?.bitmap.close).toHaveBeenCalledOnce();
  expect(testWorker.dispose).toHaveBeenCalledOnce();
  expect(project.endSnapshot).toHaveBeenCalledOnce();
});
it("does not leave a stale bitmap or token when changing rows mid-draw", async () => {
  const project = bridge();
  const stop = new AbortController();
  const close = vi.fn();
  testWorker.frame.mockImplementationOnce(async (n) => {
    stop.abort();
    return { bitmap: { width: 30, height: 10, close }, clipErrors: [], n };
  });
  expect(await previewFrame("old", { frame: 4, fps: 30 }, canvas, stop.signal)).toBeNull();
  expect(close).toHaveBeenCalledOnce();
  expect(transferFromImageBitmap).not.toHaveBeenCalled();
  expect(testWorker.dispose).toHaveBeenCalledOnce();
  expect(project.endSnapshot).toHaveBeenCalledExactlyOnceWith(7);
});
it.each(["read", "begin", "load"])(
  "releases only its own snapshot when cancelled during %s",
  async (phase) => {
    const project = bridge();
    const stop = new AbortController();
    const hold = Promise.withResolvers<void>();
    const paused = Promise.withResolvers<void>();
    const pause = async () => {
      stop.abort();
      paused.resolve();
      await hold.promise;
    };
    if (phase === "read")
      project.previewSnapshot.mockImplementationOnce(async () => {
        await pause();
        return loaded;
      });
    if (phase === "begin")
      project.beginSnapshot.mockImplementationOnce(async () => {
        await pause();
        return true;
      });
    if (phase === "load")
      testWorker.load.mockImplementationOnce(async () => {
        await pause();
        return { problems: [] };
      });
    const result = previewFrame("one", { frame: 2, fps: 30 }, canvas, stop.signal);
    await paused.promise;
    hold.resolve();
    if (phase !== "read") expect(project.endSnapshot).toHaveBeenCalledExactlyOnceWith(7);
    expect(await result).toBeNull();
    expect(project.endSnapshot).toHaveBeenCalledExactlyOnceWith(7);
    expect(testWorker.load).toHaveBeenCalledTimes(phase === "load" ? 1 : 0);
    expect(testWorker.frame).not.toHaveBeenCalled();
  },
);
it("leaves Restore available without executing a paused, superseded or untracked build", async () => {
  const project = bridge();
  project.previewSnapshot.mockResolvedValueOnce({
    token: "chosen",
    load: { ...loaded.load, recovery: { revision: "hold", crashes: [], unknown: 2 } },
  });
  project.previewSnapshot.mockResolvedValueOnce({
    token: "chosen",
    load: { project: loaded.load.project, componentCode: "", assets: [] },
  });
  project.beginSnapshot.mockResolvedValueOnce(false);
  for (const name of ["paused", "untracked", "superseded"]) {
    expect(
      await previewFrame(name, { frame: 2, fps: 30 }, canvas, new AbortController().signal),
    ).toEqual({
      token: "chosen",
      drawn: false,
    });
  }
  expect(testWorker.load).not.toHaveBeenCalled();
  expect(project.beginSnapshot).toHaveBeenCalledOnce();
  expect(project.endSnapshot).toHaveBeenCalledTimes(2);
});
it("distinguishes a valid snapshot without a drawable frame from a failed read", async () => {
  const read = vi
    .fn()
    .mockResolvedValueOnce({ token: "broken", load: null })
    .mockResolvedValueOnce({ refusal: { code: "snapshot.invalid", message: "missing" } });
  vi.stubGlobal("window", { kinetic: { project: { previewSnapshot: read } } });
  const signal = new AbortController().signal;
  expect(await previewFrame("one", { frame: 0, fps: 30 }, canvas, signal)).toEqual({
    token: "broken",
    drawn: false,
  });
  expect(await previewFrame("two", { frame: 0, fps: 30 }, canvas, signal)).toEqual({
    error: "snapshot.invalid",
  });
  expect(testWorker.load).not.toHaveBeenCalled();
});

it("passes on what a copy holds that Kinetic can't use", async () => {
  const asar = { item: "components/lib.asar", folder: ".kinetic/snapshots/one" };
  bridge().previewSnapshot.mockResolvedValueOnce({
    refusal: { code: "snapshot.asar", message: "no", asar },
  });
  expect(
    await previewFrame("one", { frame: 0, fps: 30 }, canvas, new AbortController().signal),
  ).toEqual({
    error: "snapshot.asar",
    asar,
  });
});

it("distinguishes snapshots in the same second and leaves distinct times unchanged", () => {
  const first = Date.UTC(2026, 0, 1, 10, 1);
  const later = first + 60000;
  const [latest, second, earlier] = snapshotLabels([later, first + 90, first]);
  expect(latest).toBe(snapshotLabels([later])[0]);
  expect(second).not.toBe(earlier);
  expect(second).toMatch(/^Copy 2 /);
  expect(earlier).toMatch(/^Copy 1 /);
});
