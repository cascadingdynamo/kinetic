/**
 * The code files service (plan Task 48A, spec §10): reads and changes the files under the open
 * project's `components/`, and nothing else. The page asks through `window.kinetic.code`
 * (ipc.ts); the names, shapes and refusal codes are in shared/code-files.ts.
 *
 * - **Only `components/`.** A name is checked by its text first (`codeFileRefusal`: the same on
 *   every OS), then where it leads: links (and Windows junctions) are followed, and a file whose
 *   real path is outside the real `components/` folder is refused, as is everything when
 *   `components/` itself leads outside the project. A new file's folders are checked the same way
 *   before any is made.
 * - **Text only.** UTF-8 without NUL bytes, at most `MAX_CODE_BYTES`; a BOM and CRLF line ends
 *   stay as they are (the text is the bytes, decoded).
 * - **Never over an unseen save.** Every change but a create names the hash of the bytes it was
 *   made on (`expect`); a file no longer so is refused (`code.changed`). A write reads the file
 *   once more just before its rename (`replaceIfUnchanged`, shared with project.json's writer),
 *   so another program's save then wins too. Renames and deletes recheck the entry and its
 *   bytes before each unlink or fallback rename, including retries after a busy file.
 * - **Atomic, through the one file seam** (`FileIo`): a write is a temp file, flushed, renamed
 *   over the file (retried while Windows reports it busy); a create is a temp file hard-linked to
 *   its name, which fails rather than replace a file there (a rename to the free name where links
 *   aren't allowed); a rename is a link then an unlink, the same way (`placeAtFree`, shared with
 *   the settings files). A rename that only changes the case goes through a temp name first, so
 *   a case-sensitive folder holding both names never loses one. A link is renamed only within
 *   its folder. A failed step leaves the file as it was, no temp file and no folder it made. The slow-disk mode and fault injection reach every step.
 * - **Every change answers its undo** (`CodeApplied.undo`), itself a change whose own answer is
 *   the redo: the history keeps them (ui/history.ts, code entries).
 *
 * Gaps, as in project-write.ts: a file swapped in the instant between the last check and a delete,
 * a rename or a link's creation can still be acted on; no portable call closes that gap. Two
 * Kinetics editing one component are told apart by `expect`, without the project's write lock.
 */

import { createHash } from "node:crypto";
import { dirname, join, relative, resolve, sep } from "node:path";
import { listed, named, type Sentence, say } from "@kinetic/engine";
import { notFound, type Refusal } from "@kinetic/project";
import { isAsarName } from "../shared/asar-name.js";
import {
  asarNameRefusal,
  CODE_FOLDER,
  CODE_HASH,
  type CodeAnswer,
  type CodeChange,
  type CodeFile,
  codeFileRefusal,
  MAX_CODE_BYTES,
  newCodeFileRefusal,
  sameCodeName,
  shownName,
} from "../shared/code-files.js";
import {
  entryGuard,
  type FileIo,
  isTempName,
  placeAtFree,
  REAL_IO,
  type ReplaceStep,
  renameToFree,
  replaceIfUnchanged,
  syncFolder,
  TargetChanged,
  tempBeside,
  unlinkWithRetry,
} from "./atomic-file.js";
import { isInside } from "./library.js";
import { AsarPathError, LinkReadError, wayOut } from "./way-out.js";

/** Whether file names on this machine ignore case (Windows and macOS by default). */
export const NAMES_IGNORE_CASE = process.platform === "win32" || process.platform === "darwin";

/** The most files `listCodeFiles` gives (a components folder holding a dependency tree). */
const MAX_LISTED = 5000;

export const hashOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const errno = (e: unknown) => (e as NodeJS.ErrnoException | undefined)?.code;
const refused = (refusal: Refusal) => ({ refusal });
type Refused = { refusal: Refusal };
const isRefused = (v: unknown): v is Refused =>
  typeof v === "object" && v !== null && "refusal" in v;

