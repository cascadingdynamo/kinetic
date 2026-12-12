/**
 * Project-local prefs (plan Task 10): `<project>/.kinetic/prefs.json`, in the keyed-file format of
 * settings.json (`{ "version": 2, "values": { "<setting id>": value } }`; unknown ids and fields
 * kept, atomic writes). They belong to this computer and this project, so they are never shared:
 * creating `.kinetic` also writes `.kinetic/.gitignore` containing `*`, whatever the project's own
 * ignore file says.
 *
 * Loading never creates, moves or changes anything: a broken prefs.json stays where it is (the
 * user may be editing it), with a notice, and so does one Kinetic can't read. While the file isn't
 * usable no write pretends to succeed: each write reads the file again first, and rejects if it
 * still can't be used. A `.kinetic` or `prefs.json` that is a link (or a `.kinetic` that is a file)
 * is never written through: a shared project can't make Kinetic write outside its folder.
 *
 * Every rejection's message is a strings key (`ProjectWriteProblem`, shared/project-write.ts); the
 * cause goes to the caller's log.
 */
import { lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { Notice } from "../shared/notices.js";
import type { ProjectWriteProblem } from "../shared/project-write.js";
import {
  type FileIo,
  FoldedWrites,
  type FoldOutcome,
  ioOf,
  KeyedFile,
  type PlannedWrite,
  WriteQueue,
} from "./keyed-file.js";

export const LOCAL_DIR = ".kinetic";
export const LOCAL_FILE = "prefs.json";

/** A refused project-local write: its message is the strings key; `cause` is for the log. */
export class LocalPrefsError extends Error {
  constructor(
    readonly key: Extract<ProjectWriteProblem["key"], `project.local.${string}`>,
    readonly cause?: unknown,
  ) {
    super(key);
    this.name = "LocalPrefsError";
  }
}

/** What is at `path` without following a link: "missing", "dir", "file" or "link". */
export async function kindOf(
  io: Partial<FileIo>,
  path: string,
): Promise<"missing" | "dir" | "file" | "link"> {
  try {
    const s = await ioOf(io).lstat(path);
    if (s.isSymbolicLink()) return "link";
    return s.isDirectory() ? "dir" : "file";
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return "missing";
    throw e;
  }
}

/** `kindOf`, synchronously (for `flushSync`). */
function kindOfSync(path: string): "missing" | "dir" | "file" | "link" {
  try {
    const s = lstatSync(path);
    if (s.isSymbolicLink()) return "link";
    return s.isDirectory() ? "dir" : "file";
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return "missing";
    throw e;
  }
}

/** A write `set` has queued: `given` once it has reached the file (which then has it pending). */
interface QueuedSet {
  id: string;
  value: unknown;
  given: boolean;
}

/**
 * Opens the file without changing anything on disk. `usable` false: no values, never written (a
 * link or a file in the way, a file that is broken or can't be read).
 */
async function openFile(
  folder: string,
  io: Partial<FileIo>,
): Promise<{ file: KeyedFile; notice?: Notice }> {
  const none = () => ({ file: KeyedFile.inMemory(folder, LOCAL_FILE, {}) });
  try {
    const kind = await kindOf(io, folder);
    if (kind === "link" || kind === "file") return none();
    if (kind === "dir" && (await kindOf(io, join(folder, LOCAL_FILE))) === "link") return none();
  } catch {
    return { ...none(), notice: { key: "project.local.notice.unreadable" } };
  }
  const r = await KeyedFile.load(folder, LOCAL_FILE, io, { createDir: false, setAside: false });
  if (r.read === "broken") return { file: r.file, notice: { key: "project.local.notice.damaged" } };
  if (r.read === "unreadable")
    return { file: r.file, notice: { key: "project.local.notice.unreadable" } };
  return { file: r.file };
}

/**
 * The last write queued for each folder, across instances, keyed by the project folder's real
 * path (links resolved), so one project opened through two paths still shares it: a project opened
 * again while the last session's write is still running reads the file only after that write, so
 * neither write is lost.
 */
const lastWrite = new Map<string, Promise<unknown>>();

/** Resolves once every project-local write queued so far, in any folder, has ended. */
export function whenPrefsWritten(): Promise<void> {
  return Promise.all([...lastWrite.values()]).then(() => {});
}

/** `ensureFolder`, synchronously (for `flushSync`): false when `.kinetic` or its file is a link
    or a file in the way, or a step fails (nothing more to do while the session ends). */
function ensureFolderSync(folder: string): boolean {
  try {
    const kind = kindOfSync(folder);
    if (kind === "link" || kind === "file") return false;
    if (kind === "missing") mkdirSync(folder);
    if (kindOfSync(folder) !== "dir") return false;
    if (kindOfSync(join(folder, LOCAL_FILE)) === "link") return false;
    try {
      writeFileSync(join(folder, ".gitignore"), "*\n", { flag: "wx" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    return true;
  } catch {
    return false;
  }
}

/** The project folder's real path (its `.kinetic` may not exist yet); its resolved path if the
    folder can't be resolved. */
async function writeKey(io: Partial<FileIo>, projectDir: string): Promise<string> {
  try {
    return join(await ioOf(io).realpath(projectDir), LOCAL_DIR);
  } catch {
    return resolve(projectDir, LOCAL_DIR);
  }
}

/** What is in the way of a folder Kinetic writes in (`.kinetic`, `.kinetic/snapshots`): its
    message names it ("`.kinetic` is a link"). */
export class NotAFolderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotAFolderError";
  }
}

/**
 * Makes `folder` (a plain folder, one level) if needed: rejects with `NotAFolderError` when a link or a
 * file is in its place, so nothing is ever written through a link a shared project brings. One
 * made meanwhile (another window) is fine.
 */
export async function ensurePlainFolder(io: Partial<FileIo>, folder: string): Promise<void> {
  const kind = await kindOf(io, folder);
  if (kind === "link" || kind === "file")
    throw new NotAFolderError(`${basename(folder)} is a ${kind}, not a folder`);
  if (kind === "dir") return;
  try {
    await ioOf(io).mkdir(folder, false);
  } catch (e) {
    // made meanwhile (another window, another instance): look at what is there now
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
  const now = await kindOf(io, folder);
  if (now !== "dir") throw new NotAFolderError(`${basename(folder)} is a ${now}, not a folder`);
}

/**
 * Makes `<project>/.kinetic` (`folder`) and its `.gitignore` (`*`: never shared, whatever the
 * project's own ignore file says) if needed; rejects with `NotAFolderError` when a link or a file is
 * in its place. Shared by the project-local prefs and the snapshots (`snapshots.ts`).
 */
export async function ensureLocalFolder(io: Partial<FileIo>, folder: string): Promise<void> {
  await ensurePlainFolder(io, folder);
  try {
    await ioOf(io).writeNew(join(folder, ".gitignore"), "*\n");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
}

export class ProjectLocalPrefs {
  private constructor(
    private readonly folder: string,
    /** This folder's key in `lastWrite`. */
    private readonly key: string,
    private file: KeyedFile,
    private readonly io: Partial<FileIo>,
  ) {}

  /** One write at a time (folder check, re-read and write together), in the order asked. */
  private readonly writes = new WriteQueue();
  /** Sets made while a write is in flight fold into the one write behind it (as `KeyedFile`'s
      do), so a burst of sets is one more write of the latest values, however slow the disk. */
  private readonly folded = new FoldedWrites<QueuedSet, void>(this.writes, (sets, outcomes) =>
    this.setAll(sets, outcomes),
  );
  /** Writes given to `set` that haven't finished, oldest first (for `flushSync`). */
  private readonly waiting: QueuedSet[] = [];

  /**
   * Loads `<projectDir>/.kinetic/prefs.json`. Never throws and never writes. `notice`: the file is
   * there but broken or unreadable (one toast), so its values aren't in use.
   */
  static async load(
    projectDir: string,
    io: Partial<FileIo> = {},
  ): Promise<{ prefs: ProjectLocalPrefs; notice?: Notice }> {
    const folder = resolve(projectDir, LOCAL_DIR);
    const key = await writeKey(io, projectDir);
    await lastWrite.get(key);
    const r = await openFile(folder, io);
    const prefs = new ProjectLocalPrefs(folder, key, r.file, io);
    return r.notice ? { prefs, notice: r.notice } : { prefs };
  }

  /** The stored values, as in the file (unchecked: read them through `resolveValue`). */
  values(): Readonly<Record<string, unknown>> {
    return this.file.values();
  }

  /**
   * Stores `value` (undefined removes it). Rejects with a `LocalPrefsError`, changing nothing, when
   * `.kinetic` isn't a plain folder, the file still can't be read, or the write fails.
   */
  set(id: string, value: unknown): Promise<void> {
    const queued: QueuedSet = { id, value, given: false };
    this.waiting.push(queued);
    // the caller reports a failure itself (the page shows its own error)
    const run = this.folded.add(queued, { reported: true });
    void run
      .catch(() => {})
      .then(() => {
        const i = this.waiting.indexOf(queued);
        if (i >= 0) this.waiting.splice(i, 1);
      });
    // every write of this folder queued so far, its own batch included
    const idle = this.writes.whenIdle();
    lastWrite.set(this.key, idle);
    void idle.then(() => {
      if (lastWrite.get(this.key) === idle) lastWrite.delete(this.key);
    });
    return run;
  }

  /**
   * Writes the file now, synchronously, with every `set` still waiting: for the moment the process
   * is about to be ended (Windows logoff, `session-end.ts`), when queued writes would never run.
   * Makes `.kinetic` (and its `.gitignore`) if needed; writes nothing when no set is waiting, when
   * the file wasn't usable when read, or when `.kinetic` or the file is a link or a file in the
   * way. Never throws. False when sets were waiting and couldn't be written (a restart would lose
   * them); true otherwise.
   */
  flushSync(): boolean {
    if (this.waiting.length === 0) return true;
    if (this.file.isMemoryOnly) return false;
    if (!ensureFolderSync(this.folder)) return false;
    // the sets the file already has are in its own pending list
    const later: PlannedWrite[] = this.waiting
      .filter((w) => !w.given)
      .map(
        (w) => () => (w.value === undefined ? { removed: [w.id] } : { patch: { [w.id]: w.value } }),
      );
    return this.file.flushSync(later);
  }

  /** One write for every set folded into it: the folder check and a re-read once, then the
      latest value of each id (undefined removes it). A failure rejects every set in it. */
  private async setAll(sets: readonly QueuedSet[], outcomes: FoldOutcome<void>[]): Promise<void> {
    await this.ensureFolder();
    if (this.file.isMemoryOnly) {
      // the file wasn't usable when it was read: read it again (the user may have fixed it)
      const again = await openFile(this.folder, this.io);
      if (again.file.isMemoryOnly) throw new LocalPrefsError("project.local.unreadable");
      this.file = again.file;
    }
    const latest = new Map<string, unknown>();
    for (const s of sets) {
      latest.delete(s.id); // keeps the order of the last change
      latest.set(s.id, s.value);
      outcomes.push({ ok: true, value: undefined });
    }
    const patch: Record<string, unknown> = {};
    const removed: string[] = [];
    for (const [id, value] of latest) {
      if (value === undefined) removed.push(id);
      else patch[id] = value;
    }
    // from here the file has them in its own pending list (for `flushSync`)
    for (const s of sets) s.given = true;
    try {
      await this.file.setMany(patch, removed);
    } catch (e) {
      throw new LocalPrefsError("project.local.failed", e);
    }
  }

  /** Makes `.kinetic` (and its `.gitignore`) if needed; refuses a link or a file in its place,
      and a `prefs.json` that is a link. */
  private async ensureFolder(): Promise<void> {
    try {
      await ensureLocalFolder(this.io, this.folder);
      if ((await kindOf(this.io, join(this.folder, LOCAL_FILE))) === "link")
        throw new LocalPrefsError("project.local.notFolder", `${LOCAL_FILE} is a link`);
    } catch (e) {
      if (e instanceof LocalPrefsError) throw e;
      if (e instanceof NotAFolderError)
        throw new LocalPrefsError("project.local.notFolder", e.message);
      throw new LocalPrefsError("project.local.failed", e);
    }
  }
}
