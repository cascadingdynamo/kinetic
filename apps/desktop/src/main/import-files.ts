/**
 * Brings files into a project (M4, #436): the one import behind the button, the drop, the command
 * and the agents' tool. It copies each file into the project's assets folder and adds all of them
 * as one batch, which the caller writes through its own write path, so one Undo takes them back.
 * Find File… is the same import for an asset that is there: it gives that one the file (`relink`).
 *
 * What it promises about the disk:
 * - It never replaces a file. A copy is made under a marked temporary name and gets its own name
 *   only where nothing has it, and where no asset waits for a file that is missing.
 * - It removes only what it made: a temporary copy, or a published one when the import fails, and
 *   only while the name still holds that very file and project.json doesn't list it.
 * - A kill leaves a marked temporary file, or a whole copy that nothing lists, which the next
 *   import of the same file uses again. On a drive without hard links it can also leave a line of
 *   text under the copy's name, which names that temporary file (`claimText`). A later import into
 *   the folder removes both once their process is gone. Only a kill in the instant between making
 *   that small file and writing its line leaves an empty one, which nobody can tell from a
 *   person's own, so it stays.
 * - A HEIC photo is converted in a private folder of the system's temporary files, removed when
 *   the import ends. After a kill the system clears it.
 */
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve, sep } from "node:path";
import { BUILTIN_MODIFIERS, fileNamed, type Sentence, say } from "@kinetic/engine";
import {
  type Asset,
  assetPathProblem,
  createOperationContext,
  type OperationCall,
  type Refusal,
} from "@kinetic/project";
import { asarItem } from "../shared/asar-name.js";
import { roomToFree } from "../shared/disk-room.js";
import { copyName, nameKey } from "../shared/file-name.js";
import type { FileChoice, Relink } from "../shared/imports.js";
import { assetFiles } from "../shared/relink.js";
import { type AssetFile, assetPlaces, fileChoice } from "./asset-choice.js";
import {
  type FileIo,
  type FileStamp,
  ioOf,
  type OpenFile,
  renameWithRetry,
  syncFolder,
  tempBeside,
  unlinkWithRetry,
} from "./atomic-file.js";
import { pidAlive } from "./export-partial.js";
import { type ConvertHeic, systemHeic } from "./heic.js";
import { reasonOf } from "./keyed-file.js";
import { isInside } from "./library.js";
import { pathToGive } from "./mcp/quote.js";
import { heicFacts, type MediaFacts, mediaFacts } from "./media-header.js";
import { movedAlong } from "./moved-files.js";
import { LOCAL_DIR } from "./project-local.js";
import { planWrite, writeDocumentOf } from "./project-write.js";
import { AsarPathError, LinkReadError, refuseAsarFile } from "./way-out.js";

type AssetType = MediaFacts["kind"];
const FOLDERS = {
  image: "assets/images",
  audio: "assets/audio",
  font: "assets/fonts",
} as const satisfies Record<AssetType, string>;
const KINDS = {
  image: say`a picture`,
  audio: say`a sound`,
  font: say`a font`,
} as const satisfies Record<AssetType, Sentence>;

/** One file that is in the project now. */
export type ImportedFile = {
  /** The file as the caller named it, and its place among those named. */
  file: string;
  index: number;
  /** Its asset's id, and its path in the project. */
  asset: string;
  path: string;
  /** The project had it as an asset before; nothing was added for it. */
  already: boolean;
} & MediaFacts;

export interface RefusedFile {
  file: string;
  /** Its place among the files named. */
  index: number;
  refusal: Refusal & { fix?: Sentence };
}

export type ImportResult =
  | { ok: true; files: ImportedFile[]; refused: RefusedFile[] }
  /** Nothing came in. `refused`: the files that had a reason of their own. `short`: the bytes the
      disk lacks, when that is known. */
  | { ok: false; refusal: Refusal; refused: RefusedFile[]; short?: number };

export interface ImportOptions {
  /** The project folder. */
  dir: string;
  /** Full paths. */
  files: readonly string[];
  /** Where each of `files` may really be, when someone else than the user names them: this very
      place, the one the user allowed, or null for any inside the project folder. A file whose real
      path is another is refused, looked at both before it is opened and before it is copied. */
  places?: readonly (string | null)[];
  /** The one file of `files` is for this asset of the project, which it must be of a kind with: the
      asset's path changes (`setAssetPath`) and none is added. `missing` (Find File…): only while the
      asset's own file is missing, and other assets whose files are missing get theirs where they
      moved along with it (`movedAlong`). Of those, one that can't be used stays missing, untold.
      The answer has the files of the assets that changed: none when there was nothing to change. */
  relink?: Relink & { sessionId: number };
  /** The assets of the draft that `write` adds to, read again at each call: they count in place of
      the project's own. Undefined while there is no draft yet, null when that can't be told. */
  drafted?(): Promise<readonly unknown[] | null | undefined>;
  /**
   * Writes `calls` (one `addAsset` for each new file, or `setAssetPath` with `relink`) as one
   * batch; the caller may add its own after them, such as clips of `files`. Null once written, or
   * why it was refused. It settles only when the write is decided: the copies are removed after a
   * refusal or an error.
   */
  write(
    calls: OperationCall[],
    files: readonly ImportedFile[],
    choice?: FileChoice,
  ): Promise<Refusal | null>;
  /** Puts what belongs beside `files` there, once all of them are in the project's folder and before
      `write`, also when no asset is new; not asked with `relink`. Null, or why the import must
      stop. */
  beside?(files: readonly ImportedFile[]): Promise<Refusal | null>;
  io?: Partial<FileIo>;
  /** Cancels until the write starts. */
  signal?: AbortSignal;
  /** Bytes copied, of all there are to copy. */
  progress?(done: number, total: number): void;
  /** A HEIC photo is about to be converted, before any copying: how many of the files given come
      before it, of all. */
  converting?(before: number, total: number): void;
  /** Converts HEIC photos; null refuses them. Left out: what this system brings. */
  heic?: ConvertHeic | null;
  /** Whether a process runs; tests pass a fake. */
  alive?: (pid: number) => boolean;
}

