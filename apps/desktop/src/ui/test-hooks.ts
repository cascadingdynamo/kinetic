/** Test handles on `window`: only the integration driver, or KINETIC_TEST_HOOKS=1, turns them on. */

type HookName =
  | "__kineticCompactHint"
  | "__kineticLayout"
  | "__kineticPreview"
  | "__kineticSettled"
  | "__kineticTest"
  | "__kineticToasts"
  | "__kineticWindows";
type HookTarget = { kinetic?: { app?: { testHooks?: boolean } } } & object;

/** Puts `value` on the window as `name`, only when the bridge says test hooks are on. */
export function exposeForTests(
  name: HookName,
  value: unknown,
  target: HookTarget = window as never,
): void {
  if (target.kinetic?.app?.testHooks !== true) return;
  Object.assign(target, { [name]: value });
}

/**
 * The harness's input barrier marker (`AppHarness.settle()`): a Control key press, held with
 * Ctrl and flagged as on the number pad, which no real keyboard sends. It is a lone modifier
 * with Ctrl held, so the page grants no user activation for it and its focus-visible heuristic
 * ignores it (Blink skips both for such a press); the listener below swallows it before any app
 * handler sees it.
 */
export const BARRIER_KEY = { key: "Control", location: 3 } as const;
/** The same marker as `webContents.sendInputEvent` takes it (keyDown, then keyUp). */
export const BARRIER_INPUT = { keyCode: "Control", modifiers: ["control", "iskeypad"] } as const;

/** What the input hooks record, for the integration harness (`window.__kineticTest.input`). */
export interface TestInput {
  /** This page's own token: a reload makes a new page, whose marker count starts again. */
  readonly page: string;
  /** Where the page last saw the pointer (client px), or null before any pointer move. */
  readonly lastPointer: { x: number; y: number } | null;
  /**
   * Where the pointer was when the last marker was handled: every move sent before the marker
   * must already be in it (the barrier's own check; a read after the frames could not tell).
   */
  readonly pointerAtMarker: { x: number; y: number } | null;
  /** Barrier markers handled so far. */
  readonly markers: number;
  /**
   * Resolves once `n` markers have been handled and two animation frames have run since (so the
   * work the earlier input caused has rendered). Rejects if the marker is not seen within
   * `timeoutMs`, and again if, once it is, no frames come within `framesMs` (default
   * `timeoutMs`; a launch's first frame waits on the GPU process and gets longer). `framesMs`
   * null: resolves as soon as the marker is handled, with no frame wait (the harness's ordering
   * of a read after input, input-order.ts).
   */
  whenMarker(n: number, timeoutMs?: number, framesMs?: number | null): Promise<number>;
}

type InputTarget = HookTarget &
  Pick<Window, "addEventListener" | "requestAnimationFrame" | "setTimeout" | "clearTimeout">;

/**
 * Installs the harness's input hooks, only when test hooks are on (returns null otherwise).
 * Call it before any app code adds listeners: the marker listener is a capture listener on the
 * window, so it runs before every other listener (window capture listeners run in the order
 * they were added) and stops the marker there.
 *
 * Why a key: the page's input queue is first in, first out. Pointer moves wait in it for the next
 * frame (and a newer move merges into a queued one), but a key event is not held: it is handled
 * as soon as it arrives, after everything queued before it. So when the marker is handled, every
 * input sent before it has been handled too. (A move sent *after* the marker may merge into a
 * move queued before it and so land first; that only makes the barrier cover more.)
 */
export function installTestInput(target: InputTarget = window as never): TestInput | null {
  if (target.kinetic?.app?.testHooks !== true) return null;
  let lastPointer: { x: number; y: number } | null = null;
  let pointerAtMarker: { x: number; y: number } | null = null;
  let markers = 0;
  const page = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const waiting: { n: number; done: () => void }[] = [];

  target.addEventListener(
    "pointermove",
    (e) => {
      lastPointer = { x: e.clientX, y: e.clientY };
    },
    true,
  );
  const swallow = (e: KeyboardEvent) => {
    if (e.key !== BARRIER_KEY.key || e.location !== BARRIER_KEY.location) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    if (e.type !== "keydown") return;
    markers++;
    pointerAtMarker = lastPointer;
    for (let i = waiting.length - 1; i >= 0; i--) {
      const w = waiting[i];
      if (w && w.n <= markers) {
        waiting.splice(i, 1);
        w.done();
      }
    }
  };
  for (const type of ["keydown", "keypress", "keyup"] as const) {
    target.addEventListener(type, swallow, true);
  }

  // Its own bounded wait: a window that draws no frames (throttled, occluded) must fail here
  // with a clear message, not hang until the test runner's own timeout.
  const twoFrames = (
    n: number,
    timeoutMs: number,
    resolve: (n: number) => void,
    reject: (e: Error) => void,
  ) => {
    let done = false;
    const timer = target.setTimeout(() => {
      if (done) return;
      done = true;
      reject(
        new Error(
          `settle: barrier marker ${n} was handled but no frame was drawn within ${timeoutMs}ms`,
        ),
      );
    }, timeoutMs);
    target.requestAnimationFrame(() =>
      target.requestAnimationFrame(() => {
        if (done) return;
        done = true;
        target.clearTimeout(timer);
        resolve(markers);
      }),
    );
  };

  return {
    page,
    get lastPointer() {
      return lastPointer;
    },
    get pointerAtMarker() {
      return pointerAtMarker;
    },
    get markers() {
      return markers;
    },
    whenMarker(n, timeoutMs = 5000, framesMs = timeoutMs) {
      return new Promise<number>((resolve, reject) => {
        const then = () =>
          framesMs === null ? resolve(markers) : twoFrames(n, framesMs, resolve, reject);
        if (markers >= n) {
          then();
          return;
        }
        const timer = target.setTimeout(() => {
          const i = waiting.indexOf(entry);
          if (i >= 0) waiting.splice(i, 1);
          reject(new Error(`settle: barrier marker ${n} not seen after ${timeoutMs}ms`));
        }, timeoutMs);
        const entry = {
          n,
          done: () => {
            target.clearTimeout(timer);
            then();
          },
        };
        waiting.push(entry);
      });
    },
  };
}

