import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";

/** The slice of Electron's API this module uses. Typed locally so Electron is not a dependency yet. */
export interface ElectronLike {
  app: {
    getPath(name: string): string;
    setPath(name: string, value: string): void;
    // biome-ignore lint/suspicious/noExplicitAny: Electron event signatures vary per event
    on(event: string, listener: (...args: any[]) => void): void;
    getGPUFeatureStatus?(): unknown;
  };
  crashReporter: { start(o: { uploadToServer: boolean; compress: boolean }): void };
}

export function inElectron(): boolean {
  return typeof process.versions.electron === "string";
}

/** Electron's API when running inside Electron, else undefined (plain Node never loads it). */
export function loadElectron(): ElectronLike | undefined {
  if (!inElectron()) return undefined;
  try {
    return createRequire(import.meta.url)("electron") as ElectronLike;
  } catch {
    return undefined;
  }
}

function baseDir(): string {
  const electron = loadElectron();
  if (electron) return electron.app.getPath("userData");
  const home = homedir();
  if (process.platform === "win32") {
    return join(process.env.LOCALAPPDATA || join(home, "AppData", "Local"), "video-app");
  }
  if (process.platform === "darwin") {
    return join(home, "Library", "Application Support", "video-app");
  }
  return join(process.env.XDG_STATE_HOME || join(home, ".local", "state"), "video-app");
}

/** The one folder every log and crash report goes to. `VIDEO_APP_DIAGNOSTICS_DIR` overrides it. */
export function diagnosticsDir(): string {
  const override = process.env.VIDEO_APP_DIAGNOSTICS_DIR;
  if (override) return override;
  return join(baseDir(), "diagnostics");
}
