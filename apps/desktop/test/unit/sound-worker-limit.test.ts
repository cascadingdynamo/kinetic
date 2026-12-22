/** What the reader does with a worker that hangs, starts late or crashes, and with a disk that
    doesn't answer. Memory only, with the clock of its limits in the test's hands. */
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

  const pass = async (ms: number) => {
    vi.advanceTimersByTime(ms);
    await settle();
  };

  it("while it opens: unreadable after 5 s twice, and other files go on meanwhile", async () => {
    let started = 0;
    const stuck = stuckWorker(() => true);
    // the good one is the second
    const { sounds, seen } = soundsOf({ bad: wav, good: wav }, undefined, () =>
      ++started === 2 ? soundWorker() : stuck(),
    );
    const bad = watched(sounds.facts("bad"));
    await settle();
    expect((await sounds.samples("good", 0, 20_000))[0]).toHaveLength(20_000);
    await pass(5000);
    expect(seen.started).toBe(2);
    // the system can have been what was slow
    await pass(200);
    expect(seen).toMatchObject({ started: 3, workers: 2 });
    await pass(4900);
    expect(bad.ended).toBeUndefined();
    await pass(300);
    expect(bad.ended).toMatchObject({ problem: "unreadable", sound: "bad" });
    expect(seen).toMatchObject({ started: 3, workers: 1 });
    // it isn't tried again
    expect(await failure(sounds.samples("bad", 0, 1))).toMatchObject({ problem: "unreadable" });
    expect(seen.started).toBe(3);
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
    await pass(5200);
    await pass(5200);
    for (const { ended } of asks) expect(ended).toMatchObject({ problem: "broken", at: 8000 });
    expect(seen).toMatchObject({ started: 2, workers: 0 });
    expect((await sounds.samples("a", 0, 8000))[0]).toHaveLength(8000);
    expect(await failure(sounds.samples("a", 16_000, 16_001))).toMatchObject({
      problem: "broken",
      at: 16_000,
    });
    expect(seen.started).toBe(2);
  });

  it("a good file whose decoder stood still once is read on, as if nothing had been", async () => {
    let busy = false;
    const { sounds, seen } = soundsOf(
      { a: wav },
      undefined,
      stuckWorker(() => busy),
    );
    await sounds.samples("a", 0, 8000);
    busy = true;
    const asks = [sounds.samples("a", 8000, 24_000), sounds.samples("a", 16_000, 16_001)];
    await settle();
    // what the first worker still says must not reach the second
    busy = false;
    await pass(5200);
    const [both, one] = await Promise.all(asks);
    expect(both?.[0]).toEqual((await soundsOf({ a: wav }).sounds.samples("a", 8000, 24_000))[0]);
    expect(one?.[0]).toHaveLength(1);
    expect(seen).toMatchObject({ started: 2, workers: 1 });
  });

  it("has 0.1 s more for each MB of the file", async () => {
    let busy = false;
    const { sounds, seen } = soundsOf(
      {},
      // only these bytes are there, but it says 30 MB
      async (_, position, length) => {
        const piece = pieceOf(wav, position, length);
        return piece && "bytes" in piece && length > 0 ? { ...piece, size: 30 * 2 ** 20 } : piece;
      },
      stuckWorker(() => busy),
    );
    await sounds.facts("a");
    busy = true;
    void failure(sounds.samples("a", 0, 1));
    await settle();
    await pass(8000);
    expect(seen.started).toBe(1);
    await pass(200);
    expect(seen.started).toBe(2);
    sounds.close();
  });

  it("has the time for each answer anew, and an ask that comes later doesn't add to it", async () => {
    let hold: (() => void)[] | null = null;
    const { sounds, seen } = soundsOf({ a: wav }, undefined, () => {
      const worker = soundWorker();
      const slow: SoundWorker = { ...worker, onmessage: null };
      worker.onmessage = (e) => {
        if (hold && e.data.type === "stretch") hold.push(() => slow.onmessage?.(e));
        else slow.onmessage?.(e);
      };
      return slow;
    });
    await sounds.facts("a");
    const held: (() => void)[] = [];
    hold = held;
    const both = watched(sounds.samples("a", 0, 8001));
    await settle();
    await pass(4000);
    held.shift()?.();
    await settle();
    await pass(4000);
    held.shift()?.();
    await settle();
    expect(both.ended).toBe("it was read");
    expect(seen.started).toBe(1);

    void failure(sounds.samples("a", 16_000, 16_001));
    await settle();
    await pass(4000);
    void failure(sounds.samples("a", 24_000, 24_001));
    await settle();
    await pass(1200);
    expect(seen.started).toBe(2);
    sounds.close();
  });

  it("files on a disk that is gone lose their places after 10 s, if another one needs one", async () => {
    const dead = Array.from({ length: 16 }, (_, i) => `dead${i}`);
    const { sounds, seen } = soundsOf({}, async (name, position, length) =>
      name.startsWith("dead") ? new Promise(() => {}) : pieceOf(wav, position, length),
    );
    const lost = dead.map((name) => watched(sounds.facts(name)));
    await settle();
    await pass(60_000);
    // nobody needs their places
    expect(lost.map(({ ended }) => ended)).toEqual(Array(16).fill(undefined));
    expect(await sounds.facts("good")).toEqual({ rate: 8000, channels: 1 });
    await settle();
    const ended = lost.filter((state) => state.ended);
    expect(ended).toHaveLength(1);
    expect(ended[0]?.ended).toMatchObject({ problem: "unreadable" });
    expect(seen.workers).toBe(16);
    sounds.close();
  });

  it("a file that waits for a place gets it once one has waited 10 s for its disk", async () => {
    const { sounds } = soundsOf({}, async (name, position, length) =>
      name.startsWith("dead") ? new Promise(() => {}) : pieceOf(wav, position, length),
    );
    for (let i = 0; i < 16; i++) void failure(sounds.facts(`dead${i}`));
    const good = watched(sounds.facts("good"));
    await settle();
    await pass(9900);
    expect(good.ended).toBeUndefined();
    await pass(300);
    expect(good.ended).toBe("it was read");
    sounds.close();
  });

  it("what a worker still says after another took its place isn't heard", async () => {
    const workers: SoundWorker[] = [];
    const { sounds } = soundsOf({ a: wav }, undefined, () => {
      const worker = workers.length === 0 ? stuckWorker(() => true)() : soundWorker();
      workers.push(worker);
      return worker;
    });
    const facts = sounds.facts("a");
    await settle();
    // the second one has said nothing yet
    vi.advanceTimersByTime(5200);
    expect(workers).toHaveLength(2);
    const late = { data: { type: "opened", rate: 1, channels: 7 } } as Parameters<
      NonNullable<SoundWorker["onmessage"]>
    >[0];
    workers[0]?.onmessage?.(late);
    workers[0]?.onerror?.({ message: "gone", preventDefault() {} } as unknown as ErrorEvent);
    expect(await facts).toEqual({ rate: 8000, channels: 1 });
    sounds.close();
  });

  it("files on a disk that is slow keep theirs", async () => {
    const slow = Array.from({ length: 16 }, (_, i) => `slow${i}`);
    let answers: (() => void)[] = [];
    const { sounds } = soundsOf({}, async (_, position, length) => {
      await new Promise<void>((go) => answers.push(go));
      return pieceOf(long, position, length);
    });
    const long = wavFile(48_000 * 60, { rate: 48_000 });
    const reading = slow.map((name) => watched(sounds.samples(name, 0, 48_000 * 60)));
    const waits = watched(sounds.facts("another"));
    // a piece for each every 6 seconds
    for (let i = 0; i < 6; i++) {
      await settle();
      const now = answers;
      answers = [];
      for (const go of now) go();
      await settle();
      await pass(6000);
    }
    expect([...reading, waits].map(({ ended }) => ended)).toEqual(Array(17).fill(undefined));
    sounds.close();
  });

  it("a file nobody waited for hasn't waited", async () => {
    const dead = Array.from({ length: 16 }, (_, i) => `dead${i}`);
    const { sounds } = soundsOf({}, () => new Promise(() => {}));
    const stop = new AbortController();
    for (const name of dead) void failure(sounds.facts(name, stop.signal));
    await settle();
    stop.abort();
    await settle();
    await pass(60_000);
    const asks = dead.map((name) => watched(sounds.facts(name)));
    await settle();
    void failure(sounds.facts("another"));
    await settle();
    await pass(5000);
    expect(asks.map(({ ended }) => ended)).toEqual(Array(16).fill(undefined));
    sounds.close();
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
    await pass(60_000);
    start();
    await settle();
    await pass(60_000);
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
