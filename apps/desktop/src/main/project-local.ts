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
import { join, resolve } from "node:path";
import type { Notice } from "../shared/notices.js";
import type { ProjectWriteProblem } from "../shared/project-write.js";
import { type FileIo, ioOf, KeyedFile, type PlannedWrite } from "./keyed-file.js";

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
async function kindOf(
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

export class ProjectLocalPrefs {
  private constructor(
    private readonly folder: string,
    /** This folder's key in `lastWrite`. */
    private readonly key: string,
    private file: KeyedFile,
    private readonly io: Partial<FileIo>,
  ) {}

  /** One write at a time (folder check, re-read and write together), in the order asked. */
  private queue: Promise<unknown> = Promise.resolve();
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
    const run = this.queue.then(() => this.setNow(queued));
    const settled = run.catch(() => {});
    void settled.then(() => {
      const i = this.waiting.indexOf(queued);
      if (i >= 0) this.waiting.splice(i, 1);
    });
    this.queue = settled;
    lastWrite.set(this.key, settled);
    void settled.then(() => {
      if (lastWrite.get(this.key) === settled) lastWrite.delete(this.key);
    });
    return run;
  }

  /**
   * Writes the file now, synchronously, with every `set` still waiting: for the moment the process
   * is about to be ended (Windows logoff, `session-end.ts`), when queued writes would never run.
   * Makes `.kinetic` (and its `.gitignore`) if needed; writes nothing when no set is waiting, when
   * the file wasn't usable when read, or when `.kinetic` or the file is a link or a file in the
   * way. Never throws.
   */
  flushSync(): void {
    if (this.waiting.length === 0 || this.file.isMemoryOnly) return;
    if (!ensureFolderSync(this.folder)) return;
    // the sets the file already has are in its own pending list
    const later: PlannedWrite[] = this.waiting
      .filter((w) => !w.given)
      .map(
        (w) => () => (w.value === undefined ? { removed: [w.id] } : { patch: { [w.id]: w.value } }),
      );
    this.file.flushSync(later);
  }

  private async setNow(queued: QueuedSet): Promise<void> {
    const { id, value } = queued;
    await this.ensureFolder();
    if (this.file.isMemoryOnly) {
      // the file wasn't usable when it was read: read it again (the user may have fixed it)
      const again = await openFile(this.folder, this.io);
      if (again.file.isMemoryOnly) throw new LocalPrefsError("project.local.unreadable");
      this.file = again.file;
    }
    try {
      queued.given = true;
      if (value === undefined) await this.file.remove(id);
      else await this.file.set(id, value);
    } catch (e) {
      throw new LocalPrefsError("project.local.failed", e);
    }
  }

  /** Makes `.kinetic` (and its `.gitignore`) if needed; refuses a link or a file in its place. */
  private async ensureFolder(): Promise<void> {
    try {
      const kind = await kindOf(this.io, this.folder);
      if (kind === "link" || kind === "file")
        throw new LocalPrefsError("project.local.notFolder", `${LOCAL_DIR} is a ${kind}`);
      if (kind === "missing") {
        try {
          await ioOf(this.io).mkdir(this.folder, false);
        } catch (e) {
          // made meanwhile (another window, another instance): look at what is there now
          if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        }
        const now = await kindOf(this.io, this.folder);
        if (now !== "dir")
          throw new LocalPrefsError("project.local.notFolder", `${LOCAL_DIR} is a ${now}`);
      }
      if ((await kindOf(this.io, join(this.folder, LOCAL_FILE))) === "link")
        throw new LocalPrefsError("project.local.notFolder", `${LOCAL_FILE} is a link`);
      try {
        await ioOf(this.io).writeNew(join(this.folder, ".gitignore"), "*\n");
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      }
    } catch (e) {
      throw e instanceof LocalPrefsError ? e : new LocalPrefsError("project.local.failed", e);
    }
  }
}
