/** A project's sound files: which it may read, and pieces of them for the pages that play and export. */
import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { type FileHandle, open, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { MAX_SOUND_PIECE, type SoundPiece } from "../shared/sound-piece.js";
import { PLAIN_READ_FLAGS } from "./bounded-file.js";
import { Header, isDamaged } from "./header-reader.js";
import type { LoadedProject } from "./project-folder.js";
import { soundLength } from "./sound-length.js";
import { isAbsent, LinkReadError, readDenied, traceLinks } from "./way-out.js";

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

/** How a file is read: at most `most` bytes in one go, and `gave` is told after each step on the disk. */
interface Reading {
  most: number;
  gave: () => void;
}

/** Fills `into` from `position`; fewer bytes only at the end of the file. */
async function fill(
  handle: FileHandle,
  into: Uint8Array,
  position: number,
  { most, gave }: Reading,
): Promise<number> {
  let n = 0;
  while (n < into.length) {
    const length = Math.min(into.length - n, most);
    const { bytesRead } = await handle.read(into, n, length, position + n);
    gave();
    if (!bytesRead) break;
    n += bytesRead;
  }
  return n;
}

/** What import would say of the file: its length and kind, or null when it isn't a sound Kinetic
    can read. */
async function checkSound(handle: FileHandle, size: number, signal: AbortSignal, how: Reading) {
  const file = { read: (into: Uint8Array, position: number) => fill(handle, into, position, how) };
  try {
    const found = await soundLength(new Header(file, size, signal));
    return found !== null && typeof found === "object" ? found : null;
  } catch (e) {
    if (isDamaged(e)) return null;
    throw e;
  }
}

/** What was found of each version of a file (`identity`), checked once. */
export type SoundChecks = Map<string, ReturnType<typeof checkSound>>;

const isCount = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;

/**
 * Part of `file`, a sound of the project in `root`, while it is still the version `token` names
 * (`identity`). The path was checked when the project was read. Links can change since, so where it
 * leads is asked again before the file is opened, and the file it leads to is opened by that name.
 *
 * No piece goes out before `checks` has what import says of the file: whoever reads it must take it
 * for the same kind of sound and the same track, and know how long it should play. Import asked
 * too, but the file can have changed on disk since, or never have been imported.
 */
export async function readSoundPiece(
  root: string,
  file: string,
  token: string,
  checks: SoundChecks,
  signal: AbortSignal,
  position: unknown,
  length: unknown,
  how: Reading,
): Promise<Exclude<SoundPiece, null>> {
  if (!isCount(position) || !isCount(length) || length > MAX_SOUND_PIECE) return { reason: "read" };
  try {
    const real = await realpath(root);
    how.gave();
    const place = await traceLinks(real, file, { also: resolve(root) });
    how.gave();
    if (place.outside) return { reason: "read" };
    const handle = await open(place.path, PLAIN_READ_FLAGS);
    how.gave();
    try {
      const same = async () => {
        const s = await handle.stat({ bigint: true });
        how.gave();
        return s.isFile() && identity(file, s) === token ? Number(s.size) : null;
      };
      const size = await same();
      if (size === null) return { reason: "changed" };
      let check = checks.get(token);
      if (!check) {
        check = checkSound(handle, size, signal, how);
        checks.set(token, check);
        check.catch(() => checks.delete(token));
      }
      const sound = await check;
      if (!sound) return { reason: (await same()) === null ? "changed" : "read" };
      const gaps = sound.gaps ?? [];
      const played = gaps.reduce((left, [from, to]) => left - (to - from), size);
      if (position + length > played) return { reason: "read" };
      const bytes = new Uint8Array(length);
      for (let at = 0; at < length; ) {
        // where that is in the file, and how much comes before the next gap
        let start = position + at;
        let most = length - at;
        for (const [from, to] of gaps) {
          if (start < from) {
            most = Math.min(most, from - start);
            break;
          }
          start += to - from;
        }
        if ((await fill(handle, bytes.subarray(at, at + most), start, how)) < most)
          return { reason: "changed" };
        at += most;
      }
      return (await same()) === null
        ? { reason: "changed" }
        : {
            size: played,
            seconds: sound.claims ?? sound.seconds,
            format: sound.format,
            track: sound.track ?? 0,
            ...(sound.edited ? { edited: true } : {}),
            ...(sound.noted ? { noted: sound.noted } : {}),
            bytes,
          };
    } finally {
      await handle.close();
    }
  } catch (e) {
    const error = e instanceof LinkReadError ? e.cause : e;
    if (readDenied((error as NodeJS.ErrnoException | null)?.code)) return { reason: "denied" };
    return { reason: isAbsent(error) ? "missing" : "unavailable" };
  }
}
