/**
 * Windows logoff and shutdown. Windows sends a running app neither `will-quit` nor SIGTERM then:
 * Electron emits the window's `session-end`, and soon after Windows ends the process. Without
 * this the session marker stays "running" and the next launch says Kinetic closed unexpectedly
 * after an ordinary shutdown. Electron-free, so it is unit-testable.
 */
export interface SessionEndDeps {
  platform: NodeJS.Platform;
  window: { on(event: "session-end", listener: () => void): unknown };
  /** Marks the session as ended normally (crash-marker.ts). Synchronous. */
  markCleanExit(): void;
  /** Writes pending settings (window bounds included). */
  flushSettings(): Promise<void>;
  flushDiagnostics(): Promise<void>;
}

/** On Windows, ends the session cleanly when the user logs off or shuts down. */
export function handleSessionEnd(d: SessionEndDeps): void {
  if (d.platform !== "win32") return;
  d.window.on("session-end", () => void endSession(d));
}

/**
 * The marker first, synchronously: Windows may end the process at any moment after the event,
 * and a lost settings write is far less harm than a false "closed unexpectedly". Then the
 * flushes, each on its own so one failing doesn't skip the other. Never rejects.
 */
export async function endSession(d: Omit<SessionEndDeps, "platform" | "window">): Promise<void> {
  try {
    d.markCleanExit();
  } catch {
    // the marker module never throws today; nothing more to do if it ever does
  }
  await d.flushSettings().catch(() => {});
  await d.flushDiagnostics().catch(() => {});
}
