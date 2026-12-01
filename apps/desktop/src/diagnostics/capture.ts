import { mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { type CrashInput, newDumps } from "./crash-report.js";
import type { ProcName } from "./logger.js";
import { loadElectron } from "./paths.js";

export const EXIT_CODE_CRASH = 70;
const WATCHDOG_MS = 5000;

interface CaptureTarget {
  reportCrash(c: CrashInput): Promise<string>;
  log(level: "error", msg: string, data?: Record<string, unknown>): void;
  flush(): Promise<void>;
}

let uninstallPrevious: (() => void) | undefined;

function describe(err: unknown): { message: string; stack?: string } {
  if (err instanceof Error)
    return { message: err.message, ...(err.stack ? { stack: err.stack } : {}) };
  return { message: String(err) };
}

/** Installs process-level capture. Calling again replaces the previous install. */
export function installCapture(target: CaptureTarget, proc: ProcName, crashesDir: string): void {
  uninstallPrevious?.();
  let crashing = false;

  const die = async (input: CrashInput): Promise<void> => {
    if (crashing) process.exit(EXIT_CODE_CRASH);
    crashing = true;
    // whatever happens below (a hanging sink, a stuck write), the process still exits
    setTimeout(() => process.exit(EXIT_CODE_CRASH), WATCHDOG_MS).unref();
    try {
      await target.reportCrash(input);
      await target.flush();
    } catch {
      // still exit
    }
    process.exit(EXIT_CODE_CRASH);
  };

  const onException = (err: unknown) => void die({ kind: "exception", proc, ...describe(err) });
  const onRejection = (reason: unknown) => {
    const d = describe(reason);
    try {
      target.log("error", "unhandled rejection", { message: d.message });
    } catch {
      // logging must never stop the crash path
    }
    void die({ kind: "rejection", proc, ...d });
  };
  process.on("uncaughtException", onException);
  process.on("unhandledRejection", onRejection);
  uninstallPrevious = () => {
    process.off("uncaughtException", onException);
    process.off("unhandledRejection", onRejection);
  };

  if (proc === "main") installElectronCapture(target, crashesDir);
}

/** Only active inside Electron. Tested by Task 9's integration tests. */
let electronInstalled = false;
let electronTarget: CaptureTarget | undefined;

function installElectronCapture(target: CaptureTarget, crashesDir: string): void {
  const electron = loadElectron();
  if (!electron) return;
  electronTarget = target; // a repeated init swaps the target; listeners are registered once
  if (electronInstalled) return;
  electronInstalled = true;
  const nativeDir = join(crashesDir, "native");
  mkdirSync(nativeDir, { recursive: true });
  electron.app.setPath("crashDumps", nativeDir); // must come before start()
  electron.crashReporter.start({ uploadToServer: false, compress: true });

  const known = new Set<string>(readdirSync(nativeDir));
  const report = (input: CrashInput) => {
    const dump = newDumps(nativeDir, known)[0];
    if (dump) known.add(dump.slice("native/".length));
    electronTarget?.reportCrash(dump ? { ...input, nativeDump: dump } : input).catch(() => {});
  };
  electron.app.on(
    "render-process-gone",
    (_e, _wc, details: { reason?: string; exitCode?: number }) =>
      report({
        kind: "renderer-gone",
        proc: "host",
        message: `Renderer process gone: ${details?.reason ?? "unknown"}`,
        details: { reason: details?.reason, exitCode: details?.exitCode },
      }),
  );
  electron.app.on(
    "child-process-gone",
    (_e, details: { type?: string; reason?: string; exitCode?: number; name?: string }) =>
      report({
        kind: "child-process-gone",
        proc: "main",
        message: `Child process gone: ${details?.type ?? "unknown"} (${details?.reason ?? "unknown"})`,
        details: {
          type: details?.type,
          reason: details?.reason,
          exitCode: details?.exitCode,
          name: details?.name,
        },
      }),
  );
}
