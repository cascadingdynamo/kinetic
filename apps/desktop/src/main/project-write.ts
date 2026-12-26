/**
 * Writes an operation to the open project's project.json (plan Task 10; hard rules 2 and 3).
 *
 * The file is read fresh at every call, never taken from what the app loaded. A file with errors
 * (invalid JSON, bytes that aren't UTF-8, a schemaVersion the reader refuses: `versionProblem`) is
 * refused and never written; one that only fails the schema may be changed if the change adds no
 * error (`addedError`, #259).
 * `applyOperationToText` changes only what the operation changed; every other byte stays.
 *
 * The write is atomic: a temp file beside the real one, flushed, then a rename over it (retried
 * while Windows reports the file busy, the file read again before each retry: an editor that held
 * it while saving wins as below). Just before the rename the file is read again: if another
 * program saved it meanwhile, the operation runs again on the new text, so an outside edit is not
 * written over; after `ATTEMPTS` tries the change is refused. (An edit another program saved in
 * the instant between that read and the rename can still be lost: no portable file lock closes
 * that gap. Between two Kinetics it is closed: each write holds `.kinetic/write.lock` from its
 * read through its rename, `write-lock.ts`, and one held too long refuses as `locked`.) A symlinked project.json is written
 * through to its target (the link stays), the file keeps its mode, and a read-only file is refused.
 * The watcher's reload follows as for any edit.
 *
 * **Outside edits** (plan Task 19, spec §4.3). A write may be given the open session's
 * `WriteWatch`: it is shown project.json as each try read it, before anything is written (so an
 * edit another program saved since the last look is told first, as one outside change), and it is
 * told the bytes it wrote, which numbers the write. Reads of the session's reloads take the same
 * per-file lock (`whileNoWrite`), so the session sees the file's versions in the order they were
 * read, and a read never falls inside one of the app's writes: the app's own write is told apart
 * from another program's by its bytes, never by timing. `outsideChangeOf` turns two versions into
 * the change: its undo (`replaceDocument` with the document before; an agent's save from
 * `kinetic apply`, value by value), the values it touched.
 *
 * A file in an older format (1 or 2) is upgraded on its first change, never on open (spec §4.4): its original bytes
 * are copied to `project.json.backup` (or `.backup.1`, `.backup.2`, …: an existing backup is never
 * written over, and one that already holds these bytes is used instead), flushed, and then the
 * upgraded text with the change is written in one atomic write. The backup sits beside the name in
 * the project folder, also when that name is a symlink. The upgrade keeps the keyframe ids the page was sent (`project-upgrade.ts`), and it is
 * not part of the change: its undo gives back the upgraded file without the change. If the
 * upgrade can't be written (`upgrade-mismatch`) or the backup fails, nothing is written. A file
 * from a newer Kinetic is read-only: every change is refused. (`backupBeforeUpgrade` checks an
 * existing backup with `lstat`, then reads it: a regular file swapped for a FIFO or a link in the
 * milliseconds between the two can still be read, as with the rename gap above: no portable
 * call opens a file only if it is still the one checked.)
 */

import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { BUILTIN_MODIFIERS, pathText, quoted, type Sentence, say } from "@kinetic/engine";
import {
  type ApplyBatchOptions,
  applyBatchToText,
  CURRENT_SCHEMA_VERSION,
  createOperationContext,
  lockedTrackOfRefusal,
  migrateText,
  type OperationCall,
  type OperationContext,
  type Problem,
  type ProjectDoc,
  parseProjectText,
  prefCallOf,
  problemKey,
  type Refusal,
  registryOf,
  sameDocument,
  type Touched,
  touchedValues,
  touchesOverlap,
  undoFootprint,
  validateProject,
  valueUndoCall,
  versionProblem,
} from "@kinetic/project";
import type { RelinkFiles } from "../shared/imports.js";
import type { ProjectWriteProblem } from "../shared/project-write.js";
import { assetFiles } from "../shared/relink.js";
import { stillChosen } from "./asset-choice.js";
import { type ReplaceStep, replaceIfUnchanged } from "./atomic-file.js";
import { type FileIo, ioOf, numberedName, reasonOf, writeNewFile } from "./keyed-file.js";
import { LOCAL_DIR } from "./project-local.js";
import {
  isOlderVersion,
  keyframeIdsFor,
  readOnlyOf,
  upgradeForReading,
} from "./project-upgrade.js";
import { hashOf } from "./revisions.js";
import { WriteLocked, WriteLockFailed, type WriteLockSeam, withWriteLock } from "./write-lock.js";

/** How many times a change is tried when project.json keeps changing on disk under it. */
export const ATTEMPTS = 3;

/**
 * The file's bytes before and after a write, as hashes (I2). Given back with the inverse, an undo
 * that finds the file still as the write left it (`after`) writes the bytes from before verbatim
 * (key order, `1e5`, escapes, an empty `"prefs": {}` as they were); otherwise it runs the inverse
 * operation, which keeps an edit made on disk since.
 */
export interface ExactBytes {
  before: string;
  after: string;
}

/**
 * A refusal: `reason` is plain English for the log and Output, never shown as the toast. `code`:
 * the system's error code when the disk refused (plan Task 20): the problem is then one the page
 * keeps the change for (`keepsChange`), and Output names the code.
 */