/** The refusal for a file step that failed with a system error (`doing`: "write", "read", ...). */
function diskRefusal(
  e: unknown,
  file: string,
  doing: "read" | "write" | "delete" | "rename",
): Refused {
  if (e instanceof LinkReadError) return diskRefusal(e.cause, file, "read");
  if (e instanceof AsarPathError) return refused(asarNameRefusal(e.item));
  const code = named(errno(e) ?? "no-code");
  const said = say`Couldn't ${doing} ${shownName(file)}`;
  if (code === "ENOSPC" || code === "EDQUOT")
    return refused({
      code: "code.diskFull",
      message: say`${said}: the disk is full (${code}). Make some space first.`,
    });
  if (code === "EROFS" || ((code === "EACCES" || code === "EPERM") && doing !== "read"))
    return refused({
      code: "code.readOnly",
      message: say`${said}: it or its folder is read-only (${code}). Make it writable first.`,
    });
  if (code === "EACCES" || code === "EPERM")
    return refused({
      code: "code.unreadable",
      message: say`${said}: Kinetic isn't allowed to read it (${code}). Change its permissions first.`,
    });
  if (code === "EBUSY")
    return refused({
      code: "code.busy",
      message: say`${said}: another program holds it (${code}). Close that program first.`,
    });
  return refused({
    code: "code.ioFailed",
    message: say`${said}: the disk refused (${code}). Check the disk, then make the change again.`,
  });
}

const changedRefusal = (file: string): Refused =>
  refused({
    code: "code.changed",
    message: say`${shownName(file)} changed on disk since it was read. Read it again first, then make the change on that text.`,
    field: "expect",
  });

const outsideRefusal = (file: string, field = "file"): Refused =>
  refused({
    code: "code.outsideComponents",
    message: say`${shownName(file)} leads outside "${CODE_FOLDER}/" through a link. Only files inside "${CODE_FOLDER}/" are code files.`,
    field,
  });

const notTextRefusal = (file: string, field = "file"): Refused =>
  refused({
    code: "code.notText",
    message: say`${shownName(file)} is not text (UTF-8 without NUL bytes). Code files must be text.`,
    field,
  });

const tooLargeRefusal = (file: string, field = "file"): Refused =>
  refused({
    code: "code.tooLarge",
    message: say`${shownName(file)} is over ${MAX_CODE_BYTES / 1024 / 1024} MiB. Code files must be at most ${MAX_CODE_BYTES} bytes.`,
    field,
  });

/** The text of `bytes`, or why it isn't code text. */
export function textOf(bytes: Buffer, file: string): string | Refused {
  if (bytes.length > MAX_CODE_BYTES) return tooLargeRefusal(file);
  let text: string;
  try {
    text = UTF8.decode(bytes);
  } catch {
    return notTextRefusal(file);
  }
  return text.includes("\u0000") ? notTextRefusal(file) : text;
}

/** The bytes of `text` to write, or why they can't be. */
function bytesOf(text: string, file: string): Buffer | Refused {
  // a lone surrogate has no UTF-8: it would be written as U+FFFD, not the text asked for
  if (text.includes("\u0000") || !text.isWellFormed()) return notTextRefusal(file, "text");
  const bytes = Buffer.from(text, "utf8");
  return bytes.length > MAX_CODE_BYTES ? tooLargeRefusal(file, "text") : bytes;
}

/** The project's real folder and its real `components/` folder (undefined: none yet). */
interface Roots {
  root: string;
  components: string | undefined;
  outside: (path: string) => Promise<string | null>;
}

async function rootsOf(dir: string, io: FileIo): Promise<Roots | Refused> {
  let root: string;
  try {
    root = await io.realpath(dir);
  } catch (e) {
    return diskRefusal(e, ".", "read");
  }
  // Read each link before anything follows it. The real path still decides membership in components/.
  const outside = (path: string) =>
    wayOut(root, path, { also: resolve(dir), readlink: io.readlink, rejectUnreadable: true });
  try {
    if ((await outside(CODE_FOLDER)) !== null) return outsideRefusal(CODE_FOLDER);
    const components = await io.realpath(join(root, CODE_FOLDER));
    if (!isInside(root, components)) return outsideRefusal(CODE_FOLDER);
    return { root, components, outside };
  } catch (e) {
    if (errno(e) !== "ENOENT") return diskRefusal(e, CODE_FOLDER, "read");
    // nothing there, or a link to nothing: that is no folder to make files in. A link to
    // nothing is most often a drive or share not there now, so it is its own code, one that
    // passes with time (the history keeps an undo refused for it). A dropped share that answers
    // "no such file" for the file itself can't be told from a deleted file: that stays missing.
    const there = await io.lstat(join(root, CODE_FOLDER)).catch(() => undefined);
    if (there?.isSymbolicLink())
      return refused({
        code: "code.unavailable",
        message: say`"${CODE_FOLDER}" is a link to a folder that isn't there now. Reconnect its drive, point it at a folder inside the project, or remove it.`,
        field: "file",
      });
    return { root, components: undefined, outside };
  }
}

