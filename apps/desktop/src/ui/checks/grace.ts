/**
 * Live Checks' grace (#15): don't complain about what the user is in the middle of. A finding
 * that appears on a clip you are editing is counted at once (the summary and the status bar) but
 * not listed until the edit settles: the gesture ends (pointer up, Esc), or `GRACE_MS` pass after
 * your last change to that clip. What was already listed for the clip when the edit began stays
 * listed (its message may change as the value does). Nothing pops, flashes or takes the focus.
 *
 * What you are editing comes from the history's one signal (`subscribeEditing`: a gesture's previews,
 * its end, your own changes), so agents' and other programs' changes are never held: the agents'
 * list is always complete and immediate. Only rows wait; counts never do.
 */
import { type Editing, subscribeEditing, type Unregister } from "../history.js";
import { notifyAll } from "../listeners.js";
import { type CheckEntry, listChecks } from "./registry.js";

/** How long after your last change to a clip its new findings wait. */
export const GRACE_MS = 1500;

/**
 * One clip's hold. It ends when neither of its reasons is left: no gesture in progress and no
 * change timer running. Each hold owns its one timer, and the timer ends the hold itself, so no
 * clock is ever compared: a wall clock that steps back, or a timer that fires a little early,
 * cannot keep a hold past its time.
 */
interface Hold {
  /** Held while a gesture that touched it is in progress. */
  gesture: boolean;
  /** Runs for `GRACE_MS` after your last change to the clip; restarted by each change. */
  timer: ReturnType<typeof setTimeout> | undefined;
  /** The findings the clip had when the hold began: those stay listed. */
  known: ReadonlySet<string>;
}

const holds = new Map<string, Hold>();
const listeners = new Set<() => void>();
let version = 0;

/** A finding's identity across changes of its message: its source, its check and its clip. */
const identity = (e: CheckEntry): string => `${e.sourceId}\u0000${e.code ?? e.message}`;

function changed(): void {
  version++;
  notifyAll(listeners, "checks grace");
}

/** A hold for `clip`, made with what the clip has now when there is none. */
function holdFor(clip: string): Hold {
  const had = holds.get(clip);
  if (had) return had;
  const known = new Set(
    listChecks()
      .filter((e) => e.clip === clip)
      .map(identity),
  );
  const h: Hold = { gesture: false, timer: undefined, known };
  holds.set(clip, h);
  return h;
}

/** Ends `clip`'s hold when nothing holds it any more; says whether it ended. */
function endIfFree(clip: string, h: Hold): boolean {
  if (h.gesture || h.timer !== undefined) return false;
  holds.delete(clip);
  return true;
}

function onEdit(e: Editing): void {
  let ended = false;
  if (e.kind === "end") {
    for (const [clip, h] of holds) {
      h.gesture = false;
      if (endIfFree(clip, h)) ended = true;
    }
  } else if (e.kind === "gesture") {
    for (const clip of e.clips) holdFor(clip).gesture = true;
  } else {
    for (const clip of e.clips) {
      const h = holdFor(clip);
      if (h.timer !== undefined) clearTimeout(h.timer);
      h.timer = setTimeout(() => {
        h.timer = undefined;
        if (holds.get(clip) === h && endIfFree(clip, h)) changed();
      }, GRACE_MS);
    }
  }
  if (ended) changed();
}

/** Starts listening to what you edit (`source`: the history's `subscribeEditing`; a test's fake). */
export function startChecksGrace(
  source: (fn: (e: Editing) => void) => Unregister = subscribeEditing,
): Unregister {
  const off = source(onEdit);
  return () => {
    off();
    for (const h of holds.values()) if (h.timer !== undefined) clearTimeout(h.timer);
    const had = holds.size > 0;
    holds.clear();
    if (had) changed();
  };
}

/** Whether the finding waits: new on a clip being edited. Counted all the same. */
export function heldBack(e: CheckEntry): boolean {
  if (e.clip === undefined) return false;
  const h = holds.get(e.clip);
  return h !== undefined && !h.known.has(identity(e));
}

/** Calls `l` when a held finding may be listed now (a hold ended). */
export function subscribeGrace(l: () => void): Unregister {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Bumped whenever a hold ends (for useSyncExternalStore). */
export function graceVersion(): number {
  return version;
}
