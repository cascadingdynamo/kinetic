/**
 * Writes an operation to the open project's project.json (plan Task 10; hard rules 2 and 3).
 *
 * The file is read fresh at every call, never taken from what the app loaded. A file with errors
 * (invalid JSON, a failing schema, bytes that aren't UTF-8) is refused and never written.
 * `applyOperationToText` changes only what the operation changed; every other byte stays.
 *
 * The write is atomic: a temp file beside the real one, flushed, then a rename over it (retried
 * while Windows reports the file busy). Just before the rename the file is read again: if another
 * program saved it meanwhile, the operation runs again on the new text, so an outside edit is not
 * written over; after `ATTEMPTS` tries the change is refused. (An edit saved in the instant
 * between that read and the rename can still be lost: no portable file lock closes that gap.) A symlinked project.json is written
 * through to its target (the link stays), the file keeps its mode, and a read-only file is refused.
 * The watcher's reload follows as for any edit.
 */
import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import * as fsp from "node:fs/promises";
import { dirname, join } from "node:path";
import { BUILTIN_COMPONENTS, BUILTIN_MODIFIERS } from "@kinetic/engine";
import {
  applyOperationToText,
  type OperationCall,
  parseProjectText,
  validateProject,
} from "@kinetic/project";
import type { ProjectWriteProblem } from "../shared/project-write.js";
import { ioOf, reasonOf, renameWithRetry, type SettingsIo, syncFolder } from "./keyed-file.js";

let tmpCount = 0;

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

export type ProjectWriteResult =
  | { inverse: OperationCall; exact: ExactBytes }
  /** `reason`: plain English for the log and Output, never shown as the toast. */
  | { problem: ProjectWriteProblem; reason: string };

const refuse = (problem: ProjectWriteProblem, reason: string): ProjectWriteResult => ({
  problem,
  reason,
});

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * Why `text` must not be written, or null. Main checks project.json alone: it doesn't build the
 * project's own components, so a clip naming one of them ("unknown-component") is left to the
 * render worker, which knows them; every other error refuses.
 */
function checkProject(text: string, call: OperationCall): ProjectWriteResult | null {
  const parsed = parseProjectText(text, "project.json");
  if ("problem" in parsed)
    return refuse({ key: "project.write.hasErrors" }, `project.json: ${parsed.problem.message}`);
  const errors = validateProject(
    parsed.json,
    BUILTIN_COMPONENTS,
    BUILTIN_MODIFIERS,
  ).problems.filter((p) => p.severity === "error" && p.code !== "unknown-component");
  const first = errors[0];
  if (first)
    return refuse(
      { key: "project.write.hasErrors" },
      `project.json has errors: ${first.message} (at ${first.path.join(".") || "the top"})`,
    );
  const prefs = isObject(parsed.json) ? parsed.json.prefs : undefined;
  if (call.type === "setProjectPref" && prefs !== undefined && !isObject(prefs))
    return refuse(
      { key: "project.write.prefsNotObject" },
      '"prefs" in project.json is not an object',
    );
  return null;
}

/** The pref id a call names, for the "can't be undone" message. */
function prefIdOf(call: OperationCall): string {
  const id = (call.payload as { id?: unknown } | null)?.id;
  return typeof id === "string" ? id : "";
}

const hashOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Bytes of project.json main wrote or replaced lately, by hash: what an exact undo writes back.
    Bounded by count and by total size (oldest dropped first), and forgotten when the project
    closes; an undo whose bytes are gone runs the operation instead. */
const KEEP_COUNT = 200;
export const KEEP_TOTAL_BYTES = 32 * 1024 * 1024;
const byHash = new Map<string, Buffer>();
let keptBytes = 0;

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

/**
 * Why the caller would refuse the undo of a change (`inverse`), or null. The forward write is then
 * refused as `undoImpossible` (hard rule 3): main's own checks, such as a core setting's schema,
 * run on every call, so an undo that would fail them must stop the change first.
 */
export type InverseCheck = (inverse: OperationCall) => string | null;

/**
 * Runs `call` on `<dir>/project.json` and writes the result. Never throws: every failure is a
 * problem (a strings key for the toast) plus a plain reason for the log. Calls on the same file
 * run one at a time, so two at once both land.
 */
