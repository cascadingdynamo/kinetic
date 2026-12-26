/** Waveform input belongs to one project open. A reload only stats the audio paths checked
 * by loadProjectFolder. A visible clip requests a streaming hash, then bytes on a cache miss.
 * As in load-payload.ts, a path may change after the loader's realpath check. Check identity
 * on the open handle too, and never put changed bytes under an earlier content hash. */
import { createHash } from "node:crypto";
import { open, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import type { WaveformKey } from "../shared/bridge.js";
import type { SoundPiece } from "../shared/sound-piece.js";
import { MAX_WAVEFORM_MB } from "../shared/waveform-limits.js";
import {
  diskOf,
  inTurn as diskTurn,
  gave,
  lookInTurn,
  noteDisk,
  unlessSilent,
} from "./disk-turns.js";
import type { LoadedProject } from "./project-folder.js";
import {
  audioFilesOf,
  identity,
  readSoundPiece,
  type SoundChecks,
  type WaveformSource,
} from "./sound-files.js";

const MAX_BYTES = MAX_WAVEFORM_MB * 1_000_000;
/** Bytes of a waveform's file read in one turn. */
const CHUNK = 1_048_576;
/** Bytes of a sound that an export reads in one go: so little that only a disk that is as good as
    gone gives none of them within the export's limit. */
const SMALL_READ = 65_536;
/** Longer than one step of the clock that files get their times from: 15.6 ms on Windows, up to 10 on
    Linux. Two writes within a step leave the same times, so a version counts once it is this old. */
const CLOCK_STEP_MS = 20;
/** Looks at a file that is written to all the time, before its version is taken as it is. */
const MOST_LOOKS = 5;
/** Every step on the disk is one of the sounds' turns. */
const inTurn = <T>(disk: string, read: () => Promise<T>) => diskTurn(disk, true, read);

export class WaveformFiles {
  private files = new Map<string, string | null>();
  /** The disk each file is on, by its token. */
  private disks = new Map<string, string>();
  private hashes = new Map<string, Promise<WaveformKey>>();
  private readonly checks: SoundChecks = new Map();
  private readonly ended = new AbortController();
  private closed = false;

  /** The token of each file. `limit`: as in `lookInTurn`; a file that wasn't looked at has none. */
  async refresh(
    files: ReadonlyMap<string, WaveformSource>,
    limit?: number,
  ): Promise<Record<string, string>> {
    const paths = new Map<string, string | null>();
    const sources = new Map<string, string>();
    const disks = new Map<string, string>();
    const plain: [id: string, file: string][] = [];
    for (const [id, file] of files) {
      if (typeof file === "string") {
        plain.push([id, file]);
        continue;
      }
      const token = `denied:${file.denied}`;
      paths.set(token, null);
      sources.set(id, token);
    }
    // loadProjectFolder has just noted which disk each is on
    const on = ([, file]: [string, string]) => diskOf(file, dirname(file));
    let look = plain;
    for (let looks = 1; look.length > 0; looks++) {
      const young: typeof plain = [];
      const lookAt = async ([id, file]: [string, string]) => {
        if (this.closed) return;
        const token = await stat(file, { bigint: true }).then(
          (s) => {
            const [token, disk] = [identity(file, s), String(s.dev)];
            disks.set(token, disk);
            noteDisk(file, disk);
            const isYoung = [s.mtimeNs, s.ctimeNs].some(
              (ns) => Date.now() - Number(ns / 1_000_000n) <= CLOCK_STEP_MS,
            );
            // the same after a wait is as good, even with a time in the future
            if (isYoung && sources.get(id) !== token) young.push([id, file]);
            return token;
          },
          () => createHash("sha256").update(file).digest("hex"),
        );
        sources.set(id, token);
      };
      await lookInTurn(look, on, true, lookAt, limit);
      if (this.closed || looks === MOST_LOOKS) break;
      look = young;
      if (look.length > 0) await pause(CLOCK_STEP_MS);
    }
    for (const [id, file] of plain) {
      const token = sources.get(id);
      if (token !== undefined) paths.set(token, file);
    }
    if (this.closed) return {};
    this.files = paths;
    this.disks = disks;
    for (const kept of [this.hashes, this.checks])
      for (const key of kept.keys()) if (!paths.has(key)) kept.delete(key);
    return Object.fromEntries(sources);
  }

  close(): void {
    this.closed = true;
    this.ended.abort();
    this.files.clear();
    this.hashes.clear();
    this.checks.clear();
  }

  async key(token: unknown): Promise<WaveformKey> {
    if (typeof token !== "string") return null;
    const file = this.files.get(token);
    if (file === null) return { reason: "read" };
    if (!file) return null;
    const pending = this.hashes.get(token) ?? this.hash(file, token);
    this.hashes.set(token, pending);
    return pending;
  }

  private async hash(file: string, token: string): Promise<WaveformKey> {
    const whole = await this.read(file, token);
    return whole && "hash" in whole ? { hash: whole.hash } : whole;
  }

  async bytes(token: unknown): Promise<Uint8Array | null> {
    if (typeof token !== "string") return null;
    const key = await this.key(token);
    const file = this.files.get(token);
    if (!file || !key || !("hash" in key)) return null;
    const whole = await this.read(file, token, true);
    return whole && "hash" in whole && whole.hash === key.hash ? (whole.bytes ?? null) : null;
  }

  /** The whole file, while it is the version `token` names. Each step takes a turn of its own, so a
      long file lets pieces of others through. Null: the project has closed or been read anew. */
  private async read(
    file: string,
    token: string,
    keep = false,
  ): Promise<{ hash: string; bytes?: Uint8Array } | { reason: "read" | "size" } | null> {
    const disk = this.disks.get(token) ?? "none";
    try {
      const handle = await inTurn(disk, () => open(file, "r"));
      try {
        const s = await inTurn(disk, () => handle.stat({ bigint: true }));
        if (!s.isFile()) return { reason: "read" };
        if (s.size > MAX_BYTES) return { reason: "size" };
        if (identity(file, s) !== token) return { reason: "read" };
        const size = Number(s.size);
        const bytes = new Uint8Array(keep ? size : Math.min(size, CHUNK));
        const hash = createHash("sha256");
        // never past that size, even if a recorder appends while we read
        for (let at = 0; at < size; ) {
          const start = keep ? at : 0;
          const { bytesRead } = await inTurn(disk, () =>
            handle.read(bytes, start, Math.min(CHUNK, size - at), at),
          );
          if (!this.files.has(token)) return null;
          if (!bytesRead) return { reason: "read" };
          hash.update(bytes.subarray(start, start + bytesRead));
          at += bytesRead;
        }
        const after = await inTurn(disk, () => handle.stat({ bigint: true }));
        if (!this.files.has(token)) return null;
        if (identity(file, after) !== token) return { reason: "read" };
        return { hash: hash.digest("hex"), ...(keep ? { bytes } : {}) };
      } finally {
        await inTurn(disk, () => handle.close());
      }
    } catch {
      return { reason: "read" };
    }
  }

  /** Part of a sound for playing or exporting it, without the waveform's limits on the whole file.
      `root` is the project's folder. A token that isn't one of its current files' has changed.
      `limit`: the milliseconds after which a disk that gives nothing makes the answer `slow`. Left
      out (the Preview, which goes on without a late sound), it waits without an end. */
  async piece(
    root: string,
    token: unknown,
    position: unknown,
    length: unknown,
    limit?: number,
  ): Promise<SoundPiece> {
    const disk = (typeof token === "string" && this.disks.get(token)) || "none";
    const most = limit === undefined ? Number.POSITIVE_INFINITY : SMALL_READ;
    const how = { most, gave: () => gave(disk) };
    const read = async (): Promise<{ piece: SoundPiece }> => ({
      piece: await this.pieceInTurn(disk, root, token, position, length, how),
    });
    const answer = limit === undefined ? await read() : await unlessSilent(disk, limit, read);
    return answer ? answer.piece : { reason: "slow" };
  }

  private pieceInTurn(
    disk: string,
    root: string,
    token: unknown,
    position: unknown,
    length: unknown,
    how: Parameters<typeof readSoundPiece>[7],
  ): Promise<SoundPiece> {
    return inTurn(disk, async () => {
      if (this.closed) return null;
      const file = typeof token === "string" ? this.files.get(token) : undefined;
      if (file === undefined) return { reason: "changed" };
      if (file === null) return { reason: "read" };
      const [key, { checks, ended }] = [token as string, this];
      const { signal } = ended;
      const piece = await readSoundPiece(root, file, key, checks, signal, position, length, how);
      if (this.closed) return null;
      return this.files.has(key) ? piece : { reason: "changed" };
    });
  }
}

/** The sounds of one export or measurement, by asset id: the files of its own read of the project, as they are
    when this is called. `limit`: a disk that gives nothing for so many milliseconds is waited for no
    more, and its sounds are `slow`. */
export async function exportSounds(p: LoadedProject, limit: number) {
  const files = new WaveformFiles();
  const sounds = audioFilesOf(p);
  const versions = await files.refresh(sounds, limit);
  const tokens = new Map(Object.entries(versions));
  const silent = new Set(
    [...(p.silentSounds ?? []), ...sounds.keys()].filter((id) => !tokens.has(id)),
  );
  return {
    /** The token of each file, the same as in `ProjectPayload.waveSources`. */
    tokens: versions,
    /** `limit`: as in `WaveformFiles.piece`. */
    async piece(
      asset: unknown,
      position: unknown,
      length: unknown,
      limit: number,
    ): Promise<SoundPiece> {
      const token = tokens.get(asset as string);
      return token === undefined
        ? { reason: silent.has(asset as string) ? "slow" : "missing" }
        : files.piece(p.dir, token, position, length, limit);
    },
    close: () => files.close(),
  };
}
export type ExportSounds = Awaited<ReturnType<typeof exportSounds>>;
