/** Waveform input belongs to one project open. A reload only stats the audio paths checked
 * by loadProjectFolder. A visible clip requests a streaming hash, then bytes on a cache miss.
 * As in load-payload.ts, a path may change after the loader's realpath check. Check identity
 * on the open handle too, and never put changed bytes under an earlier content hash. */
import { createHash } from "node:crypto";
import { open, stat } from "node:fs/promises";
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
/** Pieces read at a time; more asks wait. One reader asks for half as many (shared/sound-reader.ts). */
const MAX_PIECES = 8;

export class WaveformFiles {
  private files = new Map<string, string | null>();
  private hashes = new Map<string, Promise<WaveformKey>>();
  private readonly checks: SoundChecks = new Map();
  private readonly ended = new AbortController();
  private closed = false;
  private readonly inTurn = takeTurns(MAX_PIECES);

  async refresh(files: ReadonlyMap<string, WaveformSource>): Promise<Record<string, string>> {
    const paths = new Map<string, string | null>();
    const sources = new Map<string, string>();
    for (const [id, file] of files) {
      if (this.closed) return {};
      if (typeof file !== "string") {
        const token = `denied:${file.denied}`;
        paths.set(token, null);
        sources.set(id, token);
        continue;
      }
      const token = await stat(file, { bigint: true }).then(
        (s) => identity(file, s),
        () => createHash("sha256").update(file).digest("hex"),
      );
      paths.set(token, file);
      sources.set(id, token);
    }
    if (this.closed) return {};
    this.files = paths;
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
    try {
      const handle = await open(file, "r");
      try {
        const s = await handle.stat({ bigint: true });
        if (!s.isFile()) return { reason: "read" };
        if (s.size > MAX_BYTES) return { reason: "size" };
        if (identity(file, s) !== token) return { reason: "read" };
        const hash = createHash("sha256");
        // Bound the stream even if a recorder appends while we read.
        if (s.size > 0n) {
          const stream = handle.createReadStream({ end: Number(s.size) - 1, autoClose: false });
          for await (const chunk of stream) {
            if (!this.files.has(token)) return null;
            hash.update(chunk);
          }
        }
        if (identity(file, await handle.stat({ bigint: true })) !== token)
          return { reason: "read" };
        return { hash: hash.digest("hex") };
      } finally {
        await handle.close();
      }
    } catch {
      return { reason: "read" };
    }
  }

  async bytes(token: unknown): Promise<Uint8Array | null> {
    if (typeof token !== "string") return null;
    const key = await this.key(token);
    const file = this.files.get(token);
    if (!file || !key || !("hash" in key)) return null;
    try {
      const handle = await open(file, "r");
      try {
        const s = await handle.stat({ bigint: true });
        if (!s.isFile() || s.size > MAX_BYTES || identity(file, s) !== token) return null;
        const buffer = new Uint8Array(Number(s.size));
        const hash = createHash("sha256");
        for (let start = 0; start < buffer.length; ) {
          if (!this.files.has(token)) return null;
          const { bytesRead } = await handle.read(
            buffer,
            start,
            Math.min(1_048_576, buffer.length - start),
            null,
          );
          if (!bytesRead) return null;
          hash.update(buffer.subarray(start, start + bytesRead));
          start += bytesRead;
        }
        return hash.digest("hex") === key.hash && this.files.has(token) ? buffer : null;
      } finally {
        await handle.close();
      }
    } catch {
      return null;
    }
  }

  /** Part of a sound for playing or exporting it, without the waveform's limits on the whole file.
      `root` is the project's folder. A token that isn't one of its current files' has changed. */
  piece(root: string, token: unknown, position: unknown, length: unknown): Promise<SoundPiece> {
    return this.inTurn(async () => {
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
