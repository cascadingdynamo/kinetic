/** Reads the project folder from the app's command line (kept free of Electron for unit tests). */
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { findCommand } from "./cli-commands.js";

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/**
 * What the arguments (after the executable/script) ask for: the window app, with an optional
 * project folder, or a CLI command. A first argument that is an existing directory and not a
 * command name is a folder to open; no arguments at all is the window app.
 */
export function parseLaunch(
  args: string[],
  cwd: string = process.cwd(),
): { mode: "window"; folder?: string } | { mode: "cli" } {
  const first = args[0];
  if (first === undefined) return { mode: "window" };
  if (findCommand(first)) return { mode: "cli" };
  const dir = resolve(cwd, first);
  return isDir(dir) ? { mode: "window", folder: dir } : { mode: "cli" };
}
