/**
 * Snapshots (plan Task 21, spec §4.5): protection against mistakes, not saving (every edit is
 * saved as it happens). `<project>/.kinetic/snapshots/<time>/` holds `project.json` and the text
 * files of `components/` (never the assets, never a binary file among the components).
 *
 * One is taken when a project opens (`take`), at most one every `SNAPSHOT_EVERY_MS` while edits
 * happen, and one just before a migration write (both `beforeWrite`, which the writer calls once
 * a change is known to be written, with the bytes it read). The newest N are kept
 * (`kinetic.project.snapshotsKept`, project-local); older ones, and copies an ended run left half
 * made, are removed after each new one. Only folders named as snapshots are ever removed, and a
 * link is never followed: not into `.kinetic`, `snapshots/` or `components/`, and never when
 * pruning.
 *
 * One the newest snapshot already holds exactly is not taken again, so opening an unchanged
 * project many times never pushes the older, different ones out.
 *
 * A snapshot is made in a `.partial-…` folder, then renamed to its time (the next free `-N` when
 * another window took that name first), so a half-made copy is never listed; one left by a run
 * that ended mid-copy is removed once it is an hour old (a younger one may be another window's
 * copy in progress). A snapshot that can't be taken never stops anything: `take` and `beforeWrite`
 * never reject; the reason goes to `onFailure` (main shows it as one Output line), and the next
 * try waits its 10 minutes like a snapshot, so a broken folder gives one line, not one per edit.
 */
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { CORE_SETTINGS, SNAPSHOTS_KEPT_ID } from "../shared/settings/core.js";
import { resolveValue } from "../shared/settings/define.js";
import { type FileIo, ioOf } from "./atomic-file.js";
import { reasonOf } from "./keyed-file.js";
import {
  ensureLocalFolder,
  ensurePlainFolder,
  kindOf,
  LOCAL_DIR,
  NotAFolder,
} from "./project-local.js";

/** At most one snapshot this often while edits happen (spec §4.5). */
export const SNAPSHOT_EVERY_MS = 10 * 60 * 1000;
/** The snapshots' folder in `.kinetic`. */
export const SNAPSHOTS_DIR = "snapshots";
/** A file of components/ larger than this is left out (no component is this big as text). */
export const MAX_TEXT_BYTES = 4 * 1024 * 1024;

const PARTIAL = ".partial-";
/** A snapshot's folder name: its UTC time, `-2`, `-3`, … when one already has that time. */
const NAME = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z(-\d+)?$/;

/** The folder name of a snapshot taken at `ms`: the UTC time, sortable, with no `:` (Windows). */
export function snapshotName(ms: number): string {
  return new Date(ms).toISOString().replace(/[:.]/g, "-");
}

const KEPT = CORE_SETTINGS.find((d) => d.id === SNAPSHOTS_KEPT_ID);

/** How many snapshots to keep, from the project's project-local prefs (an invalid value: 30). */
export function snapshotsKeptOf(values: Readonly<Record<string, unknown>>): number {
  if (!KEPT) throw new Error(`${SNAPSHOTS_KEPT_ID} is not declared`);
  return resolveValue(KEPT, values[SNAPSHOTS_KEPT_ID], SNAPSHOTS_KEPT_ID in values).value as number;
}

/** Sorts names oldest first: by time, then by their `-N`. */
function byAge(a: string, b: string): number {
  const [ta, na] = splitName(a);
  const [tb, nb] = splitName(b);
  return ta < tb ? -1 : ta > tb ? 1 : na - nb;
}
function splitName(name: string): [string, number] {
  const i = name.indexOf("Z");
  const n = name.slice(i + 2);
  return [name.slice(0, i + 1), n === "" ? 1 : Number(n)];
}

