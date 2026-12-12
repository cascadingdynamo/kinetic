/**
 * Starting a program on Windows the way Windows finds it, for "Open in editor". Node's spawn
 * searches PATH for .exe and .com only and refuses .cmd and .bat files without a shell, so VS
 * Code's `code` (really `code.cmd`) fails without this.
 *
 * The lookup follows `winSpawn` in scripts/heavy-lock.mjs (the dev tooling can't import app code,
 * and the packaged app doesn't ship the scripts folder). Unlike `winSpawn`, a .cmd or .bat gets
 * arbitrary file names: they are quoted for cmd.exe instead of refused, because project paths
 * often hold spaces, `&`, `(`, `%` or `!` (see `cmdLine`). Pure: `exists` says whether a file is there.
 */
import { win32 } from "node:path";

/** What to pass to spawn: a program with its arguments, or cmd.exe with one verbatim line. */
export interface WinLaunch {
  file: string;
  args: string[];
  /** Variables to add to the child's environment (the arguments, for cmd.exe). */
  env?: Record<string, string>;
  /** cmd.exe gets `args` exactly as written (Node's own quoting would break the line). */
  verbatim: boolean;
}

/** cmd.exe reads at most 8191 characters; anything near it is refused rather than cut. */
export const CMD_MAX = 8191;

const DEFAULT_PATHEXT = ".COM;.EXE;.BAT;.CMD";
const SHIM = /\.(cmd|bat)$/i;
/** Never safe to pass through cmd.exe: a quote ends the quoting, a control character the line. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: the control characters are the point
const UNPASSABLE = /["\x00-\x1f]/;

/** An error whose message is meant for the user as it is. */
export class EditorLaunchError extends Error {
  /** `notFound`: no such program (the lookup missed), else it is there but can't be started. */
  constructor(
    message: string,
    readonly notFound = false,
  ) {
    super(message);
  }
}

/**
 * The full path Windows would run for `name`: with a folder, that file; else the first match in
 * an absolute PATH folder. A name without a PATHEXT extension is tried with each one (the
 * extensionless `code` next to code.cmd is a shell script Windows can't run). Null if none.
 */
export function findWindowsProgram(
  name: string,
  env: NodeJS.ProcessEnv,
  exists: (path: string) => boolean,
): string | null {
  const exts = (env.PATHEXT || DEFAULT_PATHEXT).split(";").filter(Boolean);
  const hasExt = exts.some((e) => name.toLowerCase().endsWith(e.toLowerCase()));
  const named = (base: string) =>
    (hasExt ? [base] : exts.map((e) => base + e)).find((p) => exists(p)) ?? null;
  if (/[\\/]/.test(name)) return named(name);
  for (const entry of (env.PATH ?? "").split(";")) {
    const dir = entry.replace(/^"(.*)"$/, "$1"); // PATH may hold a folder in quotes
    if (!dir || !win32.isAbsolute(dir)) continue; // `.` would run whatever sits in the cwd
    const found = named(win32.join(dir, name));
    if (found) return found;
  }
  return null;
}

/**
 * The cmd.exe line that starts `shim` with `args`, and the variables it reads them from. cmd.exe
 * has no escape for `%` on a command line (`^%x^%` still expands a variable named `x^`), so no
 * argument is written into the line: each is `"%KINETIC_EDITOR_ARG_<n>%"`, set in the child's
 * environment. cmd.exe expands each once and never reads the result for `%` again, and the
 * quotes keep `&`, `(`, `^`, `,`, `;` and spaces plain text both in that pass and when the batch
 * file hands `%*` on. Trailing backslashes are doubled so the program behind the batch file
 * (VS Code's Code.exe) doesn't read `\"` as a quote. An empty argument is written as `""`
 * (Windows has no empty variables). Callers check `UNPASSABLE` first.
 */
