import { defaultTransform } from "@kinetic/engine";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PreviewRecovery, RenderRecovery, recoveryFile } from "../../src/main/render-recovery.js";
import { isSuperseded, PreviewWorker, stallMessage } from "../../src/ui/preview/worker-client.js";
import {
  type DiagMessage,
  type FromWorker,
  type LoadPayload,
  type ToWorker,
  type WorkerClipError,
  watchdogMessage,
} from "../../src/worker/protocol.js";

class Picture {
  readonly width = 1080;
  readonly height = 1920;
  readonly close = vi.fn();
  constructor(readonly frame: number) {}
}

/** Stands in for the render worker: records what it is sent, lets the test answer. */
class FakeWorker {
  static all: FakeWorker[] = [];
  sent: ToWorker[] = [];
  terminated = false;
  onmessage: ((e: MessageEvent<FromWorker>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  constructor(
    readonly url: string,
    readonly opts: WorkerOptions,
  ) {
    FakeWorker.all.push(this);
  }
  postMessage(m: ToWorker): void {
    this.sent.push(m);
  }
  terminate(): void {
    this.terminated = true;
  }
  reply(m: FromWorker): void {
    this.onmessage?.({ data: m } as MessageEvent<FromWorker>);
  }
  /** Answers the last `load` with `loaded`. */
  loaded(): void {
    this.reply({ type: "loaded", problems: [], components: {} });
  }
  /** Answers a bitmap request. */
  bitmap(frame: number, clipErrors: WorkerClipError[] = [], drew = false): void {
    if (!drew) this.reply({ type: "drew", frame });
    const bitmap = new Picture(frame) as unknown as ImageBitmap;
    this.reply({
      type: "bitmap",
      frame,
      bitmap,
      clipErrors,
      clips: [
        {
          clipId: "fast",
          transform: defaultTransform(1080, 1920),
          bounds: { x: 0, y: 0, width: 5, height: 7 },
        },
      ],
    });
  }
  requests(): Extract<ToWorker, { type: "bitmap" }>[] {
    return this.sent.filter((m) => m.type === "bitmap");
  }
}

const payload = (code = "code-1", background = "#000000"): LoadPayload => ({
  project: {
    schemaVersion: 3,
    assets: [],
    settings: { width: 1080, height: 1920, fps: 30, durationFrames: 30, background },
    tracks: [
      {
        id: "t",
        name: "T",
        kind: "visual",
        clips: ["fast", "slow", "a"].map((id) => ({
          id,
          from: 0,
          duration: 30,
          props: {},
          component: "Text",
        })),
      },
    ],
  },
  componentCode: code,
  assets: [],
});

/** The error a promise rejects with (an "unexpected" error when it resolves). */
const failure = (p: Promise<unknown>): Promise<Error> =>
  p.then(
    () => new Error("unexpectedly resolved"),
    (e: unknown) => e as Error,
  );

/** Lets pending promise callbacks run (setTimeout is faked). */
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

beforeEach(() => {
  FakeWorker.all = [];
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("Worker", FakeWorker);
  vi.stubGlobal("ImageBitmap", Picture);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function loadedWorker(pw: PreviewWorker, p = payload()): Promise<FakeWorker> {
  const done = pw.load(p);
  const w = FakeWorker.all[FakeWorker.all.length - 1] as FakeWorker;
  w.loaded();
  await done;
  return w;
}

function recoveryBridge() {
  const dir = "preview-test";
  const storage = new RenderRecovery(dir);
  vi.spyOn(storage, "read").mockReturnValue(undefined);
  const lost = vi.spyOn(storage, "lost").mockImplementation(() => {});
  const preview = new PreviewRecovery(storage, vi.fn());
  const messages: (() => void)[] = [];
  const drain = async () => {
    for (const send of messages.splice(0)) send();
    await flush();
  };
  const project = {
    slowDraw: (id: number, draw: unknown) => messages.push(() => preview.slow(id, draw)),
    beginPreview: (id: number, revision?: string) =>
      new Promise<boolean>((resolve) =>
        messages.push(() => resolve(preview.beginPreview(id, revision))),
      ),
  };
  vi.stubGlobal("window", { kinetic: { project } });
  const attach = (background?: string) => {
    const { load } = preview.attach({
      dir,
      name: "test",
      reason: background ? "reload" : "open",
      changed: [],
      problems: [],
      load: payload("code", background),
    });
    if (!load) throw new Error("missing load");
    return load;
  };
  return { attach, drain, preview, lost, dir, messages };
}

describe("PreviewWorker", () => {
  it("uses the snapshot's own confirmation without activating the live preview", async () => {
    const { previewFrame } = await import("../../src/ui/snapshots/preview.js");
    const { preview, dir, messages } = recoveryBridge();
    const load = preview.prepareSnapshot(dir, payload("copy"));
    Object.assign(window.kinetic.project, {
      previewSnapshot: async () => ({ token: "copy", load }),
      beginSnapshot: preview.beginSnapshot.bind(preview),
      endSnapshot: preview.endSnapshot.bind(preview),
    });
    const canvas = {
      getContext: () => ({ transferFromImageBitmap: vi.fn() }),
    } as unknown as HTMLCanvasElement;
    const shown = previewFrame("copy", { frame: 3, fps: 30 }, canvas, new AbortController().signal);
    await flush();
    const w = FakeWorker.all[0];
    if (!w) throw new Error("missing snapshot worker");
    w.loaded();
    await flush();
    expect(messages).toHaveLength(0);
    w.bitmap(3);
    expect(await shown).toEqual({ token: "copy", drawn: true });
  });

  it.each(["before", "after"] as const)(
    "keeps frame ownership when newer loads reach main %s first-frame confirmation",
    async (when) => {
      const { attach, drain, preview, lost, dir, messages } = recoveryBridge();
      const pw = new PreviewWorker();
      const w = await loadedWorker(pw, attach());
      const draw = { clipId: "a", component: "Text", frame: 3 };
      const first = pw.frame(draw.frame);
      await drain();
      w.reply({ type: "drawing", ...draw });
      const secondLoad = pw.load(attach("#111111"));
      vi.advanceTimersByTime(250);
      await drain();
      w.bitmap(draw.frame);
      await first;
      await drain();
      const second = pw.frame(draw.frame);
      if (when === "after") await drain();
      const newer = [attach("#222222"), attach("#333333")];
      await drain();
      if (when === "before") {
        expect(w.requests()).toHaveLength(1);
        expect(isSuperseded(await failure(second))).toBe(true);
        expect(isSuperseded(await failure(pw.frame(4)))).toBe(true);
        expect(messages).toHaveLength(0);
      }
      const loads = newer.map((p) => pw.load(p));
      w.loaded();
      await secondLoad;
      if (when === "after") {
        w.reply({ type: "drawing", ...draw });
        vi.advanceTimersByTime(250);
        await drain();
        const copy = preview.prepareSnapshot(dir, payload("copy"));
        expect(preview.beginSnapshot(copy.previewId, 3)).toBe(true);
        preview.lost();
        expect(lost).toHaveBeenCalledExactlyOnceWith(recoveryFile(dir, "code"), draw, true);
        w.bitmap(draw.frame);
        await second;
      }
      w.loaded();
      w.loaded();
      await Promise.all(loads);
      if (when === "before") {
        const last = pw.frame(draw.frame);
        await drain();
        w.bitmap(draw.frame);
        await last;
        const again = pw.frame(4);
        expect(messages).toHaveLength(0);
        w.bitmap(4);
        await again;
      }
      pw.dispose();
    },
  );

  it.each(["dispose", "stall"])(
    "settles both waiting frames on %s and ignores a late first-frame confirmation",
    async (how) => {
      const { attach, drain } = recoveryBridge();
      const pw = new PreviewWorker({ stallTimeoutMs: 100, onDiag: vi.fn() });
      const w = await loadedWorker(pw, attach());
      await loadedWorker(pw, attach("#111111"));
      const frames = [failure(pw.frame(3)), failure(pw.frame(4))];
      if (how === "dispose") pw.dispose();
      else vi.advanceTimersByTime(100);
      await drain();
      for (const e of await Promise.all(frames))
        expect(e.message).toMatch(how === "dispose" ? /disposed/ : /no progress/);
      expect(w.terminated).toBe(true);
      expect(w.requests()).toHaveLength(0);
      pw.dispose();
    },
  );

  it("does not post an approved frame behind a newer load that arrived during confirmation", async () => {
    const { attach, drain } = recoveryBridge();
    const pw = new PreviewWorker();
    const w = await loadedWorker(pw, attach());
    await loadedWorker(pw, attach("#111111"));
    const stale = failure(pw.frame(3));
    const queued = pw.frame(4);
    const confirming = drain();
    const latest = pw.load(attach("#222222"));
    await confirming;
    expect(isSuperseded(await stale)).toBe(true);
    expect(w.requests()).toHaveLength(0);
    await drain();
    expect(w.requests().map((r) => r.frame)).toEqual([4]);
    w.loaded();
    w.bitmap(4);
    await Promise.all([queued, latest]);
    pw.dispose();
  });

  it.each(["reported", "delayed", "finished", "fresh worker"] as const)(
    "tracks a draw while project reloads queue behind the frame (%s)",
    async (when) => {
      const { attach, drain, preview, lost, dir } = recoveryBridge();
      const pw = new PreviewWorker();
      // A fresh worker may first see a reload when the original document never drew.
      if (when === "fresh worker") attach();
      const w = await loadedWorker(pw, attach(when === "fresh worker" ? "#111111" : undefined));
      if (when === "delayed") await loadedWorker(pw, attach("#8899aa"));
      const draw = { clipId: "a", component: "Text", frame: 3 };
      const frame = pw.frame(draw.frame);
      await drain();
      w.reply({ type: "drawing", ...draw });
      if (when !== "delayed") {
        vi.advanceTimersByTime(250);
        await drain();
      }
      const reloads = [pw.load(attach("#112233")), pw.load(attach("#445566"))];
      if (when === "delayed") vi.advanceTimersByTime(250);
      expect(w.terminated).toBe(false);
      if (when === "finished") w.reply({ type: "drew", frame: draw.frame });
      await drain();
      preview.lost();
      w.bitmap(draw.frame, [], when === "finished");
      w.loaded();
      w.loaded();
      await Promise.all([frame, ...reloads]);
      pw.dispose();
      expect(lost).toHaveBeenCalledExactlyOnceWith(
        recoveryFile(dir, "code"),
        when === "finished" ? undefined : draw,
        true,
      );
    },
  );

  it("reports only the active slow draw to main and clears it on completion or disposal", async () => {
    const slowDraw = vi.fn();
    const beginPreview = vi.fn(async () => true);
    vi.stubGlobal("window", { kinetic: { project: { slowDraw, beginPreview } } });
    const pw = new PreviewWorker();
    const w = await loadedWorker(pw, { ...payload(), previewId: 8 });
    const draw = { clipId: "a", component: "Text", frame: 4 };
    const f = pw.frame(4);
    await flush();
    w.reply({ type: "drawing", ...draw });
    vi.advanceTimersByTime(249);
    expect(slowDraw).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(slowDraw).toHaveBeenCalledWith(8, draw);
    w.reply({ type: "drawing", ...draw, clipId: "slow" });
    expect(slowDraw).toHaveBeenLastCalledWith(8, null);
    w.bitmap(4);
    await f;
    vi.advanceTimersByTime(250);
    expect(slowDraw).toHaveBeenCalledTimes(2);
    const next = failure(pw.frame(4));
    expect(beginPreview).toHaveBeenCalledExactlyOnceWith(8, undefined);
    w.reply({ type: "drawing", ...draw });
    vi.advanceTimersByTime(250);
    pw.dispose();
    await next;
    expect(slowDraw).toHaveBeenLastCalledWith(8, null);
    expect(slowDraw).toHaveBeenCalledTimes(4);
  });

  it("skips every instance of the crashed component without letting a watchdog retry clear it", async () => {
    const pw = new PreviewWorker();
    const p = payload();
    const clips = (p.project as { tracks: [{ clips: [{ component: string }] }] }).tracks[0].clips;
    clips[0].component = "Rect";
    const recovery = {
      revision: "one",
      unknown: 0 as const,
      crashes: [{ clipId: "slow", component: "Text", frame: 4 }],
    };
    const w = await loadedWorker(pw, { ...p, recovery });
    expect(pw.retry()).toEqual([]);
    const f = pw.frame(2);
    expect(w.requests()[0]?.skip).toEqual(["slow", "a"]);
    w.bitmap(2);
    await f;
    const invalid = pw.frame(3);
    w.reply({ type: "drawing", clipId: "slow", component: "Text", frame: 3 });
    w.bitmap(3);
    await expect(invalid).rejects.toThrow("invalid message");
    expect(w.terminated).toBe(true);
    pw.dispose();
    const paused = new PreviewWorker();
    await expect(paused.load({ ...p, recovery: { ...recovery, unknown: 2 } })).rejects.toThrow(
      /paused/,
    );
    expect(FakeWorker.all).toHaveLength(1);
    paused.dispose();
  });
  it.each(["same", "changed"])(
    "keeps the drawable project's crash holds through a rejected load with %s code, even before the reply",
    async (code) => {
      const pw = new PreviewWorker();
      const recovery = {
        revision: "one",
        unknown: 0 as const,
        crashes: [{ clipId: "slow", component: "Text", frame: 4 }],
      };
      const w = await loadedWorker(pw, { ...payload(), recovery });
      const bad = payload();
      (bad.project as { tracks: [{ clips: [{ duration: number }] }] }).tracks[0].clips[0].duration =
        -1;
      const loading = pw.load(
        code === "same" ? { ...bad, recovery } : { ...bad, componentCode: "v2" },
      );
      const frame = pw.frame(2);
      w.loaded();
      await loading;
      expect(w.requests().at(-1)?.skip).toEqual(["fast", "slow", "a"]);
      w.bitmap(2);
      await frame;
      const next = pw.frame(4);
      expect(w.requests().at(-1)?.skip).toEqual(["fast", "slow", "a"]);
      w.bitmap(4);
      await next;
      pw.dispose();
    },
  );

  it("starts the render worker module and loads the project into it", async () => {
    const pw = new PreviewWorker({});
    const w = await loadedWorker(pw);
    expect(w.url).toBe("render-worker.js");
    expect(w.opts).toEqual({ type: "module" });
    expect(w.sent[0]).toEqual({ type: "load", ...payload() });
  });

  it("asks for a bitmap with the skips and the default 3000 ms budget", async () => {
    const pw = new PreviewWorker({});
    const w = await loadedWorker(pw);
    const f = pw.frame(7);
    expect(w.requests()).toEqual([{ type: "bitmap", frame: 7, skip: [], frameTimeoutMs: 3000 }]);
    w.bitmap(7);
    const r = await f;
    expect(r.bitmap).toMatchObject({ frame: 7 });
    expect(r.clips).toEqual([
      {
        clipId: "fast",
        transform: defaultTransform(1080, 1920),
        bounds: { x: 0, y: 0, width: 5, height: 7 },
      },
    ]);
    expect(r.clipErrors).toEqual([]);
  });

  it("rejects and closes a bitmap for another frame", async () => {
    const pw = new PreviewWorker();
    const w = await loadedWorker(pw);
    const frame = pw.frame(1);
    const pic = new Picture(2);
    w.reply({
      type: "bitmap",
      frame: 2,
      bitmap: pic as unknown as ImageBitmap,
      clipErrors: [],
      clips: [],
    });
    await expect(frame).rejects.toThrow("invalid message");
    expect(pic.close).toHaveBeenCalledOnce();
    expect(w.terminated).toBe(true);
  });

  it("closes a bitmap with the wrong dimensions and rejects the frame", async () => {
    const pw = new PreviewWorker();
    const w = await loadedWorker(pw);
    const frame = pw.frame(2);
    const pic = new Picture(2);
    Object.assign(pic, { width: 512 });
    w.reply({ type: "drew", frame: 2 });
    w.reply({
      type: "bitmap",
      frame: 2,
      bitmap: pic as unknown as ImageBitmap,
      clipErrors: [],
      clips: [],
    });
    await expect(frame).rejects.toThrow("512x1920");
    expect(pic.close).toHaveBeenCalledOnce();
  });

  it("newer frame request supersedes a queued one", async () => {
    const pw = new PreviewWorker({});
    const w = await loadedWorker(pw);
    const first = pw.frame(1);
    const second = pw.frame(2);
    const third = pw.frame(3);
    // only one request in flight
    expect(w.requests().map((m) => m.frame)).toEqual([1]);
    const secondResult = second.then(
      () => "resolved",
      (e: unknown) => (isSuperseded(e) ? "superseded" : "other"),
    );
    w.bitmap(1);
    expect((await first).bitmap).toMatchObject({ frame: 1 });
    expect(await secondResult).toBe("superseded");
    // frame 2 was never drawn; frame 3 is sent next
    expect(w.requests().map((m) => m.frame)).toEqual([1, 3]);
    w.bitmap(3);
    expect((await third).bitmap).toMatchObject({ frame: 3 });
  });

  it("timeout → worker restarted, clip skipped, request re-sent", async () => {
    const pw = new PreviewWorker({ frameTimeoutMs: 500 });
    const w1 = await loadedWorker(pw);
    const f = pw.frame(10);
    w1.reply({ type: "drawing", clipId: "fast", component: "Text", frame: 10 });
    vi.advanceTimersByTime(400);
    w1.reply({ type: "drawing", clipId: "slow", component: "Spin", frame: 10 });
    vi.advanceTimersByTime(499);
    expect(w1.terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(w1.terminated).toBe(true);
    expect(FakeWorker.all).toHaveLength(2);
    const w2 = FakeWorker.all[1] as FakeWorker;
    // reloads the same project, then re-sends the request with the clip skipped
    expect(w2.sent[0]).toEqual({ type: "load", ...payload() });
    w2.loaded();
    await flush();
    expect(w2.requests()).toEqual([
      { type: "bitmap", frame: 10, skip: ["slow"], frameTimeoutMs: 500 },
    ]);
    w2.reply({ type: "drawing", clipId: "fast", component: "Text", frame: 10 });
    w2.bitmap(10, [
      {
        clipId: "slow",
        component: "Spin",
        frame: 10,
        kind: "timed-out",
        said: { form: "disabled" },
      },
    ]);
    const r = await f;
    expect(r.bitmap).toMatchObject({ frame: 10 });
    // this request reports the stop itself, not "disabled"
    expect(r.clipErrors).toEqual([
      {
        clipId: "slow",
        component: "Spin",
        frame: 10,
        kind: "timed-out",
        message: watchdogMessage(500),
      },
    ]);
    // later requests keep skipping the clip
    pw.frame(11);
    expect(w2.requests()[1]).toEqual({
      type: "bitmap",
      frame: 11,
      skip: ["slow"],
      frameTimeoutMs: 500,
    });
  });

  it("a finished draw disarms the watchdog", async () => {
    const pw = new PreviewWorker({ frameTimeoutMs: 500 });
    const w = await loadedWorker(pw);
    const f = pw.frame(1);
    w.reply({ type: "drawing", clipId: "a", component: "Text", frame: 1 });
    w.reply({ type: "drew", frame: 1 });
    vi.advanceTimersByTime(5000);
    expect(w.terminated).toBe(false);
    w.bitmap(1, [], true);
    await f;
    expect(FakeWorker.all).toHaveLength(1);
  });

  it("retries just the chosen clip, and disables it again on a second timeout", async () => {
    const pw = new PreviewWorker({ frameTimeoutMs: 500 });
    let w = await loadedWorker(pw);
    const hang = (clipId: string) => {
      w.reply({ type: "drawing", clipId, component: "Text", frame: 10 });
      vi.advanceTimersByTime(500);
      w = FakeWorker.all.at(-1) as FakeWorker;
      w.loaded();
    };
    const first = pw.frame(10);
    hang("slow");
    hang("a");
    w.bitmap(10);
    await first;
    expect(pw.retry("fast")).toEqual([]);
    expect(pw.retry("slow")).toEqual(["slow"]);
    expect(pw.retry("slow")).toEqual([]);
    const second = pw.frame(10);
    expect(w.requests().at(-1)?.skip).toEqual(["a"]);
    hang("slow");
    expect(w.requests()[0]?.skip).toEqual(["a", "slow"]);
    w.bitmap(10);
    expect((await second).clipErrors.map((e) => e.clipId)).toEqual(["slow"]);
    const third = pw.frame(10);
    expect(w.requests().at(-1)?.skip).toEqual(["a", "slow"]);
    w.bitmap(10);
    await third;
    expect(pw.retry()).toEqual(["a", "slow"]);
    const recovered = pw.frame(10);
    expect(w.requests().at(-1)?.skip).toEqual([]);
    w.bitmap(10);
    expect((await recovered).clipErrors).toEqual([]);
    pw.dispose();
  });

  it("a retry during a frame waits for the next request, including after another timeout", async () => {
    const pw = new PreviewWorker({ frameTimeoutMs: 500 });
    const w = await loadedWorker(pw);
    const first = pw.frame(3);
    w.reply({ type: "drawing", clipId: "slow", component: "Text", frame: 3 });
    vi.advanceTimersByTime(500);
    const next = FakeWorker.all[1] as FakeWorker;
    next.loaded();
    next.bitmap(3);
    await first;
    const busy = pw.frame(4);
    next.reply({ type: "drawing", clipId: "a", component: "Text", frame: 4 });
    expect(pw.retry("slow")).toEqual(["slow"]);
    vi.advanceTimersByTime(500);
    const again = FakeWorker.all[2] as FakeWorker;
    again.loaded();
    expect(again.requests()[0]?.skip).toEqual(["slow", "a"]);
    again.bitmap(4);
    await busy;
    const retry = pw.frame(4);
    expect(again.requests()[1]?.skip).toEqual(["a"]);
    again.bitmap(4);
    await retry;
    pw.dispose();
  });

  it("skips cleared when component code changes", async () => {
    const pw = new PreviewWorker({ frameTimeoutMs: 500 });
    const w1 = await loadedWorker(pw, payload("code-1"));
    void pw.frame(1);
    w1.reply({ type: "drawing", clipId: "slow", component: "Spin", frame: 1 });
    vi.advanceTimersByTime(500);
    const w2 = FakeWorker.all[1] as FakeWorker;
    w2.loaded();
    await flush();
    w2.bitmap(1);
    await flush();

    // same code again (e.g. only project.json changed): the skip stays
    const same = pw.load(payload("code-1"));
    w2.loaded();
    await same;
    void pw.frame(2);
    expect(w2.requests().at(-1)?.skip).toEqual(["slow"]);
    w2.bitmap(2);
    await flush();

    // new component code: the clip runs again
    const changed = pw.load(payload("code-2"));
    w2.loaded();
    await changed;
    void pw.frame(3);
    expect(w2.requests().at(-1)?.skip).toEqual([]);
  });

  it("a new component build drops a previous build's pending timeout and skip", async () => {
    const pw = new PreviewWorker({ frameTimeoutMs: 500 });
    const w = await loadedWorker(pw, payload("old"));
    const drawing = pw.frame(1);
    w.reply({ type: "drawing", clipId: "slow", component: "Spin", frame: 1 });
    vi.advanceTimersByTime(500);
    expect(pw.disabled.has("slow")).toBe(true);
    const changed = pw.load(payload("new"));
    const fresh = FakeWorker.all.at(-1) as FakeWorker;
    fresh.loaded();
    await changed;
    expect(pw.disabled.size).toBe(0);
    expect(fresh.requests()[0]?.skip).toEqual([]);
    fresh.bitmap(1);
    expect((await drawing).clipErrors).toEqual([]);
    pw.dispose();
  });

  it("a fatal answer rejects the request and the next one still runs", async () => {
    const pw = new PreviewWorker({});
    const w = await loadedWorker(pw);
    const f = pw.frame(1);
    const g = pw.frame(2);
    w.reply({ type: "fatal", message: "The project has errors" });
    await expect(f).rejects.toThrow("The project has errors");
    expect(w.requests().map((m) => m.frame)).toEqual([1, 2]);
    w.bitmap(2);
    expect((await g).bitmap).toMatchObject({ frame: 2 });
  });

  it("a load that's never answered times out, and a newer load recovers", async () => {
    const pw = new PreviewWorker({ stallTimeoutMs: 1000 });
    // component code with a loop at module top level: the worker never answers
    const stuck = failure(pw.load(payload("frozen")));
    const w1 = FakeWorker.all[0] as FakeWorker;
    const f = failure(pw.frame(1));
    vi.advanceTimersByTime(999);
    expect(w1.terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(w1.terminated).toBe(true);
    expect((await stuck).message).toBe(stallMessage(1000, "loading the project"));
    expect((await f).message).toBe(stallMessage(1000, "loading the project"));
    // the user fixes the code
    const fixed = pw.load(payload("fixed"));
    const w2 = FakeWorker.all[1] as FakeWorker;
    expect(w2.sent[0]).toEqual({ type: "load", ...payload("fixed") });
    w2.loaded();
    await fixed;
    const g = pw.frame(2);
    w2.bitmap(2);
    expect((await g).bitmap).toMatchObject({ frame: 2 });
  });

  it("a frame answered with no progress times out", async () => {
    const pw = new PreviewWorker({ stallTimeoutMs: 1000 });
    const w = await loadedWorker(pw);
    const f = failure(pw.frame(1));
    w.reply({ type: "drawing", clipId: "a", component: "Text", frame: 1 });
    w.reply({ type: "drew", frame: 1 });
    vi.advanceTimersByTime(1000);
    expect(w.terminated).toBe(true);
    expect((await f).message).toBe(stallMessage(1000, "drawing the frame"));
  });

  it("a load with new code replaces a worker that still has unanswered work", async () => {
    const pw = new PreviewWorker({});
    const w1 = await loadedWorker(pw, payload("code-1"));
    const f = pw.frame(4);
    // w1 never answers; new code arrives before any timer fires
    const changed = pw.load(payload("code-2"));
    expect(w1.terminated).toBe(true);
    const w2 = FakeWorker.all[1] as FakeWorker;
    expect(w2.sent).toEqual([
      { type: "load", ...payload("code-2") },
      { type: "bitmap", frame: 4, skip: [], frameTimeoutMs: 3000 },
    ]);
    w2.loaded();
    await changed;
    w2.bitmap(4);
    expect((await f).bitmap).toMatchObject({ frame: 4 });
  });

  it("a load with the same code reuses the busy worker", async () => {
    const pw = new PreviewWorker({});
    const w1 = await loadedWorker(pw, payload("code-1"));
    void pw.frame(4);
    void pw.load(payload("code-1"));
    expect(w1.terminated).toBe(false);
    expect(FakeWorker.all).toHaveLength(1);
  });

  it("a frame after the worker failed reloads the project first", async () => {
    const pw = new PreviewWorker({});
    const w1 = await loadedWorker(pw);
    const f = failure(pw.frame(1));
    w1.onerror?.({ message: "boom", preventDefault() {} } as ErrorEvent);
    expect((await f).message).toContain("boom");
    const g = pw.frame(2);
    const w2 = FakeWorker.all[1] as FakeWorker;
    expect(w2.sent).toEqual([
      { type: "load", ...payload() },
      { type: "bitmap", frame: 2, skip: [], frameTimeoutMs: 3000 },
    ]);
    w2.loaded();
    w2.bitmap(2);
    expect((await g).bitmap).toMatchObject({ frame: 2 });
  });

  it("dispose terminates the worker and rejects what is waiting", async () => {
    const pw = new PreviewWorker({});
    const w = await loadedWorker(pw);
    const f = pw.frame(1);
    pw.dispose();
    expect(w.terminated).toBe(true);
    await expect(f).rejects.toThrow();
  });

  describe("the components' description", () => {
    const described = (min: number): FromWorker => ({
      type: "loaded",
      problems: [],
      components: {
        Box: {
          source: "project",
          props: { w: { kind: "number", default: 1, animatable: true, min } },
        },
      },
    });

    it("is the same object after an edit, whose answer leaves it out, until another one comes", async () => {
      const pw = new PreviewWorker();
      const first = pw.load(payload());
      const w = FakeWorker.all[0] as FakeWorker;
      w.reply(described(1));
      const { components } = await first;
      expect(Object.keys(components)).toEqual(["Box"]);
      for (const background of ["#111111", "#222222"]) {
        const edit = pw.load(payload("code-1", background));
        w.reply({ type: "loaded", problems: [] });
        expect((await edit).components).toBe(components);
      }
      const code = pw.load(payload("code-2"));
      w.reply(described(2));
      expect((await code).components.Box?.props.w?.min).toBe(2);
    });

    it("must come with a worker's first answer", async () => {
      const pw = new PreviewWorker();
      await loadedWorker(pw);
      FakeWorker.all[0]?.onerror?.({ message: "boom", preventDefault() {} } as ErrorEvent);
      const load = failure(pw.load(payload()));
      expect(FakeWorker.all).toHaveLength(2);
      FakeWorker.all[1]?.reply({ type: "loaded", problems: [] });
      expect((await load).message).toBe("The render worker sent an invalid message");
      expect(FakeWorker.all[1]?.terminated).toBe(true);
    });
  });

  describe("what a load sends", () => {
    const asset = (id: string, contentHash: string, kind: "image" | "font" = "image") => ({
      ...{ id, kind, contentHash, bytes: new Uint8Array(1000) },
    });
    const both = () => [asset("photo", "h1"), asset("brand", "h2", "font")];
    const withAssets = (assets = both(), code = "code-1", background?: string): LoadPayload => ({
      ...payload(code, background),
      assets,
    });
    /** What the newest worker was sent last: the project alone, or everything. */
    const lastSent = () => {
      const sent = FakeWorker.all.at(-1)?.sent ?? [];
      const last = sent.findLast((m) => m.type === "load" || m.type === "project");
      return last && { type: last.type, members: Object.keys(last).slice(1) };
    };
    const everything = { type: "load", members: ["project", "componentCode", "assets"] };
    const projectAlone = { type: "project", members: ["project"] };

    it("only the project while the code and the files' bytes are the same, whatever object they are in", async () => {
      const pw = new PreviewWorker();
      const w = await loadedWorker(pw, withAssets());
      expect(lastSent()).toEqual(everything);
      for (const background of ["#111111", "#222222", "#333333"]) {
        const p = withAssets(both(), ["code", "1"].join("-"), background);
        const done = pw.load(p);
        expect(lastSent()).toEqual(projectAlone);
        expect(w.sent.at(-1)).toEqual({ type: "project", project: p.project });
        w.loaded();
        await done;
      }
      expect(FakeWorker.all).toHaveLength(1);
    });

    it.each([
      ["changed code", withAssets(both(), "code-2")],
      ["other bytes under the same id", withAssets([asset("photo", "h9"), both()[1] as never])],
      ["the same bytes under another id", withAssets([asset("image", "h1"), both()[1] as never])],
      ["another kind", withAssets([asset("photo", "h1", "font"), both()[1] as never])],
      ["one more file", withAssets([...both(), asset("more", "h3")])],
      ["one file less", withAssets(both().slice(0, 1))],
      ["no file", withAssets([])],
    ])("everything after %s, and again when it is undone", async (_what, changed) => {
      const pw = new PreviewWorker();
      const w = await loadedWorker(pw, withAssets());
      for (const p of [changed, withAssets()]) {
        void pw.load(p);
        expect(lastSent()).toEqual(everything);
        w.loaded();
        void pw.load(p);
        expect(lastSent()).toEqual(projectAlone);
        w.loaded();
      }
    });

    it.each<[string, (pw: PreviewWorker, w: FakeWorker) => void]>([
      [
        "the watchdog",
        (_pw, w) => {
          w.reply({ type: "drawing", clipId: "slow", component: "Text", frame: 1 });
          vi.advanceTimersByTime(500);
        },
      ],
      ["a stall", () => vi.advanceTimersByTime(1000)],
      ["a crash", (_pw, w) => w.onerror?.({ message: "boom", preventDefault() {} } as ErrorEvent)],
      ["an answer that isn't valid", (_pw, w) => w.reply({ type: "drew", frame: 9 })],
      [
        "changed code while work is waiting",
        (pw) => void failure(pw.load(withAssets(both(), "code-2"))),
      ],
    ])("everything to the new worker after %s", async (_what, end) => {
      const pw = new PreviewWorker({ frameTimeoutMs: 500, stallTimeoutMs: 1000, onDiag: vi.fn() });
      const w = await loadedWorker(pw, withAssets());
      const drawing = failure(pw.frame(1));
      end(pw, w);
      expect(w.terminated).toBe(true);
      // at once with the watchdog and new code, else with the next frame
      const next = failure(pw.frame(2));
      expect(FakeWorker.all).toHaveLength(2);
      expect(lastSent()).toEqual(everything);
      expect(FakeWorker.all[1]?.sent[0]).toMatchObject({ assets: both() });
      pw.dispose();
      await Promise.all([drawing, next]);
    });

    it("everything once more after `forget`", async () => {
      const pw = new PreviewWorker();
      const w = await loadedWorker(pw, withAssets());
      pw.forget();
      for (const what of [everything, projectAlone]) {
        void pw.load(withAssets());
        expect(lastSent()).toEqual(what);
        w.loaded();
      }
      expect(FakeWorker.all).toHaveLength(1);
    });

    it("everything after a project that can't be drawn while a clip is held", async () => {
      const pw = new PreviewWorker({ frameTimeoutMs: 500, onDiag: vi.fn() });
      await loadedWorker(pw, withAssets());
      const drawing = pw.frame(1);
      FakeWorker.all[0]?.reply({ type: "drawing", clipId: "slow", component: "Text", frame: 1 });
      vi.advanceTimersByTime(500);
      const w = FakeWorker.all[1] as FakeWorker;
      w.loaded();
      w.bitmap(1);
      await drawing;
      void pw.load({ ...withAssets(both(), "code-2"), project: { schemaVersion: 3 } });
      expect(lastSent()).toEqual(everything);
      w.loaded();
      // the code of the project that is still drawn, not of the load before
      void pw.load(withAssets());
      expect(lastSent()).toEqual(everything);
      w.loaded();
      void pw.load({ ...withAssets(), project: { schemaVersion: 3 } });
      w.loaded();
      void pw.load(withAssets());
      expect(lastSent()).toEqual(everything);
    });
  });

  describe("diagnostics", () => {
    it("by default sends worker events on the worker channel (main labels them proc worker)", async () => {
      const send = vi.fn();
      const sendWorker = vi.fn();
      vi.stubGlobal("window", { kinetic: { diagnostics: { send, sendWorker } } });
      const pw = new PreviewWorker();
      const w = await loadedWorker(pw);
      const forged: DiagMessage = {
        type: "crash",
        payload: { kind: "exception", proc: "ui", message: "forged" },
      };
      w.reply({ type: "diag", msg: forged });
      expect(sendWorker).toHaveBeenCalledWith(forged);
      expect(send).not.toHaveBeenCalled();
    });

    it("sends the worker's crash events to diagnostics, as proc worker", async () => {
      const sent: DiagMessage[] = [];
      const pw = new PreviewWorker({ onDiag: (m) => sent.push(m) });
      const w = await loadedWorker(pw);
      const crash: DiagMessage = {
        type: "crash",
        payload: { kind: "worker-error", proc: "worker", message: "boom" },
      };
      w.reply({ type: "diag", msg: crash });
      expect(sent).toEqual([crash]);
    });

    it("sends a watchdog restart as a worker warning (ids and numbers only)", async () => {
      const sent: DiagMessage[] = [];
      const pw = new PreviewWorker({ frameTimeoutMs: 500, onDiag: (m) => sent.push(m) });
      const w = await loadedWorker(pw);
      void pw.frame(10);
      w.reply({ type: "drawing", clipId: "slow", component: "Spin", frame: 10 });
      vi.advanceTimersByTime(500);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({
        type: "log",
        payload: {
          level: "warn",
          proc: "worker",
          data: { clipId: "slow", component: "Spin", frame: 10, timeoutMs: 500 },
        },
      });
    });

    it("sends a stalled worker as a worker warning", async () => {
      const sent: DiagMessage[] = [];
      const pw = new PreviewWorker({ stallTimeoutMs: 1000, onDiag: (m) => sent.push(m) });
      const done = pw.load(payload());
      const failed = failure(done);
      vi.advanceTimersByTime(1000);
      await failed;
      expect(sent).toMatchObject([{ type: "log", payload: { level: "warn", proc: "worker" } }]);
    });
  });
});
