/**
 * Snapshots (plan Task 21, spec §4.5): protection against mistakes, not saving (every edit is
 * saved as it happens). `<project>/.kinetic/snapshots/<time>/` holds `project.json` and the text
 * files of `components/` (never the assets, never a binary file among the components). New copies
 * include a manifest of the content digest, paths deliberately omitted and the number of
 * observed edits. The manifest is published atomically and never restored into the project.
 *
 * One is taken when a project opens (`take`), at most one every `SNAPSHOT_EVERY_MS` while edits
 * happen, and one just before a migration write (both `beforeWrite`, which the writer calls once
 * a change is known to be written, with the bytes it read). The newest N are kept
 * (`kinetic.project.snapshotsKept`, project-local); older ones, and copies an ended run left half
 * made, are removed after each new one (for a restore, only after the change commits).
 * Only folders named as snapshots are ever removed, and a
 * link is never followed: not into `.kinetic`, `snapshots/` or `components/`, and never when
 * pruning.
 *
 * One the newest snapshot already holds exactly is not taken again, so opening an unchanged
 * project many times never pushes the older, different ones out.
 *
 * **Order is a number, never the clock.** A snapshot's name starts with its number, one more than
 * the highest there (`000042-<UTC time>`; the time is for people reading the folder). The owner's
 * machines switch between Windows and Linux, whose clocks can differ by hours: ordered by time, a
 * new snapshot taken with the clock behind would sort oldest and be pruned at once. The 10-minute
 * spacing counts time passed (`elapsed`, a monotonic clock), not the wall clock, for the same
 * reason.
 *
 * A snapshot is made in a `.partial-<pid>-<random>` folder, then renamed to its name (the next
 * number when another window took that one first), so a half-made copy is never listed; one left
 * by a run that ended mid-copy is removed once its process is gone (a running one may be another
 * window's copy in progress), never judged by a clock. A failed copy stops only a restore, which requires a backup.
 * Otherwise `take` and `beforeWrite` never reject; the reason goes to `onFailure` (main shows it as
 * one Output line), and the next try waits its 10 minutes like a snapshot, so a broken folder
 * gives one line, not one per edit. Components too many or too large to copy (`MAX_SNAPSHOT_FILES`,
 * `MAX_SNAPSHOT_BYTES`) are such a failure.
 */
import { randomBytes } from "node:crypto";
import { basename, join } from "node:path";
import { isAsarName } from "../shared/asar-name.js";
import { CORE_SETTINGS, SNAPSHOTS_KEPT_ID } from "../shared/settings/core.js";
import { resolveValue } from "../shared/settings/define.js";
import { type FileIo, ioOf, isTempName, renameWithRetry, TargetChanged } from "./atomic-file.js";
import type { OpeningSources } from "./bundle-components.js";
import { pidAlive } from "./export-partial.js";
import { reasonOf } from "./keyed-file.js";
import {
  ensureLocalFolder,
  ensurePlainFolder,
  kindOf,
  LOCAL_DIR,
  NotAFolderError,
} from "./project-local.js";
import { snapshotDigest } from "./snapshot-digest.js";
import { AsarPathError } from "./way-out.js";

/** At most one snapshot this often while edits happen (spec §4.5). */
export const SNAPSHOT_EVERY_MS = 10 * 60 * 1000;
/** The snapshots' folder in `.kinetic`. */
export const SNAPSHOTS_DIR = "snapshots";

/**
 * The file steps a snapshot of a project like the examples takes, one after another (about 35:
 * the .kinetic folders, a look, size and read of each component, a folder look and write of
 * each copy, the rename, the prune), with room: each is slowed in the slow-disk mode.
 */
export const SNAPSHOT_STEPS = 50;
/** A file of components/ larger than this is left out (no component is this big as text). */
export const MAX_TEXT_BYTES = 4 * 1024 * 1024;
/** A snapshot holds at most this many files and bytes in all; a project past them gets none (one
    Output line), rather than filling the disk with copies. */
export const MAX_SNAPSHOT_FILES = 2000;
export const MAX_SNAPSHOT_BYTES = 64 * 1024 * 1024;

const MANIFEST = ".snapshot.json";
interface Manifest {
  digest: string;
  skipped: string[];
  edits: number | null;
}
const PARTIAL = ".partial-";
/** A snapshot's folder name: its number (6 digits or more), then its UTC time. */
const NAME = /^(\d{6,})-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/;

