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
 *   so another program's save then wins too.
 * - **Atomic, through the one file seam** (`FileIo`): a write is a temp file, flushed, renamed
 *   over the file (retried while Windows reports it busy); a create is a temp file hard-linked to
 *   its name, which fails rather than replace a file there (a rename to the free name where links
 *   aren't allowed); a rename is a link then an unlink, the same way. A failed step leaves the
 *   file as it was and no temp file behind. The slow-disk mode and fault injection reach every step.
 * - **Every change answers its undo** (`CodeApplied.undo`), itself a change whose own answer is
 *   the redo: the history keeps them (ui/history.ts, code entries).
 *
 * Gaps, as in project-write.ts: a file swapped in the instant between the last check and a delete,
 * a rename or a link's creation can still be acted on; no portable call closes that gap. Two
 * Kinetics editing one component are told apart by `expect`, without the project's write lock.
 */
import { createHash, randomBytes } from "node:crypto";
import { basename, dirname, join } from "node:path";
import { notFound, type Refusal } from "@kinetic/project";
import {
  CODE_FOLDER,
  CODE_HASH,
  type CodeAnswer,
  type CodeChange,
  type CodeFile,
  codeFileRefusal,
  MAX_CODE_BYTES,
  newCodeFileRefusal,
  sameCodeName,
} from "../shared/code-files.js";
import {
  type FileIo,
  REAL_IO,
  type ReplaceStep,
  renameWithRetry,
  replaceIfUnchanged,
  syncFolder,
} from "./atomic-file.js";
import { isInside } from "./library.js";

/** Whether file names on this machine ignore case (Windows and macOS by default). */
export const NAMES_IGNORE_CASE = process.platform === "win32" || process.platform === "darwin";

/** The most files `listCodeFiles` gives (a components folder holding a dependency tree). */
const MAX_LISTED = 5000;

const hashOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const errno = (e: unknown) => (e as NodeJS.ErrnoException | undefined)?.code;
const refused = (refusal: Refusal) => ({ refusal });
type Refused = { refusal: Refusal };
const isRefused = (v: unknown): v is Refused =>
  typeof v === "object" && v !== null && "refusal" in v;

let tmpCount = 0;
/** A temp file's name beside `path`, unique per call; a dot first, so it reads as hidden. */
const tmpBeside = (path: string) =>
  join(
    dirname(path),
    `.${basename(path)}.${process.pid}.${(++tmpCount).toString(36)}${randomBytes(4).toString("hex")}.tmp`,
  );

/** The refusal for a file step that failed with a system error (`doing`: "write", "read", ...). */
function diskRefusal(e: unknown, file: string, doing: "read" | "write" | "delete" | "rename") {
  const code = errno(e) ?? "no code";
  const said = `Couldn't ${doing} "${file}"`;
  if (code === "ENOSPC" || code === "EDQUOT")
    return refused({
      code: "code.diskFull",
      message: `${said}: the disk is full (${code}). Make some space first.`,
    });
  if (code === "EROFS" || ((code === "EACCES" || code === "EPERM") && doing !== "read"))
    return refused({
      code: "code.readOnly",
      message: `${said}: it or its folder is read-only (${code}). Make it writable first.`,
    });
  if (code === "EACCES" || code === "EPERM")
    return refused({
      code: "code.unreadable",
      message: `${said}: Kinetic isn't allowed to read it (${code}). Change its permissions first.`,
    });
  if (code === "EBUSY")
    return refused({
      code: "code.busy",
      message: `${said}: another program holds it (${code}). Close that program first.`,
    });
  return refused({
    code: "code.ioFailed",
    message: `${said}: the disk refused (${code}). Check the disk, then make the change again first.`,
  });
}

const changedRefusal = (file: string): Refused =>
  refused({
    code: "code.changed",
    message: `"${file}" changed on disk since it was read. Read it again first, then make the change on that text.`,
    field: "expect",
  });

const outsideRefusal = (file: string, field = "file"): Refused =>
  refused({
    code: "code.outsideComponents",
    message: `"${file}" leads outside "${CODE_FOLDER}/" through a link. Only files inside "${CODE_FOLDER}/" are code files.`,
    field,
  });

const notTextRefusal = (file: string, field = "file"): Refused =>
  refused({
    code: "code.notText",
    message: `"${file}" is not text (UTF-8 without NUL bytes). Code files must be text.`,
    field,
  });

const tooLargeRefusal = (file: string, field = "file"): Refused =>
  refused({
    code: "code.tooLarge",
    message: `"${file}" is over ${MAX_CODE_BYTES / 1024 / 1024} MiB. Code files must be at most ${MAX_CODE_BYTES} bytes.`,
    field,
  });

/** The text of `bytes`, or why it isn't code text. */
function textOf(bytes: Buffer, file: string): string | Refused {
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
  if (text.includes("\u0000")) return notTextRefusal(file, "text");
  const bytes = Buffer.from(text, "utf8");
  return bytes.length > MAX_CODE_BYTES ? tooLargeRefusal(file, "text") : bytes;
}

/** The project's real folder and its real `components/` folder (undefined: none yet). */
interface Roots {
  root: string;
  components: string | undefined;
}

async function rootsOf(dir: string, io: FileIo): Promise<Roots | Refused> {
  let root: string;
  try {
    root = await io.realpath(dir);
  } catch (e) {
    return diskRefusal(e, ".", "read");
  }
  try {
    const components = await io.realpath(join(root, CODE_FOLDER));
    if (!isInside(root, components)) return outsideRefusal(CODE_FOLDER);
    return { root, components };
  } catch (e) {
    if (errno(e) === "ENOENT") return { root, components: undefined };
    return diskRefusal(e, CODE_FOLDER, "read");
  }
}

/** `file`'s path under the project's real folder (its name already checked). */
const pathIn = (root: string, file: string) => join(root, ...file.split("/"));

/** The files under `components/` as names (`listCodeFiles`), for a missing file's refusal. */
async function missingRefusal(dir: string, file: string, io: FileIo, field = "file") {
  const names = await listCodeFiles(dir, io).catch(() => []);
  return refused(
    notFound("code.missing", "code file", file, names, {
      field,
      subject: `There is no "${file}".`,
      plural: "code files",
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
        message: `"${name}" is a folder, not a file. Give the path of a file inside it.`,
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
      if (codeFileRefusal(rel)) continue;
      try {
        const info = await io.lstat(p);
        if (info.isDirectory()) await walk(p, rel);
        else if (info.isFile()) out.push(rel);
        else if (info.isSymbolicLink()) {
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

/**
 * Makes sure a new file can go at `file` (a name already checked): nothing there, and its folders
 * inside `components/` (made when missing, `components/` too). Gives its path.
 */
async function freeSpot(
  file: string,
  io: FileIo,
  field: string,
  roots: Roots,
): Promise<string | Refused> {
  const path = pathIn(roots.root, file);
  try {
    await io.lstat(path);
    return refused({
      code: "code.exists",
      message: `"${file}" already exists. Use another name, or change that file instead.`,
      field,
    });
  } catch (e) {
    if (errno(e) !== "ENOENT") {
      if (errno(e) === "ENOTDIR") return outsideOrBad(file, field);
      return diskRefusal(e, file, "write");
    }
  }
  // the nearest folder there is must be inside components/ (or be the project, before
  // components/ is made): a folder link leading outside is never written through
  const within = (real: string, comps: string | undefined) =>
    comps !== undefined ? real === comps || isInside(comps, real) : real === roots.root;
  let up = dirname(path);
  for (;;) {
    try {
      const real = await io.realpath(up);
      if (!within(real, roots.components)) return outsideRefusal(file, field);
      break;
    } catch (e) {
      if (errno(e) !== "ENOENT") return diskRefusal(e, file, "write");
      if (up === roots.root || dirname(up) === up) break;
      up = dirname(up);
    }
  }
  try {
    await io.mkdir(dirname(path), true);
    // made now: checked once more, so a folder swapped for a link meanwhile isn't written into
    const comps = await io.realpath(join(roots.root, CODE_FOLDER));
    if (!isInside(roots.root, comps)) return outsideRefusal(CODE_FOLDER, field);
    if (!within(await io.realpath(dirname(path)), comps)) return outsideRefusal(file, field);
  } catch (e) {
    if (errno(e) === "ENOTDIR" || errno(e) === "EEXIST") return outsideOrBad(file, field);
    return diskRefusal(e, file, "write");
  }
  return path;
}

/** A new name whose folder part is a file. */
const outsideOrBad = (file: string, field: string): Refused =>
  refused({
    code: "code.badPath",
    message: `"${file}" goes through a file as if it were a folder. Use a path whose folders are folders.`,
    field,
  });

/**
 * Puts `from` (a file) at `to`, never over a file there: a hard link then the unlink of `from`
 * (`keep`: leave `from`, for a temp file the caller removes), or where links aren't allowed a
 * rename to the name found free. "taken" when a file got there first.
 */
async function placeAt(
  io: FileIo,
  from: string,
  to: string,
  keep: boolean,
): Promise<"taken" | null> {
  try {
    await io.link(from, to);
  } catch (e) {
    if (errno(e) === "EEXIST") return "taken";
    try {
      await io.lstat(to);
      return "taken";
    } catch {
      await renameWithRetry(io, from, to);
      return null;
    }
  }
  if (!keep) {
    try {
      await io.unlink(from);
    } catch (e) {
      // the file stays where it was: no second name for it left behind
      await io.unlink(to).catch(() => {});
      throw e;
    }
  }
  return null;
}

/** The change in `v` (from the page or an agent), or why it isn't one. */
function changeOf(v: unknown): CodeChange | Refused {
  const bad = (message: string, field?: string): Refused =>
    refused({ code: "code.badChange", message, ...(field ? { field } : {}) });
  if (typeof v !== "object" || v === null || Array.isArray(v))
    return bad(
      'A code change must be an object, like { "kind": "write", "file", "text", "expect" }.',
    );
  const c = v as Record<string, unknown>;
  const kinds = ["write", "create", "rename", "delete"];
  if (typeof c.kind !== "string" || !kinds.includes(c.kind))
    return bad(`kind must be one of ${kinds.join(", ")}.`, "kind");
  if (typeof c.file !== "string")
    return bad('file must be a path, like "components/Title.ts".', "file");
  const needsText = c.kind === "write" || c.kind === "create";
  if (needsText && typeof c.text !== "string")
    return bad(`text must be the file's whole text, as a string, for a ${c.kind}.`, "text");
  if (c.kind !== "create" && (typeof c.expect !== "string" || !CODE_HASH.test(c.expect)))
    return bad(
      "expect must be the hash a read gave (64 hex digits): it names the bytes the change was made on.",
      "expect",
    );
  if (c.kind === "rename" && typeof c.to !== "string")
    return bad('to must be the new path, like "components/Heading.ts".', "to");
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
  return { undo, touched: [{ file: c.file }], hash };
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
  const path = await freeSpot(c.file, io, "file", roots);
  if (isRefused(path)) return path;
  const tmp = tmpBeside(path);
  try {
    await io.writeFile(tmp, bytes);
    if ((await placeAt(io, tmp, path, true)) === "taken")
      return refused({
        code: "code.exists",
        message: `"${c.file}" already exists. Use another name, or change that file instead.`,
        field: "file",
      });
  } catch (e) {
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

async function remove(
  dir: string,
  c: Extract<CodeChange, { kind: "delete" }>,
  io: FileIo,
): Promise<CodeAnswer> {
  const f = await existing(dir, c.file, io);
  if (isRefused(f)) return f;
  if (f.hash !== c.expect) return changedRefusal(c.file);
  try {
    await io.unlink(f.named);
  } catch (e) {
    return diskRefusal(e, c.file, "delete");
  }
  await syncFolder(dirname(f.named));
  return { undo: { kind: "create", file: c.file, text: f.text }, touched: [{ file: c.file }] };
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
  let to: string;
  if (sameCodeName(c.file, c.to, ignoreCase)) {
    // only the case changes: the same file by both names here, so a plain rename
    to = pathIn(f.roots.root, c.to);
    try {
      await renameWithRetry(io, f.named, to);
    } catch (e) {
      return diskRefusal(e, c.file, "rename");
    }
  } else {
    const spot = await freeSpot(c.to, io, "to", f.roots);
    if (isRefused(spot)) return spot;
    to = spot;
    try {
      if ((await placeAt(io, f.named, to, false)) === "taken")
        return refused({
          code: "code.exists",
          message: `"${c.to}" already exists. Use another name, or change that file instead.`,
          field: "to",
        });
    } catch (e) {
      return diskRefusal(e, c.file, "rename");
    }
  }
  await syncFolder(dirname(f.named));
  if (dirname(to) !== dirname(f.named)) await syncFolder(dirname(to));
  return { undo, touched: [{ file: c.file }, { file: c.to }], hash: f.hash };
}