/** `file`'s path under the project's real folder (its name already checked). */
const pathIn = (root: string, file: string) => join(root, ...file.split("/"));

/** The files under `components/` as names (`listCodeFiles`), for a missing file's refusal. */
async function missingRefusal(dir: string, file: string, io: FileIo, field = "file") {
  const names = (await listCodeFiles(dir, io).catch(() => [])).filter((n) => !isAsarName(n));
  return refused(
    notFound("code.missing", say`code file`, file, names, {
      field,
      subject: say`There is no ${shownName(file)}.`,
      plural: say`code files`,
    }),
  );
}

/** A code file that is there: its name, real path and bytes. */
interface Existing {
  roots: Roots;
  /** The path by its name (a link, maybe): what a delete or rename acts on. */
  named: string;
  /** Its real path: what a write replaces. */
  real: string;
  bytes: Buffer;
  text: string;
  hash: string;
}

/** Finds the code file `file`, checked (name, where it leads, a file, text), and reads it. */
async function existing(
  dir: string,
  file: unknown,
  io: FileIo,
  field = "file",
): Promise<Existing | Refused> {
  const bad = codeFileRefusal(file, field);
  if (bad) return refused(bad);
  const name = file as string;
  const roots = await rootsOf(dir, io);
  if (isRefused(roots)) return roots;
  if (!roots.components) return missingRefusal(dir, name, io, field);
  const named = pathIn(roots.root, name);
  let real: string;
  try {
    if ((await roots.outside(named)) !== null) return outsideRefusal(name, field);
    real = await io.realpath(named);
  } catch (e) {
    if (errno(e) === "ENOENT" || errno(e) === "ENOTDIR")
      return missingRefusal(dir, name, io, field);
    return diskRefusal(e, name, "read");
  }
  if (!isInside(roots.components, real)) return outsideRefusal(name, field);
  try {
    const info = await io.lstat(real);
    if (!info.isFile())
      return refused({
        code: "code.notFile",
        message: say`${shownName(name)} is a folder, not a file. Give the path of a file inside it.`,
        field,
      });
    if (info.size > MAX_CODE_BYTES) return tooLargeRefusal(name, field);
    const bytes = await io.readFile(real);
    const text = textOf(bytes, name);
    if (isRefused(text)) return text;
    return { roots, named, real, bytes, text, hash: hashOf(bytes) };
  } catch (e) {
    return diskRefusal(e, name, "read");
  }
}

/** Reads the code file `file` (a path from the project folder, `components/...`). */
export async function readCodeFile(
  dir: string,
  file: unknown,
  io: FileIo = REAL_IO,
): Promise<CodeFile | Refused> {
  const f = await existing(dir, file, io);
  if (isRefused(f)) return f;
  return { file: file as string, text: f.text, hash: f.hash };
}

/**
 * The files under `components/`, as names (`components/lib/ease.ts`), sorted. Links are left out
 * unless they lead to a file inside `components/`; folder links are never walked. Empty when the
 * project has no `components/` (or it leads outside). At most `MAX_LISTED`.
 */
