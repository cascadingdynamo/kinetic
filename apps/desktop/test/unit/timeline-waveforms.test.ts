/**
 * Waveforms in the page (plan Task 39, #58), with Web Audio, the hash and the cache faked: a
 * file's peaks come from `.kinetic/cache/` when its bytes' hash is there, else from decoding it
 * (written once under that hash); changed bytes decode again under a new key; a file Chromium
 * can't decode draws flat with one Output line and no toast; two clips of one file decode it once.
 * The same audio file keeps its identity across reloads. Only cache misses request bytes.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readCache, writeCache } from "../../src/main/project-cache.js";
import { MAX_WAVEFORM_MINUTES } from "../../src/shared/waveform-limits.js";
import { listOutput } from "../../src/ui/output/log.js";
import { PEAKS_PER_SECOND, writePeaksFile } from "../../src/ui/panels/timeline/waveform/peaks.js";
import {
  audioDuration,
  beginWaveSession,
  knownWave,
  resetWaveforms,
  setWaveIo,
  subscribeWaveforms,
  type WaveIo,
  waveformOf,
  wishWave,
} from "../../src/ui/panels/timeline/waveform/waveforms.js";
import { useStore } from "../../src/ui/store.js";

vi.mock("../../src/shared/waveform-limits.js", () => ({
  MAX_WAVEFORM_MB: 1,
  MAX_WAVEFORM_MINUTES: 2,
}));

let cache: Map<string, Uint8Array>;
let decodes: number;
let writes: string[];
/** The audio files main would read, by asset id. */
let files: Map<string, Uint8Array>;

/** The fake decoder: bytes [n, ...] are n seconds of half-scale sound at 1000 Hz; a first byte
    of 255 isn't audio. */
const decode = async (bytes: Uint8Array) => {
  decodes++;
  if (bytes[0] === 255) throw new Error("Unable to decode audio data");
  const n = (bytes[0] ?? 1) * 1000;
  return { sampleRate: 1000, channels: [new Float32Array(n).fill(0.5)] };
};
let world: WaveIo;
let reads: number;
let keys: number;

beforeEach(() => {
  cache = new Map();
  decodes = 0;
  writes = [];
  files = new Map();
  resetWaveforms();
  reads = keys = 0;
  beginWaveSession(1);
  world = {
    bytes: async (source) => {
      reads++;
      return files.get(source) ?? null;
    },
    key: async (source) => {
      keys++;
      return files.has(source) ? { hash: source } : null;
    },
    duration: async () => 2,
    decode,
    read: async (name) => cache.get(name) ?? null,
    write: async (name, b) => {
      writes.push(name);
      cache.set(name, b);
    },
  };
  setWaveIo(world);
});
afterEach(() => resetWaveforms());

/** A stable fake file identity derived from the fixture bytes, across asset objects and loads. */
function of(asset: { id: string; bytes: Uint8Array }, session = 1) {
  const identity = [...asset.bytes].join("-");
  files.set(identity, asset.bytes);
  return waveformOf(identity, asset.id, session);
}

/** Resolves once the asset's waveform has settled (ready or flat). */
function settled(asset: { id: string; bytes: Uint8Array }, session = 1) {
  return new Promise<ReturnType<typeof waveformOf>>((resolve) => {
    const check = () => {
      const w = of(asset, session);
      if (w.kind !== "loading") {
        off();
        resolve(w);
      }
    };
    const off = subscribeWaveforms(check);
    check();
  });
}

