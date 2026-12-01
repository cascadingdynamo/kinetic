/**
 * Opening a project file in the user's editor. The editor command is a setting the page can
 * change, so every step here assumes hostile input: the command is split into an argument list
 * (quotes respected, nothing expanded) and started with no shell, the file must be a real file
 * inside the open project (symlinks resolved first), and the line must be a positive whole number.
 * Electron-free, so it is unit-testable; ipc.ts supplies `shell.openPath`.
 */
import { spawn } from "node:child_process";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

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
  if (quote) throw new Error("The editor command has a quote that is never closed");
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
  if (cmd === undefined || cmd === "") throw new Error("The editor command is empty");
  const hasFile = rest.some((t) => t.includes("{file}"));
  const fill = (t: string) =>
    t.replace(/\{file\}/g, () => file).replace(/\{line\}/g, () => String(line ?? 1));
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
    throw new Error("Couldn't open this file: its name isn't valid");
  }
  const root = await realpath(dir);
  let real: string;
  try {
    real = await realpath(resolve(root, file));
  } catch {
    // Missing: still say "outside" when it plainly points out of the project.
    if (!inside(root, resolve(root, file))) {
      throw new Error("Couldn't open this file: it's outside the project folder");
    }
    throw new Error("Couldn't open this file: it doesn't exist");
  }
  if (!inside(root, real)) {
    throw new Error("Couldn't open this file: it's outside the project folder");
  }
  if (!(await stat(real)).isFile()) throw new Error("Couldn't open this: it isn't a file");
  return real;
}

export interface EditorDeps {
  /** The open project's folder. */
  dir: string;
  editorCommand?: string | undefined;
  spawn?: (cmd: string, args: string[]) => Promise<void>;
  /** The system's way to open a file (`shell.openPath`): "" on success, else a message. */
  openPath: (file: string) => Promise<string>;
}

/** Starts `cmd` detached with no shell; resolves once it is running, rejects if it can't start. */
export function spawnDetached(cmd: string, args: string[]): Promise<void> {
  return new Promise((ok, fail) => {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore", shell: false });
    child.once("error", () =>
      fail(new Error(`Couldn't start your editor (${cmd}). Check the editor command in settings.`)),
    );
    child.once("spawn", () => {
      child.unref();
      ok();
    });
  });
}

/** Opens a project file at a line in the editor command, or with the system when none is set. */
export async function openInEditor(deps: EditorDeps, file: string, line?: number): Promise<void> {
  if (line !== undefined && !(Number.isSafeInteger(line) && line >= 1 && line <= 1e9)) {
    throw new Error("The line must be a positive whole number");
  }
  const real = await resolveInProject(deps.dir, file);
  const template = deps.editorCommand?.trim();
  if (template) {
    const { cmd, args } = editorArgs(template, real, line);
    await (deps.spawn ?? spawnDetached)(cmd, args);
    return;
  }
  const err = await deps.openPath(real);
  if (err) throw new Error(`Couldn't open this file: ${err}`);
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
): Promise<{ file: string; line: number } | null> {
  if (clip.kind !== "unknown-component" && clip.kind !== "missing-asset") {
    const files = await readdir(join(dir, "components")).catch(() => [] as string[]);
    const name = new RegExp(`\\bname\\s*:\\s*(["'\`])${escapeRe(clip.component)}\\1`);
    for (const f of files.filter((x) => x.endsWith(".ts")).sort()) {
      const text = await readFile(join(dir, "components", f), "utf8").catch(() => "");
      const m = name.exec(text);
      if (!m) continue;
      const draw = /\bdraw\s*[(:]/.exec(text.slice(m.index));
      return { file: `components/${f}`, line: lineAt(text, m.index + (draw?.index ?? 0)) };
    }
  }
  const text = await readFile(join(dir, "project.json"), "utf8").catch(() => "");
  const m = new RegExp(`"id"\\s*:\\s*"${escapeRe(clip.clipId)}"`).exec(text);
  return m ? { file: "project.json", line: lineAt(text, m.index) } : null;
}
