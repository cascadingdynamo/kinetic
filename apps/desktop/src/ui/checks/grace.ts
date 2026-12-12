/**
 * Live Checks' grace (#15): don't complain about what the user is in the middle of. A finding
 * that appears on a clip you are editing is counted at once (the summary and the status bar) but
 * not listed until the edit settles: the gesture ends (pointer up, Esc), or `GRACE_MS` pass after
 * your last change to that clip. What was already listed for the clip when the edit began stays
 * listed (its message may change as the value does). Nothing pops, flashes or takes the focus.
 *
 * Code edits come from typingLines. Clip edits come from the history (`subscribeEditing`: a gesture's previews,
 * its end, your own changes), so agents' and other programs' changes are never held: the agents'
 * list is always complete and immediate. Only rows wait; counts never do.
 */
import { type Editing, subscribeEditing, type Unregister } from "../history.js";
import { notifyAll } from "../listeners.js";
import { useStore } from "../store.js";
import { codeLocation } from "./code-location.js";
import { type CheckEntry, listChecks } from "./registry.js";

/** How long after your last change to a clip or line its new findings wait. */
export const GRACE_MS = 1500;

/**
 * One clip or group of lines. It ends when neither of its reasons is left: no gesture in progress and no
 * change timer running. Each hold owns its one timer, and the timer ends the hold itself, so no
 * clock is ever compared: a wall clock that steps back, or a timer that fires a little early,
 * cannot keep a hold past its time.
 */
interface Hold {
  /** Held while a gesture or IME composition is in progress. */
  gesture: boolean;
  /** Runs for `GRACE_MS` after your last change to it; restarted by each change. */
  timer: ReturnType<typeof setTimeout> | undefined;
  /** The findings it had when the hold began: those stay listed. */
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

function endIfFree(group: Map<string, Hold>, key: string, h: Hold): boolean {
  if (h.gesture || h.timer !== undefined) return false;
  return group.delete(key);
}

function restart(group: Map<string, Hold>, key: string, h: Hold): void {
  if (h.timer !== undefined) clearTimeout(h.timer);
  h.timer = setTimeout(() => {
    h.timer = undefined;
    if (group.get(key) === h && endIfFree(group, key, h)) changed();
  }, GRACE_MS);
}

function onEdit(e: Editing): void {
  let ended = false;
  if (e.kind === "end") {
    for (const [clip, h] of holds) {
      h.gesture = false;
      if (endIfFree(holds, clip, h)) ended = true;
    }
  } else if (e.kind === "gesture") {
    for (const clip of e.clips) holdFor(clip).gesture = true;
  } else {
    for (const clip of e.clips) {
      restart(holds, clip, holdFor(clip));
    }
  }
  if (ended) changed();
}

type Lines = readonly { from: number; to: number }[];
interface LineHold extends Hold {
  file: string;
  ranges: Lines;
}
const lineHolds = new Map<string, LineHold>();

// One timer per group of ranges, even for a paste spanning thousands of lines.
function includes(ranges: Lines, line: number): boolean {
  return ranges.some(({ from, to }) => from <= line && line <= to);
}

// Several different errors on a line can have the same broad check code (e.g. build).
function lineIdentity(e: CheckEntry, line: number): string {
  return JSON.stringify([line, e.sourceId, e.clip, e.code, e.message]);
}

/** Inclusive one-based changed lines. An empty update can end IME composition without a change. */
export function typingLines(file: string, ranges: Lines, composing: boolean): void {
  if (ranges.length) {
    const key = JSON.stringify([file, ranges]);
    let h = lineHolds.get(key);
    if (!h) {
      const known = new Set<string>();
      for (const e of listChecks()) {
        const at = codeLocation(e);
        // A prior overlapping hold may already be hiding this finding.
        if (at?.file === file && includes(ranges, at.line) && !heldBack(e)) {
          known.add(lineIdentity(e, at.line));
        }
      }
      h = { file, ranges, known, gesture: false, timer: undefined };
      lineHolds.set(key, h);
    }
    h.gesture = composing;
    restart(lineHolds, key, h);
  }
  if (!composing) {
    let ended = false;
    for (const [key, h] of lineHolds) {
      if (h.file !== file) continue;
      h.gesture = false;
      if (endIfFree(lineHolds, key, h)) ended = true;
    }
    if (ended) changed();
  }
}

function resetHolds(): void {
  if (!holds.size && !lineHolds.size) return;
  for (const group of [holds, lineHolds]) {
    for (const h of group.values()) if (h.timer !== undefined) clearTimeout(h.timer);
    group.clear();
  }
  changed();
}

/** Starts listening to what you edit (`source`: the history's `subscribeEditing`; a test's fake). */
export function startChecksGrace(
  source: (fn: (e: Editing) => void) => Unregister = subscribeEditing,
): Unregister {
  const off = source(onEdit);
  const offStore = useStore.subscribe((next, prev) => {
    if (next.opens !== prev.opens) resetHolds();
  });
  return () => {
    off();
    offStore();
    resetHolds();
  };
}

/** New on a clip or line being edited. Counted all the same. */
export function heldBack(e: CheckEntry): boolean {
  const at = codeLocation(e);
  if (at) {
    for (const h of lineHolds.values()) {
      if (
        h.file === at.file &&
        includes(h.ranges, at.line) &&
        !h.known.has(lineIdentity(e, at.line))
      )
        return true;
    }
  }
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
