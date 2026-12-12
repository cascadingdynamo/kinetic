/** Waveform input belongs to one project open. A reload only stats the audio paths checked
 * by loadProjectFolder. A visible clip requests a streaming hash, then bytes on a cache miss.
 * As in load-payload.ts, a path may change after the loader's realpath check. Check identity
 * on the open handle too, and never put changed bytes under an earlier content hash. */
import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { open, stat } from "node:fs/promises";
import type { WaveformKey } from "../shared/bridge.js";
import { MAX_WAVEFORM_MB } from "../shared/waveform-limits.js";

const MAX_BYTES = MAX_WAVEFORM_MB * 1_000_000;
const identity = (file: string, s: BigIntStats) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        file,
        String(s.dev),
        String(s.ino),
        String(s.size),
        String(s.mtimeNs),
        String(s.ctimeNs),
      ]),
    )
    .digest("hex");

/** A denied declaration identifies a notice only. It can never become a readable path. */
export type WaveformSource = string | { denied: string };

export class WaveformFiles {
  private files = new Map<string, string | null>();
  private hashes = new Map<string, Promise<WaveformKey>>();
  private closed = false;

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
    for (const key of this.hashes.keys()) if (!paths.has(key)) this.hashes.delete(key);
    return Object.fromEntries(sources);
  }

  close(): void {
    this.closed = true;
    this.files.clear();
    this.hashes.clear();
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
}