/** The folder name of the snapshot numbered `n`, taken at `ms`: the number, then the UTC time
    with no `:` (Windows). */
export function snapshotName(n: number, ms: number): string {
  return `${String(n).padStart(6, "0")}-${new Date(ms).toISOString().replace(/[:.]/g, "-")}`;
}

/** A snapshot name's number (NaN for any other name). */
const numberOf = (name: string): number => Number(NAME.exec(name)?.[1] ?? Number.NaN);

/** A round trip rejects dates that roll over (such as February 30). */
function snapshotTime(name: string): number {
  const iso = name.slice(name.indexOf("-") + 1).replace(/T(\d\d)-(\d\d)-(\d\d)-/, "T$1:$2:$3.");
  const time = Date.parse(iso);
  return Number.isFinite(time) && snapshotName(numberOf(name), time) === name ? time : Number.NaN;
}

const KEPT = CORE_SETTINGS.find((d) => d.id === SNAPSHOTS_KEPT_ID);

/** How many snapshots to keep, from the project's project-local prefs (an invalid value: 30). */
export function snapshotsKeptOf(values: Readonly<Record<string, unknown>>): number {
  if (!KEPT) throw new Error(`${SNAPSHOTS_KEPT_ID} is not declared`);
  return resolveValue(KEPT, values[SNAPSHOTS_KEPT_ID], SNAPSHOTS_KEPT_ID in values).value as number;
}

/** Sorts names oldest first: by their number (never by the time in them). */
const byAge = (a: string, b: string): number => numberOf(a) - numberOf(b);

/** The snapshots of the project in `projectDir`, oldest first (none when there is no folder). */
export async function listSnapshots(
  projectDir: string,
  io: Partial<FileIo> = {},
): Promise<string[]> {
  const dir = join(projectDir, LOCAL_DIR, SNAPSHOTS_DIR);
  let names: string[];
  try {
    if ((await kindOf(io, join(projectDir, LOCAL_DIR))) !== "dir") return [];
    if ((await kindOf(io, dir)) !== "dir") return [];
    names = await ioOf(io).readdir(dir);
  } catch {
    return [];
  }
  return names.filter((n) => NAME.test(n)).sort(byAge);
}

/** Why a snapshot was taken (for the log). */
export type SnapshotWhy = "open" | "edit" | "upgrade" | "restore";

export type SnapshotResult = { ok: true; name: string } | { ok: false; reason: string };

/** What the snapshots work through: the file steps and the clock (tests give their own). */
export interface SnapshotSeam {
  io?: Partial<FileIo>;
  /** The wall clock, for the time in a name only. */
  now?: () => number;
  /** Time passed, in ms (monotonic): the 10-minute spacing. Default: `performance.now`. */
  elapsed?: () => number;
  /** Whether a process is running: a half-made copy of one that isn't is removed. */
  alive?: (pid: number) => boolean;
}

export interface SnapshotOptions extends SnapshotSeam {
  /** How many to keep (the setting's value now). */
  kept: () => number;
  /** A snapshot couldn't be taken (or, `prune`, the old ones couldn't be removed): the plain
      reason, once per try. */
  onFailure?: (reason: string, why: SnapshotWhy | "prune") => void;
}

const UTF8 = new TextDecoder("utf-8", { fatal: true });