/** Copied and compared in pieces of this size. */
const PIECE = 1024 * 1024;
/** Each load of a project reads its pictures and fonts whole, and Node reads at most 2 GB so. */
const MOST_WHOLE = 1e9;

/** This one file can't come in; the others can. */
class Refused extends Error {
  constructor(readonly problem: { code: string; why: Sentence }) {
    super(problem.why);
  }
}
/** The import as a whole can't go on. */
class Stopped extends Error {
  constructor(
    readonly refusal: Refusal,
    readonly short?: number,
  ) {
    super(refusal.message);
  }
}
/** The system's code of a disk error (a canceled signal's error has a number there). */
function codeOf(e: unknown): string | undefined {
  const code: unknown = (e as NodeJS.ErrnoException | undefined)?.code;
  return typeof code === "string" ? code : undefined;
}
const isFull = (e: unknown) => codeOf(e) === "ENOSPC" || codeOf(e) === "EDQUOT";
/** The disk doesn't let Kinetic write there. */
const isDenied = (e: unknown) => ["EACCES", "EPERM", "EROFS"].includes(codeOf(e) ?? "");

/** A step on the file to import: its failure is that file's, never the project's. */
async function ofSource<T>(step: Promise<T>): Promise<T> {
  try {
    return await step;
  } catch (e) {
    if (codeOf(e) === undefined) throw e;
    if (codeOf(e) === "ENOENT")
      throw new Refused({
        code: "import.notFound",
        why: say`There is no such file. Check its path.`,
      });
    throw new Refused({
      code: "import.unreadable",
      why: say`Kinetic can't read it: ${reasonOf(e)}.`,
    });
  }
}

const leadsTo = (real: string) =>
  new Refused({
    code: "import.otherPlace",
    why: say`It leads to ${pathToGive(real)}. Import that path instead.`,
  });
const leadsOut = () =>
  new Refused({
    code: "path.outside",
    why: say`It doesn't lead to a place inside the project folder.`,
  });

const changedMeanwhile = () =>
  new Refused({
    code: "import.changed",
    why: say`Another program was still writing it. Wait until it has finished, then import again.`,
  });
const changedInProject = (at: string) =>
  new Stopped({
    code: "import.changed",
    message: say`Another program changed ${fileNamed(basename(at))} in the project during the import. Import again.`,
  });
const projectUnread = () =>
  new Stopped({
    code: "import.project",
    message: say`Can't add to this project: Kinetic can't read project.json any more.`,
  });

/** The same version of a file, whatever its id: some network drives give a new one at each look. */
const sameVersion = (a: FileStamp, b: FileStamp) =>
  b.plain && a.size === b.size && a.mtimeNs === b.mtimeNs;
/** The very same file. No id (0) proves nothing. */
const sameFile = (a: FileStamp, b: FileStamp) => a.ino !== 0n && a.dev === b.dev && a.ino === b.ino;
const sameCopy = (a: FileStamp, b: FileStamp) => sameFile(a, b) && sameVersion(a, b);

/** A replacement can keep the size and time. Only trust a different id if the open file
    gives it twice: a swap at the path can't change the id of an open file. */
async function checkSource(file: OpenFile, expected: FileStamp): Promise<void> {
  const now = await ofSource(file.stamp());
  if (!expected.plain || !sameVersion(expected, now) || expected.dev !== now.dev)
    throw changedMeanwhile();
  if (expected.ino !== now.ino && sameFile(now, await ofSource(file.stamp())))
    throw changedMeanwhile();
}

/** Temporary copies end in the mark every temporary file of Kinetic has, which names its process. */
const TEMP = "kinetic-import";
const TEMP_NAME = /^\.kinetic-import\.(\d{1,10})\.[0-9a-z]+[0-9a-f]{8}\.tmp$/;
/** What stands under a copy's name until the copy takes it, on a drive without hard links. */
const claimText = (temp: string) => Buffer.from(`Kinetic import in progress: ${temp}\n`);
/** This process's temporary copies in use, and its published copies not yet in a project: another
    import must neither remove the first nor count on the second. */
const inUse = new Set<string>();

/** A file to import. */
interface Given {
  /** Its place among the files, and its full path as given. */
  index: number;
  file: string;
  /** Where it may really be (`ImportOptions.places`); undefined where that doesn't matter. */
  place?: string | null;
  /** The asset it is for (`ImportOptions.relink`). */
  into?: Known;
}
/** One that was looked at. */
interface Source extends Given {
  real: string;
  stamp: FileStamp;
  facts: MediaFacts;
  /** What its copy is called, when not as the file given: `real` is then a converted photo. */
  name?: string;
}
/** An asset of the project, or one this import adds. */
interface Known {
  id: string;
  type: unknown;
  path: string;
  /** Where its file is; null when it is missing or not in the project. */
  file: AssetFile | null;
  mine: boolean;
}
/** A copy this import gave its name. */
interface Copy {
  at: string;
  path: string;
  stamp: FileStamp;
}

const amount = (bytes: number): Sentence => {
  const room = roomToFree(bytes);
  return "gb" in room ? say`${room.gb} GB` : say`${room.mb} MB`;
};
const diskFull = (short?: number): Refusal => ({
  code: "import.diskFull",
  message:
    short !== undefined && short > 0
      ? say`The disk is full. Free ${amount(short)}, then import again.`
      : say`The disk is full. Free some space, then import again.`,
});
/** The disk of the temporary files, which can be another than the project's. */
const workFull = (short?: number) =>
  new Stopped({
    code: "import.diskFull",
    message:
      short === undefined
        ? say`This Mac's own disk is full, and converting HEIC photos needs room there. Free some space, then import again.`
        : say`This Mac's own disk is full, and converting HEIC photos needs room there. Free ${amount(short)}, then import again.`,
  });
const unconverted = () =>
  new Refused({
    code: "import.heicFailed",
    why: say`This Mac couldn't convert the HEIC photo, which may be damaged. Save it as JPEG, then import that.`,
  });
/** How a whole file of each kind ends. */
const ENDS = { jpeg: Buffer.from("ffd9", "hex"), png: Buffer.from("49454e44ae426082", "hex") };

const CANCELED: Refusal = {
  code: "import.canceled",
  message: say`The import was canceled. Nothing was added.`,
};