export async function listCodeFiles(dir: string, io: FileIo = REAL_IO): Promise<string[]> {
  const roots = await rootsOf(dir, io);
  if (isRefused(roots) || !roots.components) return [];
  const { components } = roots;
  const out: string[] = [];
  const walk = async (path: string, name: string): Promise<void> => {
    let names: string[];
    try {
      names = await io.readdir(path);
    } catch {
      return;
    }
    for (const n of names.sort()) {
      if (out.length >= MAX_LISTED) return;
      const p = join(path, n);
      const rel = `${name}/${n}`;
      if (isAsarName(n)) {
        out.push(rel); // by its name only: nothing looks at it
        continue;
      }
      if (codeFileRefusal(rel) || isTempName(n)) continue;
      try {
        const info = await io.lstat(p);
        if (info.isDirectory()) await walk(p, rel);
        else if (info.isFile()) out.push(rel);
        else if (info.isSymbolicLink()) {
          if ((await roots.outside(p)) !== null) continue;
          const real = await io.realpath(p);
          if (isInside(components, real) && (await io.lstat(real)).isFile()) out.push(rel);
        }
      } catch {
        // gone meanwhile, or a link to nowhere: not listed
      }
    }
  };
  await walk(components, CODE_FOLDER);
  return out.sort();
}

/** A new file's place: its path, and the folders made for it (deepest first), which a change
    that then fails takes away again (`unmake`), so it is all or nothing. */
interface Spot {
  path: string;
  made: string[];
  outside: Roots["outside"];
}

/** Removes the folders a failed change made, only while still verifiable and empty. */
async function unmake(io: FileIo, spot: Spot): Promise<void> {
  for (const d of spot.made) {
    try {
      if ((await spot.outside(d)) !== null) return;
      await io.rmdir(d);
    } catch (e) {
      if (errno(e) !== "ENOENT") return;
    }
  }
}

/** Check a validated name without creating anything. A restore checks all
    destinations before touching the first file. Creation checks again. */
export async function codeVacancy(
  dir: string | Roots,
  file: string,
  io: FileIo,
  field = "file",
): Promise<Refused | null> {
  const roots = typeof dir === "string" ? await rootsOf(dir, io) : dir;
  if (isRefused(roots)) return roots;
  const path = pathIn(roots.root, file);
  try {
    if ((await roots.outside(dirname(path))) !== null) return outsideRefusal(file, field);
    await io.lstat(path);
    return existsRefusal(file, field);
  } catch (e) {
    if (errno(e) === "ENOENT") return null;
    if (errno(e) === "ENOTDIR") return outsideOrBad(file, field);
    return diskRefusal(e, file, "write");
  }
}

/**
 * Makes sure a new file can go at `file` (a name already checked): nothing there, and its folders
 * inside `components/` (made when missing, `components/` too). Gives its place.
 */
async function freeSpot(
  file: string,
  io: FileIo,
  field: string,
  roots: Roots,
): Promise<Spot | Refused> {
  const path = pathIn(roots.root, file);
  const occupied = await codeVacancy(roots, file, io, field);
  if (occupied) return occupied;
  // the nearest folder there is must be inside components/ (or be the project, before
  // components/ is made): a folder link leading outside is never written through
  const within = (real: string, comps: string | undefined) =>
    comps !== undefined ? real === comps || isInside(comps, real) : real === roots.root;
  const spot: Spot = { path, made: [], outside: roots.outside };
  let up = dirname(path);
  for (;;) {
    try {
      const real = await io.realpath(up);
      if (!within(real, roots.components)) return outsideRefusal(file, field);
      break;
    } catch (e) {
      if (errno(e) !== "ENOENT") return diskRefusal(e, file, "write");
      if (up === roots.root || dirname(up) === up) break;
      spot.made.push(up);
      up = dirname(up);
    }
  }
  try {
    await io.mkdir(dirname(path), true);
    // made now: checked once more, so a folder swapped for a link meanwhile isn't written into
    if ((await roots.outside(dirname(path))) !== null) return outsideRefusal(file, field);
    const comps = await io.realpath(join(roots.root, CODE_FOLDER));
    if (!isInside(roots.root, comps)) return outsideRefusal(CODE_FOLDER, field);
    if (!within(await io.realpath(dirname(path)), comps)) return outsideRefusal(file, field);
  } catch (e) {
    await unmake(io, spot);
    if (errno(e) === "ENOTDIR" || errno(e) === "EEXIST") return outsideOrBad(file, field);
    return diskRefusal(e, file, "write");
  }
  return spot;
}

