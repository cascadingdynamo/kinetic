/**
 * Whether the user started what an extension is doing now (Task 30 review, I3; spec §4.3, the
 * owner's two-track rule: "extension actions you trigger" are yours). An extension's batch goes
 * on your track (Ctrl+Z) only then; otherwise on the others track, as `extension:<owner>`.
 *
 * The user started it when, and only when, outside any host callback:
 * 1. one of the owner's own commands the user ran is running (from the palette, a menu, a shortcut
 *    or a button), from its call until the promise it returns settles, wherever the user presses
 *    meanwhile (owner, 2026-12-06, Q6: a slow command stays the user's until it settles). A
 *    command an agent runs (`runCommand(id, { by: "agent:<name>" })`)
 *    never counts, nor one another extension runs through `api.runCommand` outside an action the
 *    user started (`by: "extension:<owner>"`); or
 * 2. the page has transient user activation (`navigator.userActivation.isActive`, which script
 *    can't fake) and the last trusted pointer or key press landed inside the owner's own UI (its
 *    panels, status items and Inspector sections, whose roots name their ids: `OWNED_ROOTS`): a
 *    click or typing in its own panel. The activation read is the main window's: Chromium keeps it
 *    per window, so a press in a popped-out window doesn't count yet (#316, before panels can pop
 *    out in Release B; only Settings pops out now, which holds no extension UI).
 * Never inside a host callback (activation, `appliesTo`, a `subscribe` callback): the flag is set
 * for the callback's synchronous run. Work a callback continues after an await is judged by 1 and
 * 2 alone; a background edit that happens during the user's own click in the extension's panel
 * counts as theirs (no way to tell them apart in the page). The same holds for a command an agent
 * or another extension runs: its synchronous part is never the user's (`runBy`), but after its
 * first await `runBy` is gone, so an edit there counts as the user's while a run of the same owner
 * the user started is still open, or within the activation after a press in the owner's UI.
 */
/**
 * The roots the host draws an extension's UI in, each naming the id it was registered under
 * (`<owner>.<name>`): a panel's host (`ui/layout/api.ts`), a status item's slot
 * (`ui/shell/StatusBar.tsx`) and an Inspector section's root (the Inspector, Task 31).
 */
export const OWNED_ROOTS = ["data-panel-host", "data-status-slot", "data-inspector-section"];
const ROOT_SELECTOR = "[data-panel-host],[data-status-slot],[data-inspector-section]";

/** The owners' command runs that count as the user's, each by when it started
    (`performance.now()`). */
const running = new Map<string, Map<object, number>>();
let callbacks = 0;
let lastInputOwner: string | null = null;
const listening = new WeakSet<object>();

interface MaybeElement {
  closest?(selector: string): { getAttribute(name: string): string | null } | null;
}

/** The owner whose UI holds `target` (its id's part before the first dot), or null: Kinetic's own
    UI (a bare id), or no element. */
export function ownerOfTarget(target: unknown): string | null {
  const el = target as MaybeElement | null;
  if (!el || typeof el.closest !== "function") return null;
  const root = el.closest(ROOT_SELECTOR);
  const id = root && OWNED_ROOTS.map((a) => root.getAttribute(a)).find((v) => v);
  const dot = id ? id.indexOf(".") : -1;
  return id && dot > 0 ? id.slice(0, dot) : null;
}

/**
 * Records where a trusted pointer or key press landed (exported for tests): rule 2's last press. A
 * held key's auto-repeat is no new press and is ignored. A press never ends a command run (Q6).
 */
export function noteUserInput(e: {
  isTrusted: boolean;
  target: unknown;
  /** A held key's auto-repeat (`KeyboardEvent.repeat`). */
  repeat?: boolean;
}): void {
  // an auto-repeat is the same press still held (often the shortcut that ran the command)
  if (!e.isTrusted || e.repeat === true) return;
  lastInputOwner = ownerOfTarget(e.target);
}

/** Starts listening for presses in `win` once (every window of the page: an owner's panel can
    be popped out, ADR 0016; nothing in Node). */
export function listenForUserInput(win: Pick<Window, "addEventListener"> | undefined): void {
  if (!win || listening.has(win) || typeof win.addEventListener !== "function") return;
  listening.add(win);
  win.addEventListener("pointerdown", noteUserInput, true);
  win.addEventListener("keydown", noteUserInput, true);
}

/** The main window's transient activation (`globalThis` is main's page): not a popped-out
    window's (#316). */
const activationActive = (): boolean =>
  (globalThis.navigator as { userActivation?: { isActive?: boolean } } | undefined)?.userActivation
    ?.isActive === true;

/**
 * Whether the user started what `owner` is doing now (see the top of this file). `ranBy`: who runs
 * the command running now when it isn't the user (the command registry's `runBy`, injected so this
 * file stays a leaf). In the synchronous part of such a run the answer is no, even while a run of
 * the same owner the user started is still open: the open run is a different one.
 */
export function startedByUser(
  owner: string,
  ranBy: () => string | undefined = () => undefined,
): boolean {
  if (callbacks > 0 || ranBy() !== undefined) return false;
  if (running.has(owner)) return true;
  return activationActive() && lastInputOwner === owner;
}

/** Runs a host callback into extension code (never the user's action). */
export function asCallback<T>(fn: () => T): T {
  callbacks++;
  try {
    return fn();
  } finally {
    callbacks--;
  }
}

/** `fn` wrapped so each call is a host callback. */
export function callbackOf<A extends unknown[], R>(fn: (...a: A) => R): (...a: A) => R {
  return (...a) => asCallback(() => fn(...a));
}

/**
 * An owner's command `run`, wrapped: while it runs (until its promise settles) the owner's
 * batches are the user's. `ranBy` names who runs it when that isn't
 * the user (the command registry's `runBy`: an agent, or another extension on its own); such a
 * run never counts.
 */
export function commandRun(
  owner: string,
  run: () => void | Promise<void>,
  ranBy: () => string | undefined = () => undefined,
): () => void | Promise<void> {
  return () => {
    if (callbacks > 0 || ranBy() !== undefined) return run();
    const token = {};
    let runs = running.get(owner);
    if (!runs) {
      runs = new Map();
      running.set(owner, runs);
    }
    runs.set(token, performance.now());
    const done = () => {
      const mine = running.get(owner);
      mine?.delete(token);
      if (mine?.size === 0) running.delete(owner);
    };
    let r: void | Promise<void>;
    try {
      r = run();
    } catch (e) {
      done();
      throw e;
    }
    if (r && typeof (r as Promise<void>).then === "function") {
      return (r as Promise<void>).finally(done);
    }
    done();
    return r;
  };
}
