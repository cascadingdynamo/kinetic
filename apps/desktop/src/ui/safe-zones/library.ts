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
let all: readonly ZoneSet[] = BUILTIN_SETS;
/** What Output was already told, so a reload doesn't say it again ("<file>\0<reason>"). */
const reported = new Set<string>();
const listeners = new Set<() => void>();

/**
 * The id of a user's set: `user.` plus the file's stem, cleaned so it is one tidy token. Letters
 * and digits of any script stay (NFC); dots, dashes and underscores stay; anything else (spaces,
 * symbols, control or text-direction characters) becomes a dash. At most 64 characters after
 * `user.`. A stem with nothing left is "set". An id already in `taken` gets -2, -3 and so on;
 * the id is added to `taken`.
 */
export function userSetId(file: string, taken: Set<string>): string {
  const stem = file.replace(/\.json$/i, "").normalize("NFC");
  const clean =
    stem
      .replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-")
      .replace(/-{2,}/g, "-")
      .replace(/^[-._]+|[-._]+$/g, "")
      .slice(0, LIMITS.id)
      // A cut through a letter outside the BMP would leave half of it (a lone surrogate).
      .replace(/[\uD800-\uDBFF]$/, "") || "set";
  let id = `user.${clean}`;
  for (let n = 2; taken.has(id); n++) {
    const suffix = `-${n}`;
    id = `user.${clean.slice(0, LIMITS.id - suffix.length).replace(/[\uD800-\uDBFF]$/, "")}${suffix}`;
  }
  taken.add(id);
  return id;
}

/** Every set, in the chooser's order: the built-ins, then the user's sets by file name. */
export function zoneSets(): readonly ZoneSet[] {
  return all;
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
  let files: SafeZoneFile[];
  try {
    files = await read();
  } catch (e) {
    const reason = ipcMessage(e);
    report(`\0folder\0${reason}`, `Couldn't read the safe-zones folder: ${reason}`);
    return;
  }
  const taken = new Set<string>(BUILTIN_SETS.map((s) => s.id));
  const next: ZoneSet[] = [];
  for (const f of files) {
    // Every file takes its id, readable or not, so a set's id doesn't move when another file
    // whose name cleans up the same way breaks or is fixed.
    const id = userSetId(f.file, taken);
    let reason: string;
    if ("error" in f) reason = f.error;
    else {
      const r = readZoneSetFile(f.json, id, DEVICES);
      if (r.ok) {
        next.push(r.set);
        continue;
      }
      reason = r.reason;
    }
    report(`${f.file}\0${reason}`, `Couldn't read safe zones from ${f.file}: ${reason}`);
  }
  if (JSON.stringify(next) === JSON.stringify(userSets)) return;
  userSets = next;
  all = [...BUILTIN_SETS, ...userSets];
  for (const l of listeners) l();
}

/** Back to the built-ins only, with nothing reported yet (tests). */
export function resetZoneLibrary(): void {
  userSets = [];
  all = BUILTIN_SETS;
  reported.clear();
}