export type ProjectWriteRefusal = {
  problem: ProjectWriteProblem;
  reason: Sentence;
  code?: string;
  /** In a batch of more than one call: which call was refused (from 0) and its own reason. */
  at?: { index: number; reason: Sentence };
  /** When the change itself was refused (not the file or the disk): the refused call's own
      refusal (code, message, field, what would be accepted), for agents. */
  refusal?: Refusal;
};

export type ProjectWriteResult =
  /** `exact` is absent when the change changed nothing, so nothing was written. */
  { inverse: OperationCall; exact?: ExactBytes } | ProjectWriteRefusal;

/**
 * A batch written (plan Task 18): its undo calls in reverse order, the values it touched, and the
 * bytes' hashes. A batch that changed nothing (`touched` empty) wrote nothing and has no `exact`:
 * the history records no entry for it.
 */
export type ProjectBatchResult =
  | {
      inverse: OperationCall[];
      touched: Touched[];
      exact?: ExactBytes;
      write?: number;
      /** The documents before and after: for a `ChangeResult` (`kinetic apply`). */
      docs?: ChangeDocs;
    }
  | ProjectWriteRefusal;

/**
 * What a write tells the open session (`ProjectSession.writeWatch`), under the write lock: `read`,
 * project.json's bytes as a try read them, before anything is written; `wrote`, the bytes the
 * write put there, which gives the write its number (`ProjectBatchResult.write`).
 */
export interface WriteWatch {
  /** Gives the values another program's save found here touched (it was told as one outside
      change), or null. */
  read(bytes: Buffer): Promise<readonly Touched[] | null>;
  wrote(bytes: Buffer): number;
}

/**
 * Another program's save of project.json (spec §4.3): the bytes before and after, its undo (the
 * document before, put back whole), the values it touched and its number among the app's writes.
 */
export interface OutsideChange {
  write: number;
  before: Buffer;
  after: Buffer;
  inverse: OperationCall[];
  touched: Touched[];
  /** The agent that noted it wrote these bytes (`kinetic apply`, agent-write.ts), and its label. */
  by?: `agent:${string}`;
  label?: string;
  /** The agent's request it belongs to (`kinetic apply --request`), from the same note. */
  request?: string;
}

/** The document in `bytes` as the page has it (an older file upgraded in memory), or null when
    it must not become history: not UTF-8, not a project, with errors, or from a newer Kinetic. */
export function documentOf(bytes: Buffer): Record<string, unknown> | null {
  let text: string;
  try {
    text = UTF8.decode(bytes);
  } catch {
    return null;
  }
  if (readOnlyRefusal(text) ?? checkProject(text, [])) return null;
  const parsed = parseProjectText(text, "project.json");
  if ("problem" in parsed || errorsOf(parsed.json).length > 0) return null;
  const doc = upgradeForReading(parsed.json).json;
  return isObject(doc) ? doc : null;
}

/** Whether project.json's `bytes` may become history (`documentOf`). */
export const isGoodProject = (bytes: Buffer): boolean => documentOf(bytes) !== null;

/**
 * The change from `before` (bytes the history accounts for) to `after` (a version another program
 * saved), without its number; null when `after` must not become history or changes no value (only
 * its spacing, say). Its undo puts the whole document back; an agent's save (`byAgent`: its note
 * proved it went from exactly `before` to exactly `after`) is undone value by value instead
 * (`valueUndoCall`), as the agent's change made in the app would be, so the other track's later
 * changes to other values stay and a later whole-clip move is followed (#282).
 */
export function outsideChangeOf(
  before: Buffer,
  after: Buffer,
  byAgent = false,
): Omit<OutsideChange, "write"> | null {
  const was = documentOf(before);
  const now = documentOf(after);
  if (!was || !now) return null;
  const touched = touchedValues(was, now);
  if (touched.length === 0) return null;
  return {
    before,
    after,
    inverse: [
      byAgent ? valueUndoCall(was, now) : { type: "replaceDocument", payload: { doc: was } },
    ],
    touched,
  };
}

/** Keeps an outside change's two versions for its exact undo; gives their hashes. */
export function outsideExact(c: OutsideChange): ExactBytes {
  return { before: rememberBytes(c.before), after: rememberBytes(c.after) };
}

const refuse = (problem: ProjectWriteProblem, reason: Sentence): ProjectWriteRefusal => ({
  problem,
  reason,
});

/** The name of track `id` in project.json's `text` as the Timeline shows it (its id when it has
    none). */
function trackNameIn(text: string, id: string): string {
  const parsed = parseProjectText(text, "project.json");
  const tracks = "json" in parsed && isObject(parsed.json) ? parsed.json.tracks : undefined;
  const t = Array.isArray(tracks)
    ? tracks.find((x): x is Record<string, unknown> => isObject(x) && x.id === id)
    : undefined;
  return typeof t?.name === "string" && t.name !== "" ? t.name : id;
}

/** What the rename step's refusal starts with (a busy file on Windows reports EPERM there). */
const RENAMING = say`Couldn't replace project.json`;

/** A request must keep both its checked read and the start of each attempted write. */
export function requestWriteFailed(error: unknown): ProjectWriteRefusal {
  return diskRefusal(error, say`Couldn't save the request history in .kinetic`);
}