export function cmdLine(
  shim: string,
  args: string[],
): { line: string; vars: Record<string, string> } {
  const vars: Record<string, string> = {};
  const parts = args.map((a, i) => {
    if (a === "") return '""';
    const name = `KINETIC_EDITOR_ARG_${i + 1}`;
    vars[name] = a.replace(/(\\+)$/, "$1$1");
    return `"%${name}%"`;
  });
  return { line: [`"${shim}"`, ...parts].join(" "), vars };
}

/** What in `arg` can't reach a .cmd or .bat unchanged, or undefined when nothing. */
function unpassable(arg: string): string | undefined {
  const m = UNPASSABLE.exec(arg);
  if (!m) return undefined;
  return m[0] === '"' ? "a double quote" : "a control character";
}

/**
 * The longest line cmd.exe will read for this launch, with the arguments put in: our own line,
 * and each line of the batch file that hands `%*` on (with `%~dp0` as the batch file's folder).
 * VS Code's code.cmd adds its folder twice there, so our line alone is not enough. A batch file
 * that can't be read counts as its folder twice plus 64 characters.
 */
export function longestLine(
  shim: string,
  comspecLine: string,
  vars: Record<string, string>,
  read: (path: string) => string | null,
): number {
  const fill = (text: string) =>
    text.replace(/%(KINETIC_EDITOR_ARG_\d+)%/g, (m, k: string) => vars[k] ?? m);
  const ours = fill(comspecLine);
  const tail = fill(comspecLine.slice(comspecLine.indexOf(`"${shim}"`) + shim.length + 2, -1));
  const text = read(shim);
  if (text === null) return Math.max(ours.length, tail.length + 2 * shim.length + 64);
  const dir = `${win32.dirname(shim)}\\`;
  let longest = ours.length;
  for (const line of text.split(/\r?\n/)) {
    if (!line.includes("%*")) continue;
    const filled = line.replace(/%~dp0/gi, () => dir).replace(/%\*/g, () => tail);
    longest = Math.max(longest, filled.length);
  }
  return longest;
}

/**
 * How to start `cmd` with `args` on Windows. A program found on PATH (or by its folder) starts
 * directly; a .cmd or .bat starts through cmd.exe, its arguments passed as `cmdLine` says. A name
 * that isn't found, an argument that can't be passed safely, or a line too long for cmd.exe
 * throws an `EditorLaunchError` that says what to change. A name that isn't found never goes to
 * spawn bare: Windows would look in the current folder first.
 */
export function windowsLaunch(
  cmd: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  exists: (path: string) => boolean,
  read: (path: string) => string | null = () => null,
): WinLaunch {
  // the name as the user wrote it (`code`), not as PATHEXT spells the file (`code.CMD`)
  const name = win32.basename(cmd);
  const found = findWindowsProgram(cmd, env, exists);
  if (!found) {
    throw new EditorLaunchError(
      `Couldn't find ${cmd}. Check the editor command in Settings.`,
      true,
    );
  }
  if (!SHIM.test(found)) return { file: found, args, verbatim: false };
  const shim = found;
  const what = unpassable(shim) ?? (shim.includes("%") ? "a % sign" : undefined);
  if (what) {
    throw new EditorLaunchError(
      `Couldn't start ${name}: its folder path has ${what}. Set the editor command in Settings to the editor's .exe.`,
    );
  }
  for (const a of args) {
    const why = unpassable(a);
    if (why) {
      throw new EditorLaunchError(
        `Couldn't start ${name}: a .cmd editor can't take ${why}. Remove it from the editor command in Settings, or use the editor's .exe.`,
      );
    }
  }
  const { line, vars } = cmdLine(shim, args);
  const comspec = env.ComSpec || env.COMSPEC || "cmd.exe";
  const launch: WinLaunch = {
    file: comspec,
    args: ["/d", "/s", "/v:off", "/c", `"${line}"`],
    env: vars,
    verbatim: true,
  };
  if (longestLine(shim, `${comspec} ${launch.args.join(" ")}`, vars, read) > CMD_MAX) {
    throw new EditorLaunchError(
      `Couldn't start ${name}: the file's path is too long for a .cmd editor. Move the project to a shorter path, or use the editor's .exe in Settings.`,
    );
  }
  return launch;
}
