/**
 * The zone registry (design §8.1): the built-in sets plus the user's own sets from the library
 * folder (`<userData>/library/safe-zones/`, read by main through `window.kinetic.library`).
 * Each user file is checked with `readZoneSetFile` and gets the id `user.<file stem>`. A bad
 * file is skipped and named once in Output: "Couldn't read safe zones from <file>: <reason>".
 *
 * Phones are looked up per set (`phonesOf`, i.e. `screensOf(set, DEVICES)`), never through one
 * table of every id: a set's own device may reuse a built-in phone's id, and it wins only inside
 * that set.
 */
import type { SafeZoneFile } from "../../shared/bridge.js";
import { ipcMessage } from "../../shared/project-error.js";
import { BUILTIN_SETS, DEVICES } from "../../shared/safe-zones/builtins.js";
import { readZoneSetFile, screensOf } from "../../shared/safe-zones/core.js";
import { type Device, LIMITS, oneLine, type ZoneSet } from "../../shared/safe-zones/schema.js";
import { appendOutput } from "../output/log.js";

const SOURCE = "Safe zones";

let userSets: readonly ZoneSet[] = [];
/** Each user set's file name, by set id. */
let files = new Map<string, string>();
let all: readonly ZoneSet[] = BUILTIN_SETS;
/** What Output was already told, so a reload doesn't say it again ("<file>\0<reason>"). */
const reported = new Set<string>();
const listeners = new Set<() => void>();
/** Each load takes a number, in the order the loads start. */
let latest = 0;
/** The newest read whose result is in place: an older read that ends after it is dropped. */
let applied = 0;
/** Whether a read has finished (its result in place, or failed), and the promise for it. */
let loaded = false;
let markLoaded: () => void = () => {};
let firstLoad = new Promise<void>((r) => {
  markLoaded = r;
});
const finishLoad = () => {
  loaded = true;
  markLoaded();
};

/** Has a read of the library finished (succeeded or failed) since the app started? */
export function zoneLibraryLoaded(): boolean {
  return loaded;
}

/** Resolves once the first read of the library has finished (at once if one has). */
export function whenZoneLibraryLoaded(): Promise<void> {
  return firstLoad;
}

const cutBmp = (s: string, n: number) => s.slice(0, n).replace(/[\uD800-\uDBFF]$/, "");

/** `user.` plus the stem cleaned into one tidy token (see `userSetIds`), and whether the stem
    was already that token. */
function cleanId(file: string): { clean: string; already: boolean } {
  const stem = file.replace(/\.json$/i, "");
  const clean =
    cutBmp(
      stem
        .normalize("NFC")
        .replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-")
        .replace(/-{2,}/g, "-")
        .replace(/^[-._]+|[-._]+$/g, ""),
      LIMITS.id,
    ) || "set";
  return { clean, already: clean === stem };
}

/** Six hex digits from the file name itself (FNV-1a), so a suffix never depends on other files. */
function nameHash(file: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < file.length; i++) {
    h ^= file.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0").slice(0, 6);
}

/**
 * The ids of the user's sets, one per file name, in the same order. No id depends on the order
 * of the files, and a clean name's id doesn't depend on the other files at all:
 * - The id is `user.` plus the file's stem, cleaned into one token: letters, marks and digits of
 *   any script stay (NFC), as do dots, dashes and underscores; anything else (spaces, symbols,
 *   control or text-direction characters) becomes a dash. At most 64 characters after `user.`
 *   (never cutting a letter in half). A stem with nothing left is "set".
 * - A stem that is already such a token claims its own id (`a-b.json` is always `user.a-b`).
 *   Of `a.json` and `a.JSON`, the lower-case `.json` one claims it.
 * - A name that needed cleaning (or lost that claim) gets the plain cleaned id when nothing else
 *   wants it, else `user.<cleaned>-<6 hex digits of a hash of its own file name>`.
 */