/** The refusal for a failed step of the atomic replace (`replaceIfUnchanged`). */
function replaceFailed(step: ReplaceStep, e: unknown): ProjectWriteRefusal {
  if (step === "checkFolder") return diskRefusal(e, say`Couldn't write in the project folder`);
  if (step === "read") return diskRefusal(e, say`Couldn't read project.json`, true);
  if (step === "rename") return diskRefusal(e, RENAMING);
  return diskRefusal(e, say`Couldn't write project.json`);
}

/** The problem for a disk error's code (plan Task 20): each a plain toast, the change kept. */
function diskProblemKey(code: string, reading: boolean): ProjectWriteProblem["key"] {
  if (code === "ENOSPC" || code === "EDQUOT") return "project.write.diskFull";
  if (code === "EROFS") return "project.write.readOnlyDisk";
  if (code === "EBUSY") return "project.write.busy";
  if (code === "ENOENT" || code === "ENOTDIR") return "project.write.gone";
  // a file that can't be read isn't read-only; one that can't be written is
  if (!reading && (code === "EACCES" || code === "EPERM")) return "project.write.readOnly";
  return "project.write.ioFailed";
}

/**
 * The refusal for a failed file step `e`: with a system code, the disk error's own problem and
 * the code (the page keeps the change); without one, `failed` (not a disk error: nothing kept).
 * `doing` starts the reason ("Couldn't write project.json").
 */
function diskRefusal(e: unknown, doing: Sentence, reading = false): ProjectWriteRefusal {
  const raw = (e as NodeJS.ErrnoException | undefined)?.code;
  const reason = say`${doing}: ${reasonOf(e)}`;
  // no system code: not a disk error, nothing kept (a read that failed so: project.json can't be
  // read, as the toast says)
  if (typeof raw !== "string" || raw === "")
    return refuse({ key: reading ? "project.write.unreadable" : "project.write.failed" }, reason);
  // a file another program held through every retry on Windows reports EPERM or EACCES
  const code =
    !reading &&
    process.platform === "win32" &&
    (raw === "EPERM" || raw === "EACCES") &&
    doing === RENAMING
      ? "EBUSY"
      : raw;
  return {
    problem: { key: diskProblemKey(code, reading) } as ProjectWriteProblem,
    reason,
    code: raw,
  };
}
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * project.json's validation errors as main counts them, with the components the operation knows
 * (`registryOf`: a project component named like a built-in wins; without a table, the built-ins).
 * Main doesn't build the project's own components, so a clip naming one it doesn't know
 * ("unknown-component") is left to the render worker, which knows them.
 */
function errorsOf(
  json: unknown,
  ctx: Pick<OperationContext, "components"> = { components: null },
): Problem[] {
  return validateProject(json, registryOf(ctx), BUILTIN_MODIFIERS).problems.filter(
    (p) => p.severity === "error" && p.code !== "unknown-component",
  );
}

/**
 * The first validation error `after` has that `before` didn't, by its kind (code) and its place
 * (`problemKey`), or undefined: a write may keep the errors a file already has, never add one
 * (owner, 2026-12-06, #259). So removing or fixing a hand-written broken item is written. An undo
 * after the file moved on may also add back the errors of the document it undoes to (`alsoHad`,
 * main's kept bytes of the entry's document from before; review r3 R-I2).
 */
function addedError(
  before: unknown,
  after: unknown,
  ctx: OperationContext,
  alsoHad?: unknown,
): Problem | undefined {
  const had = new Set(
    [before, ...(alsoHad === undefined ? [] : [alsoHad])].flatMap((d) =>
      errorsOf(d, ctx).map((p) => problemKey(d, p)),
    ),
  );
  return errorsOf(after, ctx).find((p) => !had.has(problemKey(after, p)));
}

/**
 * Why `text` must not be changed at all, or null: it is not a project.json Kinetic can read (it
 * doesn't parse, or the reader refuses its version: `versionProblem`, the reader's own rule; a
 * newer one is `readOnlyRefusal`'s, asked first). A file with validation errors may be changed:
 * the change is refused only when it adds one (`addedError`).
 */
function checkProject(text: string, calls: readonly OperationCall[]): ProjectWriteRefusal | null {
  const parsed = parseProjectText(text, "project.json");
  if ("problem" in parsed)
    return refuse({ key: "project.write.hasErrors" }, say`project.json: ${parsed.problem.message}`);
  const unread = versionProblem(parsed.json);
  if (unread)
    return refuse({ key: "project.write.hasErrors" }, say`project.json: ${unread.message}`);
  const prefs = isObject(parsed.json) ? parsed.json.prefs : undefined;
  if (calls.some((c) => prefCallOf(c) !== null) && prefs !== undefined && !isObject(prefs))
    return refuse(
      { key: "project.write.prefsNotObject" },
      say`"prefs" in project.json is not an object`,
    );
  return null;
}

/**
 * Copies `file`'s bytes (`bytes`, the ones read and upgraded, or as it is now) to `<file>.backup`,
 * or the first of `.backup.1`, `.backup.2`, … that doesn't exist (never over one), flushed to the
 * disk. A backup already there (a regular file, not a link) with exactly these bytes is used instead (a change refused after
 * its backup, then tried again, makes no second copy). Returns the backup's path. Rejects when
 * the copy can't be made. `file` is the path in the project folder: for a symlinked project.json
 * the backup is a plain copy beside the link, never beside its target.
 */
