/**
 * Waveforms in the page (plan Task 39, #58), with Web Audio, the hash and the cache faked: a
 * file's peaks come from `.kinetic/cache/` when its bytes' hash is there, else from decoding it
 * (written once under that hash); changed bytes decode again under a new key; a file Chromium
 * can't decode draws flat with one Output line and no toast; two clips of one file decode it once.
 * The bytes come from main per project load (`project.audioBytes`): a new load asks again.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listOutput } from "../../src/ui/output/log.js";
import { PEAKS_PER_SECOND, writePeaksFile } from "../../src/ui/panels/timeline/waveform/peaks.js";
import {
  resetWaveforms,
  setWaveIo,
  subscribeWaveforms,
  waveformOf,
} from "../../src/ui/panels/timeline/waveform/waveforms.js";
import { useStore } from "../../src/ui/store.js";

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
const hash = async (bytes: Uint8Array) => [...bytes].join("-");

beforeEach(() => {
  cache = new Map();
  decodes = 0;
  writes = [];
  files = new Map();
  resetWaveforms();
  setWaveIo({
    bytes: async (id) => files.get(id) ?? null,
    decode,
    hash,
    read: async (name) => cache.get(name) ?? null,
    write: async (name, b) => {
      writes.push(name);
      cache.set(name, b);
    },
  });
});
afterEach(() => resetWaveforms());

/** The asset's waveform in a load of its own (the asset object stands for that load). */
function of(asset: { id: string; bytes: Uint8Array }, session = 1) {
  files.set(asset.id, asset.bytes);
  return waveformOf(asset, asset.id, session);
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

  it("a delayed decode still sends the original session with every request", async () => {
    const requests: [string, number][] = [];
    const gate = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    setWaveIo({
      bytes: async (id, session) => {
        requests.push([id, session]);
        return Uint8Array.of(1);
      },
      hash,
      read: async (_, session) => {
        requests.push(["read", session]);
        return null;
      },
      decode: async (bytes) => {
        started.resolve();
        await gate.promise;
        return decode(bytes);
      },
      write: async (_, _bytes, session) => {
        requests.push(["write", session]);
      },
    });
    const first = settled({ id: "song", bytes: Uint8Array.of(1) }, 12);
    await started.promise;
    const second = settled({ id: "song", bytes: Uint8Array.of(2) }, 13);
    gate.resolve();
    await Promise.all([first, second]);
    for (const session of [12, 13]) {
      expect(requests.filter(([, owner]) => owner === session)).toEqual([
        ["song", session],
        ["read", session],
        ["write", session],
      ]);
    }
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
      bytes: async (id) => files.get(id) ?? null,
      decode,
      hash,
      read: () => Promise.reject(new Error("no project")),
      write: () => Promise.reject(new Error("disk full")),
    });
    const w = await settled({ id: "song", bytes: Uint8Array.from([1, 9]) });
    expect(w.kind).toBe("ready");
  });

  it("an asset main can't read (missing file) is flat, quietly: no decode, no Output line", async () => {
    const lines = listOutput().length;
    const load = {};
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
