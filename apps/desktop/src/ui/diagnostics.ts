/**
 * The UI page's side of diagnostics. The page never writes files: it sends events to main
 * (`kinetic.diagnostics.send`), which checks and records them. Ids and messages only, never
 * project content.
 */
import type { DiagMessage } from "../worker/protocol.js";

/** Sends one event to main; does nothing when the bridge is missing (unit tests, `#kit`). */
export function sendDiag(msg: DiagMessage): void {
  try {
    window.kinetic?.diagnostics?.send(msg);
  } catch {
    // diagnostics must never break the page
  }
}

/** Passes on one event from the preview worker; main labels it proc "worker" whatever it says. */
export function sendWorkerDiag(msg: DiagMessage): void {
  try {
    window.kinetic?.diagnostics?.sendWorker(msg);
  } catch {
    // diagnostics must never break the page
  }
}

const reasonText = (reason: unknown): { message: string; stack?: string } =>
  reason instanceof Error
    ? { message: reason.message, ...(reason.stack ? { stack: reason.stack } : {}) }
    : { message: String(reason) };

/** Forwards the window's `error` and `unhandledrejection` events as proc "ui" crashes. */
export function installUiDiagnostics(
  target: EventTarget,
  send: (msg: DiagMessage) => void = sendDiag,
): () => void {
  const emit = (kind: "exception" | "rejection", message: string, stack?: string) => {
    try {
      send({
        type: "crash",
        payload: { kind, proc: "ui", message, ...(stack ? { stack } : {}) },
      });
    } catch {
      // never throw from an error handler
    }
  };
  const onError = (e: Event) => {
    const ev = e as Event & { message?: string; error?: unknown };
    if (ev.error instanceof Error) emit("exception", ev.error.message, ev.error.stack);
    else emit("exception", String(ev.message ?? "Unknown error"));
  };
  const onRejection = (e: Event) => {
    const { message, stack } = reasonText((e as Event & { reason?: unknown }).reason);
    emit("rejection", message, stack);
  };
  target.addEventListener("error", onError);
  target.addEventListener("unhandledrejection", onRejection);
  return () => {
    target.removeEventListener("error", onError);
    target.removeEventListener("unhandledrejection", onRejection);
  };
}
