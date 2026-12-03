/**
 * The user's safe-zone library, read-only: the `*.json` files directly in
 * `<userData>/library/safe-zones/` (design §8.1). Main reads them for the page, which checks each
 * against the format (`readZoneSetFile`). This module never writes, creates or removes anything,
 * and a test scans it for write calls.
 *
 * What keeps a read inside the folder and cheap:
 * - only names directly in the folder, ending in `.json` (any case), not hidden ones (`.x.json`,
 *   and editor lock links like `.#x.json`);
 * - the file's real path (links resolved) must lie inside the folder's real path: a link to
 *   another file inside is fine, a link out is refused before anything is opened;
 * - the real path is opened without following a link in its last part (so a file swapped for a
 *   link after the check fails to open) and without blocking (a FIFO can't hang the read), then
 *   the open handle must be a regular file;
 * - at most 256 KiB is read from the handle, so a file that grows after it was listed is still
 *   refused; at most 200 files are read, in name order;
 * - parsed JSON nested more than 64 levels is refused, and every entry is checked to pass to the
 *   page, so one odd file is that file's error, never a failure of the whole call.
 *
 * Reasons are one plain sentence each, ready for "Couldn't read safe zones from <file>: <reason>".
 */
import { constants } from "node:fs";
import * as fsp from "node:fs/promises";
import path from "node:path";
import { serialize } from "node:v8";
import type { SafeZoneFile } from "../shared/bridge.js";

export type { SafeZoneFile };

/** The most Kinetic reads from one safe-zone file. */
export const SAFE_ZONES_FILE_MAX = 256 * 1024;
/** The most safe-zone files Kinetic reads from the folder. */
export const SAFE_ZONES_FILES_MAX = 200;

/** The library folder for safe-zone sets. */
export function safeZonesDir(userData: string): string {
  return path.join(userData, "library", "safe-zones");
}

const OUTSIDE_NAME = "Its name points outside the safe zones folder.";
const OUTSIDE_LINK = "It's a link to a file outside the safe zones folder.";
const DANGLING = "It's a link to a file that doesn't exist.";
const LOOP = "It's a link that leads back to itself.";
const FOLDER = "It's a folder, not a file.";
const NOT_FILE = "It isn't a regular file.";
const TOO_BIG = "It's bigger than 256 KB, the most Kinetic reads from one safe-zone file.";
const UTF16 = "It's saved as UTF-16. Save it as UTF-8 and Kinetic will read it.";
const NOT_UTF8 = "It isn't saved as UTF-8. Save it as UTF-8 and Kinetic will read it.";
const EMPTY = "The file is empty.";
const TOO_DEEP = "It's nested too deeply to be a safe-zone file.";
const NO_CLONE = "It holds values a safe-zone file can't contain.";

/** The deepest nesting of { } and [ ] read. The format needs about 5; Electron can't pass on a
    value a few thousand levels deep, and that would fail the whole call, not just this file. */
export const SAFE_ZONES_MAX_DEPTH = 64;

/** On Windows these flags don't exist (Node gives undefined): there they are simply left out. */
const OPEN_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

const code = (e: unknown) => (e as NodeJS.ErrnoException | undefined)?.code;

/** A plain reason for a failed read of one file. */
function readReason(e: unknown): string {
  const c = code(e);
  if (c === "EACCES" || c === "EPERM")
    return "Kinetic isn't allowed to read it (permission denied).";
  if (c === "EISDIR") return FOLDER;
  // ELOOP: the last part became a link after the check (O_NOFOLLOW).
  if (c === "ELOOP") return "It changed while Kinetic was reading it.";
  return `It couldn't be read (${c ? `error ${c}` : "unknown error"}).`;
}

/**
 * True when `target` lies inside `root` (not `root` itself). Both are real paths. `p` is the path
 * flavour, so the Windows rules (any case, another drive, UNC) are testable on Linux.
 */