/** A new name whose folder part is a file. */
const outsideOrBad = (file: string, field: string): Refused =>
  refused({
    code: "code.badPath",
    message: say`${shownName(file)} goes through a file as if it were a folder. Use a path whose folders are folders.`,
    field,
  });

/** The change in `v` (from the page or an agent), or why it isn't one. */
function changeOf(v: unknown): CodeChange | Refused {
  const bad = (message: Sentence, field?: string): Refused =>
    refused({ code: "code.badChange", message, ...(field ? { field } : {}) });
  if (typeof v !== "object" || v === null || Array.isArray(v))
    return bad(
      say`A code change must be an object, like { "kind": "write", "file", "text", "expect" }.`,
    );
  const c = v as Record<string, unknown>;
  const kinds = ["write", "create", "rename", "delete"] as const;
  if (typeof c.kind !== "string" || !(kinds as readonly string[]).includes(c.kind))
    return bad(say`kind must be one of ${listed(kinds, ", ")}.`, "kind");
  if (typeof c.file !== "string")
    return bad(say`file must be a path, like "components/Title.ts".`, "file");
  const needsText = c.kind === "write" || c.kind === "create";
  if (needsText && typeof c.text !== "string")
    return bad(
      say`text must be the file's whole text, as a string, for a ${named(c.kind)}.`,
      "text",
    );
  if (c.kind !== "create" && (typeof c.expect !== "string" || !CODE_HASH.test(c.expect)))
    return bad(
      say`expect must be the hash a read gave (64 hex digits): it names the bytes the change was made on.`,
      "expect",
    );
  if (c.kind === "rename" && typeof c.to !== "string")
    return bad(say`to must be the new path, like "components/Heading.ts".`, "to");
  return v as CodeChange;
}

/**
 * Makes one change to the code files of the project at `dir` (`CodeChange`), all or nothing, and
 * answers the change that undoes it; or a refusal (`code.*`), with nothing changed.
 * `ignoreCase`: whether names on this disk ignore case (`NAMES_IGNORE_CASE`), for a rename that
 * only changes the case. Never throws.
 */
export async function applyCodeChange(
  dir: string,
  v: unknown,
  io: FileIo = REAL_IO,
  ignoreCase: boolean = NAMES_IGNORE_CASE,
): Promise<CodeAnswer> {
  const c = changeOf(v);
  if (isRefused(c)) return c;
  try {
    switch (c.kind) {
      case "write":
        return await write(dir, c, io);
      case "create":
        return await create(dir, c, io);
      case "delete":
        return await remove(dir, c, io);
      case "rename":
        return await rename(dir, c, io, ignoreCase);
    }
  } catch (e) {
    return diskRefusal(
      e,
      c.file,
      c.kind === "delete" ? "delete" : c.kind === "rename" ? "rename" : "write",
    );
  }
}

async function write(
  dir: string,
  c: Extract<CodeChange, { kind: "write" }>,
  io: FileIo,
): Promise<CodeAnswer> {
  const f = await existing(dir, c.file, io);
  if (isRefused(f)) return f;
  if (f.hash !== c.expect) return changedRefusal(c.file);
  const next = bytesOf(c.text, c.file);
  if (isRefused(next)) return next;
  const hash = hashOf(next);
  const undo: CodeChange = { kind: "write", file: c.file, text: f.text, expect: hash };
  if (next.equals(f.bytes)) return { undo, touched: [], hash };
  const failed = (step: ReplaceStep, e: unknown) =>
    diskRefusal(e, c.file, step === "read" ? "read" : "write");
  const r = await replaceIfUnchanged(f.real, f.bytes, next, io, failed);
  if (r === "changed") return changedRefusal(c.file);
  if (r !== "written") return r;
  // through a link, the file changed has a name of its own: conflicts are told by both
  const realName = relative(f.roots.root, f.real).split(sep).join("/");
  const touched = [{ file: c.file }, ...(realName !== c.file ? [{ file: realName }] : [])];
  return { undo, touched, hash };
}