/** The snapshots of the project in `projectDir`, oldest first (none when there is no folder). */
export async function listSnapshots(
  projectDir: string,
  io: Partial<FileIo> = {},
): Promise<string[]> {
  const dir = join(projectDir, LOCAL_DIR, SNAPSHOTS_DIR);
  let names: string[];
  try {
    if ((await kindOf(io, dir)) !== "dir") return [];
    names = await ioOf(io).readdir(dir);
  } catch {
    return [];
  }
  return names.filter((n) => NAME.test(n)).sort(byAge);
}

/** Why a snapshot was taken (for the log). */
export type SnapshotWhy = "open" | "edit" | "upgrade";

export type SnapshotResult = { ok: true; name: string } | { ok: false; reason: string };

/** What the snapshots work through: the file steps and the clock (tests give their own). */
export interface SnapshotSeam {
  io?: Partial<FileIo>;
  now?: () => number;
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

function sameFiles(a: Files, b: Files): boolean {
  if (a.size !== b.size) return false;
  for (const [path, bytes] of a) if (!b.get(path)?.equals(bytes)) return false;
  return true;
}

/** An error that means another run got there first (a name taken, a folder already gone). */
const raced = (e: unknown) => {
  const code = (e as NodeJS.ErrnoException | null)?.code;
  return code === "ENOENT" || code === "EEXIST" || code === "ENOTEMPTY" || code === "EPERM";
};

/** A half-made snapshot this old is from a run that ended mid-copy (another window's copy in
    progress is never this old). */
const PARTIAL_STALE_MS = 60 * 60 * 1000;

export class ProjectSnapshots {
  private readonly io: FileIo;
  private readonly now: () => number;
  private readonly local: string;
  private readonly folder: string;
  /** When the last snapshot was tried (taken, the same as the newest, or failed); none yet:
      -Infinity. */
  private lastTry = Number.NEGATIVE_INFINITY;
  /** One snapshot at a time, in the order asked. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly projectDir: string,
    private readonly o: SnapshotOptions,
  ) {
    this.io = ioOf(o.io);
    this.now = o.now ?? Date.now;
    this.local = join(projectDir, LOCAL_DIR);
    this.folder = join(this.local, SNAPSHOTS_DIR);
  }

  /**
   * Takes a snapshot now: of `bytes` as project.json (what the writer read), else of the file as
   * it is. When the newest snapshot already holds exactly these files, none is added (opening an
   * unchanged project thirty times keeps the older, different ones); the answer names it. Never
   * rejects.
   */
  take(why: SnapshotWhy, bytes?: Buffer): Promise<SnapshotResult> {
    this.lastTry = this.now();
    const run = this.queue.then(() => this.takeNow(why, bytes));
    this.queue = run.catch(() => {});
    return run;
  }

  /**
   * Called by the writer just before it writes a change, with the bytes of project.json it read:
   * takes a snapshot of them before a migration write (`upgrade`), or when the last one is 10
   * minutes old. Resolves once it is taken (or failed, or not due). Never rejects.
   */
  async beforeWrite(w: { bytes: Buffer; upgrade: boolean }): Promise<void> {
    if (!w.upgrade && this.now() - this.lastTry < SNAPSHOT_EVERY_MS) return;
    await this.take(w.upgrade ? "upgrade" : "edit", w.bytes);
  }

  /** Resolves once every snapshot asked for so far has ended. */
  whenIdle(): Promise<void> {
    return this.queue.then(() => {});
  }

  private async takeNow(why: SnapshotWhy, bytes: Buffer | undefined): Promise<SnapshotResult> {
    const base = snapshotName(this.now());
    const partial = join(this.folder, `${PARTIAL}${base}-${randomBytes(4).toString("hex")}`);
    let made = false;
    let name: string;
    try {
      await ensureLocalFolder(this.io, this.local);
      await ensurePlainFolder(this.io, this.folder);
      const files: Files = new Map([
        ["project.json", bytes ?? (await this.io.readFile(join(this.projectDir, "project.json")))],
      ]);
      await this.readText(join(this.projectDir, "components"), "components", files);
      const newest = (await listSnapshots(this.projectDir, this.io)).at(-1);
      if (newest !== undefined && sameFiles(files, await this.readSnapshot(newest)))
        return { ok: true, name: newest };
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
      name = await this.publish(partial, base);
      made = false;
    } catch (e) {
      if (made) await this.removeTree(partial).catch(() => {});
      return this.failed(e, why);
    }
    try {
      await this.prune();
    } catch (e) {
      // the snapshot is there; only older ones stay for now (the next one tries again)
      this.failed(e, "prune");
    }
    return { ok: true, name };
  }