export function isInside(root: string, target: string, p: typeof path.posix = path): boolean {
  const rel = p.relative(root, target);
  if (rel === "" || p.isAbsolute(rel)) return false;
  return rel !== ".." && !rel.startsWith(`..${p.sep}`) && !rel.startsWith("../");
}

/** A bare file name: no folder part on either platform, no NUL, not `.` or `..`. */
function isBareName(name: string): boolean {
  return (
    name !== "" &&
    name !== "." &&
    name !== ".." &&
    !name.includes("\0") &&
    path.posix.basename(name) === name &&
    path.win32.basename(name) === name
  );
}

/** The reason JSON.parse gave, in plain words. V8's own message names a position at best. */
function jsonReason(text: string, e: unknown): string {
  const message = e instanceof Error ? e.message : "";
  const at = /at position (\d+)/.exec(message);
  const pos = at ? Number(at[1]) : -1;
  if (/end of JSON input/i.test(message) || pos >= text.trimEnd().length)
    return "It isn't valid JSON: the file ends too soon (a {, [ or quote is never closed).";
  if (at) {
    const before = text.slice(0, pos);
    const line = before.split("\n").length;
    const column = before.length - before.lastIndexOf("\n");
    return `It isn't valid JSON: the first mistake is on line ${line}, column ${column}.`;
  }
  return "It isn't valid JSON.";
}

/** Turns a file's bytes into its JSON, or a reason. A leading UTF-8 byte order mark is dropped. */
export function parseSafeZoneBytes(bytes: Uint8Array): { json: unknown } | { error: string } {
  // UTF-16 with a byte order mark, or without one: JSON text starts with an ASCII character,
  // which UTF-16 stores next to a zero byte (and JSON never holds a raw zero byte).
  if (
    (bytes[0] === 0xff && bytes[1] === 0xfe) ||
    (bytes[0] === 0xfe && bytes[1] === 0xff) ||
    (bytes.length >= 2 && (bytes[0] === 0 || bytes[1] === 0))
  )
    return { error: UTF16 };
  // Older Windows Notepad saves UTF-8 with a byte order mark; JSON.parse would choke on it.
  const body =
    bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(body);
  } catch {
    return { error: NOT_UTF8 };
  }
  if (text.trim() === "") return { error: EMPTY };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    return { error: jsonReason(text, e) };
  }
  return deeperThan(json, SAFE_ZONES_MAX_DEPTH) ? { error: TOO_DEEP } : { json };
}

/** True when `value` nests objects or arrays more than `max` levels deep. No recursion, so a
    deep value can't overflow the stack here. */
function deeperThan(value: unknown, max: number): boolean {
  const stack: [unknown, number][] = [[value, 0]];
  for (let top = stack.pop(); top; top = stack.pop()) {
    const [v, depth] = top;
    if (v === null || typeof v !== "object") continue;
    if (depth + 1 > max) return true;
    for (const child of Object.values(v)) stack.push([child, depth + 1]);
  }
  return false;
}

/**
 * The entry as it is when Electron can pass it to the page (the same structured clone, done
 * here first), else that one file's error. One value that can't be passed must not fail the call,
 * which would hide every other set.
 */
export function clonableOrError(entry: SafeZoneFile): SafeZoneFile {
  if (!("json" in entry)) return entry;
  try {
    serialize(entry.json);
    return entry;
  } catch {
    return { file: entry.file, error: NO_CLONE };
  }
}

/** Reads at most `max` bytes from an open file. */
async function readCapped(h: fsp.FileHandle, max: number): Promise<Uint8Array> {
  const buf = new Uint8Array(max);
  let n = 0;
  while (n < max) {
    const { bytesRead } = await h.read(buf, n, max - n, n);
    if (bytesRead === 0) break;
    n += bytesRead;
  }
  return buf.subarray(0, n);
}

/**
 * Reads one file of the folder whose real path is `realRoot`. Null when the file is gone by now
 * (it was removed after the folder was listed: there is nothing to report).
 */