/** Imports `files` into the project at `dir`: some, all or none of them come in. Throws only on a
    fault of Kinetic's own, after its copies are removed. */
export async function importFiles(o: ImportOptions): Promise<ImportResult> {
  const io = ioOf(o.io);
  const copies: Copy[] = [];
  const refused: RefusedFile[] = [];
  const refuse = (index: number, { code, why }: Refused["problem"]) => {
    if (o.relink && index > 0) return;
    const file = o.files[index] ?? "";
    const refusal = { code, message: say`Couldn't import ${fileNamed(basename(file))}. ${why}` };
    refused.push({ file, index, refusal });
    // the file picked for an asset decides for all
    if (o.relink) throw new Stopped(refusal);
  };
  let saving = false;
  const run = new Import(o, io, copies, refuse);
  try {
    let files = await run.bringIn();
    let choice: FileChoice | undefined;
    if (o.relink) {
      ({ files, choice } = await run.stillWanted(files, o.relink));
      await run.removeCopies(files);
    } else {
      if (files.length === 0) return { ok: false, refusal: noneOf(refused), refused };
      await run.stillThere();
      o.signal?.throwIfAborted();
      const no = await o.beside?.(files);
      if (no) throw new Stopped(no);
    }
    // by asset: the same file given twice is one
    const fresh = new Map(files.filter((f) => !f.already).map((f) => [f.asset, f]));
    if (fresh.size > 0) {
      const calls = [...fresh.values()].map(
        ({ asset, kind, path }): OperationCall =>
          o.relink
            ? { type: "setAssetPath", payload: { asset, path } }
            : { type: "addAsset", payload: { asset: { id: asset, type: kind, path } } },
      );
      o.signal?.throwIfAborted();
      saving = true;
      const refusal = await o.write(calls, files, choice);
      if (refusal) throw new Stopped(refusal);
    }
    return { ok: true, files, refused };
  } catch (e) {
    await run.removeCopies();
    if (e instanceof Stopped) {
      const { refusal, short } = e;
      return { ok: false, refusal, refused, ...(short === undefined ? {} : { short }) };
    }
    if (!saving && o.signal?.aborted) return { ok: false, refusal: CANCELED, refused };
    if (codeOf(e) === undefined) throw e;
    if (isFull(e)) return { ok: false, refusal: diskFull(), refused };
    const message = say`Couldn't copy into the project folder: ${reasonOf(e)}.`;
    return { ok: false, refusal: { code: "import.disk", message }, refused };
  } finally {
    for (const c of copies) inUse.delete(c.at);
    await run.removeWork();
  }
}

function noneOf(refused: readonly RefusedFile[]): Refusal {
  const [only] = refused;
  if (only && refused.length === 1) return only.refusal;
  return {
    code: "import.none",
    message: only
      ? say`None of the ${refused.length} files could be imported.`
      : say`No files were given to import.`,
  };
}

/** Check the claim's short text too: an in-place edit can keep both its size and its time. */
async function stillOurs(io: FileIo, { at, stamp }: AssetFile, claim?: Buffer): Promise<boolean> {
  if (claim) {
    if (!stamp.plain || stamp.size !== BigInt(claim.length)) return false;
    const file = await io.open(at, "read");
    try {
      if (!sameCopy(stamp, await file.stamp())) return false;
      const bytes = Buffer.alloc(claim.length);
      if ((await file.read(bytes, 0)) !== bytes.length || !bytes.equals(claim)) return false;
    } finally {
      await file.close().catch(() => {});
    }
  }
  return sameCopy(stamp, await io.stamp(at));
}

/** Removes a file while it is the one `stamp` tells. Its folder may be gone: then so is the file.
    shortcut: a file put at the name between the look and the removal is lost; Node can't remove a
    file by its id, and moving it aside first could hide a file of the user's after a kill. */
async function removeOurs(file: AssetFile, io: FileIo, claim?: Buffer): Promise<void> {
  await unlinkWithRetry(io, file.at, async (path) => {
    if (await stillOurs(io, file, claim)) await io.unlink(path);
  }).catch(() => {});
}

class Import {
  #root = "";
  #placesIn!: ReturnType<typeof assetPlaces>;
  #known: Known[] = [];
  #ids = new Set<string>();
  readonly #context = createOperationContext(null, BUILTIN_MODIFIERS);
  /** Each folder's names by `nameKey`, as listed once and kept up to date. */
  readonly #names = new Map<string, Map<string, string[]>>();
  readonly #added: { at: string; stamp: FileStamp }[] = [];
  /** Assets that were there before and that the answer names. */
  readonly #reused = new Set<Known>();
  /** The places project.json listed at the start, by `nameKey`. */
  #listed = new Set<string>();
  /** Each asset's path by its id, at the last look (`#listedNow`). */
  #pathsNow = new Map<unknown, unknown>();
  /** The files to bring in: those given, with `relink` also the ones that moved along. */
  #given: Given[];
  /** What each file is in the project, by its place among them. */
  readonly #became = new Map<number, Known>();
  /** The folder HEIC photos are converted in, once there is one. */
  #work: string | undefined;
  /** Where each asset path leads, by path. */
  readonly #places = new Map<string, string>();