export async function backupBeforeUpgrade(
  file: string,
  io: FileIo,
  bytes?: Uint8Array,
): Promise<string> {
  const data = Buffer.from(bytes ?? (await io.readFile(file)));
  const nameOf = numberedName(file, ".backup", 1);
  for (let n = 1; n < 1000; n++) {
    // only a regular file of the same size is read: a link (to project.json, say), a FIFO or a
    // folder under a backup's name is taken, never reused and never read
    let info: Awaited<ReturnType<FileIo["lstat"]>>;
    try {
      info = await io.lstat(nameOf(n));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") break; // the first free name
      continue;
    }
    if (!info.isFile() || info.isSymbolicLink() || info.size !== data.length) continue;
    try {
      if ((await io.readFile(nameOf(n))).equals(data)) return nameOf(n);
    } catch {
      // one that can't be read is never the same copy
    }
  }
  return writeNewFile(nameOf, data, io);
}

/** The refusal for a project from a newer Kinetic (read-only), or null. */
function readOnlyRefusal(text: string): ProjectWriteRefusal | null {
  const parsed = parseProjectText(text, "project.json");
  if ("problem" in parsed || !readOnlyOf(parsed.json)) return null;
  return refuse(
    { key: "project.readOnly.newer" },
    say`project.json is from a newer version of Kinetic, so this version doesn't change it`,
  );
}

/**
 * The text an operation runs on (`text` has passed `checkProject`): `text` itself, or for a
 * file in an older format its upgrade, with the ids the page was sent, and a note to back up first. A
 * refusal when the upgrade can't be written.
 */
function baseText(text: string): { text: string; upgrade: boolean } | ProjectWriteRefusal {
  const parsed = parseProjectText(text, "project.json");
  if ("problem" in parsed || !isOlderVersion(parsed.json)) return { text, upgrade: false };
  const m = migrateText(text, keyframeIdsFor(parsed.json));
  if ("problem" in m) return refuse({ key: "project.write.upgradeFailed" }, m.problem.message);
  return { text: m.text, upgrade: true };
}

/** The pref id the batch's first pref call names, for the "can't be undone" message. */
function prefIdOf(calls: readonly OperationCall[]): string {
  for (const c of calls) {
    const p = prefCallOf(c);
    if (p !== null) return p.id;
  }
  return "";
}

/** A direct inverse of the whole batch can put back a pref as part of a larger value or
    just one of its fields. Check the original, complete pref at its first effective write. */
function netPrefInverses(
  calls: readonly OperationCall[],
  after: ProjectDoc,
  origins: ReadonlyMap<OperationCall, number>,
): OperationCall[] {
  const prefs = isObject(after.prefs) ? after.prefs : {};
  const seen = new Set<string>();
  const checks: OperationCall[] = [];
  for (const [inv, index] of origins) {
    const pref = prefCallOf(inv);
    const call = calls[index];
    if (!pref || !call || seen.has(pref.id)) continue;
    if (sameDocument(pref.value, prefCallOf(call)?.value)) continue;
    seen.add(pref.id);
    if (!sameDocument(pref.value, prefs[pref.id])) checks.push(inv);
  }
  return checks;
}

/** Bytes of project.json main wrote or replaced lately, by hash: what an exact undo writes back.
    Bounded by count and by total size (oldest dropped first), and forgotten when the project
    closes; an undo whose bytes are gone runs the operation instead. */
const KEEP_COUNT = 200;
export const KEEP_TOTAL_BYTES = 32 * 1024 * 1024;
const byHash = new Map<string, Buffer>();
let keptBytes = 0;

/**
 * Validate the whole-document operation before a snapshot changes any component.
 * A failed reopen may have no document to run it on. In that case validate the
 * destination against itself. The required backup retains the damaged bytes.
 * No recovery may overwrite a project from a newer version.
 */
export function planSnapshotDocument(before: Buffer, after: Buffer, recovery: boolean) {
  const doc = documentOf(after);
  if (!doc)
    return refuse({ key: "project.write.hasErrors" }, say`The snapshot has no valid project.json`);
  const valid = documentOf(before);
  if (!valid) {
    const newer = readOnlyRefusal(before.toString("utf8"));
    if (newer) return newer;
    if (!recovery)
      return refuse(
        { key: "project.write.hasErrors" },
        say`The open project cannot be restored by Undo`,
      );
  }
  const result = changeOf(
    UTF8.decode(valid ? before : after),
    [{ type: "replaceDocument", payload: { doc } }],
    createOperationContext(),
    undefined,
  );
  if ("problem" in result) return result;
  // A restore also puts back formatting and BOM changes that have no value diff.
  const touched: Touched[] =
    result.r.touched.length || before.equals(after) ? result.r.touched : [{ path: [] }];
  return { doc, touched, upgrade: !!valid && result.base.upgrade };
}

/** The document kept bytes hold, upgraded as the file is, or undefined (none kept, or not a
    project). Unlike `documentOf`, a document with errors counts: it may be what an undo gives
    back (#259). */
