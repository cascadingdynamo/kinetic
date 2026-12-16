/** Reads the project folder from the app's command line (kept free of Electron for unit tests). */
import { statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { findCommand } from "./cli-commands.js";

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** A path the user gave, absolute. `npm run cli` runs in the repository root, so under it a relative
    one is taken from where the user ran npm. */
export function userPath(
  p: string,
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): string {
  if (isAbsolute(p)) return p;
  return resolve((env.npm_lifecycle_event === "cli" && env.INIT_CWD) || cwd, p);
}

/** The profile folder KINETIC_USER_DATA names, absolute (Electron throws on a relative one);
    undefined when it names none. */
export function userDataFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  cwd?: string,
): string | undefined {
  return env.KINETIC_USER_DATA ? userPath(env.KINETIC_USER_DATA, env, cwd) : undefined;
}

/**
 * The user's arguments without the Chromium switches a launcher puts in front of them: the
 * AppImage's AppRun runs `kinetic --no-sandbox "$@"` when the sandbox is blocked (Ubuntu 24.04),
 * and Electron keeps the switch in process.argv. Electron has already applied it.
 */
export function userArgs(args: string[]): string[] {
  let i = 0;
  while (args[i] === "--no-sandbox") i++;
  return args.slice(i);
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

/**
 * Whether the window exposes its test handles (window.__kinetic*). Only the integration driver
 * or KINETIC_TEST_HOOKS=1 turns them on, and never in a packaged (shipped) build, so a stray
 * environment variable cannot hand a page script the panel registry and an API object.
 */
export function testHooksEnabled(env: NodeJS.ProcessEnv, isPackaged: boolean): boolean {
  return !isPackaged && env.KINETIC_TEST_HOOKS === "1";
}

/**
 * How many milliseconds every file step waits (the slow-disk mode, `slowIo`): KINETIC_SLOW_IO as a
 * positive integer, at most 5000, else 0 (off). Never applies in a packaged build.
 */
export function slowIoMs(env: NodeJS.ProcessEnv, isPackaged: boolean): number {
  const raw = env.KINETIC_SLOW_IO;
  if (isPackaged || raw === undefined || !/^[0-9]+$/.test(raw)) return 0;
  return Math.min(Number(raw), 5000);
}

/**
 * The version the UI reports. KINETIC_TEST_APP_VERSION replaces the built one so golden
 * screenshots do not move with the latest git tag; it needs the test hooks (the same gate as
 * testHooksEnabled) and never applies in a packaged build.
 */
export function reportedAppVersion(
  built: string,
  env: NodeJS.ProcessEnv,
  testHooks: boolean,
  isPackaged: boolean,
): string {
  const pinned = env.KINETIC_TEST_APP_VERSION;
  return testHooks && !isPackaged && pinned ? pinned : built;
}
