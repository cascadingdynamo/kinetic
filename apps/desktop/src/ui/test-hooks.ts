/** Test handles on `window`: only the integration driver, or KINETIC_TEST_HOOKS=1, turns them on. */

type HookName = "__kineticLayout" | "__kineticPreview" | "__kineticTest";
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
   * work the earlier input caused has rendered). Rejects after `timeoutMs`.
   */
  whenMarker(n: number, timeoutMs?: number): Promise<number>;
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

  const twoFrames = (resolve: (n: number) => void) =>
    target.requestAnimationFrame(() => target.requestAnimationFrame(() => resolve(markers)));

  return {
    get lastPointer() {
      return lastPointer;
    },
    get pointerAtMarker() {
      return pointerAtMarker;
    },
    get markers() {
      return markers;
    },
    whenMarker(n, timeoutMs = 5000) {
      return new Promise<number>((resolve, reject) => {
        if (markers >= n) {
          twoFrames(resolve);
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
            twoFrames(resolve);
          },
        };
        waiting.push(entry);
      });
    },
  };
}