async function create(
  dir: string,
  c: Extract<CodeChange, { kind: "create" }>,
  io: FileIo,
): Promise<CodeAnswer> {
  const bad = newCodeFileRefusal(c.file);
  if (bad) return refused(bad);
  const bytes = bytesOf(c.text, c.file);
  if (isRefused(bytes)) return bytes;
  const roots = await rootsOf(dir, io);
  if (isRefused(roots)) return roots;
  const spot = await freeSpot(c.file, io, "file", roots);
  if (isRefused(spot)) return spot;
  const { path } = spot;
  const tmp = tempBeside(path, true);
  try {
    await io.writeFile(tmp, bytes);
    if ((await placeAtFree(io, tmp, path, { keep: true })) === "taken") {
      await unmake(io, spot);
      return existsRefusal(c.file, "file");
    }
  } catch (e) {
    await io.rm(tmp).catch(() => {});
    await unmake(io, spot);
    return diskRefusal(e, c.file, "write");
  } finally {
    await io.rm(tmp).catch(() => {});
  }
  await syncFolder(dirname(path));
  const hash = hashOf(bytes);
  return {
    undo: { kind: "delete", file: c.file, expect: hash },
    touched: [{ file: c.file }],
    hash,
  };
}

/** Keep both names of a move tied to the file the user read. The entry
    check identifies a replacement, the bytes check catches edits in place. */
function codeGuard(io: FileIo, f: Existing, source: Awaited<ReturnType<FileIo["lstat"]>>) {
  const check = entryGuard(io, source);
  return async (path: string) => {
    if ((await f.roots.outside(path)) !== null) throw new TargetChanged();
    await check(path);
    const real = await io.realpath(path);
    if (
      !f.roots.components ||
      !isInside(f.roots.components, real) ||
      ((path === f.named || source.isSymbolicLink()) && real !== f.real) ||
      (source.isSymbolicLink() && (await io.lstat(real)).size !== f.bytes.length) ||
      !(await io.readFile(real)).equals(f.bytes)
    )
      throw new TargetChanged();
  };
}

async function remove(
  dir: string,
  c: Extract<CodeChange, { kind: "delete" }>,
  io: FileIo,
): Promise<CodeAnswer> {
  const f = await existing(dir, c.file, io);
  if (isRefused(f)) return f;
  if (f.hash !== c.expect) return changedRefusal(c.file);
  try {
    const check = codeGuard(io, f, await io.lstat(f.named));
    await unlinkWithRetry(io, f.named, async (path) => {
      await check(path);
      await io.unlink(path);
    });
  } catch (e) {
    if (e instanceof TargetChanged) return changedRefusal(c.file);
    return diskRefusal(e, c.file, "delete");
  }
  await syncFolder(dirname(f.named));
  return { undo: { kind: "create", file: c.file, text: f.text }, touched: [{ file: c.file }] };
}

const existsRefusal = (file: string, field: string): Refused =>
  refused({
    code: "code.exists",
    message: say`${shownName(file)} already exists. Use another name, or change that file instead.`,
    field,
  });

/** Moves `tmp` back to `named`: false when its name is taken now (or can't be looked at, or
    the move failed). */
async function putBack(
  io: FileIo,
  tmp: string,
  named: string,
  how: { link: boolean },
): Promise<boolean> {
  try {
    return (await placeAtFree(io, tmp, named, how)) === "placed";
  } catch {
    return false;
  }
}

/** `Title.ts` → `Title.kept.ts`, `Title.kept.2.ts`, …: a name the code list shows (`.eslintrc`
    → `.eslintrc.kept`). */
export const keptName = (named: string) => (n: number) => {
  const base = Math.max(named.lastIndexOf("/"), named.lastIndexOf(sep)) + 1;
  const dot = named.lastIndexOf(".");
  // a name with no stem before its dot (.eslintrc) or no dot at all gets the mark at its end
  const split = dot > base;
  const stem = split ? named.slice(0, dot) : named;
  const ext = split ? named.slice(dot) : "";
  return `${stem}.kept${n === 1 ? "" : `.${n}`}${ext}`;
};

/**
 * A rename failed, and the file's own name was taken while it sat at its temp name (another
 * program made a file there): it goes to a free name the code list shows (`keptName`) and the
 * refusal, `code.kept`, names it: the file moved, so an agent looks for it there. If even that
 * fails, the refusal names the temp file.
 */
