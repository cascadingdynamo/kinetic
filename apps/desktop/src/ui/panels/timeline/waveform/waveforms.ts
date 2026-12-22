/**
 * One waveform job per file identity in an open project. Main hashes a file on demand;
 * the page requests bytes only on a cache miss. A single queue spans project switches so
 * a decoder still finishing can't double the next project's peak memory. What a Timeline clip
 * shows goes first; a row of the Assets panel (`wishWave`) has its turn when no clip waits.
 */
import { ALL_FORMATS, BufferSource, HLS, Input } from "mediabunny";
import type { WaveformKey } from "../../../../shared/bridge.js";
import { MAX_WAVEFORM_SECONDS, waveformCacheName } from "../../../../shared/waveform-cache.js";
import { MAX_WAVEFORM_MB, MAX_WAVEFORM_MINUTES } from "../../../../shared/waveform-limits.js";
import { appendOutput } from "../../../output/log.js";
import { foldPeaks, type Peaks, readPeaksFile, writePeaksFile } from "./peaks.js";

export type Waveform = { kind: "loading" } | { kind: "ready"; peaks: Peaks } | { kind: "flat" };
export interface DecodedAudio {
  sampleRate: number;
  channels: Float32Array[];
}
export interface WaveIo {
  key(source: string, session: number): Promise<WaveformKey>;
  bytes(source: string, session: number): Promise<Uint8Array | null>;
  duration(bytes: Uint8Array): Promise<number>;
  decode(bytes: Uint8Array): Promise<DecodedAudio>;
  read(name: string, session: number): Promise<Uint8Array | null>;
  write(name: string, bytes: Uint8Array, session: number): Promise<void>;
}

/** Demux before Web Audio can allocate a recording's entire uncompressed PCM buffer. */
export async function audioDuration(bytes: Uint8Array): Promise<number> {
  const input = new Input({
    source: new BufferSource(bytes),
    formats: ALL_FORMATS.filter((f) => f !== HLS),
  });
  try {
    const audio = await input.getPrimaryAudioTrack();
    if (!audio) throw new Error("No audio track");
    return await audio.computeDuration();
  } finally {
    input.dispose();
  }
}

async function decodeWithWebAudio(bytes: Uint8Array): Promise<DecodedAudio> {
  const ctx = new OfflineAudioContext(1, 1, 44_100);
  // Main sends a dedicated buffer. Web Audio can take ownership of the IPC copy.
  const data = bytes.buffer;
  const buffer = await ctx.decodeAudioData(
    data instanceof ArrayBuffer && bytes.byteLength === data.byteLength
      ? data
      : bytes.slice().buffer,
  );
  const channels: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
  return { sampleRate: buffer.sampleRate, channels };
}

const pageIo: WaveIo = {
  key: (source, owner) => window.kinetic.project.waveformKey(source, owner),
  bytes: (source, session) => window.kinetic.project.audioBytes(source, session),
  decode: decodeWithWebAudio,
  duration: audioDuration,
  read: (name, session) => window.kinetic.project.cacheRead(name, session),
  write: (name, bytes, session) => window.kinetic.project.cacheWrite(name, bytes, session),
};
const FLAT: Waveform = { kind: "flat" };
const TOO_LONG = `the recording is over ${MAX_WAVEFORM_MINUTES} minutes`;
let io: WaveIo = pageIo;
const listeners = new Set<() => void>();
/** A waveform not started yet. */
interface Ask {
  source: string;
  mine: Waveform;
  /** A Timeline clip shows it. */
  clip: boolean;
  /** How many rows of the Assets panel wish for it. */
  wishes: number;
  run(): Promise<void>;
}
let asks: Ask[] = [];
let busy = false;
let owner: number | undefined;
const jobs = new Map<string, Waveform>();
// Removing a source frees its peaks. Restoring it should not repeat its Output line.
const reported = new Set<string>();
let active: Set<string> | undefined;

/** Reconcile a reload by identity, including tokens still shared by other asset ids. */
export function beginWaveSession(
  session: number | undefined,
  sources?: Record<string, string>,
): void {
  if (session !== owner || session === undefined) {
    jobs.clear();
    reported.clear();
  }
  owner = session;
  active = sources && new Set(Object.values(sources));
  if (active) for (const source of jobs.keys()) if (!active.has(source)) jobs.delete(source);
}

