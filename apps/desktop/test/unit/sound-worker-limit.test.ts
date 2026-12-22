/** What the reader does with a worker that hangs, starts late or crashes. Memory only, with the
    clock of its limit in the test's hands. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SoundWorker } from "../../src/shared/sound-reader.js";
import { pieceOf, soundsOf, soundWorker, wavFile } from "../helpers/sound-bytes.js";

const failure = (p: Promise<unknown>) =>
  p.then(
    () => "it was read",
    (e: unknown) => e,
  );

describe("a file that keeps its worker busy", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] }));
  afterEach(() => vi.useRealTimers());
  const settle = async () => {
    for (let i = 0; i < 50; i++) await new Promise((go) => setImmediate(go));
  };
  const wav = wavFile(8000 * 4);
  /** Its worker hears nothing more once `stuck` says so, as one in a loop. */
  const stuckWorker = (stuck: () => boolean) => () => {
    const worker = soundWorker();
    const { postMessage } = worker;
    worker.postMessage = (m) => {
      if (!stuck()) postMessage(m);
    };
    return worker;
  };
  /** Whether it has ended yet. */
  const watched = (p: Promise<unknown>) => {
    const state: { ended?: unknown } = {};
    void failure(p).then((e) => {
      state.ended = e;
    });
    return state;
  };

  it("while it opens: unreadable after 5 s, and other files go on meanwhile", async () => {
    let first = true;
    const stuck = stuckWorker(() => true);
    const { sounds, seen } = soundsOf({ bad: wav, good: wav }, undefined, () => {
      const worker = first ? stuck() : soundWorker();
      first = false;
      return worker;
    });
    const bad = watched(sounds.facts("bad"));
    await settle();
    expect((await sounds.samples("good", 0, 20_000))[0]).toHaveLength(20_000);
    vi.advanceTimersByTime(5000);
    await settle();
    expect(bad.ended).toBeUndefined();
    vi.advanceTimersByTime(200);
    await settle();
    expect(bad.ended).toMatchObject({ problem: "unreadable", sound: "bad" });
    expect(seen).toMatchObject({ started: 2, workers: 1 });
    // it isn't tried again
    expect(await failure(sounds.samples("bad", 0, 1))).toMatchObject({ problem: "unreadable" });
    expect(seen.started).toBe(2);
    expect((await sounds.samples("good", 20_000, 30_000))[0]).toHaveLength(10_000);
  });

  it("while it decodes: broken from that second on, and what it had stays", async () => {
    let busy = false;
    const { sounds, seen } = soundsOf(
      { a: wav },
      undefined,
      stuckWorker(() => busy),
    );
    await sounds.samples("a", 0, 8000);
    busy = true;
    const asks = [
      watched(sounds.samples("a", 100, 9000)),
      watched(sounds.samples("a", 8000, 8001)),
    ];
    await settle();
    vi.advanceTimersByTime(5200);
    await settle();
    for (const { ended } of asks) expect(ended).toMatchObject({ problem: "broken", at: 8000 });
    expect(seen).toMatchObject({ started: 1, workers: 0 });
    expect((await sounds.samples("a", 0, 8000))[0]).toHaveLength(8000);
    expect(await failure(sounds.samples("a", 16_000, 16_001))).toMatchObject({
      problem: "broken",
      at: 16_000,
    });
    expect(seen.started).toBe(1);
  });

  it("a slow disk costs a file nothing, nor does a worker that starts late", async () => {
    const disk = Promise.withResolvers<void>();
    let start = () => {};
    const { sounds } = soundsOf(
      {},
      async (_, position, length) => {
        await disk.promise;
        return pieceOf(wav, position, length);
      },
      () => {
        const worker = soundWorker();
        const late: SoundWorker = { ...worker, onmessage: null };
        const kept: Parameters<NonNullable<SoundWorker["onmessage"]>>[0][] = [];
        worker.onmessage = (e) => kept.push(e);
        start = () => {
          worker.onmessage = (e) => late.onmessage?.(e);
          for (const e of kept) late.onmessage?.(e);
        };
        return late;
      },
    );
    const facts = watched(sounds.facts("a"));
    await settle();
    vi.advanceTimersByTime(60_000);
    start();
    await settle();
    vi.advanceTimersByTime(60_000);
    await settle();
    expect(facts.ended).toBeUndefined();
    disk.resolve();
    await settle();
    expect(facts.ended).toBe("it was read");
  });

  it("a worker that crashes takes only its own file along", async () => {
    const workers: SoundWorker[] = [];
    const { sounds } = soundsOf({ a: wav, b: wav }, undefined, () => {
      const worker = soundWorker();
      workers.push(worker);
      return worker;
    });
    await sounds.facts("a");
    await sounds.facts("b");
    const preventDefault = vi.fn();
    workers[0]?.onerror?.({ message: "gone", preventDefault } as unknown as ErrorEvent);
    expect(preventDefault).toHaveBeenCalled();
    expect(await failure(sounds.samples("a", 0, 1))).toMatchObject({ problem: "broken", at: 0 });
    expect((await sounds.samples("b", 0, 1))[0]).toHaveLength(1);
  });
});