/** Text: UTF-8 with no NUL byte (a binary file among the components is left out). */
function isText(bytes: Buffer): boolean {
  if (bytes.includes(0)) return false;
  try {
    UTF8.decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/** A snapshot's files by their path inside it ("project.json", "components/lib/easing.ts"). */
type Files = Map<string, Buffer>;

const folded = (path: string) => path.normalize("NFC").toLowerCase();

/** The opening build already sees the names in components/ and reads every
    imported source. Keep those bytes until the copy runs. Never delay opening
    to read unrelated files, and never turn a snapshot limit into a build error. */
export class OpeningComponents implements OpeningSources {
  readonly maxBytes = MAX_TEXT_BYTES;
  private names?: Set<string>;
  private readonly sources = new Map<string, Buffer | null>();
  private readonly spellings = new Map<string, string>();
  private total = 0;
  private exceeded = false;

  listed(names: readonly string[]): void {
    // Empty directories and temporary names don't count. For an unusually large
    // listing, leave support files to the normal walk instead of keeping a second
    // unbounded index. The actual inputs are always retained separately.
    if (names.length <= MAX_SNAPSHOT_FILES * 2) this.names = new Set(names);
  }

  read(file: string, bytes: Buffer | null): void {
    if (!file.startsWith("components/") || this.sources.has(file) || this.exceeded) return;
    if (file.split("/").some((part) => !part || part === "." || part === ".." || isTempName(part)))
      return;
    const data = bytes && bytes.length <= this.maxBytes && isText(bytes) ? bytes : null;
    this.total += data?.length ?? 0;
    if (this.total > MAX_SNAPSHOT_BYTES || this.sources.size >= MAX_SNAPSHOT_FILES * 2) {
      this.exceeded = true;
      this.sources.clear();
      return;
    }
    this.sources.set(file, data);
    for (let path = file; path; path = path.substring(0, path.lastIndexOf("/")))
      this.spellings.set(folded(path), path);
  }

  inputs(): ReadonlyMap<string, Buffer | null> {
    if (this.exceeded) throw new TooBig("The opening components exceed the snapshot limits");
    return this.sources;
  }

  /** An input already accounted for, or a name added since the initial listing. */
  skip(folder: string, name: string): boolean {
    return (
      this.sources.has(`${folder}/${name}`) ||
      (folder === "components" && !!this.names && !this.names.has(name))
    );
  }

  spelling(path: string): string | undefined {
    return this.spellings.get(folded(path));
  }

  release(): void {
    this.names?.clear();
    this.sources.clear();
    this.spellings.clear();
  }
}

/** An error that means another run got there first (a name taken, a folder already gone). */
const raced = (e: unknown) => {
  const code = (e as NodeJS.ErrnoException | null)?.code;
  return code === "ENOENT" || code === "EEXIST" || code === "ENOTEMPTY" || code === "EPERM";
};

export class ProjectSnapshots {
  private readonly io: FileIo;
  private readonly now: () => number;
  private readonly elapsed: () => number;
  private readonly alive: (pid: number) => boolean;
  private readonly local: string;
  private readonly folder: string;
  /** When the last snapshot was tried (taken, the same as the newest, or failed); none yet:
      -Infinity. */
  private lastTry = Number.NEGATIVE_INFINITY;
  /** One snapshot at a time, in the order asked. */
  private queue: Promise<unknown> = Promise.resolve();
  private edits = 0;
  private publishedAt = 0;

  constructor(
    private readonly projectDir: string,
    private readonly o: SnapshotOptions,
  ) {
    this.io = ioOf(o.io);
    this.now = o.now ?? Date.now;
    this.elapsed = o.elapsed ?? (() => performance.now());
    this.alive = o.alive ?? pidAlive;
    this.local = join(projectDir, LOCAL_DIR);
    this.folder = join(this.local, SNAPSHOTS_DIR);
  }

  /** Called after a successful edit. A queued copy counts only the edits already made
      when it was requested. Failed and duplicate copies leave the count alone. */
  edited(): void {
    this.edits++;
  }

  /** The browser uses publication order, even if the system clock changed. No count is
      available for legacy copies or changes made while this project was closed. */
  async list(): Promise<{ name: string; time: number; edits: number | null }[]> {
    await this.whenIdle();
    const rows = [];
    for (const name of (await listSnapshots(this.projectDir, this.io)).reverse()) {
      const time = snapshotTime(name);
      const dir = join(this.folder, name);
      if (!Number.isFinite(time) || (await kindOf(this.io, dir)) !== "dir") continue;
      const edits = (await this.manifest(dir).catch(() => null))?.edits ?? null;
      rows.push({ name, time, edits });
    }
    return rows;
  }

  private async manifest(dir: string): Promise<Manifest | null> {
    const path = join(dir, MANIFEST);
    if ((await kindOf(this.io, path)) === "missing") return null; // created before Task 42
    const st = await this.io.lstat(path);
    if (!st.isFile() || st.size > MAX_TEXT_BYTES) throw new Error("Invalid snapshot manifest");
    const data = await this.io.readFile(path);
    if (data.length > MAX_TEXT_BYTES) throw new Error("Oversized snapshot manifest");
    const meta: Partial<Manifest> = JSON.parse(data.toString());
    if (
      !meta ||
      typeof meta.digest !== "string" ||
      !Array.isArray(meta.skipped) ||
      meta.skipped.length > MAX_SNAPSHOT_FILES ||
      !meta.skipped.every((path) => typeof path === "string") ||
      !(
        meta.edits === null ||
        (typeof meta.edits === "number" && Number.isSafeInteger(meta.edits) && meta.edits >= 0)
      )
    )
      throw new Error("Invalid snapshot manifest");
    return { digest: meta.digest, skipped: meta.skipped, edits: meta.edits };
  }

  /** Read only an exact member of this project's published snapshots. Never restore
      part of a damaged copy: a missing file would be mistaken for a deletion. */
  async read(name: string): Promise<Files> {
    const { files, skipped } = await this.readCopy(name);
    if (skipped.length) {
      // A file that was too large or binary may now be ordinary source. Its absence
      // from this copy cannot authorize deleting it or any file under an omitted link.
      const paths = new Set(skipped);
      for (const path of (await this.current()).keys()) {
        for (let prefix = path; prefix; prefix = prefix.substring(0, prefix.lastIndexOf("/"))) {
          if (paths.has(prefix)) throw new Error("The snapshot omitted a current component");
        }
      }
    }
    return files;
  }

  private async readCopy(name: string) {
    if (
      !Number.isFinite(snapshotTime(name)) ||
      !(await listSnapshots(this.projectDir, this.io)).includes(name)
    )
      throw new Error("Unknown snapshot");
    const dir = join(this.folder, name);
    if ((await kindOf(this.io, dir)) !== "dir") throw new Error("Invalid snapshot folder");
    for (const entry of await this.io.readdir(dir)) {
      if (entry === "project.json" || entry === "components") continue;
      if (entry !== MANIFEST) throw new Error("Unexpected snapshot entry");
    }
    const meta = await this.manifest(dir);
    const files = await this.filesOf(dir, "snapshot");
    const skipped = meta?.skipped ?? [];
    const digest = snapshotDigest(files, skipped);
    if (meta && digest !== meta.digest) throw new Error("Snapshot contents have changed");
    return { files, skipped, digest };
  }

  /** The live bytes used to plan and verify a restore, including malformed project.json
      during crash recovery. Assets and binary component files stay outside the plan. */
  current(): Promise<Files> {
    return this.filesOf(this.projectDir, "restore");
  }

  /**
   * Takes a snapshot now: of `bytes` as project.json (what the writer read), else of the file as
   * it is. When the newest snapshot already holds exactly these files, none is added (opening an
   * unchanged project thirty times keeps the older, different ones); the answer names it. Never
   * rejects.
   */
  take(why: SnapshotWhy, bytes?: Buffer, opening?: OpeningComponents): Promise<SnapshotResult> {
    this.lastTry = this.elapsed();
    const atEdit = this.edits;
    const run = this.queue.then(() => this.takeNow(why, bytes, atEdit, opening));
    this.queue = run.catch(() => {});
    return run;
  }

  /**
   * Called by the writer just before it writes a change, with the bytes of project.json it read:
   * takes a snapshot of them before a migration write (`upgrade`), or when the last one is 10
   * minutes old. Resolves once it is taken (or failed, or not due). Never rejects.
   */
  async beforeWrite(w: { bytes: Buffer; upgrade: boolean }): Promise<void> {
    if (w.upgrade) await this.take("upgrade", w.bytes);
    else await this.whenDue(w.bytes);
  }

  /** Code-only edits have no document preimage. Capture the completed code write
      and read project.json from disk, on the same schedule as document edits. */
  afterCodeWrite(): Promise<void> {
    this.edited();
    return this.whenDue();
  }

  private async whenDue(bytes?: Buffer): Promise<void> {
    if (this.elapsed() - this.lastTry >= SNAPSHOT_EVERY_MS) await this.take("edit", bytes);
  }

  /** Resolves once every snapshot asked for so far has ended. */
  whenIdle(): Promise<void> {
    return this.queue.then(() => {});
  }

  private async takeNow(
    why: SnapshotWhy,
    bytes: Buffer | undefined,
    atEdit: number,
    opening?: OpeningComponents,
  ): Promise<SnapshotResult> {
    const at = this.now();
    const partial = join(this.folder, `${PARTIAL}${process.pid}-${randomBytes(4).toString("hex")}`);
    let made = false;
    let name: string;
    try {
      await ensureLocalFolder(this.io, this.local);
      await ensurePlainFolder(this.io, this.folder);
      const skipped: string[] = [];
      const files = await this.filesOf(
        this.projectDir,
        why === "restore" ? "restore" : "copy",
        bytes,
        skipped,
        why === "open" ? opening : undefined,
      );
      const digest = snapshotDigest(files, skipped);
      const newest = (await listSnapshots(this.projectDir, this.io)).at(-1);
      if (newest !== undefined) {
        // A damaged or unreadable newest copy must not suppress a fresh backup.
        const previous = await this.readCopy(newest).catch(() => null);
        if (previous?.digest === digest) return { ok: true, name: newest };
      }
      await this.io.mkdir(partial, false);
      made = true;
      for (const [path, data] of files) {
        const parts = path.split("/");
        for (let i = 1; i < parts.length; i++) {
          const dir = join(partial, ...parts.slice(0, i));
          if ((await kindOf(this.io, dir)) === "missing") await this.io.mkdir(dir, false);
        }
        await this.io.writeNew(join(partial, ...parts), data);
      }
      const meta: Manifest = { digest, skipped, edits: atEdit - this.publishedAt || null };
      const manifest = JSON.stringify(meta);
      if (Buffer.byteLength(manifest) > MAX_TEXT_BYTES)
        throw new TooBig("Snapshot manifest is too large");
      await this.io.writeNew(join(partial, MANIFEST), manifest);
      name = await this.publish(partial, at);
      this.publishedAt = atEdit;
      made = false;
    } catch (e) {
      if (made) await this.removeTree(partial).catch(() => {});
      return this.failed(e, why);
    } finally {
      opening?.release();
    }
    // Retention may be one. Never discard a good recovery point in favour of
    // a damaged file before its replacement has actually reached disk.
    if (why !== "restore") await this.pruneSafely(name);
    return { ok: true, name };
  }

  /** Prune only once the restored project is on disk. Failed restores leave
      the backup and the original choice available until the next edit. */
  finishRestore(name: string): Promise<void> {
    const run = this.queue.then(() => this.pruneSafely(name));
    this.queue = run;
    return run;
  }

  private async pruneSafely(name: string): Promise<void> {
    try {
      await this.prune(name);
    } catch (e) {
      // the snapshot is there; only older ones stay for now (the next one tries again)
      this.failed(e, "prune");
    }
  }

  private failed(e: unknown, why: SnapshotWhy | "prune"): { ok: false; reason: string } {
    const reason = e instanceof NotAFolderError || e instanceof TooBig ? e.message : reasonOf(e);
    try {
      this.o.onFailure?.(reason, why);
    } catch {
      // telling it must not turn a failed snapshot into a failed edit
    }
    return { ok: false, reason };
  }

  /** Renames the finished `partial` to the next number's name (one more than the highest there,
      also when another window got there first). A busy rename (Windows: an antivirus or the
      indexer holding the new files) is tried again as project writes are. Returns the name. */
  private async publish(partial: string, at: number): Promise<string> {
    for (let tries = 0; ; tries++) {
      const numbers = (await this.io.readdir(this.folder)).map(numberOf).filter(Number.isFinite);
      const name = snapshotName(Math.max(0, ...numbers) + 1, at);
      const to = join(this.folder, name);
      try {
        // another window that takes the name meanwhile stops the retries: the next number
        await renameWithRetry(this.io, partial, to, async () =>
          (await kindOf(this.io, to)) === "missing" ? "same" : "changed",
        );
        return name;
      } catch (e) {
        if (e instanceof TargetChanged && tries < 4) continue;
        if (tries >= 4 || !raced(e) || (await kindOf(this.io, to)) === "missing") throw e;
      }
    }
  }

  /** One set of limits for copy, live comparison and restore. Normal copies skip
      links and oversized components. A restore cannot safely guess what they contain.
      Check sizes before reading, and again in case a file grew while being read. */
  private async filesOf(
    root: string,
    mode: "copy" | "restore" | "snapshot",
    bytes?: Buffer,
    skipped: string[] = [],
    opening?: OpeningComponents,
  ): Promise<Files> {
    const omit = (path: string) => {
      if (skipped.length >= MAX_SNAPSHOT_FILES) throw new TooBig("Too many omitted snapshot files");
      skipped.push(path);
    };
    const files: Files = new Map();
    let total = 0;
    const check = (size: number) => {
      if (files.size >= MAX_SNAPSHOT_FILES || total + size > MAX_SNAPSHOT_BYTES)
        throw new TooBig(
          `the project's components are too many or too large to copy (at most ${MAX_SNAPSHOT_FILES} files and ${MAX_SNAPSHOT_BYTES / 1024 / 1024} MB)`,
        );
    };

    const json = join(root, "project.json");
    if (!bytes || mode !== "copy") {
      const info = await this.io.lstat(json);
      if (!info.isFile()) throw new Error("Expected a plain project.json file");
      check(info.size);
    }
    const document = bytes ?? (await this.io.readFile(json));
    check(document.length);
    files.set("project.json", document);
    total = document.length;

    for (const [path, data] of opening?.inputs() ?? []) {
      if (!data) omit(path);
      else {
        check(data.length);
        files.set(path, data);
        total += data.length;
      }
    }

    const walk = async (dir: string, rel: string): Promise<void> => {
      const names = (await this.io.readdir(dir)).sort();
      for (const name of names) {
        if (isTempName(name)) continue;
        const src = join(dir, name);
        let path = `${rel}/${name}`;
        if (opening?.skip(rel, name)) continue;
        if (isAsarName(name)) {
          if (mode === "snapshot") throw new AsarPathError(path);
          omit(path);
          continue;
        }
        const info = await this.io.lstat(src);
        const original = opening?.spelling(path);
        // A case or normalization change can address the same directory entry.
        // Two listed names remain distinct, even when they are hard links.
        if (original && original !== path && !names.includes(basename(original))) {
          const old = await this.io.lstat(join(dir, basename(original))).catch(() => null);
          if (old?.ino && old.ino === info.ino && old.dev === info.dev) {
            if (opening?.inputs().has(original)) continue;
            path = original;
          }
        }
        if (info.isDirectory()) {
          await walk(src, path);
          continue;
        }
        if (original === path) continue; // now a file, would collide with an input
        if (!info.isFile() || info.size > MAX_TEXT_BYTES) {
          if (mode === "copy") {
            omit(path);
            continue;
          }
          throw new Error("Expected a plain component within the snapshot size limit");
        }
        check(info.size);
        const data = await this.io.readFile(src);
        const size = Math.max(info.size, data.length);
        check(size);
        if (data.length > MAX_TEXT_BYTES || !isText(data)) {
          if (mode === "snapshot" || data.length > MAX_TEXT_BYTES)
            throw new Error("Invalid snapshot component");
          omit(path);
          continue;
        }
        files.set(path, data);
        total += size;
      }
    };
    const components = join(root, "components");
    const kind = await kindOf(this.io, components);
    if (kind === "dir") await walk(components, "components");
    else if (kind !== "missing" && !opening?.spelling("components")) {
      if (mode !== "copy") throw new Error("Expected a plain components folder");
      omit("components");
    }
    // The build may read several modules concurrently.
    skipped.sort();
    return files;
  }

  /** Removes the snapshots past the newest N (never `taken`, the one just made), and half-made
      ones whose process is gone. */
  private async prune(taken: string): Promise<void> {
    const names = await this.io.readdir(this.folder);
    const kept = Math.max(1, Math.floor(this.o.kept()));
    const snaps = names.filter((n) => NAME.test(n)).sort(byAge);
    const old = snaps.slice(0, Math.max(0, snaps.length - kept)).filter((n) => n !== taken);
    const stale = names.filter((n) => {
      const pid = /^\.partial-(\d+)-/.exec(n)?.[1];
      return pid !== undefined && !this.alive(Number(pid));
    });
    for (const n of [...old, ...stale]) await this.removeTree(join(this.folder, n));
  }

  /** Removes `path` and what is in it; a link is removed itself, never followed. One already gone
      (another window pruned it) is fine. */
  private async removeTree(path: string): Promise<void> {
    try {
      const kind = await kindOf(this.io, path);
      if (kind === "missing") return;
      if (kind !== "dir") {
        await this.io.unlink(path);
        return;
      }
      for (const name of await this.io.readdir(path)) await this.removeTree(join(path, name));
      await this.io.rmdir(path);
    } catch (e) {
      if ((e as NodeJS.ErrnoException | null)?.code !== "ENOENT") throw e;
    }
  }
}

/** The components are too many or too large for a snapshot (its message is the reason). */
class TooBig extends Error {}
