/**
 * Whether the user started what an extension is doing now (Task 30 review, I3; spec §4.3, the
 * owner's two-track rule: "extension actions you trigger" are yours). An extension's batch goes
 * on your track (Ctrl+Z) only then; otherwise on the others track, as `extension:<owner>`.
 *
 * The user started it when, and only when, outside any host callback:
 * 1. one of the owner's own commands is running (from the palette, a menu or a shortcut), from its
 *    call until the promise it returns settles; a command another extension runs through
 *    `api.runCommand` counts only if that extension's action was started by the user; or
 * 2. the page has transient user activation (`navigator.userActivation.isActive`, which script
 *    can't fake) and the last trusted pointer or key press landed inside the owner's own UI (its
 *    panels, status items and Inspector sections, whose roots name their ids: `OWNED_ROOTS`): a
 *    click or typing in its own panel.
 * Never inside a host callback (activation, `appliesTo`, a `subscribe` callback): the flag is set
 * for the callback's synchronous run. Work a callback continues after an await is judged by 1 and
 * 2 alone; a background edit that happens during the user's own click in the extension's panel
 * counts as theirs (no way to tell them apart in the page).
 */
/**
 * The roots the host draws an extension's UI in, each naming the id it was registered under
 * (`<owner>.<name>`): a panel's host (`ui/layout/api.ts`), a status item's slot
 * (`ui/shell/StatusBar.tsx`) and an Inspector section's root (the Inspector, Task 31).
 */
export const OWNED_ROOTS = ["data-panel-host", "data-status-slot", "data-inspector-section"];
const ROOT_SELECTOR = "[data-panel-host],[data-status-slot],[data-inspector-section]";

const running = new Map<string, number>();
let callbacks = 0;
let notCounted = 0;
let lastInputOwner: string | null = null;
let listening = false;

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

/** Records where a trusted pointer or key press landed (exported for tests). */
export function noteUserInput(e: { isTrusted: boolean; target: unknown }): void {
  if (e.isTrusted) lastInputOwner = ownerOfTarget(e.target);
}

/** Starts listening for presses once (the page; nothing in Node). */
export function listenForUserInput(): void {
  if (listening || typeof window === "undefined" || typeof window.addEventListener !== "function")
    return;
  listening = true;
  window.addEventListener("pointerdown", noteUserInput, true);
  window.addEventListener("keydown", noteUserInput, true);
}

const activationActive = (): boolean =>
  (globalThis.navigator as { userActivation?: { isActive?: boolean } } | undefined)?.userActivation
    ?.isActive === true;

/** Whether the user started what `owner` is doing now (see the top of this file). */
export function startedByUser(owner: string): boolean {
  if (callbacks > 0) return false;
  if ((running.get(owner) ?? 0) > 0) return true;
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

/** Runs `fn` (an `api.runCommand` the caller's own action didn't start) so that the command it
    runs doesn't count as the user's. */
export function notByUser<T>(fn: () => T): T {
  notCounted++;
  try {
    return fn();
  } finally {
    notCounted--;
  }
}

/** An owner's command `run`, wrapped: while it runs (until its promise settles) the owner's
    batches are the user's, unless another extension ran it on its own. */
export function commandRun(
  owner: string,
  run: () => void | Promise<void>,
): () => void | Promise<void> {
  return () => {
    if (notCounted > 0 || callbacks > 0) return run();
    running.set(owner, (running.get(owner) ?? 0) + 1);
    const done = () => {
      const n = (running.get(owner) ?? 1) - 1;
      if (n > 0) running.set(owner, n);
      else running.delete(owner);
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