  private failed(e: unknown, why: SnapshotWhy | "prune"): { ok: false; reason: string } {
    const reason = e instanceof NotAFolder ? e.message : reasonOf(e);
    try {
      this.o.onFailure?.(reason, why);
    } catch {
      // telling it must not turn a failed snapshot into a failed edit
    }
    return { ok: false, reason };
  }

  /** Renames the finished `partial` to `base`, or `base-2`, `base-3`, … when that time is taken
      (also by another window that got there first). Returns the name. */
  private async publish(partial: string, base: string): Promise<string> {
    for (let tries = 0; ; tries++) {
      const taken = new Set(await this.io.readdir(this.folder));
      let name = base;
      for (let n = 2; taken.has(name); n++) name = `${base}-${n}`;
      try {
        await this.io.rename(partial, join(this.folder, name));
        return name;
      } catch (e) {
        if (
          tries >= 4 ||
          !raced(e) ||
          (await kindOf(this.io, join(this.folder, name))) === "missing"
        )
          throw e;
      }
    }
  }

  /** Reads the text files under `from` (links never followed) into `files`, as `<as>/<path>`. */
  private async readText(from: string, as: string, files: Files): Promise<void> {
    if ((await kindOf(this.io, from)) !== "dir") return;
    for (const name of (await this.io.readdir(from)).sort()) {
      const src = join(from, name);
      const kind = await kindOf(this.io, src);
      if (kind === "dir") await this.readText(src, `${as}/${name}`, files);
      else if (kind === "file") {
        if ((await this.io.lstat(src)).size > MAX_TEXT_BYTES) continue;
        const data = await this.io.readFile(src);
        if (isText(data)) files.set(`${as}/${name}`, data);
      }
    }
  }

  /** The files of snapshot `name` (links never followed). */
  private async readSnapshot(name: string): Promise<Files> {
    const files: Files = new Map();
    const walk = async (dir: string, as: string): Promise<void> => {
      for (const n of await this.io.readdir(dir)) {
        const path = join(dir, n);
        const rel = as === "" ? n : `${as}/${n}`;
        const kind = await kindOf(this.io, path);
        if (kind === "dir") await walk(path, rel);
        else if (kind === "file") files.set(rel, await this.io.readFile(path));
        else files.set(rel, Buffer.alloc(0)); // a link: never the same as a file
      }
    };
    try {
      await walk(join(this.folder, name), "");
    } catch {
      files.clear(); // unreadable (or a link named like one): never the same
    }
    return files;
  }

  /** Removes the snapshots past the newest N, and half-made ones a run that ended left. */
  private async prune(): Promise<void> {
    const names = await this.io.readdir(this.folder);
    const kept = Math.max(1, Math.floor(this.o.kept()));
    const snaps = names.filter((n) => NAME.test(n)).sort(byAge);
    const old = snaps.slice(0, Math.max(0, snaps.length - kept));
    const stale = names.filter((n) => {
      if (!n.startsWith(PARTIAL)) return false;
      const at = timeOfName(n.slice(PARTIAL.length));
      return at !== undefined && this.now() - at >= PARTIAL_STALE_MS;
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

/** The time a snapshot name (or a partial's, past its prefix) starts with; undefined if none. */
function timeOfName(name: string): number | undefined {
  const m = /^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z/.exec(name);
  if (!m) return undefined;
  const t = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`);
  return Number.isNaN(t) ? undefined : t;
}