/**
 * Picks the number of the marker each barrier waits for (the driver's side of `settle()`).
 * Markers are handled in the order they were sent, so the k-th one sent on a page is the k-th
 * one the page counts. Counting what was *sent* (not what the page has seen) means a marker that
 * arrives late, after its own barrier timed out, can never satisfy a later barrier. A new page
 * (a reload) starts its own count.
 */
export function barrierIds(): { next(page: { page: string; markers: number }): number } {
  let page = "";
  let sent = 0;
  return {
    next(p) {
      if (p.page !== page) {
        page = p.page;
        sent = p.markers;
      }
      sent = Math.max(sent, p.markers) + 1;
      return sent;
    },
  };
}

/** What `openBlank` asks of main for a test window (defaults: a 400x300 window remembered nowhere). */
export interface BlankWindowOptions {
  remember?: "state" | "page" | "none";
  size?: { width: number; height: number };
  /** How long its page may take to load before `openBlank` fails, naming the window: the
      harness's open bound (OPEN_WAIT_MS). Without it, `openBlank` waits for the load alone. */
  loadMs?: number;
}

/**
 * The extra-window test handles (`window.__kineticWindows`, ADR 0016), until the window registry
 * (plan Task 3) opens real ones: `openBlank(key)` prepares a window with main and opens it as the
 * registry will (`window.open` of the empty window page), resolving once its page has loaded;
 * `get(key)` is its `Window`, which the harness's `a.win(key).ui` runs against; what main told
 * the page about the windows (close requests, held closes, places) is recorded.
 */
export function installWindowsTestHook(target: Window = window): void {
  const bridge = target.kinetic;
  if (bridge?.app?.testHooks !== true || !bridge.windows) return;
  const opened = new Map<string, Window>();
  const closeRequests: string[] = [];
  const closeBlocked: string[] = [];
  const places: { key: string; place: unknown }[] = [];
  bridge.windows.onCloseRequested((key) => closeRequests.push(key));
  bridge.window.onCloseBlocked((key) => closeBlocked.push(key));
  bridge.windows.onPlaceChanged((key, place) => places.push({ key, place }));
  exposeForTests(
    "__kineticWindows",
    {
      async openBlank(key: string, o: BlankWindowOptions = {}): Promise<boolean> {
        const size = o.size ?? { width: 400, height: 300 };
        await bridge.windows.prepare({
          key,
          title: key,
          size,
          min: { width: 200, height: 200 },
          remember: o.remember ?? "none",
        });
        const w = target.open(`kinetic-ui://app/window.html#${key}`, key);
        if (!w) return false;
        opened.set(key, w);
        // the first document is the initial about:blank; the window page replaces it
        await new Promise<void>((resolve, reject) => {
          const ready = () =>
            w.location.pathname === "/window.html" && w.document.readyState === "complete";
          if (ready()) {
            resolve();
            return;
          }
          // a hang bound, named: a window main destroyed or never loaded fails here, not later
          const loadMs = o.loadMs;
          const timer =
            loadMs === undefined
              ? undefined
              : target.setTimeout(
                  () =>
                    reject(new Error(`openBlank(${key}): its page did not load in ${loadMs} ms`)),
                  loadMs,
                );
          w.addEventListener(
            "load",
            () => {
              if (timer !== undefined) target.clearTimeout(timer);
              resolve();
            },
            { once: true },
          );
        });
        return true;
      },
      get: (key: string) => opened.get(key),
      close: (key: string) => bridge.windows.close(key),
      closeRequests,
      closeBlocked,
      places,
    },
    target as never,
  );
}
