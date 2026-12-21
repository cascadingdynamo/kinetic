/**
 * The project folder as a boundary for the component bundler (#514, ADR 0019). esbuild looks for
 * settings and packages in every folder above the one it builds, and on Windows a look at a network
 * path can send the user's login to that computer. So esbuild reaches the disk only through
 * `projectFs`: it may open, list or stat nothing outside the project, a link inside is followed
 * only when its target, read from the link itself, is inside too, and it changes nothing.
 */
import * as nodeFs from "node:fs";
import path from "node:path";
import type { Sentence } from "@kinetic/engine";
import { AsarPathError, LinkReadError, wayOut } from "./way-out.js";

type Platform = NodeJS.Platform;
type Readlink = (p: string) => Promise<string>;
const pathsOf = (platform: Platform) => (platform === "win32" ? path.win32 : path.posix);

/** One component that Windows reads as something else: a stream name, a trailing dot or space, or
    a device name (with an ending too). */
const ODD_WINDOWS_PART = /:|[. ]$|^(?:con|prn|aux|nul|com\d|lpt\d|conin\$|conout\$)(?:\.|$)/i;

/** Names below a folder on Windows, spelled one way only: backslashes, plain names. */
const plainWindowsParts = (rest: string) =>
  rest
    .split("\\")
    .every((part) => part !== "" && part !== "." && part !== ".." && !ODD_WINDOWS_PART.test(part));

/** Link text that leads, by its text alone, to a place Windows reads the same way: relative plain
    names, or a full path inside the project by its letters. */
function plainWindowsLink(text: string, root: string): boolean {
  if (/^[\\/]{2}|^[A-Za-z]:\\/.test(text))
    return lexicallyInside(root, text.replace(/(?<=.)\\$/, ""), "win32");
  return (
    !/^[\\/]/.test(text) &&
    text
      .split(/[\\/]/)
      .every((part) => part === "." || part === ".." || !ODD_WINDOWS_PART.test(part))
  );
}

/** `target` is `root` or below it, by its letters: exact case, except a Windows drive letter. */
function lexicallyInside(root: string, target: string, platform: Platform): boolean {
  const p = pathsOf(platform);
  if (target.includes("\0") || !p.isAbsolute(target) || p.normalize(target) !== target)
    return false;
  const fold = (s: string) => (platform === "win32" ? s.charAt(0).toUpperCase() + s.slice(1) : s);
  const r = fold(root);
  const t = fold(target);
  const base = r.endsWith(p.sep) ? r : r + p.sep;
  if (t !== r && !t.startsWith(base)) return false;
  // On Windows the root is the OS's own real path, a drive or a network path (a mapped drive's or a
  // share's): everything below it must be plain names. Any other form of path counts as outside.
  return (
    platform !== "win32" || t === r || (!t.includes("/") && plainWindowsParts(t.slice(base.length)))
  );
}

/** Link text the rule refuses outright: absolute and outside any project. */
const REFUSED_LINK = "\\\\?\\refused";

/**
 * Whether `target` (a full path) is inside the project folder `root` (a real path), its links
 * included: only links' own text is read, never anything past one that leads outside. A disk error
 * that leaves open whether something is a link counts as outside, which `unsure` is told, and so does a
 * way through a name that Electron takes for an archive (way-out.ts), which `asar` is told.
 */
export async function withinProject(
  root: string,
  target: string,
  o: {
    platform?: Platform;
    readlink?: Readlink;
    asar?: (item: string) => void;
    unsure?: (why: Sentence) => void;
  } = {},
): Promise<boolean> {
  const { platform = process.platform, readlink = nodeFs.promises.readlink } = o;
  if (!lexicallyInside(root, target, platform)) return false;
  if (pathsOf(platform).relative(root, target) === "") return true; // the root is a real path
  const read: Readlink =
    platform === "win32"
      ? async (p) => {
          const text = await readlink(p);
          return plainWindowsLink(text, root) ? text : REFUSED_LINK;
        }
      : readlink;
  try {
    const out = await wayOut(root, target, { path: pathsOf(platform), readlink: read });
    return out === null;
  } catch (e) {
    if (e instanceof AsarPathError) o.asar?.(e.item);
    if (e instanceof LinkReadError) o.unsure?.(e.why);
    return false;
  }
}

