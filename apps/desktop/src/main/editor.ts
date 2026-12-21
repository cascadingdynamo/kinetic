/**
 * Opening a project file in the user's editor. The editor command is a setting the page can
 * change, so every step here assumes hostile input: the command is split into an argument list
 * (quotes respected, nothing expanded) and started with no shell, the file must be a real file
 * inside the open project (symlinks resolved first), and the line must be a positive whole number.
 * Electron-free, so it is unit-testable.
 */

import { spawn } from "node:child_process";
import { lstatSync, readFileSync, statSync } from "node:fs";
import { access, constants, readFile, realpath, stat } from "node:fs/promises";
import { basename, delimiter, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { CODE_EXTENSIONS } from "../shared/code-files.js";
import { CodedError } from "../shared/coded-error.js";
import { readCodeFile } from "./code-files.js";
import { AsarPathError, LinkReadError, wayOut } from "./way-out.js";
import {
  EditorLaunchError,
  findWindowsProgram,
  type WinLaunch,
  windowsLaunch,
} from "./win-command.js";

/** Splits a command like a shell would for quotes and backslashes, and does nothing else. */
export function splitCommand(template: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inToken = false;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < template.length; i++) {
    const ch = template.charAt(i);
    if (quote === "'") {
      if (ch === "'") quote = null;
      else cur += ch;
    } else if (quote === '"') {
      if (ch === '"') quote = null;
      else if (ch === "\\" && (template[i + 1] === '"' || template[i + 1] === "\\")) {
        cur += template.charAt(++i);
      } else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      inToken = true;
    } else if (ch === "\\" && i + 1 < template.length) {
      cur += template.charAt(++i);
      inToken = true;
    } else if (/\s/.test(ch)) {
      if (inToken) out.push(cur);
      cur = "";
      inToken = false;
    } else {
      cur += ch;
      inToken = true;
    }
  }
  if (quote)
    throw new CodedError("badCommand", {}, "The editor command has a quote that is never closed");
  if (inToken) out.push(cur);
  return out;
}

/**
 * The program and arguments for a template such as `kate --line {line} {file}`. `{file}` and
 * `{line}` are filled in after splitting, so a path with spaces stays one argument. Without
 * `{file}` the file is appended; without `{line}` the line is simply not passed. A missing
 * line reads as 1, so `--line {line}` never dangles.
 */
export function editorArgs(
  template: string,
  file: string,
  line?: number,
): { cmd: string; args: string[] } {
  const [cmd, ...rest] = splitCommand(template);
  if (cmd === undefined || cmd === "")
    throw new CodedError("badCommand", {}, "The editor command is empty");
  const hasFile = rest.some((t) => t.includes("{file}"));
  // One pass per token: text that came from the file name is never read as a placeholder.
  const fill = (t: string) =>
    t.replace(/\{(file|line)\}/g, (_m, k: string) => (k === "file" ? file : String(line ?? 1)));
  const args = rest.map(fill);
  if (!hasFile) args.push(file);
  return { cmd, args };
}

