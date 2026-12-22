/**
 * The open project in the main process. Milestone 2 only reads the folder (never writes in it).
 * `open` loads it and sends the UI one payload with reason "open". Then the session watches the
 * folder: changes to project.json, components/ and the listed asset files are debounced into one
 * reload (reason "reload", `changed` = the relative paths); those to agents' drafts only tell `onDrafts`. A broken change still sends a payload
 * (without `load`, so the UI keeps the last good project). If the folder itself disappears it
 * sends reason "gone" once and stops watching.
 *
 * **Outside edits** (plan Task 19). The session keeps the bytes of project.json the history
 * accounts for. Each read of the file (a reload's, or a write's through `writeWatch`) runs under
 * the writes' lock (`whileNoWrite`), so reads and writes come in one order; bytes that differ
 * from the kept ones are another program's save. A valid one is one outside change
 * (`onOutside`), numbered with the app's writes (`ProjectPayload.writes`); an invalid one only
 * the reload's problems, and the bytes kept stay the last good ones. The app's own write sets the
 * kept bytes to what it wrote, so a reload that reads them finds nothing new: ours are told from
 * others' by content, never by timing.
 */

import { createHash } from "node:crypto";
import { watch } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { quoted, type Sentence, say } from "@kinetic/engine";
import type { Problem, Touched } from "@kinetic/project";
import type { ProjectPayload } from "../shared/bridge.js";
import { ProjectError } from "../shared/project-error.js";
import { type AgentNote, agentSteps, readAgentNotes } from "./agent-write.js";
import { type FileIo, ioOf } from "./atomic-file.js";
import { bundleComponents, type OpeningSources } from "./bundle-components.js";
import { readWithRetry } from "./keyed-file.js";
import { buildEditorLoad } from "./load-payload.js";
import { LOCAL_DIR } from "./local-folder.js";
import {
  type BundleComponents,
  type LoadedProject,
  type LoadOptions,
  loadProjectFolder,
  projectFileReader,
} from "./project-folder.js";
import {
  isGoodProject,
  type OutsideChange,
  outsideChangeOf,
  type WriteWatch,
  whileNoWrite,
} from "./project-write.js";
import { hashOf } from "./revisions.js";
import { WaveformFiles, type WaveformSource } from "./waveform-files.js";
import { withWriteLock } from "./write-lock.js";

/** What each file-system error on the user's own folder means, in their words. */
const unavailable = (what: string) => `Kinetic can't read ${what}: storage unavailable`;
const FS_WORDS: Record<string, (what: string) => string> = {
  EIO: unavailable,
  ENODEV: unavailable,
  ESTALE: unavailable,
  ENOTCONN: unavailable,
  EACCES: (what) => `Kinetic can't read ${what}: permission denied`,
  EPERM: (what) => `Kinetic can't read ${what}: permission denied`,
  ENOENT: (what) => `${what} disappeared while the project was opening`,
  EISDIR: (what) => `${what} is a folder, not a file`,
  ENOTDIR: (what) => `${what} is a file, not a folder`,
  ELOOP: (what) => `${what} is a link that points back to itself`,
};

/**
 * A file-system error on the user's own folder `abs` (or a file in it) as a `ProjectError` they
 * can act on; null for anything else (another place, a system limit such as EMFILE, a bug).
 */
export function projectFsError(e: unknown, abs: string): ProjectError | null {
  const { code, path } = (e ?? {}) as { code?: unknown; path?: unknown };
  const words = typeof code === "string" ? FS_WORDS[code] : undefined;
  if (!words) return null;
  const rel = typeof path === "string" ? relative(abs, resolve(path)) : "";
  if (rel.startsWith("..") || isAbsolute(rel)) return null;
  return new ProjectError(
    words(rel === "" ? "this folder" : rel.split(sep).join("/")),
    code === "ENOENT" ? "missing" : "unreadable",
  );
}

const isKind = (s: { isFile(): boolean; isDirectory(): boolean }, kind: "file" | "dir") =>
  kind === "file" ? s.isFile() : s.isDirectory();

/** What is at `path`, a link followed (`realpath`, then a look at the target). */
const lookAt = async (io: FileIo, path: string) => io.lstat(await io.realpath(path));

