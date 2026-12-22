/** Waveform input belongs to one project open. A reload only stats the audio paths checked
 * by loadProjectFolder. A visible clip requests a streaming hash, then bytes on a cache miss.
 * As in load-payload.ts, a path may change after the loader's realpath check. Check identity
 * on the open handle too, and never put changed bytes under an earlier content hash. */
import { createHash } from "node:crypto";
import { open, stat } from "node:fs/promises";
import { dirname } from "node:path";
import type { WaveformKey } from "../shared/bridge.js";
import type { SoundPiece } from "../shared/sound-piece.js";
import { takeTurns } from "../shared/take-turns.js";
import { MAX_WAVEFORM_MB } from "../shared/waveform-limits.js";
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
/** Node has four threads for all the app's files, and a disk that doesn't answer keeps those that ask
    it. So all projects and exports together read sounds one at a time from each disk, and never from
    more than three: two disks can be gone, and there is a thread for a third and one for the rest. */
const MAX_READS = 3;
const reads = takeTurns(MAX_READS);
const disks = new Map<string, ReturnType<typeof takeTurns>>();
/** The disk that each folder was last on: it can't be asked which without a turn on it. */
const folders = new Map<string, string>();
/** Runs `read`, which has one thread at a time, in the turn of that disk. */
function inTurn<T>(disk: string, read: () => Promise<T>): Promise<T> {
  const turns = disks.get(disk) ?? takeTurns(1);
  disks.set(disk, turns);
  return turns(() => reads(read));
}

export class WaveformFiles {
  private files = new Map<string, string | null>();
  /** The disk each file is on, by its token. */
  private disks = new Map<string, string>();
  private hashes = new Map<string, Promise<WaveformKey>>();
  private readonly checks: SoundChecks = new Map();
  private readonly ended = new AbortController();
  private closed = false;

  async refresh(files: ReadonlyMap<string, WaveformSource>): Promise<Record<string, string>> {
    const paths = new Map<string, string | null>();
    const sources = new Map<string, string>();
    const on = new Map<string, string>();
    for (const [id, file] of files) {
      if (this.closed) return {};
      if (typeof file !== "string") {
        const token = `denied:${file.denied}`;
        paths.set(token, null);
        sources.set(id, token);
        continue;
      }
      const folder = dirname(file);
      const token = await inTurn(folders.get(folder) ?? folder, () =>
        stat(file, { bigint: true }),
      ).then(
        (s) => {
          const [token, disk] = [identity(file, s), String(s.dev)];
          on.set(token, disk);
          folders.set(folder, disk);
          return token;
        },
        () => createHash("sha256").update(file).digest("hex"),
      );
      paths.set(token, file);
      sources.set(id, token);
    }
    if (this.closed) return {};
    this.files = paths;
    this.disks = on;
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
      `root` is the project's folder. A token that isn't one of its current files' has changed. */
  piece(root: string, token: unknown, position: unknown, length: unknown): Promise<SoundPiece> {
    const disk = (typeof token === "string" && this.disks.get(token)) || "none";
    return inTurn(disk, async () => {
      if (this.closed) return null;
      const file = typeof token === "string" ? this.files.get(token) : undefined;
      if (file === undefined) return { reason: "changed" };
      if (file === null) return { reason: "read" };
      const [key, { checks, ended }] = [token as string, this];
      const piece = await readSoundPiece(root, file, key, checks, ended.signal, position, length);
      if (this.closed) return null;
      return this.files.has(key) ? piece : { reason: "changed" };
    });
  }
}

/** The sounds of one export, by asset id: the files of its own read of the project, as they are
    when it starts. */
export async function exportSounds(p: LoadedProject) {
  const files = new WaveformFiles();
  const tokens = new Map(Object.entries(await files.refresh(audioFilesOf(p))));
  return {
    async piece(asset: unknown, position: unknown, length: unknown): Promise<SoundPiece> {
      const token = tokens.get(asset as string);
      return token === undefined
        ? { reason: "missing" }
        : files.piece(p.dir, token, position, length);
    },
    close: () => files.close(),
  };
}
