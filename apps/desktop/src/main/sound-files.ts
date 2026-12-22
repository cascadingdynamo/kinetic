/** A project's sound files: which it may read, and pieces of them for the pages that play and export. */
import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { MAX_SOUND_PIECE, type SoundPiece } from "../shared/sound-piece.js";
import { PLAIN_READ_FLAGS } from "./bounded-file.js";
import type { LoadedProject } from "./project-folder.js";
import { isAbsent, traceLinks } from "./way-out.js";

/** One version of a file: also changes when it is replaced or touched. */
export const identity = (file: string, s: BigIntStats) =>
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

/** Checked audio files by id. A denial carries only a diagnostic, never an unchecked path. */
export function audioFilesOf(
  loaded: Pick<LoadedProject, "problems" | "json" | "assetFiles">,
): Map<string, WaveformSource> {
  const out = new Map<string, WaveformSource>();
  const denied = new Set(
    loaded.problems.filter((p) => p.code === "unreadable-asset-file").map((p) => p.path[1]),
  );
  const declared = (loaded.json as { assets?: unknown } | null)?.assets;
  for (const [index, a] of (Array.isArray(declared) ? declared : []).entries()) {
    const { id, type, path } = (a ?? {}) as { id?: unknown; type?: unknown; path?: unknown };
    if (type !== "audio" || typeof id !== "string") continue;
    const file = loaded.assetFiles.get(id);
    if (denied.has(index)) {
      if (typeof path === "string")
        out.set(id, { denied: createHash("sha256").update(path).digest("hex") });
    } else if (file) out.set(id, file);
  }
  return out;
}

const isCount = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;

/**
 * Part of `file`, a sound of the project in `root`, while it is still the version `token` names
 * (`identity`). The path was checked when the project was read. Links can change since, so where it
 * leads is asked again before the file is opened, and the file it leads to is opened by that name.
 */
export async function readSoundPiece(
  root: string,
  file: string,
  token: string,
  position: unknown,
  length: unknown,
): Promise<Exclude<SoundPiece, null>> {
  if (!isCount(position) || !isCount(length) || length > MAX_SOUND_PIECE) return { reason: "read" };
  try {
    const place = await traceLinks(await realpath(root), file, { also: resolve(root) });
    if (place.outside) return { reason: "read" };
    const handle = await open(place.path, PLAIN_READ_FLAGS);
    try {
      const same = async () => {
        const s = await handle.stat({ bigint: true });
        return s.isFile() && identity(file, s) === token ? Number(s.size) : null;
      };
      const size = await same();
      if (size === null) return { reason: "changed" };
      if (position + length > size) return { reason: "read" };
      const bytes = new Uint8Array(length);
      for (let at = 0; at < length; ) {
        const { bytesRead } = await handle.read(bytes, at, length - at, position + at);
        if (!bytesRead) return { reason: "changed" };
        at += bytesRead;
      }
      return (await same()) === null ? { reason: "changed" } : { size, bytes };
    } finally {
      await handle.close();
    }
  } catch (e) {
    return { reason: isAbsent(e) ? "missing" : "read" };
  }
}