const inside = (root: string, file: string): boolean => {
  const rel = relative(root, file);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

/**
 * The real path of a file inside the project folder. Relative paths are taken from the project
 * folder. Refuses anything that, once symlinks are resolved, is outside it, is missing, or is not
 * a file.
 */
export async function resolveInProject(dir: string, file: string): Promise<string> {
  if (typeof file !== "string" || file === "" || file.includes("\0")) {
    throw new CodedError(
      "invalid",
      { file: String(file) },
      "Couldn't open this file: its name isn't valid",
    );
  }
  const outside = () =>
    new CodedError("outside", { file }, "Couldn't open this file: it's outside the project folder");
  const missing = () =>
    new CodedError("missing", { file }, "Couldn't open this file: it doesn't exist");
  const root = await realpath(dir);
  const full = resolve(root, file);
  // before anything looks at the file itself; links that never end are a missing file
  const out = await wayOut(root, file, { also: resolve(dir) }).catch((e) => {
    if (e instanceof LinkReadError) throw missing();
    if (!(e instanceof AsarPathError)) throw e;
    throw new CodedError("asar", { file, item: e.item }, `Couldn't open this file: ${e.why}`);
  });
  if (out !== null) throw out === full && inside(root, full) ? missing() : outside();
  let real: string;
  try {
    real = await realpath(full);
  } catch {
    throw missing();
  }
  if (!inside(root, real)) throw outside();
  if (!(await stat(real)).isFile())
    throw new CodedError("notFile", { file }, "Couldn't open this: it isn't a file");
  return real;
}

/** Files Kinetic will hand to an editor: code and text only (never launchers or scripts). */
const OPENABLE = new Set<string>(CODE_EXTENSIONS);
export const NOT_OPENABLE = "Kinetic only opens code and text files from a project.";
/** Output's words (English) when a file should open in an editor but none is set and none was found. */
export const NO_EDITOR = "Choose an editor in Settings to open files.";

/** Editors tried, in order, when no editor command is set. */
const KNOWN_EDITORS = [
  { name: "kate", template: "kate --line {line} {file}" },
  { name: "code", template: "code --goto {file}:{line}" },
];

export interface EditorDeps {
  /** The open project's folder. */
  dir: string;
  editorCommand?: string | undefined;
  spawn?: (cmd: string, args: string[]) => Promise<void>;
  /** Whether a program is on PATH (default: searches PATH for an executable). */
  onPath?: (name: string) => Promise<boolean>;
}

/**
 * Whether a program file is at `p`, as Windows would run it. A Microsoft Store app alias (a
 * 0-byte reparse point in `%LOCALAPPDATA%\Microsoft\WindowsApps`, such as Kate's `kate.exe`)
 * can't be followed by stat, and lstat reports it as a link; Windows starts it all the same, so
 * a link stat can't follow counts. A link to a folder does not.
 */
export function programFile(
  p: string,
  fs: { statSync: typeof statSync; lstatSync: typeof lstatSync } = {
    statSync,
    lstatSync,
  },
): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    try {
      return fs.lstatSync(p).isSymbolicLink();
    } catch {
      return false;
    }
  }
}
const isFile = (p: string): boolean => programFile(p);

/**
 * True when `name` is an executable file in a PATH folder. On Windows, as Windows looks: with
 * each PATHEXT extension, so `code` finds VS Code's code.cmd (not the shell script beside it).
 */