describe("waveforms", () => {
  it("reads a real WAV duration without detaching its bytes", async () => {
    const b = Buffer.alloc(44 + 16000);
    b.write("RIFF");
    b.writeUInt32LE(b.length - 8, 4);
    b.write("WAVEfmt ", 8);
    b.writeUInt32LE(16, 16);
    b.writeUInt16LE(1, 20);
    b.writeUInt16LE(1, 22);
    b.writeUInt32LE(8000, 24);
    b.writeUInt32LE(16000, 28);
    b.writeUInt16LE(2, 32);
    b.writeUInt16LE(16, 34);
    b.write("data", 36);
    b.writeUInt32LE(16000, 40);
    expect(await audioDuration(b)).toBe(1);
    expect(b.byteLength).toBe(16044);
  });

  it("an uncached file is decoded and its peaks written once, under its bytes' hash", async () => {
    const a = { id: "song", bytes: Uint8Array.from([2, 7]) };
    const w = await settled(a);
    expect(w.kind).toBe("ready");
    if (w.kind === "ready") {
      expect(w.peaks.peaks.length).toBe(2 * PEAKS_PER_SECOND);
      expect(w.peaks.peaks[0]).toBe(128);
    }
    expect(decodes).toBe(1);
    expect(writes).toEqual(["waveform-2-7.bin"]);
  });

  it("rebuilds an oversized but valid peaks file without changing project.json (#359)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kinetic-peaks-"));
    try {
      const doc = join(dir, "project.json");
      writeFileSync(doc, "{}");
      world.read = (name) => readCache({}, dir, name);
      world.write = (name, bytes) => writeCache({}, dir, name, bytes);
      const name = "waveform-1.bin";
      await writeCache(
        {},
        dir,
        name,
        writePeaksFile({
          perSecond: PEAKS_PER_SECOND,
          peaks: new Uint8Array(MAX_WAVEFORM_MINUTES * 60 * PEAKS_PER_SECOND + 1),
        }),
      );
      const w = await settled({ id: "music", bytes: Uint8Array.of(1) });
      expect(decodes).toBe(1);
      expect(w.kind).toBe("ready");
      if (w.kind === "ready")
        expect(await readCache({}, dir, name)).toEqual(writePeaksFile(w.peaks));
      expect(readFileSync(doc, "utf8")).toBe("{}");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("drops replaced peaks but keeps a source still shared by another asset", async () => {
    const a = { id: "song", bytes: Uint8Array.of(1) };
    const first = await settled(a);
    beginWaveSession(1, { song: "2", other: "1" });
    expect(of(a)).toBe(first);
    beginWaveSession(1, { song: "2" });
    expect(of(a).kind).toBe("flat");
    beginWaveSession(1, { song: "1" });
    expect(of(a).kind).toBe("loading");
    expect((await settled(a)).kind).toBe("ready");
    expect(keys).toBe(2);
    expect(decodes).toBe(1);
  });

  it("a removed job cannot publish after its token returns in the same session", async () => {
    const started = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const lines = listOutput().length;
    setWaveIo({
      ...world,
      decode: async (bytes) => {
        if (reads === 1) {
          started.resolve();
          await gate.promise;
          throw new Error("old job");
        }
        return decode(bytes);
      },
    });
    const a = { id: "song", bytes: Uint8Array.of(1) };
    of(a);
    await started.promise;
    of({ id: "queued", bytes: Uint8Array.of(3) });
    beginWaveSession(1, {});
    beginWaveSession(1, { song: "1" });
    const next = settled(a);
    gate.resolve();
    expect((await next).kind).toBe("ready");
    expect(keys).toBe(2);
    expect(writes).toEqual(["waveform-1.bin"]);
    expect(listOutput()).toHaveLength(lines);
  });

  it("serializes decoding and drops late jobs, cache writes and messages after close", async () => {
    const gate = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const lines = listOutput().length;
    setWaveIo({
      ...world,
      decode: async (bytes) => {
        started.resolve();
        await gate.promise;
        return decode(bytes);
      },
    });
    of({ id: "old", bytes: Uint8Array.of(255) });
    await started.promise;
    of({ id: "queued", bytes: Uint8Array.of(3) });
    beginWaveSession(undefined);
    beginWaveSession(2);
    const next = settled({ id: "new", bytes: Uint8Array.of(2) }, 2);
    expect(reads).toBe(1);
    gate.resolve();
    expect((await next).kind).toBe("ready");
    expect(writes).toEqual(["waveform-2.bin"]);
    expect(listOutput()).toHaveLength(lines);
    expect(reads).toBe(2);
  });

  it("keeps the original session throughout a decode and drops a late success", async () => {
    const started = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const owners: number[] = [];
    setWaveIo({
      ...world,
      key: async (source, owner) => {
        owners.push(owner);
        return world.key(source, owner);
      },
      read: async (_, owner) => {
        owners.push(owner);
        return null;
      },
      bytes: async (source, owner) => {
        owners.push(owner);
        return world.bytes(source, owner);
      },
      decode: async (b) => {
        started.resolve();
        await gate.promise;
        return decode(b);
      },
    });
    of({ id: "old", bytes: Uint8Array.of(3) });
    await started.promise;
    beginWaveSession(2);
    const next = settled({ id: "new", bytes: Uint8Array.of(4) }, 2);
    gate.resolve();
    await next;
    expect(owners).toEqual([1, 1, 1, 2, 2, 2]);
    expect(writes).toEqual(["waveform-4.bin"]);
  });

  it("two reloads and a second asset for the same file ask once and report once", async () => {
    const lines = listOutput().length;
    for (const id of ["noise", "noise", "alias"]) await settled({ id, bytes: Uint8Array.of(255) });
    expect(keys).toBe(1);
    expect(reads).toBe(1);
    expect(decodes).toBe(1);
    expect(listOutput()).toHaveLength(lines + 1);
  });

  it("reports a restored file once per project open even after its job was dropped", async () => {
    const lines = listOutput().length;
    const noise = { id: "noise", bytes: Uint8Array.of(255) };
    const sources = { noise: "255" };
    beginWaveSession(1, sources);
    await settled(noise);
    expect(listOutput()).toHaveLength(lines + 1);

    beginWaveSession(1, {});
    beginWaveSession(1, sources);
    await settled(noise);
    expect(listOutput()).toHaveLength(lines + 1);

    beginWaveSession(2, sources);
    await settled(noise, 2);
    expect(listOutput()).toHaveLength(lines + 2);
  });

  it.each(["size", "read"] as const)("explains %s before requesting any bytes", async (reason) => {
    setWaveIo({ ...world, key: async () => ({ reason }) });
    expect((await settled({ id: "long", bytes: Uint8Array.of(1) })).kind).toBe("flat");
    expect(reads).toBe(0);
    expect(listOutput().at(-1)?.text).toMatch(reason === "size" ? /over 1 MB/ : /read/);
  });

  it("checks duration before decoding and permits exactly the shared limit", async () => {
    setWaveIo({ ...world, duration: async () => 120.01 });
    expect((await settled({ id: "long", bytes: Uint8Array.of(1) })).kind).toBe("flat");
    expect(decodes).toBe(0);
    expect(listOutput().at(-1)?.text).toMatch(/over 2 minutes/);
    setWaveIo({ ...world, duration: async () => 120 });
    expect((await settled({ id: "ok", bytes: Uint8Array.of(120) })).kind).toBe("ready");
  });

  it("rejects an extra sample after decode even when the reported duration fits", async () => {
    setWaveIo({
      ...world,
      decode: async () => ({
        sampleRate: 100,
        channels: [new Float32Array(12_000), new Float32Array(12_001)],
      }),
    });
    expect((await settled({ id: "long", bytes: Uint8Array.of(1) })).kind).toBe("flat");
    expect(listOutput().at(-1)?.text).toMatch(/over 2 minutes/);
    expect(writes).toEqual([]);
  });

  it("a cached file is read, not decoded", async () => {
    cache.set(
      "waveform-3-1.bin",
      writePeaksFile({ perSecond: PEAKS_PER_SECOND, peaks: Uint8Array.from([9, 9, 9]) }),
    );
    const w = await settled({ id: "song", bytes: Uint8Array.from([3, 1]) });
    expect(w.kind === "ready" && [...w.peaks.peaks]).toEqual([9, 9, 9]);
    expect(decodes).toBe(0);
    expect(writes).toEqual([]);
    expect(reads).toBe(0);
  });

  it("a broken cache file is decoded again and written over", async () => {
    cache.set("waveform-1-1.bin", Uint8Array.from([1, 2, 3]));
    const w = await settled({ id: "song", bytes: Uint8Array.from([1, 1]) });
    expect(w.kind).toBe("ready");
    expect(decodes).toBe(1);
    expect(writes).toEqual(["waveform-1-1.bin"]);
  });

  it("changed bytes (the file edited) decode again under a new key", async () => {
    await settled({ id: "song", bytes: Uint8Array.from([1, 1]) });
    await settled({ id: "song", bytes: Uint8Array.from([1, 2]) });
    expect(decodes).toBe(2);
    expect(writes).toEqual(["waveform-1-1.bin", "waveform-1-2.bin"]);
  });

  it("two clips of one file (one asset's bytes) decode it once", async () => {
    const a = { id: "song", bytes: Uint8Array.from([1, 5]) };
    of(a);
    of(a);
    await settled(a);
    expect(decodes).toBe(1);
  });

  it("a file that can't be decoded is flat: one Output line, no toast, nothing cached", async () => {
    const toasts = useStore.getState().toasts.length;
    const lines = listOutput().length;
    const w = await settled({ id: "noise", bytes: Uint8Array.from([255, 0]) });
    expect(w.kind).toBe("flat");
    expect(useStore.getState().toasts.length).toBe(toasts);
    const said = listOutput().slice(lines);
    expect(said).toHaveLength(1);
    expect(said[0]?.text).toMatch(/noise/);
    expect(writes).toEqual([]);
  });

  it("a cache that can't be read or written still draws the waveform", async () => {
    setWaveIo({
      ...world,
      read: () => Promise.reject(new Error("no project")),
      write: () => Promise.reject(new Error("disk full")),
    });
    const w = await settled({ id: "song", bytes: Uint8Array.from([1, 9]) });
    expect(w.kind).toBe("ready");
  });

  it("an asset main can't read (missing file) is flat, quietly: no decode, no Output line", async () => {
    const lines = listOutput().length;
    const load = "missing";
    const w = await new Promise<ReturnType<typeof waveformOf>>((resolve) => {
      const check = () => {
        const now = waveformOf(load, "gone", 1);
        if (now.kind !== "loading") {
          off();
          resolve(now);
        }
      };
      const off = subscribeWaveforms(check);
      check();
    });
    expect(w.kind).toBe("flat");
    expect(decodes).toBe(0);
    expect(listOutput().length).toBe(lines);
  });
});