async function keptRefusal(
  file: string,
  tmp: string,
  named: string,
  io: FileIo,
  how: { link: boolean },
): Promise<Refused> {
  let kept = tmp;
  for (let n = 1; n < 1000 && kept === tmp; n++) {
    try {
      if ((await placeAtFree(io, tmp, keptName(named)(n), how)) === "placed")
        kept = keptName(named)(n);
    } catch {
      break;
    }
  }
  const keptFile = `${file.slice(0, file.lastIndexOf("/") + 1)}${kept.slice(kept.lastIndexOf(sep) + 1)}`;
  return refused({
    code: "code.kept",
    message: say`Another file took ${shownName(file)} meanwhile, so yours is now ${shownName(keptFile)}. Rename that one instead.`,
    field: "file",
  });
}

async function rename(
  dir: string,
  c: Extract<CodeChange, { kind: "rename" }>,
  io: FileIo,
  ignoreCase: boolean,
): Promise<CodeAnswer> {
  const badTo = newCodeFileRefusal(c.to, "to");
  if (badTo) return refused(badTo);
  const f = await existing(dir, c.file, io);
  if (isRefused(f)) return f;
  if (f.hash !== c.expect) return changedRefusal(c.file);
  const undo: CodeChange = { kind: "rename", file: c.to, to: c.file, expect: f.hash };
  if (c.to === c.file) return { undo, touched: [], hash: f.hash };
  let source: Awaited<ReturnType<FileIo["lstat"]>>;
  try {
    source = await io.lstat(f.named);
  } catch (e) {
    return diskRefusal(e, c.file, "rename");
  }
  const isLink = source.isSymbolicLink();
  const to = pathIn(f.roots.root, c.to);
  // a link's target is read from its own folder: moved, a relative one would lead elsewhere
  if (isLink && dirname(to) !== dirname(f.named))
    return refused({
      code: "code.linkMove",
      message: say`${shownName(c.file)} is a link: in another folder it would lead elsewhere. Rename it in its own folder, or move the file it leads to instead.`,
      field: "to",
    });
  // a link is moved by its name alone (a hard link of it would be its target on macOS)
  const how = { source, link: !isLink, check: codeGuard(io, f, source) };
  if (sameCodeName(c.file, c.to, ignoreCase)) {
    // only the case changes, and the names' rule says that is one file; but a case-sensitive
    // folder (made by WSL, or a case-sensitive volume) may hold both: never rename onto `to`.
    // The file goes to a temp name first, then to `to` only while nothing is there.
    const tmp = tempBeside(f.named, true);
    try {
      if ((await renameToFree(io, f.named, tmp, how.check)) === "taken")
        return changedRefusal(c.file);
    } catch (e) {
      if (e instanceof TargetChanged) return changedRefusal(c.file);
      return diskRefusal(e, c.file, "rename");
    }
    let placed: "placed" | "taken" | Error;
    try {
      placed = await placeAtFree(io, tmp, to, how);
    } catch (e) {
      placed = e as Error;
    }
    if (placed !== "placed") {
      const cause =
        placed === "taken"
          ? existsRefusal(c.to, "to")
          : placed instanceof TargetChanged
            ? changedRefusal(c.file)
            : diskRefusal(placed, c.file, "rename");
      // back to its own name (free a moment ago); never left hidden at the temp name
      if (await putBack(io, tmp, f.named, how)) return cause;
      return keptRefusal(c.file, tmp, f.named, io, how);
    }
  } else {
    const spot = await freeSpot(c.to, io, "to", f.roots);
    if (isRefused(spot)) return spot;
    try {
      if ((await placeAtFree(io, f.named, spot.path, how)) === "taken") {
        await unmake(io, spot);
        return existsRefusal(c.to, "to");
      }
    } catch (e) {
      await unmake(io, spot);
      if (e instanceof TargetChanged) return changedRefusal(c.file);
      return diskRefusal(e, c.file, "rename");
    }
  }
  await syncFolder(dirname(f.named));
  if (dirname(to) !== dirname(f.named)) await syncFolder(dirname(to));
  return { undo, touched: [{ file: c.file }, { file: c.to }], hash: f.hash };
}