export async function readSafeZoneFile(
  realRoot: string,
  name: string,
): Promise<SafeZoneFile | null> {
  if (!isBareName(name)) return { file: name, error: OUTSIDE_NAME };
  const listed = path.join(realRoot, name);
  let real: string;
  try {
    real = await fsp.realpath(listed);
  } catch (e) {
    // ELOOP here is a loop of links (a.json -> b.json -> a.json), not a change during the read.
    if (code(e) === "ELOOP") return { file: name, error: LOOP };
    if (code(e) !== "ENOENT") return { file: name, error: readReason(e) };
    // A link to nothing is worth naming; a file that is simply gone is not.
    const isLink = await fsp.lstat(listed).then(
      (s) => s.isSymbolicLink(),
      () => false,
    );
    return isLink ? { file: name, error: DANGLING } : null;
  }
  if (!isInside(realRoot, real)) return { file: name, error: OUTSIDE_LINK };

  let h: fsp.FileHandle;
  try {
    h = await fsp.open(real, OPEN_FLAGS);
  } catch (e) {
    if (code(e) === "ENOENT") return null;
    return { file: name, error: readReason(e) };
  }
  try {
    const st = await h.stat();
    if (st.isDirectory()) return { file: name, error: FOLDER };
    if (!st.isFile()) return { file: name, error: NOT_FILE };
    // One byte more than the cap tells a file at the cap from one past it, whatever its size
    // was a moment ago.
    const bytes = await readCapped(h, SAFE_ZONES_FILE_MAX + 1);
    if (bytes.length > SAFE_ZONES_FILE_MAX) return { file: name, error: TOO_BIG };
    const r = parseSafeZoneBytes(bytes);
    return "json" in r ? { file: name, json: r.json } : { file: name, error: r.error };
  } catch (e) {
    return { file: name, error: readReason(e) };
  } finally {
    await h.close().catch(() => {});
  }
}

const isSetName = (n: string) => !n.startsWith(".") && /\.json$/i.test(n);
const codeUnits = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** Name order ignoring case (as file managers show it), then code-unit order to break a tie:
    the same on every machine, whatever its locale. */
const byName = (a: string, b: string) =>
  codeUnits(a.toLowerCase(), b.toLowerCase()) || codeUnits(a, b);

/**
 * Lists and reads the safe-zone files in `dir`, in name order (ignoring case). A missing folder gives an empty
 * list (it is not created). Rejects with a plain message when the folder can't be listed.
 * `hooks.afterList` runs between listing and reading (tests change files there).
 */
export async function listSafeZoneSets(
  dir: string,
  hooks: { afterList?: () => Promise<void> } = {},
): Promise<SafeZoneFile[]> {
  let realRoot: string;
  let names: string[];
  try {
    realRoot = await fsp.realpath(dir);
    names = await fsp.readdir(realRoot);
  } catch (e) {
    const c = code(e);
    if (c === "ENOENT") return [];
    // Shown as "Couldn't read the safe zones folder: <message>", like a file's reason.
    if (c === "ENOTDIR") throw new Error("It's a file, not a folder.");
    if (c === "EACCES" || c === "EPERM")
      throw new Error("Kinetic isn't allowed to open it (permission denied).");
    throw new Error(`It couldn't be opened (${c ? `error ${c}` : "unknown error"}).`);
  }
  const sets = names.filter(isSetName).sort(byName);
  await hooks.afterList?.();
  const out: SafeZoneFile[] = [];
  for (const name of sets.slice(0, SAFE_ZONES_FILES_MAX)) {
    const r = await readSafeZoneFile(realRoot, name);
    if (r) out.push(clonableOrError(r));
  }
  const extra = sets.length - SAFE_ZONES_FILES_MAX;
  const first = sets[SAFE_ZONES_FILES_MAX];
  if (extra > 0 && first !== undefined) {
    const more = extra - 1;
    out.push({
      file: first,
      error: `The folder holds ${sets.length} safe-zone files and Kinetic reads at most ${SAFE_ZONES_FILES_MAX} (in name order), so this file${more ? ` and ${more} more were` : " was"} skipped.`,
    });
  }
  return out;
}
