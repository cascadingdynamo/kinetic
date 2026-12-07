/**
 * Release smoke hook (KINETIC_SMOKE=1): once the UI shell has mounted (readyWhenShellMounts),
 * print one JSON line and exit 0; if it has not within 60 s, print a fail line and exit 1. The
 * release workflow runs every installed package this way. Without the variable nothing happens.
 */
export const SMOKE_TIMEOUT_MS = 60_000;

/** The most keys the smoke check may ask the page for. */
export const SMOKE_KEYS_MAX = 40;

/**
 * The strings keys scripts/package/smoke.sh names in KINETIC_SMOKE_KEYS (a JSON array of
 * texts): the first 40, or none when the value is anything else.
 */
export function smokeKeysFromEnv(env: Record<string, string | undefined>): string[] {
  try {
    const v: unknown = JSON.parse(env.KINETIC_SMOKE_KEYS ?? "");
    if (!Array.isArray(v) || !v.every((k) => typeof k === "string")) return [];
    return v.slice(0, SMOKE_KEYS_MAX);
  } catch {
    return [];
  }
}

export interface SmokeOptions {
  env: Record<string, string | undefined>;
  userData: string;
  /** Whether Chromium's sandbox is on (no --no-sandbox switch). */
  sandbox: boolean;
  /**
   * More facts for the ok line, read once the shell has mounted: the languages this build has and
   * the shown texts of the keys the check names, so the smoke check can see a language file read from inside the
   * package. They never replace the line's own keys; if they can't be read, the line says why
   * (`factsError`) and is still ok.
   */
  facts?: () => Promise<Record<string, unknown>>;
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
    () => finish({ smoke: "fail", reason: "the UI did not start within 60 s" }, 1),
    SMOKE_TIMEOUT_MS,
  );
  const ok = { smoke: "ok", userData: o.userData, sandbox: o.sandbox };
  return {
    ready: () => {
      if (!o.facts) return finish(ok, 0);
      // a facts function that throws at once is reported the same way
      Promise.resolve()
        .then(o.facts)
        .then(
          (facts) => finish({ ...facts, ...ok }, 0),
          (e: unknown) =>
            finish({ ...ok, factsError: e instanceof Error ? e.message : String(e) }, 0),
        );
    },
  };
}

/**
 * The smoke line's `settingsWindow` (#120: a second window works in this package): `"opened"`
 * once the page drew Settings in its own window (`open`, the page's `kineticSmokeSettings`) and
 * main holds that window shown (`shown`); otherwise what went wrong. Never throws.
 */
export async function settingsWindowFact(o: {
  open(): Promise<unknown>;
  shown(): boolean;
}): Promise<string> {
  let said: unknown;
  try {
    said = await o.open();
  } catch (e) {
    return `not opened: ${e instanceof Error ? e.message : String(e)}`;
  }
  if (said !== "opened") return typeof said === "string" ? said : "not reported";
  return o.shown() ? "opened" : "drawn, but main has no shown Settings window";
}

/**
 * The message that says the UI shell has mounted. App's mount effect runs the shell setup
 * (shell/start.ts), which connects the page to its project (connectProject) as its last step, and
 * the preload then sends this, so it arrives only after React has rendered the shell and every
 * start-up setup call (commands, key handler, check sources, settings notice) has run. A page that loads but throws in a script, or fails to render, never
 * sends it: unlike `did-finish-load`, which fires for any page that loaded. It is the message
 * that already tells main the page is ready for a project, so packaged builds need no extra
 * hook.
 */
export const SHELL_MOUNTED_CHANNEL = "project:listening";

/** What readyWhenShellMounts needs from ipcMain. */
export interface ShellMountedSource {
  on(channel: string, listener: (e: { sender: unknown }) => void): unknown;
  removeListener(channel: string, listener: (e: { sender: unknown }) => void): unknown;
}

/**
 * Calls `hook.ready()` the first time the UI window's page (`ui`, its webContents) says its
 * shell has mounted, then stops listening. Without a hook (no KINETIC_SMOKE) it does nothing.
 */
export function readyWhenShellMounts(
  ipc: ShellMountedSource,
  ui: unknown,
  hook: { ready(): void } | undefined,
): void {
  if (!hook) return;
  const listener = (e: { sender: unknown }) => {
    if (e.sender !== ui) return;
    ipc.removeListener(SHELL_MOUNTED_CHANNEL, listener);
    hook.ready();
  };
  ipc.on(SHELL_MOUNTED_CHANNEL, listener);
}

export interface SmokeExitDeps {
  /** The ending's point of no return (`EndRun.aboutToExit`), told first: this exit always comes. */
  aboutToExit?(): void;
  /** The session's one ending sequence (`endRun`, end-run.ts): saves, log, clean-exit mark. */
  end(): Promise<unknown>;
  /** Lets the stdout line leave before the process ends. */
  drain(): Promise<void>;
  exit(code: number): void;
}

/**
 * Ends the app like a normal quit (the session's one ending sequence: saves, log, clean-exit
 * mark), so a smoke run does not make the next launch say Kinetic closed unexpectedly. Then the
 * stdout line leaves and the app exits (`app.exit` skips `will-quit`), even if the ending threw.
 */
export async function smokeExit(code: number, d: SmokeExitDeps): Promise<void> {
  try {
    d.aboutToExit?.();
    await d.end();
    await d.drain();
  } finally {
    d.exit(code);
  }
}
