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

interface Hold {
  /** Held while a gesture that touched it is in progress. */
  gesture: boolean;
  /** Held until this time (ms) after your last change to it; 0: no change timer. */
  until: number;
  /** The findings the clip had when the hold began: those stay listed. */
  known: ReadonlySet<string>;
}

const holds = new Map<string, Hold>();
const listeners = new Set<() => void>();
/** One timer per change, each due when that change's holds end. */
const timers = new Set<ReturnType<typeof setTimeout>>();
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
  const h: Hold = { gesture: false, until: 0, known };
  holds.set(clip, h);
  return h;
}

/** Drops the holds that ended. */
function sweep(): void {
  const now = Date.now();
  let dropped = false;
  for (const [clip, h] of holds) {
    if (!h.gesture && h.until <= now) {
      holds.delete(clip);
      dropped = true;
    }
  }
  if (dropped) changed();
}

function onEdit(e: Editing): void {
  if (e.kind === "end") {
    for (const h of holds.values()) h.gesture = false;
  } else if (e.kind === "gesture") {
    for (const clip of e.clips) holdFor(clip).gesture = true;
  } else {
    const until = Date.now() + GRACE_MS;
    for (const clip of e.clips) {
      const h = holdFor(clip);
      h.until = Math.max(h.until, until);
    }
    const timer = setTimeout(() => {
      timers.delete(timer);
      sweep();
    }, GRACE_MS);
    timers.add(timer);
  }
  sweep();
}

/** Starts listening to what you edit (`source`: the history's `subscribeEditing`; a test's fake). */
export function startChecksGrace(
  source: (fn: (e: Editing) => void) => Unregister = subscribeEditing,
): Unregister {
  const off = source(onEdit);
  return () => {
    off();
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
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
