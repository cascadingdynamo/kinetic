/**
 * Calling listeners safely. A listener may be an extension's callback (through the extension API),
 * so one that throws must never stop the listeners after it, nor the change that called it (a
 * settings write reaching main, a store update). Each one that throws is reported once to the
 * diagnostics log, and the rest still run.
 */
import { sendDiag } from "./diagnostics.js";

const reported = new WeakSet<object>();

/** Reports a listener that threw: once per listener, to the diagnostics log. */
export function reportListener(listener: object, where: string, error: unknown): void {
  if (reported.has(listener)) return;
  reported.add(listener);
  let detail = "a value that can't be shown";
  try {
    detail = error instanceof Error ? String(error.message) : String(error);
  } catch {
    // a hostile error: the fixed words above
  }
  sendDiag({
    type: "log",
    payload: {
      t: new Date().toISOString(),
      level: "warn",
      proc: "ui",
      msg: `a listener threw (${where}); the others still ran`,
      data: { error: detail.slice(0, 500) },
    },
  });
}

/** Calls each listener in `list` (a snapshot, so one may unsubscribe while called) with `args`. */
export function notifyAll<A extends unknown[]>(
  list: Iterable<(...args: A) => void>,
  where: string,
  ...args: A
): void {
  for (const l of [...list]) {
    try {
      l(...args);
    } catch (e) {
      reportListener(l, where, e);
    }
  }
}

/** `fn` wrapped so it never throws into its caller (reported once instead). */
export function guarded<A extends unknown[]>(fn: (...args: A) => void, where: string) {
  return (...args: A): void => {
    try {
      fn(...args);
    } catch (e) {
      reportListener(fn, where, e);
    }
  };
}
