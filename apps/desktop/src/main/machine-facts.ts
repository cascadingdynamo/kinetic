/**
 * Main's reader of the machine facts (ADR 0012, `apps/desktop/src/shared/machine-facts.ts`): read
 * once per run, then handed to the UI window as one argument (`factsArg`). `machineFactsFrom` is
 * free of Electron so every machine's answer is unit-tested; `machineFacts` supplies the real run.
 */
import { app } from "electron";
import type { InstallKind, MachineFacts, Os } from "../shared/machine-facts.js";
import { sandboxDisabled } from "./sandbox.js";

export interface MachineInput {
  platform: NodeJS.Platform;
  isPackaged: boolean;
  env: NodeJS.ProcessEnv;
  /** The app started with `--no-sandbox` (main/sandbox.ts). */
  sandboxOff: boolean;
}

export function osOf(platform: NodeJS.Platform): Os {
  if (platform === "win32") return "windows";
  if (platform === "darwin") return "mac";
  return "linux";
}

/**
 * How this copy was installed, read as the packaging code does: not packaged is `dev`; on Linux
 * the AppImage runtime sets `APPIMAGE` (the restart's rule, main/restart.ts), else it is the .deb;
 * on Windows electron-builder's portable build sets `PORTABLE_EXECUTABLE_DIR`, else it is the
 * installer's (NSIS).
 */
export function installOf(i: Omit<MachineInput, "sandboxOff">): InstallKind {
  if (!i.isPackaged) return "dev";
  const os = osOf(i.platform);
  if (os === "linux") return i.env.APPIMAGE ? "appimage" : "deb";
  if (os === "windows" && i.env.PORTABLE_EXECUTABLE_DIR) return "portable";
  return "installer";
}

export function machineFactsFrom(i: MachineInput): MachineFacts {
  return Object.freeze({
    os: osOf(i.platform),
    install: installOf(i),
    sandbox: i.sandboxOff ? "off" : "on",
  });
}

let read: MachineFacts | undefined;

/** This run's facts, read the first time they are asked for and the same object after. */
export function machineFacts(): MachineFacts {
  read ??= machineFactsFrom({
    platform: process.platform,
    isPackaged: app.isPackaged,
    env: process.env,
    sandboxOff: sandboxDisabled(),
  });
  return read;
}
