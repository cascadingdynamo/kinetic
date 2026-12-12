/**
 * Waveforms in the page (plan Task 39, #58): each audio asset's peaks, outside React, one job per
 * asset and project load however many clips use it. The bytes come from main
 * (`project.audioBytes`: the render worker never gets audio); a reload (the file edited) is a new
 * load, so its bytes are asked for again. The key is the SHA-256 of the bytes, so an edited file
 * has a new key and its old peaks are never read: cache invalidation by content. A job reads
 * `.kinetic/cache/waveform-<hash>.bin` first; without one (or with one that doesn't parse) it
 * decodes the file with Web Audio (`decodeAudioData`, off the page's thread in Chromium), folds
 * the samples into peaks in slices (`foldPeaks`: the page stays responsive) and writes the cache.
 *
 * A file Chromium can't decode is flat: one Output line naming the asset, never a toast (its
 * problem, if any, is Live Checks'). A cache that can't be read or written only costs decoding
 * again. Peaks are view data: never in project.json or the history.
 */
import { appendOutput } from "../../../output/log.js";
import { foldPeaks, type Peaks, readPeaksFile, writePeaksFile } from "./peaks.js";

export type Waveform = { kind: "loading" } | { kind: "ready"; peaks: Peaks } | { kind: "flat" };

/** A decoded file: its sample rate and one array of samples per channel. */
export interface DecodedAudio {
  sampleRate: number;
  channels: Float32Array[];
}

/** What a job needs from the world; tests give fakes. */
export interface WaveIo {
  bytes(id: string, session: number): Promise<Uint8Array | null>;
  decode(bytes: Uint8Array): Promise<DecodedAudio>;
  hash(bytes: Uint8Array): Promise<string>;
  read(name: string, session: number): Promise<Uint8Array | null>;
  write(name: string, bytes: Uint8Array, session: number): Promise<void>;
}

/** Decodes with Web Audio: an OfflineAudioContext never plays anything. */
async function decodeWithWebAudio(bytes: Uint8Array): Promise<DecodedAudio> {
  const ctx = new OfflineAudioContext(1, 1, 44_100);
  // decodeAudioData takes (and detaches) its buffer: give it a copy, the asset keeps its bytes
  const buffer = await ctx.decodeAudioData(bytes.slice().buffer);
  const channels: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
  return { sampleRate: buffer.sampleRate, channels };
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes.slice().buffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const pageIo: WaveIo = {
  bytes: (id, session) => window.kinetic.project.audioBytes(id, session),
  decode: decodeWithWebAudio,
  hash: sha256,
  read: (name, session) => window.kinetic.project.cacheRead(name, session),
  write: (name, bytes, session) => window.kinetic.project.cacheWrite(name, bytes, session),
};

let io: WaveIo = pageIo;
/** By project load (its asset list), then asset id. */
let jobs = new WeakMap<object, Map<string, Waveform>>();
const listeners = new Set<() => void>();
let era = 0;

/** Replaces the world a job uses (tests). */
export function setWaveIo(next: WaveIo): void {
  io = next;
}

/** Forgets every waveform and goes back to the page's world (tests). */
export function resetWaveforms(): void {
  jobs = new WeakMap();
  io = pageIo;
  era++;
}

export function subscribeWaveforms(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function settle(of: Map<string, Waveform>, id: string, w: Waveform, mine: number): void {
  if (mine !== era) return;
  of.set(id, w);
  for (const l of [...listeners]) l();
}

const cacheName = (hash: string) => `waveform-${hash}.bin`;

async function run(
  of: Map<string, Waveform>,
  id: string,
  mine: number,
  session: number,
): Promise<void> {
  const world = io;
  const bytes = await world.bytes(id, session).catch(() => null);
  // no file to read: its problem is Live Checks' (a missing asset file), the lane only stays flat
  if (!bytes) return settle(of, id, { kind: "flat" }, mine);
  const asset = { id, bytes };
  let name: string | undefined;
  try {
    name = cacheName(await world.hash(asset.bytes));
    const cached = await world.read(name, session).catch(() => null);
    const peaks = cached ? readPeaksFile(cached) : null;
    if (peaks) return settle(of, id, { kind: "ready", peaks }, mine);
  } catch {
    // no hash: decode without a cache
  }
  let decoded: DecodedAudio;
  try {
    decoded = await world.decode(asset.bytes);
  } catch (e) {
    if (mine === era)
      appendOutput({
        level: "info",
        source: "Timeline",
        text: `No waveform for "${asset.id}": it can't be decoded as audio (${e instanceof Error ? e.message : String(e)})`,
      });
    return settle(of, id, { kind: "flat" }, mine);
  }
  const peaks = await foldPeaks(decoded.channels, decoded.sampleRate);
  settle(of, id, { kind: "ready", peaks }, mine);
  if (name) await world.write(name, writePeaksFile(peaks), session).catch(() => {});
}

/** The waveform of audio asset `id` in project load `load` (the page passes the load's asset
    list: the same array through edits, a new one when main reloads the files); starts its job the first time it is
    asked for. */
export function waveformOf(load: object, id: string, session: number): Waveform {
  let of = jobs.get(load);
  if (!of) {
    of = new Map();
    jobs.set(load, of);
  }
  const known = of.get(id);
  if (known) return known;
  const loading: Waveform = { kind: "loading" };
  of.set(id, loading);
  void run(of, id, era, session);
  return loading;
}