/** Like `exists`, but a folder Kinetic may not look into is the project's error, not "missing". */
const present = (io: FileIo, path: string, kind: "file" | "dir", abs: string): Promise<boolean> =>
  lookAt(io, path).then(
    (s) => isKind(s, kind),
    (e: unknown) => {
      const code = (e as { code?: unknown } | null)?.code;
      // Refused while looking into the folder: the folder is what Kinetic may not read.
      if (code === "ENOENT" || code === "ENOTDIR") return false;
      throw projectFsError({ code, path: abs }, abs) ?? e;
    },
  );

/** The same folder check as Open. An inconclusive probe should never label a recent missing. */
export async function missingRecentFolders(io: FileIo, recent: string[]): Promise<string[]> {
  const missing = await Promise.all(
    recent.map(async (dir) => {
      const abs = resolve(dir);
      return !(await present(io, abs, "dir", abs).catch(() => true));
    }),
  );
  return recent.filter((_, i) => missing[i]);
}

/** Whether a file or folder is at `path`, a link followed. */
const exists = (io: FileIo, path: string, kind: "file" | "dir"): Promise<boolean> =>
  lookAt(io, path).then(
    (s) => isKind(s, kind),
    () => false,
  );

/**
 * A watch the session holds (fs.watch's, narrowed): `close` ends it; `onError` hears its failure.
 */
export interface FolderWatch {
  close(): void;
  onError(fn: (e: unknown) => void): void;
}

/**
 * Starts a watch on `path` (with `recursive`, its whole tree): `onChange` gets each changed name
 * relative to it, null when the OS doesn't say. Throws when the OS refuses.
 */
export type WatchFolder = (
  path: string,
  recursive: boolean,
  onChange: (name: string | null) => void,
) => FolderWatch;

/** `fs.watch`. */
export const watchFolder: WatchFolder = (path, recursive, onChange) => {
  const w = watch(path, { recursive }, (_event, name) =>
    onChange(name === null ? null : String(name)),
  );
  return {
    close: () => w.close(),
    onError: (fn) => {
      w.on("error", fn);
    },
  };
};

/**
 * What the session does its work through (issue #129): its file steps (the existence checks and
 * the reads of project.json), its watches and the components' bundler. A test gives `fakeTimeIo`,
 * a fake watch and a bundler of its own, so its fake time counts every step.
 */
export interface SessionSeam {
  io?: Partial<FileIo>;
  watch?: WatchFolder;
  bundle?: BundleComponents;
}

/** The seam, and where the session tells of another program's save of project.json. */
export interface SessionOptions extends SessionSeam {
  onOutside?: (c: OutsideChange) => void;
  /** An agent's draft may have come, changed or gone (#401): the project isn't read for it. */
  onDrafts?: () => void;
  /** Only the initial read contributes component sources to the opening copy. */
  opening?: OpeningSources;
}

/** Events within this long of each other become one reload. */
export const RELOAD_DEBOUNCE_MS = 150;
/** The folder of agents' drafts (agent-drafts.ts), as the watch names it. */
const DRAFTS = `${LOCAL_DIR}/drafts`;
/** Pauses before each retry of a failed folder watch; after the last one watching stays off. */
const WATCH_RETRY_MS = [200, 800, 2000];

/** The prefs the page gets (see `ProjectPayload.prefs`): undefined when project.json couldn't be read. */
export function prefsOf(json: unknown): Record<string, unknown> | undefined {
  if (typeof json !== "object" || json === null || Array.isArray(json)) return undefined;
  const prefs = (json as { prefs?: unknown }).prefs;
  return typeof prefs === "object" && prefs !== null && !Array.isArray(prefs)
    ? { ...(prefs as Record<string, unknown>) }
    : {};
}