describe("a wish of the Assets panel", () => {
  /** What was decoded, in order; the first decode waits for `go`. */
  function slowWorld() {
    const order: string[] = [];
    let go = () => {};
    const first = new Promise<void>((r) => {
      go = r;
    });
    for (const s of ["1", "2", "3", "4"]) files.set(s, Uint8Array.from([Number(s)]));
    setWaveIo({
      ...world,
      decode: async (bytes) => {
        order.push(String(bytes[0]));
        if (order.length === 1) await first;
        return decode(bytes);
      },
    });
    return { order, go };
  }
  const ready = (source: string) => () => expect(knownWave(source, 1)?.kind).toBe("ready");

  it("has its turn after every clip's, also one asked for later", async () => {
    const { order, go } = slowWorld();
    waveformOf("1", "a", 1);
    await vi.waitFor(() => expect(order).toEqual(["1"]));
    wishWave("2", "b", 1);
    wishWave("3", "c", 1);
    waveformOf("4", "d", 1);
    waveformOf("3", "c", 1); // a clip shows it now
    go();
    await vi.waitFor(ready("2"));
    expect(order).toEqual(["1", "3", "4", "2"]);
  });

  it("taken back before its turn it isn't made, unless a clip or another row wants it", async () => {
    const { order, go } = slowWorld();
    waveformOf("1", "a", 1);
    await vi.waitFor(() => expect(order).toEqual(["1"]));
    const drops = ["2", "3", "4"].map((s) => wishWave(s, s, 1));
    wishWave("3", "again", 1);
    waveformOf("4", "clip", 1);
    for (const drop of drops) drop();
    expect(knownWave("2", 1)).toBeUndefined();
    go();
    await vi.waitFor(ready("3"));
    expect(order).toEqual(["1", "4", "3"]);
    // wished for again, it is made
    wishWave("2", "b", 1);
    await vi.waitFor(ready("2"));
  });
});
