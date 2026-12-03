/**
 * The minimal history of project changes (plan Task 10; hard rules 2 and 3): every change to the
 * project is an operation that main applies to project.json (`project.applyOperation`), and main
 * answers with the call that undoes it. Undo runs that call through the same write path, and its
 * own inverse is what Redo runs. Each answer also carries the file's bytes before and after as
 * hashes: while project.json is still as that write left it, main undoes (and redoes) byte for
 * byte. Undo after an outside edit runs the operation instead, so it sets the old value and keeps
 * the edit, and Redo then takes back exactly what Undo did (a hand-written value Undo replaced
 * comes back). Milestone 3 grows this history; it does not
 * replace it.
 *
 * Changes run one at a time, in the order asked. A refused change shows one `bad` toast with the
 * problem (its English cause goes to Output) and changes nothing here: a refused Undo or Redo stays
 * on its stack, so it can be tried again. The history lasts while the project is open
 * (`clearHistory` on open and close); it is not kept across a relaunch.
 */
import type { OperationCall } from "@kinetic/project";
import { projectWriteText } from "../shared/project-write.js";
import { notifyAll } from "./listeners.js";
import { appendOutput } from "./output/log.js";
import { useStore } from "./store.js";

export type Unregister = () => void;

/** Who made a change: the user, an agent, or an extension through `api.settings.set` (named by
    its owner id). M3 shows it in the history. */
export type ChangeBy = "you" | "ai" | `extension:${string}`;

/** The file's bytes before and after a write, as main hashed them: with them main undoes byte for
    byte while the file is still as that write left it (`ProjectWriteExact`). */
type Exact = { before: string; after: string };

interface Entry {
  /** The call to run: the inverse on the Undo stack, the change again on the Redo stack. */
  call: OperationCall;
  by: ChangeBy;
  /** The write this entry takes back (main's answer to it), if main gave its bytes' hashes. */
  exact?: Exact;
}

/** Main's answer to a change that was written: the call that undoes it, and its bytes' hashes. */
interface Applied {
  inverse: OperationCall;
  exact?: Exact;
}

let undoStack: Entry[] = [];
let redoStack: Entry[] = [];
/** Bumped by `clearHistory`: a change still in flight from before doesn't land in the new history. */
let era = 0;
/** The newest write main has answered in this era (`ProjectPayload.writes`); 0: none yet. */
let latestWrite = 0;
let queue: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();
const appliedListeners = new Set<(call: OperationCall) => void>();

function changed(): void {
  notifyAll(listeners, "history");
}

/** Runs `job` after every change asked for before it. */
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job);
  queue = run.catch(() => {});
  return run;
}

/**
 * Applies `call` through main. The inverse, or null when refused (toast and Output said why).
 * `mine`: the era it was asked in; an answer that comes after a project opened or closed says
 * nothing about the project now open, so it is neither counted nor announced.
 */
async function apply(call: OperationCall, mine: number, exact?: Exact): Promise<Applied | null> {
  let r: Awaited<ReturnType<typeof window.kinetic.project.applyOperation>>;
  try {
    r = await (exact
      ? window.kinetic.project.applyOperation(call, exact)
      : window.kinetic.project.applyOperation(call));
  } catch (e) {
    // a malformed call (a bug, not the user's file): the command error route reports it
    throw e instanceof Error ? e : new Error(String(e));
  }
  if ("problem" in r) {
    useStore.getState().toast(projectWriteText(r.problem), "bad");
    if (r.reason)
      appendOutput({ level: "warn", source: "Project", text: `Change not saved: ${r.reason}` });
    return null;
  }
  if (mine === era) {
    latestWrite = Math.max(latestWrite, r.write);
    notifyAll(appliedListeners, "history applied", call);
  }
  return r.exact ? { inverse: r.inverse, exact: r.exact } : { inverse: r.inverse };
}

const entry = (call: OperationCall, by: ChangeBy, exact: Exact | undefined): Entry =>
  exact ? { call, by, exact } : { call, by };

/** Applies a change and records it for Undo. Resolves false when it was refused. */
export function applyOp(call: OperationCall, by: ChangeBy): Promise<boolean> {
  return enqueue(async () => {
    const mine = era;
    const done = await apply(call, mine);
    if (!done) return false;
    if (mine === era) {
      undoStack.push(entry(done.inverse, by, done.exact));
      redoStack = [];
      changed();
    }
    return true;
  });
}

/** Takes back the last change. A refused undo stays, so it can be tried again. */
export function undo(): Promise<void> {
  return enqueue(async () => {
    const mine = era;
    const top = undoStack.pop();
    if (!top) return;
    changed();
    const done = await apply(top.call, mine, top.exact).catch((e: unknown) => {
      if (mine === era) undoStack.push(top);
      changed();
      throw e;
    });
    if (mine !== era) return;
    if (done) redoStack.push(entry(done.inverse, top.by, done.exact));
    else undoStack.push(top);
    changed();
  });
}

/** Makes the last undone change again. A refused redo stays, so it can be tried again. */
export function redo(): Promise<void> {
  return enqueue(async () => {
    const mine = era;
    const top = redoStack.pop();
    if (!top) return;
    changed();
    const done = await apply(top.call, mine, top.exact).catch((e: unknown) => {
      if (mine === era) redoStack.push(top);
      changed();
      throw e;
    });
    if (mine !== era) return;
    if (done) undoStack.push(entry(done.inverse, top.by, done.exact));
    else redoStack.push(top);
    changed();
  });
}

/** Who made each change Undo can take back, oldest first. */
export function undoAuthors(): ChangeBy[] {
  return undoStack.map((e) => e.by);
}

export function canUndo(): boolean {
  return undoStack.length > 0;
}

export function canRedo(): boolean {
  return redoStack.length > 0;
}

/** Forgets every change (a project opened or closed). */
export function clearHistory(): void {
  era++;
  latestWrite = 0;
  undoStack = [];
  redoStack = [];
  changed();
}

/** Calls `fn` when Undo or Redo becomes possible or impossible; returns the unsubscribe function. */
export function subscribeHistory(fn: () => void): Unregister {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Calls `fn` with each call main has just written (a change, an undo or a redo), before the file
 * watcher's reload arrives: the settings runtime shows a pref's new value at once.
 */
export function onOperationApplied(fn: (call: OperationCall) => void): Unregister {
  appliedListeners.add(fn);
  return () => appliedListeners.delete(fn);
}

/**
 * True when a project payload was read before the newest write main has answered (its `writes`,
 * see `ProjectPayload.writes`, is lower): what it read is older than what the page already shows,
 * such as the value an Undo just wrote. Its project values must not be used; main asks for a
 * reload after that write (tried once more if it fails). False for a payload that doesn't say
 * (it read nothing).
 */
export function readBeforeLatestWrite(writes: number | undefined): boolean {
  return writes !== undefined && writes < latestWrite;
}
