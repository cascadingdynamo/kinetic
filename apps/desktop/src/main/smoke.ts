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
  exit(code: number): void;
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
