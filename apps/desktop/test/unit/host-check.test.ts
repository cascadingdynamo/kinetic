/**
 * The render host's page checking a range (`check` jobs): one worker for all of it, stopped by the
 * watchdog, the last frame or the time. With a stand-in for the worker; what a real one sends:
 * integration/render-host.test.ts.
 */
import { type ClipError, quoted, say } from "@kinetic/engine";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type {
  FromWorker,
  HostJob,
  HostReply,
  ToWorker,
  WorkerClipError,
} from "../../src/worker/protocol.js";

class FakeWorker {
  onmessage: ((e: { data: FromWorker }) => void) | undefined;
  readonly got: ToWorker[] = [];
  readonly terminate = vi.fn();
  constructor() {
    workers.push(this);
  }
  postMessage(m: ToWorker) {
    this.got.push(m);
    if (m.type === "load")
      this.say({ type: "loaded", problems: [], ...(undescribed ? {} : { components: {} }) });
  }
  say(data: FromWorker) {
    this.onmessage?.({ data });
  }
  /** What a worker sends for one frame. */
  checked(frame: number, clipErrors: WorkerClipError[] = []) {
    this.say({ type: "drew", frame });
    this.say({ type: "checked", frame, clipErrors });
  }
}
let workers: FakeWorker[] = [];
/** The worker's answer to its load leaves the components' description out. */
let undescribed = false;
let replies: HostReply[] = [];
let give: (job: HostJob) => void = () => {};