  constructor(
    readonly o: ImportOptions,
    readonly io: FileIo,
    readonly copies: Copy[],
    readonly refuse: (index: number, problem: Refused["problem"]) => void,
  ) {
    this.#given = o.files.map((file, index) => ({
      index,
      file,
      ...(o.places ? { place: o.places[index] ?? null } : {}),
    }));
  }

  /** Every file that can be used, in the order given, copied where it has to be. */
  async bringIn(): Promise<ImportedFile[]> {
    const { o, io } = this;
    await this.#openProject();
    if (o.relink) await this.#findMoved(o.relink);
    const found = new Map<number, ImportedFile>();
    const each = async <T>(list: readonly T[], index: (t: T) => number, fn: (t: T) => unknown) => {
      for (const item of list) {
        o.signal?.throwIfAborted();
        try {
          await fn(item);
        } catch (e) {
          if (!(e instanceof Refused)) throw e;
          this.refuse(index(item), e.problem);
        }
      }
    };
    const answer = (s: Source, k: Known, was: boolean) => {
      const { index, file, into } = s;
      // the asset it is for gets this path, whichever asset had it
      const already = was && !into;
      if (already) this.#reused.add(k);
      this.#became.set(index, k);
      const asset = into?.id ?? k.id;
      found.set(index, { file, index, asset, path: k.path, already, ...s.facts });
    };

    const sources: Source[] = [];
    await each(
      this.#given,
      (g) => g.index,
      async (g) => sources.push(await this.#look(g)),
    );
    // what is in the project already needs no room
    const toCopy: Source[] = [];
    await each(
      sources,
      (s) => s.index,
      async (s) => {
        const picked = this.#pickedInProject(s);
        if (s.into) {
          // Honor a different file picked in the project. Keep an asset's own path through a link.
          if (picked && s.into.file?.at !== s.real) return answer(s, this.#add(s, picked), false);
          // Compare its own bytes before looking for another asset, a hard link or a spare copy.
          if (await this.#assetOf(s, [s.into])) return answer(s, s.into, false);
        }
        const had = await this.#assetOf(
          s,
          s.into ? this.#known.filter((k) => k !== s.into) : this.#known,
        );
        if (had) return answer(s, had, !had.mine);
        const here = picked ?? (await this.#earlierCopy(s));
        if (here) return answer(s, this.#add(s, here), false);
        return toCopy.push(s);
      },
    );
    if (toCopy.length > 0) {
      // the same file given twice is copied once
      const once = new Set(
        toCopy.filter(
          (s, i) =>
            !toCopy.slice(0, i).some((t) => t.real === s.real || sameFile(t.stamp, s.stamp)),
        ),
      );
      const cost = (s: Source) => (once.has(s) ? Number(s.stamp.size) : 0);
      const total = toCopy.reduce((sum, s) => sum + cost(s), 0);
      const free = await io.freeBytes(this.#root).catch(() => undefined);
      if (free !== undefined && free < total)
        throw new Stopped(diskFull(total - free), total - free);
      let done = 0;
      o.progress?.(0, total);
      const folders = new Set<string>();
      await each(
        toCopy,
        (s) => s.index,
        async (s) => {
          const before = done;
          try {
            // the same file, or the same bytes, given twice
            const twin = await this.#assetOf(
              s,
              this.#known.filter((k) => k.mine),
            );
            if (twin) return answer(s, twin, false);
            const folder = await this.#folderFor(s);
            if (!folders.has(folder)) {
              await this.#ofFolder(s, io.mkdir(folder, true));
              folders.add(folder);
            }
            const copying = this.#copy(s, folder, (n) => {
              done = Math.min(done + n, before + cost(s));
              o.progress?.(done, total);
            });
            // any other fault while it copies is the drive's, and stops everything
            const copy = await this.#ofFolder(s, copying, isDenied);
            return answer(s, this.#add(s, copy), false);
          } finally {
            // one refused halfway counts as gone through, so the total stays right
            done = before + cost(s);
            o.progress?.(done, total);
          }
        },
      );
      for (const folder of folders) await syncFolder(folder);
    }
    return [...found].sort(([a], [b]) => a - b).map(([, f]) => f);
  }

  /** The files to add are still what was looked at, right before they are listed, no other edit
      listed one meanwhile, and none took away an asset that the answer names. */
  async stillThere(): Promise<void> {
    const listed = await this.#listedNow();
    for (const { id, path } of this.#reused)
      if (!this.#pathsNow.has(id)) throw changedInProject(path);
    for (const { at, stamp } of this.#added) {
      const now = await this.io.stamp(at).catch(() => null);
      const place = nameKey(at);
      const theirs = !listed || (listed.has(place) && !this.#listed.has(place));
      if (theirs || !now || !sameVersion(stamp, now)) throw changedInProject(at);
    }
  }

  /** For `relink`, right before the write: the files whose assets still need them. An asset may be
      gone by now, have another path or its own file back, and another program may have changed the
      new file. Without the file picked, nothing changes. */
  async stillWanted(
    files: readonly ImportedFile[],
    { sessionId, missing }: NonNullable<ImportOptions["relink"]>,
  ) {
    if (files.length > 0 && !(await this.#listedNow())) throw projectUnread();
    const wanted: ImportedFile[] = [];
    const checked: (Asset & AssetFile)[] = [];
    for (const f of files) {
      const old = this.#given[f.index]?.into?.path;
      const needed =
        old !== undefined &&
        old !== f.path &&
        this.#pathsNow.get(f.asset) === old &&
        (!missing || (await this.#placesIn.missing(old)));
      const file = this.#became.get(f.index)?.file;
      const now = file && (await this.io.stamp(file.at).catch(() => null));
      if (needed && now && sameVersion(file.stamp, now)) {
        wanted.push(f);
        checked.push({ id: f.asset, path: f.path, type: f.kind, ...file });
      } else if (f.index > 0) continue;
      else if (needed) throw changedInProject(f.path);
      else return { files: [], choice: undefined };
    }
    return { files: wanted, choice: fileChoice(this.#root, sessionId, missing, checked) };
  }

  /** The places of every asset path project.json and the draft list now, by `nameKey`: a missing
      file's too, as a new file there would become that asset's. Null when either can't be read. */
  async #listedNow(): Promise<Set<string> | null> {
    const bytes = await this.io.readFile(join(this.#root, "project.json")).catch(() => null);
    const assets = bytes && writeDocumentOf(bytes)?.assets;
    const drafted = await this.o.drafted?.();
    this.#pathsNow = new Map();
    if (!Array.isArray(assets) || drafted === null) return null;
    // a draft's assets count in place of the project's, as at the start
    for (const a of (drafted ?? assets) as readonly ({ id?: unknown; path?: unknown } | null)[])
      this.#pathsNow.set(a?.id, a?.path);
    const listed = new Set<string>();
    for (const a of [...assets, ...(drafted ?? [])]) {
      const path: unknown = (a as { path?: unknown } | null)?.path;
      if (typeof path !== "string") continue;
      let place = this.#places.get(path);
      if (place === undefined) {
        // a path that can't be followed counts as written
        const traced = await this.#placesIn.trace(path).catch(() => null);
        place = nameKey(traced?.path ?? resolve(this.#root, path));
        this.#places.set(path, place);
      }
      listed.add(place);
      listed.add(nameKey(resolve(this.#root, path)));
    }
    return listed;
  }

  /** Removes the copies of an import that failed, each only while it is that very file and
      neither project.json nor the draft, read now, lists it: the write may have landed all the same, and another
      program may have added the file itself. One that stays is whole, and used again. `but`: not
      the copies about to be listed. */
  async removeCopies(but: readonly ImportedFile[] = []): Promise<void> {
    const copies = this.copies.filter((c) => !but.some((f) => f.path === c.path));
    if (copies.length === 0) return;
    const listed = await this.#listedNow();
    if (!listed) return;
    for (const c of copies) if (!listed.has(nameKey(c.at))) await removeOurs(c, this.io);
  }

  async removeWork(): Promise<void> {
    // retried: a converter that was just stopped can still be writing
    if (this.#work)
      await rm(this.#work, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }

  /** Reads the project, and refuses before any copying what the write would refuse after it. */
  async #openProject(): Promise<void> {
    const { o, io } = this;
    const cannot = (why: Sentence) =>
      new Stopped({ code: "import.project", message: say`Can't add to this project: ${why}` });
    let bytes: Buffer;
    try {
      refuseAsarFile(o.dir);
      this.#root = await io.realpath(resolve(o.dir));
      this.#placesIn = assetPlaces(this.#root, o.dir, io);
      bytes = await io.readFile(join(this.#root, "project.json"));
    } catch (e) {
      throw cannot(say`Kinetic can't read project.json: ${reasonOf(e)}.`);
    }
    const trial = { asset: { type: "image", path: "assets/images/a.png" } };
    const plan = planWrite(bytes, [{ type: "addAsset", payload: trial }], this.#context);
    if ("problem" in plan) throw plan.refusal ? new Stopped(plan.refusal) : cannot(plan.reason);
    if (o.relink) {
      const saved = assetFiles(plan.docs.before).get(o.relink.asset);
      if (!saved || saved.path !== o.relink.path || saved.type !== o.relink.type)
        throw new Stopped({
          code: "conflict.changedSince",
          message: say`The asset on screen differs from the saved project. Check the asset and choose again.`,
          conflicts: [{ path: ["assets", o.relink.asset], ...(saved ? { now: saved } : {}) }],
        });
    }
    const drafted = await o.drafted?.();
    if (drafted === null) throw cannot(say`Kinetic can't read this request's draft.`);
    this.#listed = (await this.#listedNow()) ?? new Set();
    const listOf = (assets: unknown) => (Array.isArray(assets) ? assets : []);
    const own = listOf(plan.docs.before.assets);
    for (const a of own) if (typeof a?.id === "string") this.#ids.add(a.id);
    for (const a of drafted ? listOf(drafted) : own) {
      if (typeof a?.id !== "string") continue;
      this.#ids.add(a.id);
      if (typeof a.path !== "string") continue;
      // one written by hand may break the rule, and its asset still be given a file
      if (a.id !== o.relink?.asset && assetPathProblem(a.path) !== null) continue;
      const file = await this.#placesIn.file(a.path);
      this.#known.push({ id: a.id, type: a.type, path: a.path, file, mine: false });
    }
  }

  /** For `relink`: the asset the file picked is for, and with `missing` the files of the others that
      moved along with it. No file is left when the asset is gone, or not missing after all. */
  async #findMoved({ asset, missing }: Relink): Promise<void> {
    const [picked] = this.#given;
    const into = this.#known.find((k) => k.id === asset);
    this.#given = [];
    if (!picked || !into || (missing && !(await this.#placesIn.missing(into.path)))) return;
    this.#given.push({ ...picked, into });
    // a path that breaks the rule doesn't say where the others were
    if (!missing || assetPathProblem(into.path) !== null) return;
    const others = this.#known.filter((k) => k !== into && k.file === null);
    const { io, o } = this;
    const found = { file: picked.file, path: into.path };
    const paths = [...new Set(others.map((k) => k.path))].filter((path) => path !== into.path);
    const places = await movedAlong(found, paths, this.#root, io, o.signal);
    for (const k of others) {
      // the very same missing file; its kind is looked at as any other's
      if (k.path === into.path) this.#given.push({ ...picked, index: this.#given.length, into: k });
      const place = places.get(k.path);
      if (place !== undefined && (await this.#placesIn.missing(k.path)))
        this.#given.push({ index: this.#given.length, file: place, place, into: k });
    }
  }

  async #look(g: Given): Promise<Source> {
    const { io, o } = this;
    const { file: given, place, into } = g;
    let real: string;
    try {
      // told by the links inside the project alone, so nothing outside it is looked at
      if (place === null && (await this.#placesIn.trace(resolve(given))).outside) throw leadsOut();
      refuseAsarFile(given);
      real = await ofSource(io.realpath(resolve(given)));
      if (place === null && !isInside(this.#root, real)) throw leadsOut();
      if (typeof place === "string" && real !== place && !(await this.#sameName(place, real)))
        throw leadsTo(real);
      refuseAsarFile(real);
    } catch (e) {
      if (e instanceof AsarPathError) throw new Refused({ code: "import.asar", why: e.why });
      if (e instanceof LinkReadError)
        throw new Refused({ code: "import.unreadable", why: say`${e.why}.` });
      throw e;
    }
    const entry = await ofSource(io.lstat(real));
    if (entry.isDirectory())
      throw new Refused({
        code: "import.folder",
        why: say`It is a folder. Import the files in it.`,
      });
    if (!entry.isFile())
      throw new Refused({ code: "import.notFile", why: say`It is not a regular file.` });
    const file = await this.#open(real, g);
    try {
      const stamp = await ofSource(file.stamp());
      const size = Number(stamp.size);
      const facts = await ofSource(mediaFacts(file, size, o.signal));
      const convert = o.heic === undefined ? systemHeic() : o.heic;
      const heic = "why" in facts && facts.code === "import.heic" ? convert : null;
      const kind = heic ? "image" : "kind" in facts ? facts.kind : undefined;
      if (into && kind && kind !== into.type) {
        const needs = KINDS[into.type as AssetType];
        throw new Refused({
          code: "import.otherKind",
          why: say`It is ${KINDS[kind]}, and the asset needs ${needs}. Choose ${needs}.`,
        });
      }
      if ((heic || "kind" in facts) && !("seconds" in facts) && size > MOST_WHOLE)
        throw new Refused({
          code: "import.tooLarge",
          why: say`Pictures and fonts can have at most ${amount(MOST_WHOLE)}. Save it smaller, then import that.`,
        });
      if (heic) return await this.#fromHeic(file, stamp, g, heic);
      if ("why" in facts) throw new Refused(facts);
      return { ...g, real, stamp, facts };
    } finally {
      await file.close().catch(() => {});
    }
  }

  /** Converts the open photo: a JPEG, or a PNG when it has transparency. The converter gets a copy
      under a name of ours, so it never sees the original, its name or what is put at its path. */
  async #fromHeic(
    file: OpenFile,
    stamp: FileStamp,
    g: Given,
    convert: ConvertHeic,
  ): Promise<Source> {
    const { io, o } = this;
    const { index } = g;
    const size = Number(stamp.size);
    o.converting?.(index, this.#given.length);
    const photo = await ofSource(heicFacts(file, size, o.signal));
    if ("why" in photo) throw new Refused(photo);
    // more than either format takes for the most restless picture
    const needs = size + photo.width * photo.height * (photo.transparency ? 8 : 2);
    const room = async () => {
      const free = await io.freeBytes(tmpdir()).catch(() => undefined);
      if (free !== undefined && free < needs) throw workFull(needs - free);
    };
    await room();
    const format = photo.transparency ? "png" : "jpeg";
    const ending = photo.transparency ? ".png" : ".jpg";
    try {
      this.#work ??= await realpath(await mkdtemp(join(tmpdir(), "kinetic-heic-")));
      const [from, to] = [join(this.#work, `${index}.heic`), join(this.#work, `${index}${ending}`)];
      try {
        const copy = await io.open(from, "new");
        try {
          await this.#pour(stamp, file, copy, () => {});
        } finally {
          await copy.close();
        }
        await convert(from, to, format, o.signal);
        o.signal?.throwIfAborted();
      } finally {
        await io.rm(from).catch(() => {});
      }
      const made = await io.open(to, "read").catch(() => null);
      try {
        const now = await made?.stamp();
        const length = Number(now?.size ?? 0);
        const facts = made && (await mediaFacts(made, length, o.signal));
        const end = Buffer.alloc(ENDS[format].length);
        if (length > end.length) await made?.read(end, length - end.length);
        if (
          !now ||
          !facts ||
          !("kind" in facts) ||
          facts.kind !== "image" ||
          !end.equals(ENDS[format]) ||
          // smaller is fine: a photo can hold a crop of itself
          facts.width > photo.width ||
          facts.height > photo.height ||
          (photo.transparency && !facts.transparency) ||
          length > MOST_WHOLE
        ) {
          // another program may have filled the disk meanwhile
          await room();
          throw unconverted();
        }
        const name = basename(g.file).replace(/\.(hei[cf]s?|hif|jpe?g|png)$/i, "");
        const { moving } = photo;
        return { ...g, real: to, stamp: now, facts: { ...facts, moving }, name: name + ending };
      } finally {
        await made?.close().catch(() => {});
      }
    } catch (e) {
      if (codeOf(e) === undefined) throw e;
      if (isFull(e)) throw workFull();
      throw new Refused({
        code: "import.heicFailed",
        why: say`Kinetic can't use this Mac's folder for temporary files: ${reasonOf(e)}.`,
      });
    }
  }

  /** Whether `real` is the allowed `place` with its accents stored another way, as a Mac keeps the
      name a file was made with and finds it by either. On a disk that keeps the two apart they are
      two files, or one is a link: then only the very path allowed will do. */
  async #sameName(place: string, real: string): Promise<boolean> {
    if (place.normalize("NFC") !== real.normalize("NFC")) return false;
    const [a, b] = await Promise.all([place, real].map((p) => ofSource(this.io.stamp(p))));
    return a !== undefined && b !== undefined && a.plain && sameFile(a, b);
  }

  /** The asset that already is this file, or holds the same bytes. */
  async #assetOf(s: Source, among: readonly Known[]): Promise<Known | undefined> {
    const alike = among.filter(
      (k) => k.type === s.facts.kind && k.file?.stamp.size === s.stamp.size,
    );
    for (const k of alike)
      if (k.file && (k.file.at === s.real || sameFile(k.file.stamp, s.stamp))) return k;
    for (const k of alike) if (k.file && (await this.#sameBytes(s, k.file))) return k;
    return undefined;
  }

  /** The file's own place in the project, if it can be used where it is. */
  #pickedInProject(s: Source): Copy | null {
    if (isInside(this.#root, s.real)) {
      const path = relative(this.#root, s.real).split(sep).join("/");
      // a place no asset may name, or that other computers don't get, is copied like any other
      const local = nameKey(path).startsWith(`${LOCAL_DIR}/`);
      if (!local && assetPathProblem(path) === null && asarItem(path) === null)
        return { at: s.real, path, stamp: s.stamp };
    }
    return null;
  }

  /** A copy an earlier import left in the project. */
  async #earlierCopy(s: Source): Promise<Copy | null> {
    const folder = await this.#folderFor(s);
    const names = await this.#ofFolder(s, this.#namesIn(folder));
    for (let n = 1; ; n++) {
      const wanted = this.#nameFor(s, n);
      const taken = names.get(nameKey(wanted));
      if (!taken && !this.#listed.has(nameKey(join(folder, wanted)))) return null;
      for (const name of taken ?? []) {
        const at = join(folder, name);
        // shortcut: a copy another process's running import may yet take back isn't known here;
        // `stillThere` looks once more. A lock across processes would close the rest.
        if (inUse.has(at)) continue;
        const stamp = await this.io.stamp(at).catch(() => null);
        if (
          stamp?.plain &&
          stamp.size === s.stamp.size &&
          (await this.#sameBytes(s, { at, stamp }))
        )
          return { at, path: `${FOLDERS[s.facts.kind]}/${name}`, stamp };
      }
    }
  }

  #nameFor(s: Source, n: number): string {
    return copyName(s.name ?? basename(s.file), n);
  }

  #add(s: Source, copy: Copy): Known {
    let id: string;
    do id = this.#context.newId("a");
    while (this.#ids.has(id));
    this.#ids.add(id);
    const file = { at: copy.at, stamp: copy.stamp };
    const known: Known = { id, type: s.facts.kind, path: copy.path, file, mine: true };
    this.#known.push(known);
    this.#added.push(file);
    return known;
  }

  /** Opens a file to import. Where its place matters, that is looked at on both sides of the
      opening, and the file opened must be the one at that place: a folder on the way may have
      become a link, also for a moment only. Its reads then go to this file, whatever is put at the
      path later. A disk whose open file has no id, or another at each look, is told by the
      version alone.
      shortcut: Node can't say where an open file is, so each look goes by its path. */
  async #open(real: string, { place }: Given): Promise<OpenFile> {
    const still = async () => {
      if (place === undefined) return;
      const now = await ofSource(this.io.realpath(real));
      if (now !== real) throw place === null ? leadsOut() : leadsTo(now);
    };
    await still();
    const file = await ofSource(this.io.open(real, "read"));
    try {
      await still();
      if (place !== undefined) await checkSource(file, await ofSource(this.io.stamp(real)));
      return file;
    } catch (e) {
      await file.close().catch(() => {});
      throw e;
    }
  }

  /** Opens the file again; it must be the version that was looked at. */
  async #reopen(s: Source): Promise<OpenFile> {
    const file = await this.#open(s.real, s);
    try {
      await checkSource(file, s.stamp);
      return file;
    } catch (e) {
      await file.close().catch(() => {});
      throw e;
    }
  }

  async #sameBytes(s: Source, { at, stamp }: AssetFile): Promise<boolean> {
    const other = await this.io.open(at, "read").catch(() => null);
    if (!other) return false;
    try {
      await checkSource(other, stamp);
      const source = await this.#reopen(s);
      try {
        const [a, b] = [Buffer.alloc(PIECE), Buffer.alloc(PIECE)];
        const size = Number(s.stamp.size);
        let from = 0;
        let unreadable = false;
        while (from < size) {
          this.o.signal?.throwIfAborted();
          const expected = Math.min(PIECE, size - from);
          const n = await ofSource(source.read(a, from));
          const m = await other.read(b, from).catch(() => null);
          if (n !== expected || m !== expected) {
            // Only a possible duplicate can be skipped, never the pick or the asset it may replace.
            unreadable = n !== expected || at === s.into?.file?.at;
            break;
          }
          if (!a.subarray(0, n).equals(b.subarray(0, n))) break;
          from += n;
        }
        // A false mismatch can turn a no-op into a replacement.
        await checkSource(source, s.stamp);
        await checkSource(other, stamp);
        if (unreadable)
          throw new Refused({
            code: "import.unreadable",
            why: say`Kinetic couldn't finish comparing the files. Check that both can be read and try again.`,
          });
        return from === size;
      } finally {
        await source.close().catch(() => {});
      }
    } finally {
      await other.close().catch(() => {});
    }
  }

  #folderFor(s: Source): Promise<string> {
    return this.#ofFolder(s, this.#folder(s.facts.kind));
  }

  /** A step on the folder a file is copied to. With `relink`, only the file picked stops everything
      when it fails: one that came along stays missing, untold. A full disk stops both, as does what
      `itsFault` leaves out. */
  async #ofFolder<T>(
    s: Source,
    step: Promise<T>,
    itsFault = (e: unknown) => e instanceof Stopped || codeOf(e) !== undefined,
  ): Promise<T> {
    try {
      return await step;
    } catch (e) {
      if (!this.o.relink || s.index === 0 || isFull(e) || !itsFault(e)) throw e;
      throw new Refused({ code: "import.disk", why: say`Kinetic can't use the folder for it.` });
    }
  }

  /** The real folder a kind of file goes to: inside the project, also through a link. */
  async #folder(kind: AssetType): Promise<string> {
    const name = FOLDERS[kind];
    const cannot = (why: Sentence) =>
      new Stopped({ code: "import.folderOutside", message: say`Can't copy into ${name}: ${why}` });
    try {
      const { path, outside } = await this.#placesIn.trace(name);
      if (!outside) return path;
    } catch (e) {
      if (e instanceof AsarPathError || e instanceof LinkReadError) throw cannot(e.why);
      throw e;
    }
    throw cannot(say`it leads out of the project folder. Replace the link with a folder.`);
  }

  async #namesIn(folder: string): Promise<Map<string, string[]>> {
    let names = this.#names.get(folder);
    if (!names) {
      names = new Map();
      const listed = await this.io.readdir(folder).catch((e) => {
        if (codeOf(e) === "ENOENT") return [];
        throw e;
      });
      const gone = await this.#dropStale(folder, listed);
      for (const name of listed) if (!gone.has(name)) take(names, name);
      this.#names.set(folder, names);
    }
    return names;
  }

  /** Removes temporary copies whose process is gone, with the names those had claimed, and gives
      what it removed.
      shortcut: a process on another computer, on a shared drive, counts as gone; its import then
      fails and nothing of the user's is lost. */
  async #dropStale(folder: string, names: readonly string[]): Promise<Set<string>> {
    const gone = new Set<string>();
    const alive = this.o.alive ?? pidAlive;
    const drop = async (name: string) => {
      await this.io.unlink(join(folder, name));
      gone.add(name);
    };
    for (const name of names) {
      const pid = Number(TEMP_NAME.exec(name)?.[1] ?? Number.NaN);
      const at = join(folder, name);
      if (Number.isNaN(pid) || inUse.has(at) || (pid !== process.pid && alive(pid))) continue;
      const stamp = await this.io.stamp(at).catch(() => null);
      if (!stamp?.plain) continue;
      try {
        // first the claim: without the temporary file nothing would tell it
        const claim = claimText(name);
        for (const n of names) {
          const path = join(folder, n);
          const entry = await this.io.stamp(path).catch(() => null);
          if (
            entry &&
            (await stillOurs(this.io, { at: path, stamp: entry }, claim).catch(() => false))
          )
            await drop(n);
        }
        if (await stillOurs(this.io, { at, stamp })) await drop(name);
      } catch {
        // in use, or not allowed: a later import tries again
      }
    }
    return gone;
  }

  /** Copies the file into `folder` and gives it the first free name. */
  async #copy(s: Source, folder: string, copied: (bytes: number) => void): Promise<Copy> {
    const { io } = this;
    const temp = tempBeside(join(folder, TEMP), true);
    inUse.add(temp);
    let made: FileStamp | undefined;
    try {
      const source = await this.#reopen(s);
      try {
        const out = await io.open(temp, "new");
        try {
          made = await out.stamp();
          await this.#pour(s.stamp, source, out, copied);
          await out.sync();
          made = await out.stamp();
        } catch (e) {
          // still open, so it is our file: on FAT its id changes at its first write
          made = await out.stamp().catch(() => made);
          await out.close().catch(() => {});
          // a FAT drive takes no file over 4 GB
          if (codeOf(e) === "EFBIG")
            throw new Refused({
              code: "import.tooLarge",
              why: say`The project's drive can't hold a file this large.`,
            });
          throw e;
        }
        // a network drive can report a failed write only here
        await out.close();
      } finally {
        await source.close().catch(() => {});
      }
      const stamp = await io.stamp(temp);
      if (!stamp.plain || stamp.size !== s.stamp.size || !sameFile(made, stamp)) throw lostCopy();
      made = stamp;
      return await this.#publish(s, folder, temp, stamp);
    } finally {
      if (made) await removeOurs({ at: temp, stamp: made }, io);
      inUse.delete(temp);
    }
  }

  async #pour(stamp: FileStamp, from: OpenFile, to: OpenFile, copied: (bytes: number) => void) {
    const piece = Buffer.alloc(PIECE);
    const size = Number(stamp.size);
    for (let at = 0; at < size; ) {
      this.o.signal?.throwIfAborted();
      const n = await ofSource(from.read(piece.subarray(0, Math.min(PIECE, size - at)), at));
      if (n === 0) throw changedMeanwhile();
      await to.append(piece.subarray(0, n));
      at += n;
      copied(n);
    }
    this.o.signal?.throwIfAborted();
    await checkSource(from, stamp);
  }

  async #publish(s: Source, folder: string, temp: string, stamp: FileStamp): Promise<Copy> {
    const names = await this.#namesIn(folder);
    // read once more: an edit may have landed while this file was copied
    const listed = await this.#listedNow();
    if (!listed) throw projectUnread();
    for (let n = 1; ; n++) {
      const name = this.#nameFor(s, n);
      if (names.has(nameKey(name)) || listed.has(nameKey(join(folder, name)))) continue;
      const copy = { at: join(folder, name), path: `${FOLDERS[s.facts.kind]}/${name}`, stamp };
      inUse.add(copy.at);
      const placed = await placeNew(this.io, temp, copy).catch((e) => {
        // it may have its name all the same; it is removed only if that is our file
        this.copies.push(copy);
        throw e;
      });
      take(names, name);
      if (placed) {
        this.copies.push(copy);
        return copy;
      }
      inUse.delete(copy.at);
    }
  }
}

function take(names: Map<string, string[]>, name: string): void {
  const key = nameKey(name);
  names.set(key, [...(names.get(key) ?? []), name]);
}

const lostCopy = () =>
  new Stopped({
    code: "import.changed",
    message: say`Another program changed Kinetic's copy during the import. Import again.`,
  });

/** The open writer tells us which file we made, even if the name is taken before we look. */
async function claimName(io: FileIo, at: string, text: Buffer): Promise<AssetFile | null> {
  const file = await io.open(at, "new").catch((e) => {
    if (codeOf(e) === "EEXIST") return null;
    throw e;
  });
  if (!file) return null;
  let made: FileStamp | undefined;
  try {
    await file.append(text);
    await file.sync();
    made = await file.stamp();
    await file.close();
    // Windows can finish updating the modification time at close.
    const stamp = await io.stamp(at);
    if (!sameFile(made, stamp)) throw lostCopy();
    return { at, stamp };
  } catch (e) {
    if (!made) {
      made = await file.stamp().catch(() => undefined);
      await file.close().catch(() => {});
    }
    if (made) await removeOurs({ at, stamp: made }, io, text.subarray(0, Number(made.size)));
    throw e;
  }
}

/**
 * Gives `temp` the name `copy.at` if nothing has it, never replacing a file: a hard link, or on a
 * drive without them a small file made only where there is none, which the copy then replaces.
 * False when the name is taken. `copy.stamp` is the published file's from here on.
 */
async function placeNew(io: FileIo, temp: string, copy: Copy): Promise<boolean> {
  const { at, stamp } = copy;
  const linked = await io.link(temp, at).then(
    () => null,
    (error: unknown) => ({ error }),
  );
  const now = linked ? await io.stamp(at).catch(() => null) : await io.stamp(at);
  // a network drive can make the link and still report a failure
  if (now && sameCopy(stamp, now)) return true;
  if (!linked) throw lostCopy(); // someone put another file at the temporary name
  if (now || codeOf(linked.error) === "EEXIST") return false;

  const text = claimText(basename(temp));
  const claim = await claimName(io, at, text);
  if (!claim) return false;
  const claimed = async () => {
    if (!(await stillOurs(io, { at: temp, stamp }))) throw lostCopy();
    if (!(await stillOurs(io, claim, text))) throw lostCopy();
    return "same" as const;
  };
  try {
    // On FAT a rename can change the file id. Follow it on the same open file.
    const original = await io.open(temp, "read");
    try {
      if (!sameCopy(stamp, await original.stamp())) throw lostCopy();
      await claimed();
      await renameWithRetry(io, temp, at, claimed);
      const moved = await original.stamp();
      if (!sameVersion(stamp, moved) || !sameCopy(moved, await io.stamp(at))) throw lostCopy();
      copy.stamp = moved;
      return true;
    } finally {
      await original.close().catch(() => {});
    }
  } catch (e) {
    await removeOurs(claim, io, text);
    throw e;
  }
}