export async function programOnPath(
  name: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean> {
  if (platform === "win32") return findWindowsProgram(name, env, isFile) !== null;
  for (const d of (env.PATH ?? "").split(delimiter)) {
    if (d === "") continue;
    try {
      await access(join(d, name), constants.X_OK);
      return true;
    } catch {
      // not here
    }
  }
  return false;
}

const readText = (p: string): string | null => {
  try {
    return readFileSync(p, "latin1");
  } catch {
    return null;
  }
};

/** What `spawnDetached` passes to spawn on this platform (exported for tests). */
export function launchFor(
  cmd: string,
  args: string[],
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  exists: (path: string) => boolean = isFile,
  read: (path: string) => string | null = readText,
): WinLaunch {
  return platform === "win32"
    ? windowsLaunch(cmd, args, env, exists, read)
    : { file: cmd, args, verbatim: false };
}

/** How long a .cmd editor gets to fail before it counts as started. */
export const CMD_FAIL_MS = 2000;

/**
 * Starts `cmd` detached with no shell; resolves once it is running, rejects if it can't start.
 * On Windows a .cmd or .bat editor (VS Code's code.cmd) starts through cmd.exe with its arguments
 * passed as win-command.ts says, in a hidden console window. cmd.exe itself always starts, so
 * there the editor counts as started only once cmd.exe has run for `CMD_FAIL_MS` or ended with
 * exit code 0; any other exit code is a failure the user is told about.
 */
export function spawnDetached(
  cmd: string,
  args: string[],
  launch: typeof launchFor = launchFor,
  failMs = CMD_FAIL_MS,
): Promise<void> {
  return new Promise((ok, fail) => {
    // the program as the user wrote it (kate, code), for the window's words; English for Output
    const command = basename(cmd);
    // no such program (spawn's ENOENT, the Windows lookup miss) is "find" on every OS; a program
    // that is there but fails is "start"
    const cannot = (english = `Couldn't start ${cmd}. Check the editor command in Settings.`) =>
      new CodedError("notStarted", { command }, english);
    const notFound = () =>
      new CodedError(
        "notFound",
        { command },
        `Couldn't find ${cmd}. Check the editor command in Settings.`,
      );
    let child: ReturnType<typeof spawn>;
    let l: WinLaunch;
    try {
      l = launch(cmd, args);
      child = spawn(l.file, l.args, {
        detached: true,
        stdio: "ignore",
        shell: false,
        ...(l.env ? { env: { ...process.env, ...l.env } } : {}),
        ...(l.verbatim ? { windowsVerbatimArguments: true, windowsHide: true } : {}),
      });
    } catch (e) {
      // spawn itself can throw (EINVAL on Windows); never show that raw text
      if (e instanceof EditorLaunchError) fail(e.notFound ? notFound() : cannot(e.message));
      else fail(cannot());
      return;
    }
    child.once("error", (err: NodeJS.ErrnoException) =>
      fail(err.code === "ENOENT" ? notFound() : cannot()),
    );
    child.once("spawn", () => {
      child.unref();
      if (!l.verbatim) {
        ok();
        return;
      }
      const timer = setTimeout(ok, failMs);
      timer.unref();
      child.once("exit", (code) => {
        clearTimeout(timer);
        if (code === 0) ok();
        else fail(cannot());
      });
    });
  });
}

/**
 * Opens a project file at a line in the editor command from settings, else in the first known
 * editor on PATH (kate, then code). Project files are never handed to the system opener: a
 * project can name any file in its folder, and the system may run some kinds.
 */
export async function openInEditor(deps: EditorDeps, file: string, line?: number): Promise<void> {
  if (line !== undefined && !(Number.isSafeInteger(line) && line >= 1 && line <= 1e9)) {
    throw new Error("The line must be a positive whole number");
  }
  const real = await resolveInProject(deps.dir, file);
  if (!OPENABLE.has(extname(real).toLowerCase()))
    throw new CodedError("notOpenable", { file }, NOT_OPENABLE);
  let template = deps.editorCommand?.trim();
  if (!template) {
    for (const e of KNOWN_EDITORS) {
      if (await (deps.onPath ?? programOnPath)(e.name)) {
        template = e.template;
        break;
      }
    }
  }
  if (!template) throw new CodedError("noEditor", {}, NO_EDITOR);
  const { cmd, args } = editorArgs(template, real, line);
  await (deps.spawn ?? spawnDetached)(cmd, args);
}

export interface ClipRef {
  clipId: string;
  component: string;
  kind: string;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const lineAt = (text: string, index: number) => text.slice(0, index).split("\n").length;

/**
 * Where to look when a clip fails: the draw() of its component, or, when the component is unknown
 * or missing, the clip in project.json. Paths are relative to the project folder.
 */
export async function findClipSource(
  dir: string,
  clip: ClipRef,
  file?: string,
): Promise<{ file: string; line: number } | null> {
  if (file && clip.kind !== "unknown-component" && clip.kind !== "missing-asset") {
    const source = await readCodeFile(dir, file);
    if ("text" in source) {
      const draw = /\bdraw\s*[:(]/.exec(source.text);
      return { file, line: lineAt(source.text, draw?.index ?? 0) };
    }
    // A verified file can still be too large for the viewer. Let it say so.
    if (source.refusal.code === "code.tooLarge") return { file, line: 1 };
  }
  const text = await readFile(join(dir, "project.json"), "utf8").catch(() => "");
  const m = new RegExp(`"id"\\s*:\\s*"${escapeRe(clip.clipId)}"`).exec(text);
  return m ? { file: "project.json", line: lineAt(text, m.index) } : null;
}