beforeEach(async () => {
  vi.useFakeTimers({ now: 1000 });
  vi.resetModules();
  workers = [];
  undescribed = false;
  replies = [];
  vi.stubGlobal("Worker", FakeWorker);
  vi.stubGlobal("window", {
    addEventListener: () => {},
    hostApi: {
      onJob: (f: typeof give) => {
        give = f;
      },
      reply: (m: HostReply) => void (m.type !== "heartbeat" && replies.push(m)),
      diagnostics: () => {},
    },
  });
  await import("../../src/host/host.js");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const start = (o: {
  first: number;
  last: number;
  until?: number;
  skip?: string[];
  motion?: true;
}) => {
  const load = {
    project: {
      schemaVersion: 3,
      settings: { width: 16, height: 16, fps: 30, durationFrames: 10, background: "#000000" },
      assets: [],
      tracks: [
        {
          id: "t",
          kind: "visual",
          name: "T",
          clips: ["a", "b"].map((id) => ({ id, component: "C", from: 0, duration: 10, props: {} })),
        },
      ],
    },
    componentCode: "",
    assets: [],
  };
  const limits = { frameTimeoutMs: 3000, stallTimeoutMs: 30_000, loadTimeoutMs: 10_000 };
  give({ type: "check", jobId: 7, load, until: 1e9, skip: [], ...limits, ...o });
};
const checked = () => replies.filter((r) => r.type === "checked");
const worker = (n = 0) => workers[n] as FakeWorker;
/** What the worker sends: facts only. */
const error = (
  clipId: string,
  frame: number,
  kind: ClipError["kind"] = "draw-threw",
): WorkerClipError => ({
  clipId,
  component: "C",
  frame,
  kind,
  said:
    kind === "timed-out" ? { form: "disabled" } : { form: "threw", text: `${clipId} at ${frame}` },
});
/** What the page makes of it, in Kinetic's words. */
const words = (
  clipId: string,
  frame: number,
  kind: ClipError["kind"] = "draw-threw",
): ClipError => ({
  clipId,
  component: "C",
  frame,
  kind,
  message:
    kind === "timed-out"
      ? say`draw() was disabled after taking longer than 3000 ms; it runs again when its code or project.json changes`
      : say`${quoted(`${clipId} at ${frame}`)}`,
});

it("stops at a load's answer without the components' description", () => {
  undescribed = true;
  start({ first: 4, last: 6 });
  expect(replies).toMatchObject([
    { type: "ready" },
    { type: "fatal", message: "The render worker sent an invalid message" },
  ]);
});

it("draws the whole range in one worker, and tells each frame's errors", () => {
  start({ first: 4, last: 6, skip: ["old"] });
  expect(worker().got[1]).toEqual({
    type: "check",
    first: 4,
    last: 6,
    skip: ["old"],
    frameTimeoutMs: 3000,
  });
  worker().checked(4);
  worker().checked(5, [error("a", 5)]);
  expect(worker().terminate).not.toHaveBeenCalled();
  worker().checked(6, [error("a", 6)]);
  expect(checked()).toEqual([
    { type: "checked", jobId: 7, frame: 4, clipErrors: [], ended: false },
    { type: "checked", jobId: 7, frame: 5, clipErrors: [words("a", 5)], ended: false },
    { type: "checked", jobId: 7, frame: 6, clipErrors: [words("a", 6)], ended: true },
  ]);
  expect(workers).toHaveLength(1);
  expect(worker().terminate).toHaveBeenCalledOnce();
});

const drawing = (clipId: string) => ({ clipId, component: "C", frame: 1 });
const notices = () => replies.filter((r) => r.type === "slow-draw");

it("only reports a draw still running at 250 ms, clearing it at the next clip or end of drawing", () => {
  start({ first: 1, last: 2 });
  worker().say({ type: "drawing", ...drawing("a") });
  vi.advanceTimersByTime(249);
  expect(notices()).toEqual([]);
  vi.advanceTimersByTime(1000);
  expect(notices()).toEqual([{ type: "slow-draw", jobId: 7, draw: drawing("a") }]);
  worker().say({ type: "drawing", ...drawing("b") });
  expect(notices().at(-1)).toEqual({ type: "slow-draw", jobId: 7, draw: null });
  vi.advanceTimersByTime(250);
  expect(notices().at(-1)?.draw).toEqual(drawing("b"));
  worker().say({ type: "drew", frame: 1 });
  expect(notices().at(-1)?.draw).toBeNull();
});

it("keeps normal draws silent, including cancellation just before the notice", () => {
  start({ first: 1, last: 2 });
  worker().say({ type: "drawing", ...drawing("a") });
  vi.advanceTimersByTime(249);
  worker().say({ type: "drawing", ...drawing("b") });
  vi.advanceTimersByTime(249);
  give({ type: "cancel", jobId: 7 });
  vi.advanceTimersByTime(1000);
  expect(notices()).toEqual([]);
});

it("withdraws a draw notice on cancellation", () => {
  start({ first: 1, last: 2 });
  worker().say({ type: "drawing", ...drawing("a") });
  vi.advanceTimersByTime(250);
  give({ type: "cancel", jobId: 7 });
  expect(notices().map((r) => r.draw)).toEqual([drawing("a"), null]);
});

it("goes on at the frame that froze, not from the start, with that clip left out", () => {
  start({ first: 0, last: 3 });
  worker().checked(0, [error("b", 0)]);
  worker().say({ type: "drawing", clipId: "a", component: "C", frame: 1 });
  vi.advanceTimersByTime(3000);
  expect(worker().terminate).toHaveBeenCalledOnce();
  expect(replies).toContainEqual({ type: "skipped", jobId: 7, clipId: "a" });
  expect(notices().map((r) => r.draw)).toEqual([drawing("a"), null]);
  expect(worker(1).got[1]).toMatchObject({ type: "check", first: 1, last: 3, skip: ["a"] });

  // the frame that froze says so once; each later one says that the clip stays disabled
  worker(1).checked(1, [error("a", 1, "timed-out"), error("b", 1)]);
  worker(1).checked(2, [error("a", 2, "timed-out")]);
  expect(checked().map((r) => r.clipErrors)).toEqual([
    [words("b", 0)],
    [
      {
        ...words("a", 1, "timed-out"),
        message: say`draw() took longer than 3000 ms and was stopped`,
      },
      words("b", 1),
    ],
    [words("a", 2, "timed-out")],
  ]);
});

it("starts no new frame once the time is over, but always finishes one", () => {
  start({ first: 0, last: 9, until: 900 });
  worker().checked(0);
  expect(checked()).toMatchObject([{ frame: 0, ended: true }]);
  expect(worker().terminate).toHaveBeenCalledOnce();
});

it("stops when it is cancelled", () => {
  start({ first: 0, last: 9 });
  worker().checked(0);
  give({ type: "cancel", jobId: 7 });
  expect(worker().terminate).toHaveBeenCalledOnce();
  worker().checked(1);
  expect(checked()).toHaveLength(1);
});

it("passes on how long a frame took to draw", () => {
  start({ first: 0, last: 9 });
  const cost = { ms: 40, clips: [["a", 40]] as [string, number][] };
  worker().say({ type: "drew", frame: 0 });
  worker().say({ type: "checked", frame: 0, clipErrors: [], cost });
  worker().checked(1);
  expect(checked()[0]).toMatchObject({ cost });
  expect(checked()[1]).not.toHaveProperty("cost");
});

it("asks the worker for motion when the job does, and passes on what changed", () => {
  start({ first: 0, last: 2, motion: true });
  expect(worker().got[0]).toMatchObject({ type: "load", readsPixels: true });
  expect(worker().got[1]).toMatchObject({ type: "check", first: 0, last: 2, motion: true });
  const box = { x: 0, y: 8, width: 16, height: 8 };
  worker().checked(0);
  worker().say({ type: "drew", frame: 1 });
  worker().say({ type: "checked", frame: 1, clipErrors: [], moved: box });
  worker().say({ type: "drew", frame: 2 });
  worker().say({ type: "checked", frame: 2, clipErrors: [], moved: null });
  expect(checked().map((r) => ("moved" in r ? r.moved : "none"))).toEqual(["none", box, null]);
});

it("refuses a changed part that lies outside the frame", () => {
  start({ first: 0, last: 1, motion: true });
  worker().say({ type: "drew", frame: 0 });
  worker().say({
    type: "checked",
    frame: 0,
    clipErrors: [],
    moved: { x: 0, y: 0, width: 17, height: 16 },
  });
  expect(checked()).toEqual([]);
});

it("doesn't ask for motion when the job doesn't", () => {
  start({ first: 0, last: 2 });
  expect(worker().got[0]).not.toHaveProperty("readsPixels");
  expect(worker().got[1]).not.toHaveProperty("motion");
});