export async function applyProjectOperation(
  dir: string,
  call: OperationCall,
  ioPart: Partial<SettingsIo> = {},
  checkInverse?: InverseCheck,
  exact?: ExactBytes,
): Promise<ProjectWriteResult> {
  let file = join(dir, "project.json");
  try {
    file = await fsp.realpath(file);
  } catch {
    // missing (or a dangling link): the read below says so
  }
  const before = inFlight.get(file) ?? Promise.resolve();
  const run = before.then(() => applyNow(file, call, ioOf(ioPart), checkInverse, exact));
  const settled = run.catch(() => {});
  inFlight.set(file, settled);
  try {
    return await run;
  } finally {
    if (inFlight.get(file) === settled) inFlight.delete(file);
  }
}

async function applyNow(
  file: string,
  call: OperationCall,
  io: ReturnType<typeof ioOf>,
  checkInverse: InverseCheck | undefined,
  exact: ExactBytes | undefined,
): Promise<ProjectWriteResult> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    let bytes: Buffer;
    let text: string;
    try {
      bytes = await fsp.readFile(file);
      text = UTF8.decode(bytes);
    } catch (e) {
      const why = e instanceof TypeError ? "it is not UTF-8 text" : reasonOf(e);
      return refuse({ key: "project.write.unreadable" }, `Couldn't read project.json: ${why}`);
    }
    const refusal = checkProject(text, call);
    if (refusal) return refusal;
    const r = applyOperationToText(text, call);
    if ("problem" in r) {
      if (r.kind === "undo-impossible")
        return refuse({ key: "project.write.undoImpossible", id: prefIdOf(call) }, r.problem);
      return refuse({ key: "project.write.refused" }, r.problem);
    }
    let undo: string | null;
    try {
      undo = checkInverse?.(r.inverse) ?? null;
    } catch (e) {
      // a broken check is not the user's problem with this change, and this never throws
      return refuse(
        { key: "project.write.refused" },
        `The undo check failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    if (undo !== null)
      return refuse(
        { key: "project.write.undoImpossible", id: prefIdOf(call) },
        `This change couldn't be undone: ${undo}`,
      );
    // the file is still as the change being undone left it: its bytes from before, verbatim
    const verbatim =
      exact !== undefined && hashOf(bytes) === exact.after ? byHash.get(exact.before) : undefined;
    const next = verbatim ?? Buffer.from(r.text, "utf8");
    const written = await replaceIfUnchanged(file, bytes, next, io);
    if (written === "written")
      return {
        inverse: r.inverse,
        exact: { before: rememberBytes(bytes), after: rememberBytes(next) },
      };
    if (written !== "changed") return written;
  }
  return refuse(
    { key: "project.write.changedOutside" },
    `project.json changed on disk during each of ${ATTEMPTS} tries; nothing was written`,
  );
}

/**
 * Replaces `file` with `text` atomically, unless its bytes are no longer `before` (another program
 * saved it): then nothing is written and the answer is "changed".
 */
async function replaceIfUnchanged(
  file: string,
  before: Buffer,
  text: Uint8Array,
  io: ReturnType<typeof ioOf>,
): Promise<"written" | "changed" | ProjectWriteResult> {
  let mode: number;
  try {
    mode = (await fsp.stat(file)).mode & 0o777;
    await fsp.access(file, constants.W_OK);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EACCES" || code === "EPERM")
      return refuse({ key: "project.write.readOnly" }, "project.json is read-only");
    return refuse({ key: "project.write.failed" }, `Couldn't write project.json: ${reasonOf(e)}`);
  }
  try {
    // the temp file goes beside it: a folder Kinetic can't write in is read-only too
    await fsp.access(dirname(file), constants.W_OK);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EACCES" || code === "EPERM" || code === "EROFS")
      return refuse({ key: "project.write.readOnly" }, "the project folder is read-only");
    return refuse({ key: "project.write.failed" }, `Couldn't write project.json: ${reasonOf(e)}`);
  }
  // unique per write, so two writes never share a temp file
  const tmp = `${file}.${process.pid}.${(++tmpCount).toString(36)}${randomBytes(4).toString("hex")}.tmp`;
  try {
    await io.writeFile(tmp, text);
    await fsp.chmod(tmp, mode).catch(() => {});
    // the last look: an editor that saved meanwhile wins, and the operation runs again on its text
    const now = await fsp.readFile(file);
    if (!now.equals(before)) {
      await fsp.rm(tmp, { force: true });
      return "changed";
    }
    await renameWithRetry(io, tmp, file);
  } catch (e) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    return refuse({ key: "project.write.failed" }, `Couldn't write project.json: ${reasonOf(e)}`);
  }
  await syncFolder(dirname(file));
  return "written";
}
