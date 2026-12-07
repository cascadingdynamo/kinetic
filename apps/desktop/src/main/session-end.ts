/**
 * Windows logoff and shutdown. Windows sends a running app neither `will-quit` nor SIGTERM then:
 * Electron emits the window's `session-end` and, as soon as the listeners return, ends the
 * process itself (TerminateCurrentProcessImmediately). So everything here is synchronous: an
 * async write would never run. Without this the session marker stays "running" and the next
 * launch says Kinetic closed unexpectedly after an ordinary shutdown. Electron-free, so it is
 * unit-testable.
 */
export interface SessionEndDeps {
  platform: NodeJS.Platform;
  window: { on(event: "session-end", listener: () => void): unknown };
  /** Marks the session as ended normally (crash-marker.ts). Synchronous. */
  markCleanExit(): void;
  /** Writes the settings, pending changes and window bounds included. Synchronous. */
  flushSettings(): void;
  /** Writes the open project's `.kinetic/prefs.json`, pending changes included. Synchronous. */
  flushProjectPrefs(): void;
  /** Writes the log lines still in memory. Synchronous. */
  flushDiagnostics(): void;
  /** How many project changes the page keeps unsaved (a disk error): they can't be written now
      (the page can't run), so the log says so. */
  keptChanges?: () => number;
  /** Writes a log line (kept in memory until `flushDiagnostics`). */
  log?: (message: string, data: Record<string, unknown>) => void;
}

/** On Windows, ends the session cleanly when the user logs off or shuts down. */
export function handleSessionEnd(d: SessionEndDeps): void {
  if (d.platform !== "win32") return;
  d.window.on("session-end", () => endSession(d));
}

/**
 * The marker first: a lost settings change is far less harm than a false "closed unexpectedly".
 * Then the settings, the open project's local prefs and the log, each on its own so one failing
 * doesn't skip the others. All done when it returns. Never throws.
 */
export function endSession(d: Omit<SessionEndDeps, "platform" | "window">): void {
  const keptLine = () => {
    const count = d.keptChanges?.() ?? 0;
    if (count > 0)
      d.log?.("Ending: project changes not saved to project.json (Windows session end)", {
        count,
      });
  };
  for (const step of [
    d.markCleanExit,
    d.flushSettings,
    d.flushProjectPrefs,
    keptLine,
    d.flushDiagnostics,
  ]) {
    try {
      step();
    } catch {
      // nothing more to do while the session ends
    }
  }
}
