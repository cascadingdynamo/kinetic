import { posix, win32 } from "node:path";
import { app } from "electron";

/**
 * Where the packaged app keeps esbuild's native binary. It sits outside the asar archive
 * (`app.asar.unpacked`) because an executable cannot run from inside an archive.
 */
export function esbuildBinaryPath(resourcesPath: string, platform: NodeJS.Platform): string {
  const win = platform === "win32";
  const p = win ? win32 : posix;
  return p.join(
    resourcesPath,
    "app.asar.unpacked",
    "node_modules",
    "@esbuild",
    win ? "win32-x64" : "linux-x64",
    ...(win ? ["esbuild.exe"] : ["bin", "esbuild"]),
  );
}

interface Env {
  isPackaged: boolean;
  resourcesPath: string;
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
}

/** Points esbuild at the bundled binary in a packaged app, unless the user already set one. */
export function pointEsbuildAtBundledBinary(
  e: Env = {
    isPackaged: app?.isPackaged ?? false, // app is undefined outside Electron (CLI, unit tests)
    resourcesPath: process.resourcesPath,
    platform: process.platform,
    env: process.env,
  },
): void {
  if (!e.isPackaged || e.env.ESBUILD_BINARY_PATH) return;
  e.env.ESBUILD_BINARY_PATH = esbuildBinaryPath(e.resourcesPath, e.platform);
}