/** Checked audio files by id. A denial carries only a diagnostic, never an unchecked path. */
function audioFilesOf(loaded: LoadedProject): Map<string, WaveformSource> {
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

/** Relative asset paths (posix style) the project lists, for deciding which file events matter. */
function assetPaths(json: unknown): string[] {
  const assets = (json as { assets?: unknown } | null)?.assets;
  if (!Array.isArray(assets)) return [];
  const out: string[] = [];
  for (const a of assets) {
    const path = (a as { path?: unknown } | null)?.path;
    if (typeof path === "string") out.push(path.split(sep).join("/").replace(/^\.\//, ""));
  }
  return out;
}

const withPrefs = (json: unknown): { prefs?: Record<string, unknown> } => {
  const prefs = prefsOf(json);
  return prefs ? { prefs } : {};
};

export class ProjectSession {
  private closed = false;
  private watcher: FolderWatch | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private changed = new Set<string>();
  private running = false;
  private assets = new Set<string>();
  /** Those of the draft whose picture was asked for last (`follow`). */
  private followed = new Set<string>();
  private problems: Problem[] = [];
  /** The audio assets' files, by asset id, as the last readable project.json declared them
      (inside the folder: `loadProjectFolder` checked them). */
  private waves = new WaveformFiles();
  private send: (p: ProjectPayload) => void = () => {};
  /** The app's own writes to project.json that have finished (`noteWrite`); see `ProjectPayload.writes`. */
  private writes = 0;
  /** `writes` as of the last payload that read the files: the writes the page has a read after. */
  private readWrites = 0;
  /** `writes` as of the app's own last write: only those owe the page a read (see `flush`). */
  private ownWrites = 0;
  /** The write count a failed reload was last tried again for (once per count). */
  private retriedFor = -1;
  /** project.json as the history accounts for it: the last good bytes read, or the app's own
      last write; null until a good version was read. */
  private known: Buffer | null = null;
  private ownDocument: Buffer | null = null;

  /** Undo may reformat a number while restoring its value. Only the exact
      bytes written by this session qualify for that comparison. */
  lastOwnDocument(): Buffer | null {
    return this.ownDocument;
  }
  private readonly onOutside: (c: OutsideChange) => void;
  private readonly onDrafts: () => void;

  private readonly io: FileIo;
  private readonly watchFn: WatchFolder;
  private readonly bundle: BundleComponents | undefined;

  private constructor(
    readonly dir: string,
    seam: SessionOptions,
  ) {
    this.onOutside = seam.onOutside ?? (() => {});
    this.onDrafts = seam.onDrafts ?? (() => {});
    this.io = ioOf(seam.io);
    this.watchFn = seam.watch ?? watchFolder;
    this.bundle = seam.bundle;
  }

  /** Reads the folder through the seam (`bytes`: project.json as already read). */
  private load(bytes?: LoadOptions["bytes"], opening?: OpeningSources): Promise<LoadedProject> {
    const bundle = this.bundle ?? bundleComponents;
    return loadProjectFolder(this.dir, {
      io: this.io,
      bundle: opening ? (dir) => bundle(dir, undefined, opening) : bundle,
      ...(bytes !== undefined ? { bytes } : {}),
    });
  }

  /** project.json's bytes as the open read them (null when it couldn't be read): the open's
      snapshot holds these, never a later read. */
  openedBytes: Buffer | null = null;

  private start(loaded: LoadedProject, send: (p: ProjectPayload) => void): void {
    this.send = send;
    this.openedBytes = loaded.bytes ?? null;
    if (loaded.bytes && isGoodProject(loaded.bytes)) this.known = loaded.bytes;
    this.remember(loaded);
    const err = this.startWatcher();
    if (err !== undefined) void this.onWatchError(err);
    this.watchParent();
  }

  /**
   * Watches the folder's parent for the folder's own name, so a rename or removal of the folder
   * is "gone". On Windows a watch on the folder itself never hears of its rename. Only checks
   * whether the folder is still there: the parent also hears of every write inside it (the
   * folder's modified time), which must not cause reloads. Best effort: if the parent cannot be
   * watched, the folder's own watch still sees most of it.
   */
  private watchParent(): void {
    const name = basename(this.dir);
    try {
      const w = this.watchFn(dirname(this.dir), false, (n) => {
        if (n === null || n === name) void this.checkGone();
      });
      w.onError(() => {
        w.close();
        if (this.parentWatcher === w) this.parentWatcher = undefined;
      });
      this.parentWatcher = w;
    } catch {
      // not watchable (permissions, a system limit): the folder's own watch remains
    }
  }
  private parentWatcher: FolderWatch | undefined;

  private async checkGone(): Promise<void> {
    if (this.closed || this.gone) return;
    if (!(await exists(this.io, this.dir, "dir"))) this.goneNow();
  }

  private remember(loaded: LoadedProject): void {
    this.problems = loaded.problems;
    // A broken project.json keeps the asset list we had.
    if (loaded.json !== null) {
      this.assets = new Set(assetPaths(loaded.json));
    }
  }

  waveformKey(source: unknown) {
    return this.waves.key(source);
  }

  audioBytes(source: unknown) {
    return this.waves.bytes(source);
  }

  /** Starts the folder watch. Returns the error when the OS refuses (unreadable subfolder, limit). */
  private startWatcher(): unknown {
    try {
      const w = this.watchFn(this.dir, true, (name) => this.onEvent(name));
      w.onError((e) => void this.onWatchError(e));
      this.watcher = w;
      return undefined;
    } catch (e) {
      return e ?? new Error("unknown");
    }
  }

  private onEvent(name: string | null): void {
    if (this.closed) return;
    // No name, or the watched folder itself: something big happened; reload and look.
    const rel = name === null || name === "" ? null : name.split(sep).join("/");
    // the folders too: they can come and go whole
    if (rel === null || rel === LOCAL_DIR || rel === DRAFTS || rel.startsWith(`${DRAFTS}/`))
      this.tellDrafts();
    if (rel !== null && !this.matters(rel)) return;
    this.changed.add(rel ?? "project.json");
    this.schedule();
  }

  /** Tells of the drafts once for all events of one debounce, however long they go on. */
  private tellDrafts(): void {
    this.draftsTimer ??= setTimeout(() => {
      this.draftsTimer = undefined;
      this.onDrafts();
    }, RELOAD_DEBOUNCE_MS);
  }
  private draftsTimer: ReturnType<typeof setTimeout> | undefined;

  private matters(rel: string): boolean {
    return (
      rel === "project.json" ||
      rel.startsWith("components/") ||
      this.assets.has(rel) ||
      this.followed.has(rel)
    );
  }

  /** A draft's document is drawn beside the project (#401): the files only it uses matter too,
      until another one is followed, or null: the review closed. */
  follow(json: unknown): void {
    this.followed = new Set(assetPaths(json));
  }

  private schedule(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      // the running reload schedules another when it ends
      if (!this.running) this.reading = this.flush();
    }, RELOAD_DEBOUNCE_MS);
  }

  /**
   * The watch failed. A missing folder is "gone". Otherwise retry a few times with a growing
   * pause (never rescanning in a tight loop); if it still fails, say so once and stop.
   */
  private async onWatchError(cause: unknown): Promise<void> {
    if (this.closed || this.gone) return;
    this.watcher?.close();
    this.watcher = undefined;
    if (!(await exists(this.io, this.dir, "dir"))) return this.goneNow();
    if (this.watchFails >= WATCH_RETRY_MS.length) {
      this.stopWatching();
      const reason = cause instanceof Error ? cause.message : String(cause);
      this.report(
        say`Kinetic can't watch this folder for changes: ${quoted(reason)}. Reopen the project to try again.`,
        [],
      );
      return;
    }
    const delay = WATCH_RETRY_MS[this.watchFails++] ?? 1000;
    if (this.retryTimer !== undefined) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      if (this.closed || this.gone) return;
      const err = this.startWatcher();
      if (err !== undefined) void this.onWatchError(err);
      else {
        this.changed.add("project.json"); // look again: we may have missed changes
        this.tellDrafts();
        this.schedule();
      }
    }, delay);
  }
  private watchFails = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;

  /** Tells the UI about a problem; no load, so the last good project stays on screen. */
  private report(message: Sentence, changed: string[]): void {
    this.send({
      dir: this.dir,
      name: basename(this.dir),
      load: null,
      problems: [
        ...this.problems.filter((p) => p.message !== message),
        { severity: "error", code: "schema", message, path: [] },
      ],
      changed,
      reason: "reload",
    });
  }

  private goneNow(): void {
    if (this.closed || this.gone) return;
    this.gone = true;
    this.stopWatching();
    this.send({
      dir: this.dir,
      name: basename(this.dir),
      load: null,
      problems: this.problems,
      changed: [],
      reason: "gone",
    });
    this.onDrafts(); // its drafts went too, and nothing is watched from here on
  }
  private gone = false;

  private stopWatching(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    if (this.draftsTimer !== undefined) clearTimeout(this.draftsTimer);
    this.draftsTimer = undefined;
    if (this.retryTimer !== undefined) clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.watcher?.close();
    this.watcher = undefined;
    this.parentWatcher?.close();
    this.parentWatcher = undefined;
  }

  /** The agent notes looked at (agent-write.ts), by id, the ones there at open first: a note names
      one change, once. */
  private readonly seenNotes = new Set<string>();
  private readonly unseen = (notes: readonly AgentNote[]) =>
    notes.filter((n) => !this.seenNotes.has(n.id));
  private see(notes: readonly AgentNote[]): void {
    for (const n of notes) this.seenNotes.add(n.id);
  }

  /**
   * project.json read as `bytes` (under the writes' lock), with the agent notes there then: another
   * program's save when they are not the bytes kept. A valid one becomes the bytes kept and, when
   * it changed a value, one numbered outside change, or one for each write of agents from another
   * process (`kinetic apply`) when their notes account for all of it; an invalid one changes
   * nothing here (the reload reports it). Gives the values touched, or null when none was told.
   */
  private async observe(bytes: Buffer, notes: readonly AgentNote[]): Promise<Touched[] | null> {
    if (this.closed || this.gone) return null;
    const was = this.known;
    if (was?.equals(bytes)) {
      this.see(notes); // written and taken back since: no change, now or later
      return null;
    }
    if (!isGoodProject(bytes)) return null;
    const steps = was && (await agentSteps(this.dir, this.unseen(notes), was, bytes, this.io));
    // still under the writes' lock: nothing else read or wrote meanwhile, but the session may
    // have closed
    if (this.closed || this.gone) return null;
    this.see(notes);
    this.ownDocument = null;
    this.known = bytes;
    if (!was) return null;
    const run = steps?.every((s) => isGoodProject(s.after)) ? steps : null;
    const touched: Touched[] = [];
    for (const step of run ?? [{ before: was, after: bytes }]) {
      const change = outsideChangeOf(step.before, step.after, run !== null);
      if (!change) continue;
      touched.push(...change.touched);
      this.onOutside({ ...step, ...change, write: ++this.writes });
    }
    return touched.length > 0 ? touched : null;
  }

  /** Reads project.json under the writes' lock and looks at it; null when it can't be read. */
  private readProject(
    changed: readonly string[],
  ): Promise<{ bytes: Buffer | ProjectError | null; writes: number }> {
    const reader = projectFileReader(this.dir, this.io);
    let unusable: ProjectError | null = null;
    return whileNoWrite(this.dir, reader, async () => {
      const look = async () => ({
        // the load reports one that can't be read
        bytes: await readWithRetry(reader, join(this.dir, "project.json")).catch((e) => {
          unusable = e instanceof ProjectError && e.openCause === "asar" ? e : null;
          return null;
        }),
        notes: await readAgentNotes(this.dir, this.io),
      });
      let { bytes, notes } = await look();
      // a newest note that doesn't end at these bytes: an agent's write may be between its note and
      // its rename, or have landed since the read. Read both again between writes
      const last = this.unseen(notes).at(-1);
      if (bytes && last && last.after !== hashOf(bytes)) {
        // but a component's reload has no need to wait for that write: its own reload tells it
        if (!changed.includes("project.json") && this.known?.equals(bytes))
          return { bytes, writes: this.writes };
        ({ bytes, notes } = await withWriteLock(this.dir, look, {
          io: this.io,
          signal: this.closing.signal,
        }).catch(() => ({ bytes, notes })));
      }
      if (bytes) await this.observe(bytes, notes);
      return { bytes: bytes ?? unusable, writes: this.writes };
    });
  }

  /**
   * What a write of the app's own tells the session, under the writes' lock (`WriteWatch`): the
   * file as it read it (another program's save is told first), then the bytes it wrote, which
   * become the bytes kept and give the write its number.
   */
  writeWatch(): WriteWatch {
    return {
      read: async (bytes) => {
        const told = await this.observe(bytes, await readAgentNotes(this.dir, this.io));
        // a reload reads after this one's numbers, even if the watch misses the save
        if (told && !this.closed && !this.gone) {
          this.changed.add("project.json");
          this.schedule();
        }
        return told;
      },
      wrote: (bytes) => {
        this.ownDocument = bytes;
        this.known = bytes;
        return this.noteWrite();
      },
    };
  }

  private async flush(): Promise<void> {
    if (this.closed || this.gone) return;
    this.running = true;
    let changedNow: string[] = [];
    try {
      changedNow = [...this.changed].sort();
      const changed = changedNow;
      this.changed.clear();
      if (!(await exists(this.io, this.dir, "dir"))) return this.goneNow();
      // counted as project.json is read, under the writes' lock: a write that ends after it makes
      // this payload count as older, and noteWrite has already asked for the reload that reads it
      const { bytes, writes } = await this.readProject(changed);
      if (this.closed) return;
      const loaded = await this.load(bytes);
      const load = await buildEditorLoad(loaded);
      const waveSources = load ? await this.waves.refresh(audioFilesOf(loaded)) : undefined;
      if (this.closed || this.gone) return;
      this.remember(loaded);
      this.watchFails = 0;
      this.readWrites = writes;
      this.send({
        dir: this.dir,
        name: basename(this.dir),
        load,
        problems: loaded.problems,
        changed,
        reason: "reload",
        ...(waveSources ? { waveSources } : {}),
        ...withPrefs(loaded.json),
        writes,
      });
    } catch (e) {
      // A reload that throws is reported. It is tried once more only when the page is owed a read
      // after one of the app's writes (it may be holding back prefs read before it); otherwise
      // the next file change tries again.
      if (this.closed) return;
      if (!(await exists(this.io, this.dir, "dir"))) return this.goneNow();
      const why = e instanceof Error ? e.message : String(e);
      this.report(say`Couldn't reload the project: ${quoted(why)}`, changedNow);
      if (this.ownWrites > this.readWrites && this.retriedFor !== this.ownWrites) {
        this.retriedFor = this.ownWrites;
        this.changed.add("project.json");
      }
    } finally {
      this.running = false;
      if (!this.closed && !this.gone && this.changed.size > 0) this.schedule();
    }
  }

  /** Opens `dir`. Rejects with a message fit to show the user when it cannot be opened. */
  static async open(
    dir: string,
    send: (p: ProjectPayload) => void,
    seam: SessionOptions = {},
  ): Promise<ProjectSession> {
    const abs = resolve(dir);
    const session = new ProjectSession(abs, seam);
    const io = session.io;
    if (!(await present(io, abs, "dir", abs)))
      throw new ProjectError("This folder doesn't exist", "missing");
    if (!(await present(projectFileReader(abs, io), join(abs, "project.json"), "file", abs))) {
      throw new ProjectError("No project.json in this folder", "noProjectJson");
    }
    let loaded: LoadedProject;
    let load: Awaited<ReturnType<typeof buildEditorLoad>>;
    try {
      loaded = await session.load(undefined, seam.opening);
      load = await buildEditorLoad(loaded);
    } catch (e) {
      throw projectFsError(e, abs) ?? e;
    }
    // the notes already there name changes made before this open: never ones the session tells
    // (read after the load, so a note written meanwhile is marked too: outside, the safe side)
    session.see(await readAgentNotes(abs, io));
    const waveSources = await session.waves.refresh(audioFilesOf(loaded));
    session.start(loaded, send);
    send({
      dir: abs,
      name: basename(abs),
      load,
      problems: loaded.problems,
      changed: [],
      reason: "open",
      waveSources,
      ...withPrefs(loaded.json),
      writes: 0,
    });
    return session;
  }

  /** A reload that started before this write can finish after it, while bundling components. */
  get latestWrite(): number {
    return this.writes;
  }

  /**
   * The app has just written project.json (an operation, its undo or redo): numbers the write
   * and asks for a reload, which reads the file after it. So a payload read before the write
   * (its `writes` is lower) is followed by one read after it even if the watcher misses the
   * event; a reload that fails then is tried once more (see `flush`).
   */
  noteWrite(): number {
    this.ownWrites = ++this.writes;
    if (!this.closed && !this.gone) {
      this.changed.add("project.json");
      this.schedule();
    }
    return this.writes;
  }

  private readonly closing = new AbortController();
  /** The last reload started. */
  private reading: Promise<void> = Promise.resolve();

  /** After `close`: resolves once a reload under way has let go of the folder's files and lock. */
  whenRead(): Promise<void> {
    return this.reading;
  }

  close(): void {
    this.closed = true;
    this.closing.abort(); // never waits on for another Kinetic's write
    this.waves.close();
    this.stopWatching();
  }

  /** Whether any watch is open: the folder's own, or its parent's (see watchParent). */
  get isWatching(): boolean {
    return this.watcher !== undefined || this.parentWatcher !== undefined;
  }

  /**
   * Tests only: closes the folder's own watch and leaves the parent's, as Windows effectively
   * does for the folder's rename, so Linux runs prove the parent watch too.
   */
  closeFolderWatchForTest(): void {
    this.watcher?.close();
    this.watcher = undefined;
  }

  get isClosed(): boolean {
    return this.closed;
  }
}