type Callback = (err: NodeJS.ErrnoException | null, value?: unknown) => void;
type CallbackFs = Pick<
  typeof nodeFs,
  "open" | "stat" | "lstat" | "readdir" | "readlink" | "fstat" | "close" | "read" | "constants"
>;

interface ProjectFsOptions {
  platform?: Platform;
  /** The disk underneath; Node's own by default. */
  fs?: CallbackFs;
  /** Each path the boundary refused. */
  refused?: (path: string) => void;
  /** Each path refused for a name that Electron takes for an archive, with the item so named. */
  asar?: (path: string, item: string) => void;
  /** Each path refused because the disk couldn't say where a link on the way leads, with the reason. */
  unsure?: (path: string, why: Sentence) => void;
  /** Each path the disk was asked about, by the rule too. */
  touched?: (path: string) => void;
}

const refusal = (code: string): NodeJS.ErrnoException =>
  Object.assign(new Error(`${code}: outside the project folder`), { code });

/** What a drive root or a folder above the project looks like to Go: an empty folder. */
const DRIVE_ROOT = {
  dev: 0,
  ino: 0,
  mode: 0o40755,
  nlink: 1,
  uid: 0,
  gid: 0,
  rdev: 0,
  size: 0,
  blksize: 0,
  blocks: 0,
  atimeMs: 0,
  mtimeMs: 0,
  ctimeMs: 0,
  isDirectory: () => true,
};

/**
 * The file system esbuild-wasm's Go runtime gets (its `globalThis.fs`), held to `root`. esbuild's
 * own service channel (descriptors 0 to 2) passes through the read and write that its shim sets.
 * `resetLinks` forgets the links it has read: call it as a build starts.
 */