export function setWaveIo(next: WaveIo): void {
  io = next;
}
export function resetWaveforms(): void {
  beginWaveSession(undefined);
  io = pageIo;
}

export function subscribeWaveforms(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

async function draw(
  world: WaveIo,
  source: string,
  session: number,
  current: () => boolean,
): Promise<Waveform | string> {
  const key = await world.key(source, session).catch(() => ({ reason: "read" as const }));
  if (!current() || !key) return FLAT;
  if ("reason" in key)
    return key.reason === "size"
      ? `the file is over ${MAX_WAVEFORM_MB} MB`
      : "the file could not be read";
  const name = waveformCacheName(key.hash);
  const cached = await world.read(name, session).catch(() => null);
  if (!current()) return FLAT;
  const peaks = cached ? readPeaksFile(cached) : null;
  if (peaks) return { kind: "ready", peaks };
  const bytes = await world.bytes(source, session).catch(() => null);
  if (!current()) return FLAT;
  if (!bytes) return "the file could not be read";
  const duration = await world.duration(bytes);
  if (!current()) return FLAT;
  if (!Number.isFinite(duration) || duration < 0) return "the length could not be read";
  if (duration > MAX_WAVEFORM_SECONDS) return TOO_LONG;
  const decoded = await world.decode(bytes);
  if (!current()) return FLAT;
  if (decoded.channels.some((c) => c.length > MAX_WAVEFORM_SECONDS * decoded.sampleRate))
    return TOO_LONG;
  const folded = await foldPeaks(decoded.channels, decoded.sampleRate);
  if (current()) await world.write(name, writePeaksFile(folded), session).catch(() => {});
  return { kind: "ready", peaks: folded };
}

/** Runs the asks one by one, a clip's before a row's. */
async function work(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    // all that are asked for now are in the list before the first is chosen
    await null;
    for (;;) {
      const next = asks.find((a) => a.clip) ?? asks[0];
      if (!next) return;
      asks = asks.filter((a) => a !== next);
      await next.run();
    }
  } finally {
    busy = false;
  }
}

const listed = (source: string, session: number): boolean =>
  owner === session && (!active || active.has(source));
const waitingAsk = (source: string): Ask | undefined =>
  asks.find((a) => a.source === source && a.mine === jobs.get(source));

/** The waveform of a Timeline clip's sound, made if it isn't yet. The token survives unrelated
    reloads, including a component save. */
export function waveformOf(source: string, id: string, session: number): Waveform {
  if (!listed(source, session)) return FLAT;
  const known = jobs.get(source);
  if (known?.kind === "loading") {
    const ask = waitingAsk(source);
    if (ask) ask.clip = true;
  }
  return known ?? ask(source, id, session, true).mine;
}

/** The waveform as far as it is made; asks for nothing. */
export function knownWave(source: string, session: number): Waveform | undefined {
  return listed(source, session) ? jobs.get(source) : undefined;
}

/** Wishes for a waveform that no clip may show, made when no clip's waits. Returns what takes the
    wish back, which drops work not started that nobody else wants. */
export function wishWave(source: string, id: string, session: number): () => void {
  if (!listed(source, session)) return () => {};
  const wished = jobs.has(source) ? waitingAsk(source) : ask(source, id, session, false);
  if (!wished) return () => {};
  wished.wishes++;
  return () => {
    wished.wishes--;
    if (wished.clip || wished.wishes > 0 || !asks.includes(wished)) return;
    asks = asks.filter((a) => a !== wished);
    if (jobs.get(source) === wished.mine) jobs.delete(source);
  };
}

function ask(source: string, id: string, session: number, clip: boolean): Ask {
  // The same token may be removed and reintroduced while its old decode is in flight.
  const mine: Waveform = { kind: "loading" };
  const current = () => jobs.get(source) === mine;
  const world = io;
  jobs.set(source, mine);
  const run = async () => {
    if (!current()) return;
    const result = await draw(world, source, session, current).catch(
      () => "it can't be decoded as audio",
    );
    if (!current()) return;
    jobs.set(source, typeof result === "string" ? FLAT : result);
    if (typeof result === "string" && !reported.has(source)) {
      reported.add(source);
      appendOutput({
        level: "info",
        source: "Timeline",
        text: `No waveform for "${id}": ${result}`,
      });
    }
    for (const fn of [...listeners]) fn();
  };
  const made: Ask = { source, mine, clip, wishes: 0, run };
  asks.push(made);
  void work();
  return made;
}
