/**
 * Release smoke hook (KINETIC_SMOKE=1): once the UI window has loaded, print one JSON line and
 * exit 0; if it has not loaded within 60 s, print a fail line and exit 1. The release workflow
 * runs every installed package this way. Without the variable nothing happens.
 */
export const SMOKE_TIMEOUT_MS = 60_000;

export interface SmokeOptions {
  env: Record<string, string | undefined>;
  userData: string;
  /** Whether Chromium's sandbox is on (no --no-sandbox switch). */
  sandbox: boolean;
  print(line: string): void;
  exit(code: number): void | Promise<void>;
}

export function installSmokeHook(o: SmokeOptions): { ready(): void } | undefined {
  if (o.env.KINETIC_SMOKE !== "1") return undefined;
  let done = false;
  const finish = (result: Record<string, unknown>, code: number) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    o.print(JSON.stringify(result));
    o.exit(code);
  };
  const timer = setTimeout(
    () => finish({ smoke: "fail", reason: "the window was not ready within 60 s" }, 1),
    SMOKE_TIMEOUT_MS,
  );
  return {
    ready: () => finish({ smoke: "ok", userData: o.userData, sandbox: o.sandbox }, 0),
  };
}

export interface SmokeExitDeps {
  flush(): Promise<void>;
  markCleanExit(): void;
  /** Lets the stdout line leave before the process ends. */
  drain(): Promise<void>;
  exit(code: number): void;
}

/**
 * Ends the app like a normal quit (flush diagnostics, mark the session clean), so a smoke run
 * does not make the next launch say Kinetic closed unexpectedly. `app.exit` skips `will-quit`.
 */
export async function smokeExit(code: number, d: SmokeExitDeps): Promise<void> {
  try {
    await d.flush();
    d.markCleanExit();
    await d.drain();
  } finally {
    d.exit(code);
  }
}