export function projectFs(root: string, o: ProjectFsOptions = {}) {
  const { platform = process.platform, fs = nodeFs } = o;
  const links = new Map<string, Promise<string>>();
  const readlink: Readlink = (p) => {
    let known = links.get(p);
    if (!known) {
      o.touched?.(p);
      known = new Promise<string>((done, fail) =>
        fs.readlink(p, (err, to) => (err ? fail(err) : done(String(to)))),
      );
      links.set(p, known);
    }
    return known;
  };
  const fds = new Set<number>();
  /** Descriptors of folders above the project, which hold nothing and are never opened. */
  const empty = new Set<number>();
  let nextEmpty = 1 << 30;
  const { O_WRONLY, O_RDWR, O_CREAT, O_TRUNC, O_APPEND, O_EXCL } = fs.constants;
  const WRITING = O_WRONLY | O_RDWR | O_CREAT | O_TRUNC | O_APPEND | O_EXCL;
  const NONBLOCK = fs.constants.O_NONBLOCK ?? 0; // none on Windows
  /** Only files, folders and (for lstat) links: anything else reads as missing. */
  const plain = (st: nodeFs.Stats, name: "stat" | "lstat") =>
    st.isFile() || st.isDirectory() || (name === "lstat" && st.isSymbolicLink());
  const missing = () =>
    Object.assign(new Error("ENOENT: not a file or folder"), { code: "ENOENT" });
  const later = (cb: Callback, err: NodeJS.ErrnoException | null, value?: unknown) =>
    queueMicrotask(() => cb(err, value));

  const byPath =
    (name: "open" | "stat" | "lstat" | "readdir" | "readlink") =>
    (p: string, ...rest: unknown[]) => {
      const cb = rest.at(-1) as Callback;
      // esbuild-wasm asks this to learn whether it runs on Windows (iswin_wasm.go)
      if (name === "stat" && p === "C:\\")
        return later(cb, platform === "win32" ? null : refusal("ENOENT"), DRIVE_ROOT);
      if (name === "open" && (Number(rest[0]) & WRITING) !== 0) return later(cb, refusal("EACCES"));
      const asar = (item: string) => o.asar?.(String(p), item);
      const unsure = (why: Sentence) => o.unsure?.(String(p), why);
      withinProject(root, String(p), { platform, readlink, asar, unsure }).then((ok) => {
        if (!ok) {
          o.refused?.(String(p));
          // A folder above the project reads as an empty folder, else as if it weren't there:
          // esbuild says "Could not resolve", the same whether it is or not.
          const above = lexicallyInside(String(p), root, platform);
          // nothing in a folder above is looked at: esbuild may open and list it, and finds it empty
          if (above && name === "readdir") return cb(null, []);
          if (above && name === "open") {
            empty.add(nextEmpty);
            return cb(null, nextEmpty++);
          }
          // It is a folder and no link, since `root` is a real path. esbuild finds where a link leads
          // from the top down, and what a pnpm package needs only from there.
          if (above && (name === "stat" || name === "lstat")) return cb(null, DRIVE_ROOT);
          return cb(refusal(above ? "EACCES" : "ENOENT"));
        }
        o.touched?.(p);
        if (name === "stat" || name === "lstat")
          return fs[name](p, (err, st) =>
            err ? cb(err) : plain(st, name) ? cb(null, st) : cb(missing()),
          );
        if (name !== "open") return (fs[name] as (...a: unknown[]) => void)(p, ...rest);
        // opening a FIFO or a device could hold one of Node's shared file threads: look first
        fs.stat(p, (err, st) => {
          if (err) return cb(err);
          if (!plain(st, "stat")) return cb(missing());
          // without waiting, should a special file take its place meanwhile
          fs.open(p, Number(rest[0]) | NONBLOCK, Number(rest[1]), (err2, fd) => {
            if (!err2) fds.add(fd);
            cb(err2, fd);
          });
        });
      }, cb);
    };
  const own =
    <A extends unknown[]>(run: (fd: number, ...a: A) => void) =>
    (fd: number, ...a: A) => {
      if (!fds.has(fd)) return later(a.at(-1) as Callback, refusal("EBADF"));
      run(fd, ...a);
    };
  const refused = (...a: unknown[]) => later(a.at(-1) as Callback, refusal("EACCES"));

  // set by esbuild's shim: the service channel's input and output
  let channelRead: ((...a: unknown[]) => void) | undefined;
  let channelWrite: ((fd: number, buf: Uint8Array) => number) | undefined;
  const guard = {
    constants: fs.constants,
    open: byPath("open"),
    stat: byPath("stat"),
    lstat: byPath("lstat"),
    readdir: byPath("readdir"),
    readlink: byPath("readlink"),
    fstat: (fd: number, cb: Callback) =>
      empty.has(fd) ? later(cb, null, DRIVE_ROOT) : own((d, c: Callback) => fs.fstat(d, c))(fd, cb),
    close: (fd: number, cb: Callback) => {
      if (empty.delete(fd)) return later(cb, null);
      own((d, c: Callback) => {
        fds.delete(d);
        fs.close(d, c);
      })(fd, cb);
    },
    get read() {
      return (
        fd: number,
        buf: Uint8Array,
        off: number,
        len: number,
        pos: unknown,
        cb: Callback,
      ) => {
        if (fd === 0 && channelRead) return channelRead(fd, buf, off, len, pos, cb);
        if (!fds.has(fd)) return later(cb, refusal("EBADF"));
        fs.read(fd, buf, off, len, pos as number | null, cb);
      };
    },
    set read(fn) {
      channelRead = fn as typeof channelRead;
    },
    get writeSync() {
      return (fd: number, buf: Uint8Array) => {
        if ((fd === 1 || fd === 2) && channelWrite) return channelWrite(fd, buf);
        throw refusal("EBADF");
      };
    },
    set writeSync(fn) {
      channelWrite = fn;
    },
    write(fd: number, buf: Uint8Array, off: number, len: number, _pos: unknown, cb: Callback) {
      if ((fd !== 1 && fd !== 2) || !channelWrite) return later(cb, refusal("EBADF"));
      later(cb, null, channelWrite(fd, buf.subarray(off, off + len)));
    },
    fsync: refused,
    chmod: refused,
    chown: refused,
    fchmod: refused,
    fchown: refused,
    ftruncate: refused,
    lchown: refused,
    link: refused,
    mkdir: refused,
    rename: refused,
    rmdir: refused,
    symlink: refused,
    truncate: refused,
    unlink: refused,
    utimes: refused,
    resetLinks: () => links.clear(),
  };
  return guard;
}