function keptDocument(bytes: Buffer | undefined): ProjectDoc | undefined {
  if (bytes === undefined) return undefined;
  try {
    const parsed = parseProjectText(UTF8.decode(bytes), "project.json");
    if ("problem" in parsed) return undefined;
    const doc = upgradeForReading(parsed.json).json;
    return isObject(doc) ? doc : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps `bytes` for an exact undo; gives their hash. */
export function rememberBytes(bytes: Buffer): string {
  const h = hashOf(bytes);
  const had = byHash.get(h);
  if (had) keptBytes -= had.length;
  byHash.delete(h);
  byHash.set(h, bytes);
  keptBytes += bytes.length;
  while (byHash.size > KEEP_COUNT || (keptBytes > KEEP_TOTAL_BYTES && byHash.size > 1)) {
    const oldest = byHash.keys().next().value;
    if (oldest === undefined) break;
    keptBytes -= byHash.get(oldest)?.length ?? 0;
    byHash.delete(oldest);
  }
  return h;
}

/** Forgets every kept version (the project closed, or another opened). */
export function forgetProjectBytes(): void {
  byHash.clear();
  keptBytes = 0;
}

/** How many versions are kept, and their size in all (for tests). */
export function projectBytesKept(): { count: number; bytes: number } {
  return { count: byHash.size, bytes: keptBytes };
}

/** Writes in flight, by real file path: calls on one file in this process run one at a time. */
const inFlight = new Map<string, Promise<unknown>>();
/** Each folder's latest real-path lookup of `whileNoWrite`, so the next waits for it. */
const resolving = new Map<string, Promise<string>>();

/**
 * Runs `fn` when no write of this process runs on `<dir>/project.json`, and holds the next ones
 * until it ends: what it reads there is never half of one of the app's writes, and the order of
 * its read among theirs is the order it runs in.
 */
export async function whileNoWrite<T>(
  dir: string,
  ioPart: Partial<FileIo>,
  fn: () => Promise<T>,
): Promise<T> {
  const io = ioOf(ioPart);
  const named = join(dir, "project.json");
  // the lock is keyed by the real path (a project opened through a link shares it), and the real
  // paths of one folder are found one after another, so calls take the lock in the order made,
  // however long each lookup takes
  const prev = resolving.get(named) ?? Promise.resolve();
  const found = prev.then(() =>
    io.realpath(named).catch(() => named /* missing (or a dangling link): `fn` finds out */),
  );
  resolving.set(named, found);
  const file = await found;
  if (resolving.get(named) === found) resolving.delete(named);
  const before = inFlight.get(file) ?? Promise.resolve();
  const run = before.then(fn);
  const settled = run.catch(() => {});
  inFlight.set(file, settled);
  try {
    return await run;
  } finally {
    if (inFlight.get(file) === settled) inFlight.delete(file);
  }
}

/**
 * Why the caller would refuse the undo of a change (`inverse`), or null. The forward write is then
 * refused as `undoImpossible` (hard rule 3): main's own checks, such as a core setting's schema,
 * run on every call, so an undo that would fail them must stop the change first.
 */
export type InverseCheck = (inverse: OperationCall) => Sentence | null;

type AfterAttempt = (written: boolean) => Promise<void>;

/** Called just before each attempt, with the bytes of project.json it was made on, the bytes
    about to be written and whether the write upgrades an older file. */
export type BeforeWrite = (w: { bytes: Buffer; next: Buffer; upgrade: boolean }) => Promise<void>;

interface WriteHooks extends Pick<ApplyBatchOptions, "step"> {
  /** Only change the files the user chose to replace, including any found together. */
  relink?: RelinkFiles & { sessionId: number };
  /** A tracked request must prepare successfully before the write. Settle each attempt
      under the same lock, before any retry. A failed settlement cannot undo a saved edit. */
  trackWrite?: (next: Buffer) => Promise<AfterAttempt>;
  /** After the upgrade backup and tracking, for best-effort snapshots and agent notes. */
  beforeWrite?: BeforeWrite;
}

/**
 * A check of the bytes a write read, before the change is worked out (`kinetic apply --base`,
 * #248). A preflight outside the lock is read-only. A write checks again under the lock.
 * An explicit dry run takes its own lock to keep a request check. A refusal writes nothing
 * to the project, `calls` replace the batch, and null runs it as given.
 */
export type WriteGuard = (w: {
  phase: "preflight" | "locked" | "dryRun";
  bytes: Buffer;
  doc: ProjectDoc;
}) => Promise<{ refusal: Refusal } | { calls: OperationCall[]; warnings: string[] } | null>;

/** The document a write of project.json's `bytes` runs on (an older format upgraded), or null
    when it would refuse them anyway (not UTF-8 or JSON, an upgrade that can't be made). */
export function writeDocumentOf(bytes: Buffer): ProjectDoc | null {
  let text: string;
  try {
    text = UTF8.decode(bytes);
  } catch {
    return null;
  }
  const base = baseText(text);
  if (!("text" in base)) return null;
  const parsed = parseProjectText(base.text, "project.json");
  return "problem" in parsed || !isObject(parsed.json) ? null : parsed.json;
}

/**
 * Runs `call` on `<dir>/project.json` and writes the result. Never throws: every failure is a
 * problem (a strings key for the toast) plus a plain reason for the log. Calls on the same file
 * run one at a time, so two at once both land. `ctx`: what the operation may know besides the
 * file (the component table, new ids); by default no component table.
 */
export async function applyProjectOperation(
  dir: string,
  call: OperationCall,
  ioPart: Partial<FileIo> = {},
  checkInverse?: InverseCheck,
  exact?: ExactBytes,
  ctx: OperationContext = createOperationContext(),
): Promise<ProjectWriteResult> {
  const r = await applyProjectBatch(dir, [call], ioPart, checkInverse, exact, ctx);
  if ("problem" in r) return r;
  // A no-op batch has no calls to undo. The single-call API still promises a runnable
  // inverse, one that cannot reapply the old value over a subsequent edit.
  const inverse = r.inverse[0] ?? { type: "restoreValues", payload: { values: [] } };
  return r.exact ? { inverse, exact: r.exact } : { inverse };
}

/**
 * What a write of `calls` on project.json read as `bytes` would do, worked out without writing or
 * locking: null when it would be refused or change nothing, else whether it upgrades an older
 * format. For work a caller does before the write, outside its lock (`kinetic apply`'s snapshot).
 * The run uses its own ids (`ctx`'s are left for the write).
 */
export function plannedWrite(
  bytes: Buffer,
  calls: readonly OperationCall[],
  ctx: OperationContext,
  /** The write's own undo check (`applyProjectBatch`'s `checkInverse`): a change it refuses is
      refused here too. */
  checkInverse?: InverseCheck,
): { upgrade: boolean } | null {
  const plan = planWrite(
    bytes,
    calls,
    { ...ctx, newId: createOperationContext().newId },
    checkInverse,
  );
  return "problem" in plan || plan.touched.length === 0 ? null : { upgrade: plan.upgrade };
}

/**
 * What a write of `calls` on project.json read as `bytes` would do, worked out as the write works
 * it out (the same checks, in the same order) without writing or locking: the refusal the write
 * would give, or the change (none when `touched` is empty) with the documents before (an older
 * format upgraded) and after. `kinetic apply --dry-run` answers from it, and `plannedWrite`
 * decides from it whether a write will happen. Ids are made with `ctx`.
 */
export function planWrite(
  bytes: Buffer,
  calls: readonly OperationCall[],
  ctx: OperationContext,
  checkInverse?: InverseCheck,
): WritePlan | ProjectWriteRefusal {
  let text: string;
  try {
    text = UTF8.decode(bytes);
  } catch {
    return refuse(
      { key: "project.write.unreadable" },
      say`Couldn't read project.json: it is not UTF-8 text`,
    );
  }
  const planned = changeOf(text, calls, ctx, checkInverse);
  if ("problem" in planned) return planned;
  const { base, r } = planned;
  return {
    upgrade: base.upgrade,
    touched: r.touched,
    inverse: r.inverse,
    docs: { before: r.before, after: r.after },
  };
}

/** A write worked out (`planWrite`): what it touched, its undo, the documents before and after. */
export interface WritePlan {
  upgrade: boolean;
  touched: Touched[];
  inverse: OperationCall[];
  docs: ChangeDocs;
}

/** The documents before (an older format upgraded) and after a change. */
export interface ChangeDocs {
  before: ProjectDoc;
  after: ProjectDoc;
}

/**
 * The change `calls` make to project.json's `text`, with every check a write makes before it
 * writes (a newer format, errors in the file, the upgrade, the operations themselves, each undo's
 * own check), or the refusal: one step shared by the write (`applyNow`) and the plan
 * (`planWrite`), so the two can't drift.
 */
function changeOf(
  text: string,
  calls: readonly OperationCall[],
  ctx: OperationContext,
  checkInverse: InverseCheck | undefined,
  /** The document an undo returns to (main's kept bytes of it): an undo that gives it back
      exactly is accepted even where its own rules refuse what it puts back (#259). */
  returnsTo?: ProjectDoc,
  /** Without `returnsTo` (the file moved on since): the document the undo returns to, kept by
      main; the undo may add back exactly the errors it had, nothing new (review r3 R-I2). */
  judgedBy?: ProjectDoc,
  step: ApplyBatchOptions["step"] = "change",
):
  | {
      base: { text: string; upgrade: boolean };
      r: Extract<ReturnType<typeof applyBatchToText>, { text: string }>;
    }
  | ProjectWriteRefusal {
  const refusal = readOnlyRefusal(text) ?? checkProject(text, calls);
  if (refusal) return refusal;
  const base = baseText(text);
  if (!("text" in base)) return base;
  const inverseOrigins = new Map<OperationCall, number>();
  const r = applyBatchToText(base.text, calls, ctx, {
    ...(returnsTo ? { returnsTo } : judgedBy ? { judgedBy } : {}),
    inverseOrigins,
    step,
  });
  if ("problem" in r) {
    const at = r.at ? { at: r.at } : {};
    const locked = lockedTrackOfRefusal(r.refusal);
    const key: ProjectWriteProblem =
      r.kind === "undo-impossible"
        ? { key: "project.write.undoImpossible", id: prefIdOf(calls) }
        : locked !== undefined
          ? {
              key: "project.write.trackLocked",
              track: locked,
              name: trackNameIn(base.text, locked),
            }
          : { key: "project.write.refused" };
    return { ...refuse(key, r.problem), ...at, refusal: r.refusal };
  }
  const was = parseProjectText(base.text, "project.json");
  const now = parseProjectText(r.text, "project.json");
  // an undo that gives back exactly the document it returns to adds nothing: the file had it
  const exactBack = returnsTo !== undefined && isDeepStrictEqual(r.after, returnsTo);
  const added =
    exactBack || "problem" in was || "problem" in now
      ? undefined
      : addedError(was.json, now.json, ctx, returnsTo === undefined ? judgedBy : undefined);
  if (added) {
    const reason = say`This change adds an error to project.json: ${added.message} (at ${added.path.length > 0 ? pathText(added.path) : "the top"})`;
    return {
      ...refuse({ key: "project.write.refused" }, reason),
      refusal: { code: "project.write.addsError", message: reason },
    };
  }
  if (!checkInverse) return { base, r };
  let undo: Sentence | null = null;
  // No-ops and changes cancelled inside the batch may have no inverse.
  let undoOf: number | undefined;
  try {
    const checks = r.inverse.some((inv) => !inverseOrigins.has(inv))
      ? [...r.inverse, ...netPrefInverses(calls, r.after, inverseOrigins)]
      : r.inverse;
    for (const inv of checks) {
      undo = checkInverse(inv);
      if (undo !== null) {
        undoOf = inverseOrigins.get(inv);
        break;
      }
    }
  } catch (e) {
    // a broken check is not the user's problem with this change, and this never throws
    return refuse(
      { key: "project.write.refused" },
      say`The undo check failed: ${quoted(e instanceof Error ? e.message : String(e))}`,
    );
  }
  if (undo !== null) {
    const reason = say`This change couldn't be undone: ${undo}`;
    const origin = undoOf === undefined ? undefined : calls[undoOf];
    const type = origin?.type ?? "change";
    // named as the operations name their own (`<type>.undoImpossible`), with its call
    return {
      ...refuse(
        { key: "project.write.undoImpossible", id: origin ? prefIdOf([origin]) : "" },
        reason,
      ),
      ...(calls.length > 1 && undoOf !== undefined ? { at: { index: undoOf, reason } } : {}),
      refusal: { code: `${type}.undoImpossible`, message: reason },
    };
  }
  return { base, r };
}

/**
 * Runs `calls` as one batch (`applyBatch`: all or nothing) on `<dir>/project.json` and writes the
 * result once, as `applyProjectOperation` does for one call; every undo call is checked
 * (`checkInverse`). A batch that changes nothing writes nothing (`touched` is empty, no `exact`).
 */
export async function applyProjectBatch(
  dir: string,
  calls: readonly OperationCall[],
  ioPart: Partial<FileIo> = {},
  checkInverse?: InverseCheck,
  exact?: ExactBytes,
  ctx: OperationContext = createOperationContext(),
  watch?: WriteWatch,
  o: WriteHooks & {
    /** An undo, redo or retry: refused (`changedOutside`) when another program's save found by this
        write touched what it would write, so the page records that save and asks again. */
    flip?: boolean;
    /** With `flip`: the values of other programs' saves the page hadn't heard of when it asked
        (main tells them by number, ipc.ts): an undo or redo writing any of them is refused
        (`changedOutside`), also when this write's own read found nothing new (the session's
        reload read the save first). */
    unheard?: readonly Touched[];
    /** The write lock's seam (`write-lock.ts`), for tests. */
    lock?: WriteLockSeam;
    /** Checks the bytes read before each try of the change (`WriteGuard`). */
    guard?: WriteGuard;
  } = {},
): Promise<ProjectBatchResult> {
  const io = ioOf(ioPart);
  /** The name in the project folder (a link, maybe): where the upgrade's backup goes. */
  const named = join(dir, "project.json");
  return whileNoWrite(dir, io, async () => {
    const [file, local] = await Promise.all([
      io.realpath(named).catch(() => named), // a missing file is reported by the read below
      io.lstat(join(dir, LOCAL_DIR)).then(
        () => true,
        () => false,
      ),
    ]);
    const run = (dry: boolean, runCtx: OperationContext) =>
      applyNow(
        file,
        named,
        calls,
        io,
        checkInverse,
        exact,
        runCtx,
        dry ? undefined : watch,
        o.flip === true,
        o,
        o.unheard ?? [],
        dry,
        o.guard,
      );
    // the lock lives in `.kinetic`: a project with none yet gets one only for a write. A change
    // refused or changing nothing is answered from a read without the lock (a read is whole: the
    // file is only ever renamed over), with its own ids, the write's left for the write
    if (!local) {
      const dry = await run(true, { ...ctx, newId: createOperationContext().newId });
      if (dry !== WOULD_WRITE) return dry;
    }
    // another Kinetic (the app, `kinetic apply`) writing this project waits for this one, from
    // the read through the rename (`write-lock.ts`)
    try {
      return await withWriteLock(dir, async () => (await run(false, ctx)) as ProjectBatchResult, {
        io,
        ...o.lock,
      });
    } catch (e) {
      if (e instanceof WriteLockFailed)
        return diskRefusal(e.cause, say`Couldn't lock project.json`);
      if (e instanceof WriteLocked)
        return refuse(
          { key: e.legacy ? "project.write.legacyLock" : "project.write.locked" },
          e.sentence,
        );
      throw e;
    }
  });
}

/** `applyNow`'s answer in a dry run that got as far as the write. */
const WOULD_WRITE = Symbol("would write");

async function applyNow(
  file: string,
  named: string,
  calls: readonly OperationCall[],
  io: FileIo,
  checkInverse: InverseCheck | undefined,
  exact: ExactBytes | undefined,
  ctx: OperationContext,
  watch: WriteWatch | undefined,
  flip: boolean,
  hooks: WriteHooks,
  unheard: readonly Touched[],
  /** Stop where the write would start, answering `WOULD_WRITE` (nothing written, no backup). */
  dry = false,
  guard?: WriteGuard,
): Promise<ProjectBatchResult | typeof WOULD_WRITE> {
  /** What other programs' saves touched: the ones the page hadn't heard of, and the ones this
      write's reads found. */
  const theirs: Touched[] = [...unheard];
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    let bytes: Buffer;
    let text: string;
    try {
      bytes = await io.readFile(file);
      // another program's edit since the last look is told before this write's own
      theirs.push(...((await watch?.read(bytes)) ?? []));
      text = UTF8.decode(bytes);
    } catch (e) {
      if (e instanceof TypeError)
        return refuse(
          { key: "project.write.unreadable" },
          say`Couldn't read project.json: it is not UTF-8 text`,
        );
      return diskRefusal(e, say`Couldn't read project.json`, true);
    }
    // Only the locked check can lead to a write. Bytes with no document are refused
    // by the change itself (`changeOf`).
    let batch = calls;
    const { relink } = hooks;
    const changedAsset = () =>
      refuse(
        { key: "project.write.changedOutside", relink: flip ? "retry" : "initial" },
        say`An asset changed since the file was chosen. Nothing was written.`,
      );
    const doc = guard || relink ? writeDocumentOf(bytes) : null;
    if (doc && relink) {
      const files = assetFiles(doc);
      for (const { id, type, path } of relink.files) {
        const now = files.get(id);
        if (now?.type !== type || now.path !== path) return changedAsset();
      }
    }
    const g =
      doc === null ? null : await guard?.({ bytes, doc, phase: dry ? "preflight" : "locked" });
    if (g && "refusal" in g)
      return { ...refuse({ key: "project.write.refused" }, g.refusal.message), refusal: g.refusal };
    if (g) batch = g.calls;
    // the file is still as the change being undone left it: its bytes from before, verbatim
    const kept = exact === undefined ? undefined : byHash.get(exact.before);
    const verbatim = kept !== undefined && hashOf(bytes) === exact?.after ? kept : undefined;
    // and the document they hold is the one this undo returns to: it is judged against it (#259);
    // once the file moved on, the undo may still add back exactly that document's errors (R-I2)
    const planned = changeOf(
      text,
      batch,
      ctx,
      checkInverse,
      keptDocument(verbatim),
      verbatim === undefined ? keptDocument(kept) : undefined,
      hooks.step,
    );
    if ("problem" in planned) return planned;
    const { base, r } = planned;
    // an undo or redo that would write over a save the page hasn't heard of yet: refused, so the
    // page records that save first and its Undo asks again
    if (flip && theirs.length > 0 && touchesOverlap(undoFootprint(r.touched, batch), theirs))
      return refuse(
        { key: "project.write.changedOutside" },
        say`another program saved project.json with a change to the same values; nothing was written`,
      );
    // a change that changes nothing writes nothing (not even an older file's upgrade: that is
    // written with the first change), and makes no history entry
    if (r.touched.length === 0)
      return { inverse: r.inverse, touched: [], docs: { before: r.before, after: r.after } };
    const next = verbatim ?? Buffer.from(r.text, "utf8");
    if (dry) return WOULD_WRITE;
    // the backup is made after every check, just before the write (one copy per bytes); then
    // the snapshot, which never stops the change
    let after: AfterAttempt | undefined;
    const first = async (): Promise<ProjectWriteRefusal | null> => {
      if (base.upgrade) {
        try {
          await backupBeforeUpgrade(named, io, bytes);
        } catch (e) {
          const doing = say`Couldn't back up project.json before upgrading it to format ${CURRENT_SCHEMA_VERSION}`;
          // a disk error (a full disk, a read-only folder) is the disk's own problem, so the page
          // keeps the change for Retry Save; anything else refuses it as before
          const code = (e as NodeJS.ErrnoException | undefined)?.code;
          if (typeof code === "string" && code !== "") return diskRefusal(e, doing);
          return refuse({ key: "project.write.backupFailed" }, say`${doing}: ${reasonOf(e)}`);
        }
      }
      if (hooks.trackWrite) {
        try {
          after = await hooks.trackWrite(next);
        } catch (e) {
          return requestWriteFailed(e);
        }
      }
      await hooks.beforeWrite?.({ bytes, next, upgrade: base.upgrade }).catch(() => {});
      return null;
    };
    const recheck = relink
      ? async () =>
          (await stillChosen(dirname(named), io, relink, r.before, r.after)) ? null : changedAsset()
      : undefined;
    const written = await replaceIfUnchanged(file, bytes, next, io, replaceFailed, first, recheck);
    await after?.(written === "written").catch(() => {});
    if (written === "written")
      return {
        inverse: r.inverse,
        touched: r.touched,
        docs: { before: r.before, after: r.after },
        ...(watch ? { write: watch.wrote(next) } : {}),
        // the upgrade is not part of the change: its undo gives back the upgraded file
        exact: {
          before: rememberBytes(base.upgrade ? Buffer.from(base.text, "utf8") : bytes),
          after: rememberBytes(next),
        },
      };
    if (written !== "changed") return written;
  }
  return refuse(
    { key: "project.write.changedOutside" },
    say`project.json changed on disk during each of ${ATTEMPTS} tries; nothing was written`,
  );
}