export function userSetIds(files: readonly string[]): string[] {
  const parts = files.map((f) => ({ file: f, ...cleanId(f) }));
  const claims = new Map<string, number>();
  for (const p of parts) if (p.already) claims.set(p.clean, (claims.get(p.clean) ?? 0) + 1);
  const owns = (p: (typeof parts)[number]) =>
    p.already && (claims.get(p.clean) === 1 || p.file.endsWith(".json"));
  const owned = new Set(parts.filter(owns).map((p) => p.clean));
  const wanted = new Map<string, number>();
  for (const p of parts) if (!owns(p)) wanted.set(p.clean, (wanted.get(p.clean) ?? 0) + 1);
  const taken = new Set<string>([...owned].map((c) => `user.${c}`));
  return parts.map((p) => {
    if (owns(p)) return `user.${p.clean}`;
    let id = `user.${p.clean}`;
    if (owned.has(p.clean) || (wanted.get(p.clean) ?? 0) > 1) {
      const suffix = `-${nameHash(p.file)}`;
      id = `user.${cutBmp(p.clean, LIMITS.id - suffix.length)}${suffix}`;
    }
    // Only a hash clash or a file literally named like another's suffixed id gets here.
    const base = id;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
    taken.add(id);
    return id;
  });
}

/** Every set, in the chooser's order: the built-ins, then the user's sets by file name. */
export function zoneSets(): readonly ZoneSet[] {
  return all;
}

/** The file a user set was read from ("tv-16x9.json"); undefined for a built-in. */
export function zoneSetFile(id: string): string | undefined {
  return files.get(id);
}

export function zoneSet(id: string): ZoneSet | undefined {
  return all.find((s) => s.id === id);
}

/** The set's phones, in its order: its own devices first, then the built-in ones. */
export function phonesOf(set: Pick<ZoneSet, "screens" | "devices">): Device[] {
  return screensOf(set, DEVICES);
}

/** Calls `l` whenever the sets change; returns the unsubscribe function. */
export function subscribeZoneSets(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

function report(key: string, text: string): void {
  if (reported.has(key)) return;
  reported.add(key);
  appendOutput({ level: "error", source: SOURCE, text: oneLine(text) });
}

/**
 * Reads the user's library again (at start, and whenever the sets should be fresh). The
 * built-ins are always there; the user's sets are replaced by what the folder holds now.
 */
export async function loadZoneLibrary(
  read: () => Promise<SafeZoneFile[]> = () => window.kinetic.library.safeZones(),
): Promise<void> {
  const mine = ++latest;
  let list: SafeZoneFile[];
  try {
    list = await read();
  } catch (e) {
    // A newer read's result is already in place: this one has nothing to add.
    if (mine < applied) return;
    finishLoad();
    const reason = ipcMessage(e);
    report(`\0folder\0${reason}`, `Couldn't read the safe zones folder: ${reason}`);
    return;
  }
  // A newer read's result is already in place: it stands, this one is dropped whole. A newer read
  // that is only started does not drop this one (the launch read must not be thrown away by the
  // chooser's read on open, which may be slow).
  if (mine < applied) return;
  applied = mine;
  finishLoad();
  // Every file takes its id, readable or not, so a set's id doesn't move when another file
  // breaks or is fixed.
  const ids = userSetIds(list.map((f) => f.file));
  const next: ZoneSet[] = [];
  const nextFiles = new Map<string, string>();
  for (const [i, f] of list.entries()) {
    let reason: string;
    if ("error" in f) reason = f.error;
    else {
      const r = readZoneSetFile(f.json, ids[i] as string, DEVICES);
      if (r.ok) {
        next.push(r.set);
        nextFiles.set(r.set.id, f.file);
        continue;
      }
      reason = r.reason;
    }
    report(`${f.file}\0${reason}`, `Couldn't read safe zones from ${f.file}: ${reason}`);
  }
  const sameFiles = JSON.stringify([...nextFiles]) === JSON.stringify([...files]);
  if (sameFiles && JSON.stringify(next) === JSON.stringify(userSets)) return;
  userSets = next;
  files = nextFiles;
  all = [...BUILTIN_SETS, ...userSets];
  for (const l of listeners) l();
}

/** Back to the built-ins only, with nothing reported yet (tests). */
export function resetZoneLibrary(): void {
  userSets = [];
  files = new Map();
  all = BUILTIN_SETS;
  reported.clear();
  applied = latest;
  loaded = false;
  firstLoad = new Promise<void>((r) => {
    markLoaded = r;
  });
}
