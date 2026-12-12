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

const loaded: SnapshotPreview = {
  token: "chosen",
  load: { project: { settings: { fps: 30, durationFrames: 12 } }, componentCode: "", assets: [] },
};
const drawImage = vi.fn();
const canvas = { getContext: () => ({ drawImage }) } as unknown as HTMLCanvasElement;

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
it("renders only the selected snapshot, at the playhead or its last frame, then releases it", async () => {
  vi.stubGlobal("window", { kinetic: { project: { previewSnapshot: vi.fn(async () => loaded) } } });
  for (const frame of [6, 99]) {
    const result = await previewFrame("one", frame, canvas, new AbortController().signal);
    expect(result).toEqual({ token: "chosen", drawn: true });
    expect(testWorker.frame).toHaveBeenLastCalledWith(frame === 6 ? 6 : 11);
    const drawn = await testWorker.frame.mock.results.at(-1)?.value;
    expect(drawn?.bitmap.close).toHaveBeenCalledOnce();
  }
  expect(drawImage).toHaveBeenCalledTimes(2);
  expect(testWorker.dispose).toHaveBeenCalledTimes(2);
});
it("does not leave a stale bitmap or token when changing rows mid-draw", async () => {
  vi.stubGlobal("window", { kinetic: { project: { previewSnapshot: vi.fn(async () => loaded) } } });
  const stop = new AbortController();
  const close = vi.fn();
  testWorker.frame.mockImplementationOnce(async (n) => {
    stop.abort();
    return { bitmap: { width: 30, height: 10, close }, clipErrors: [], n };
  });
  expect(await previewFrame("old", 4, canvas, stop.signal)).toBeNull();
  expect(close).toHaveBeenCalledOnce();
  expect(drawImage).not.toHaveBeenCalled();
  expect(testWorker.dispose).toHaveBeenCalledOnce();
});
it("distinguishes a valid snapshot without a drawable frame from a failed read", async () => {
  const read = vi
    .fn()
    .mockResolvedValueOnce({ token: "broken", load: null })
    .mockResolvedValueOnce({ refusal: { code: "snapshot.invalid", message: "missing" } });
  vi.stubGlobal("window", { kinetic: { project: { previewSnapshot: read } } });
  const signal = new AbortController().signal;
  expect(await previewFrame("one", 0, canvas, signal)).toEqual({ token: "broken", drawn: false });
  expect(await previewFrame("two", 0, canvas, signal)).toEqual({ error: "snapshot.invalid" });
  expect(testWorker.load).not.toHaveBeenCalled();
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
