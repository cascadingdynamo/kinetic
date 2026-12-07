/**
 * The history of project changes (plan Task 18, spec §4.3; hard rules 2 and 3). Every change is a
 * batch of operations: the page runs it on its own copy of project.json at once (the optimistic
 * store: `showDocument`), and main writes it (`project.applyBatch`), the one authority. Main
 * answers with the calls that undo it, the values it touched and the file's bytes' hashes; a
 * refusal shows the document from before again and one `bad` toast (its English cause goes to
 * Output). The ids the page made are sent along, so main writes the clip the page shows.
 *
 * **Two tracks** (owner, 2026-12-03). Your changes and the extension actions you start are on the
 * `you` track (Ctrl+Z, Ctrl+Shift+Z); agents' changes and edits by other programs on `others`
 * (`history.undoOthers`, `history.redoOthers`). Undo runs an entry's undo calls on the document as
 * it is now, value by value, so the other track's later changes to other values stay; main writes
 * it byte for byte while project.json is still as that entry left it. When a later entry on the
 * other track touched one of the same values, Undo asks (`setConflictChooser`): undo both, the
 * later one first, as one write, or leave it. Redo runs the undo's own undo calls, so it never
 * makes new ids; a value the other track changed since the undo refuses the redo with a toast.
 *
 * **Gestures** (`beginGesture`): a drag shows each move in the store without writing, and commits
 * one batch (one write, one entry) or cancels with nothing written. **Merging**: repeated changes
 * with the same `merge` key on one track within 1 s join the previous entry, each still written.
 *
 * **Outside edits** (plan Task 19): another program's save main told apart from its own writes
 * (`recordOutside`) is one `outside` entry on `others`, ordered by main's number for it among the
 * writes; it ends a gesture in progress. Its undo puts the whole document from before back
 * (`replaceDocument`), byte for byte while the file is still as the save left it, so every later
 * change, on either track, goes with it: Undo asks first, and its Redo is refused once anything
 * changed since.
 *
 * **Disk errors keep the change** (plan Task 20, spec §4.2). When main can't write a change because
 * the disk refused (full, read-only, busy, gone: `keepsChange`), the change stays on screen and is
 * unsaved (`unsavedCount`): no entry yet, since main gave no undo. The next change, an Undo or Redo,
 * or Retry Save (`retrySave`) writes the unsaved ones first, in order; a change asked while they
 * still fail joins them untried, so the file gets them in the order they were made. One toast when
 * the project becomes unsaved and when a Retry the user asked for fails; Output gets a line with
 * the code for every failed write. An undo or redo that hits a disk error is refused as before
 * (the entry stays). The app's ending writes them (`saveUnsavedForEnding`) or fails, so a restart
 * stops; a quit or close asks first (shell/unsaved-ending.ts).
 *
 * Changes run one at a time, in the order asked. A batch that changes nothing makes no entry. The
 * history lasts while the project is open (`clearHistory` on open and close).
 */
import {
  type ChangeResult,
  changeResult,
  createOperationContext,
  type OperationCall,
  type OperationProblem,
  type ProjectDoc,
  type Refusal,
  recordingContext,
  applyBatch as runOnDoc,
  seededContext,
  type Touched,
  touchedValues,
  touchesOverlap,
  undoReach,
} from "@kinetic/project";
import type {
  ProjectBatchAnswer,
  ProjectBatchMeta,
  ProjectChangeBy,
  ProjectOutsideChange,
  ProjectPayload,
} from "../shared/bridge.js";
import {
  keepsChange,
  type ProjectWriteProblem,
  projectWriteText,
} from "../shared/project-write.js";
import { type StringKey, t } from "../shared/strings/index.js";
import {
  docBeforeSave,
  entryName,
  type Named,
  type NameSource,
  namesBefore,
  redoRefusedText,
} from "./history-names.js";
import { notifyAll } from "./listeners.js";
import { appendOutput } from "./output/log.js";
import { pageComponents, setPageComponents, subscribePageComponents } from "./page-components.js";
import { allProblems, useStore } from "./store.js";

export type Unregister = () => void;

/** Who made a change (spec §4.3): you, an agent by its name (`agent:<name>`), an extension (by its
    owner id, an action you started) or another program (shared/change-by.ts). */
export type ChangeBy = ProjectChangeBy;

/** The agent's name in `by` (the History's tooltip shows it), or undefined. */
export { agentOf } from "../shared/change-by.js";

/** Your changes and the extension actions you start, or agents' and other programs'. */
export type Track = "you" | "others";

export const trackOf = (by: ChangeBy): Track =>
  by === "outside" || by.startsWith("agent:") ? "others" : "you";

/** A batch's track: the one its caller decided (an extension's: whether the user started it,
    `extension-host/user-action.ts`), else by who made it. */
const trackOfBatch = (o: Pick<BatchOptions, "by" | "track">): Track => o.track ?? trackOf(o.by);

/** The file's bytes before and after a write, as main hashed them (`ProjectWriteExact`). */
type Exact = { before: string; after: string };

/** Repeated changes on one target this close together join one entry (spec §4.3). */
export const MERGE_WINDOW_MS = 1000;

export interface Entry {
  readonly id: number;
  /** What was asked, in order (several, once merged). */
  calls: OperationCall[];
  /** What flips it, in the order to run: while done, its undo calls (the latest change's first,
      once merged); while undone, the undo's own undo calls, which Redo runs. */
  inverse: OperationCall[];
  by: ChangeBy;
  track: Track;
  label?: StringKey;
  /** The label's English text when it was recorded: an extension's strings go when it stops, and
      its entries stay readable (`historyLabel`). */
  labelText?: string;
  /** An agent's own words for its change (a `kinetic apply` batch's label), shown as written. */
  title?: string;
  /** Another process saved it (another program, or an agent's `kinetic apply`): its undo puts the
      document from before back whole. */
  saved?: true;
  target: "project";
  /** The values it changed (main's answer): what conflicts are told by. */
  touched: Touched[];
  /** What names it (`namesBefore`: only what it refers to, as it was before it; read from the
      page's copy, or for a save from another process the document its undo puts back), kept
      when it was recorded (`Named.before`). */
  before?: unknown;
  exact?: Exact;
  /** When it was made (ms), for merging. */
  at: number;
  /** Order among writes: when it was made (or redone); when it was undone. */
  seq: number;
  undoneSeq?: number;
  /** Set when it was undone together with entries of the other track (one write): the undo's
      clock and its own place before it. Redoing them in their first order isn't a conflict. */
  undoneWith?: { group: number; seq: number };
  merge?: string;
}

export interface BatchOptions {
  by: ChangeBy;
  label?: StringKey;
  /** The label's English text, kept on the entry (`Entry.labelText`). */
  labelText?: string;
  /** The gesture this batch ends (`beginGesture`). */
  gesture?: GestureId;
  /** A key naming the target of a repeated change (a nudge, a typed step): the same key on the
      same track within `MERGE_WINDOW_MS` joins the previous entry. */
  merge?: string;
  /** Its track, when the caller decides it (`trackOf(by)` otherwise): an extension's batch is
      yours only when the user started it. */
  track?: Track;
}

/** What Undo asks when the other track changed the same values since (`setConflictChooser`). */
export interface Conflict {
  /** "undo" (default): Undo would take `others` back too. "retry": a kept change (a disk error
      kept it unsaved) would be written over `others`, another program's later saves of the same
      values. */
  kind?: "undo" | "retry";
  /** The track being undone (or whose kept change is written). */
  track: Track;
  /** The later entries on the other track that Undo would take back too (or that the kept change
      would write over). */
  others: readonly Entry[];
  /** What is being undone, oldest first (Undo: the track's entries back to the one chosen;
      Retry: the kept change), so the question can name it. */
  chosen: readonly Named[];
  /** The values `others` changed that undoing (or writing) `chosen` would set too, each once:
      what the question says they share. */
  values: readonly Touched[];
}

/** The values of `others` that `mine` reaches, each once; all of theirs when none overlaps one
    directly (a chain: a later change reaches it through another). */
function sharedValues(mine: readonly Touched[], others: readonly Entry[]): Touched[] {
  const theirs = others.flatMap((o) => o.touched);
  const shared = theirs.filter((v) => touchesOverlap([v], mine));
  const seen = new Set<string>();
  return (shared.length > 0 ? shared : theirs).filter((v) => {
    const k = JSON.stringify(v);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Answers true to undo them all (Undo Both, Undo All #; or Replace: write the kept change over
    the later saves), false for the safe button (Cancel, which undoes nothing; or Undo Unsaved
    Change, which takes the kept change back as an Undo would), "dismissed" when the question was
    closed unanswered (nothing changes; a kept change stays kept). */
export type ConflictChooser = (c: Conflict) => Promise<boolean | "dismissed">;

export type GestureId = number;

// ---- state ----

let entries: Entry[] = [];
let nextId = 1;
/** The newest number main gave a write or an outside edit (`ProjectPayload.writes`): entries are
    ordered by those numbers. */
let clock = 0;
/** Bumped by `clearHistory`: a change still in flight from before doesn't land in the new history. */
let era = 0;
/** The newest write main has answered in this era (`ProjectPayload.writes`); 0: none yet. */
let latestWrite = 0;
let queue: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();
const appliedListeners = new Set<(call: OperationCall) => void>();
const editingListeners = new Set<(e: Editing) => void>();
let chooser: ConflictChooser = async () => false;

/** A batch the page shows that main hasn't answered yet. */
interface Pending {
  calls: OperationCall[];
  ids: string[];
  /** The document before it and after it (the page's copy; `after` absent: the page couldn't run
      it, main decides). */
  before: ProjectDoc | undefined;
  after: ProjectDoc | undefined;
  /** Why the page's own run refused it (`after` absent), when it could run it at all. */
  problem?: OperationProblem;
  /** Main refused it (not a disk error kept unsaved): its problem and English reason. */
  refused?: {
    problem: ProjectWriteProblem;
    reason?: string;
    /** In a batch of several: which call main refused. */
    at?: { index: number };
    /** The refused call's own refusal, when the change itself was refused. */
    refusal?: Refusal;
  };
}
/** The document main has, as far as the page knows (the last payload, plus each answered write). */
let base: ProjectDoc | undefined;
let pending: Pending[] = [];
/** A payload read after a write whose answer hasn't come: delivered once it has. */
let held: { p: ProjectPayload; deliver: (p: ProjectPayload) => void } | undefined;
/** The gesture in progress: its calls so far, and the ids its first preview made (each preview
    and its commit make the same ones), and its owner's word for an end it didn't ask for. */
type Gesture = {
  id: GestureId;
  calls: OperationCall[];
  ids: string[];
  onCancel?: (() => void) | undefined;
};
let gesture: Gesture | undefined;
let nextGesture = 1;
const gestureListeners = new Set<() => void>();

/** The one way `gesture` changes: its listeners hear each start and end (`subscribeGesture`),
    and Live Checks hears each end (`subscribeEditing`). */
function setGesture(next: Gesture | undefined): void {
  const was = gesture !== undefined;
  gesture = next;
  if (was !== (next !== undefined)) notifyAll(gestureListeners, "gesture");
  if (was && next === undefined) tellEditing({ kind: "end" });
}

/** A change the page shows that main couldn't write (a disk error), oldest first: its batch stays
    among the unanswered ones (`pending`), so every reload keeps it on top. */
interface Unsaved {
  calls: OperationCall[];
  o: BatchOptions;
  /** When it was asked (merging is timed from the asks). */
  at: number;
  /** The last write the page had heard of when it was kept: a save another program made after
      it, of the same values, would be written over (Retry asks first). */
  seq: number;
  shown: Pending;
  /** What names it, kept when it was kept (`namesBefore`; `shown.before` changes with reloads). */
  names?: unknown;
}
let unsaved: Unsaved[] = [];
/** Kept changes Undo took back without a write (never written, so nothing on disk to undo),
    oldest first; Redo puts the newest of its track back as kept. `undoneAt`: the clock when
    undone, to order them among the undone entries. A new change of the track drops its own. */
let undoneKept: (Unsaved & { undoneAt: number })[] = [];
/** The last disk error's code, for the ending's message. */
let unsavedCode = "";
/** Nothing is unsaved any more: the last disk error's code says nothing about the next one. */
function forgetCodeWhenSaved(): void {
  if (unsaved.length === 0) unsavedCode = "";
}

function changed(): void {
  notifyAll(listeners, "history");
}

// rows name props by their components' titles: named again when the table arrives (re-review N1)
subscribePageComponents(changed);

const ctx = () => createOperationContext(pageComponents());
const isDoc = (v: unknown): v is ProjectDoc =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The open project's folder is gone (a reload said so; Live Checks shows it). */
const folderGone = (): boolean =>
  allProblems(useStore.getState()).some((p) => p.code === "project-folder-gone");

/** A write's problem, as its one toast, keyed by the problem (`project.ts` asks by key whether
    a gone folder was said already). */
const sayWriteProblem = (p: ProjectWriteProblem, change?: string): void =>
  useStore.getState().toast(projectWriteText(p, change), "bad", undefined, p.key);

/** Runs `job` after every change asked for before it. */
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job);
  queue = run.catch(() => {});
  return run;
}

/** Undos and redos queued and not yet ended: a change asked behind one shows in its turn. */
let flipsQueued = 0;

/** `enqueue` for an undo or a redo (its calls are known only when its turn comes). */
function enqueueFlip(job: () => Promise<void>): Promise<void> {
  flipsQueued++;
  return enqueue(async () => {
    try {
      await job();
    } finally {
      flipsQueued--;
    }
  });
}

// ---- the optimistic document ----

/** The document with every unanswered batch on it: what the page shows, gestures aside. */
function top(): ProjectDoc | undefined {
  for (let i = pending.length - 1; i >= 0; i--) {
    const p = pending[i] as Pending;
    if (p.after) return p.after;
    if (p.before) return p.before;
  }
  return base;
}

/** `doc` with the gesture's preview on it, made with the gesture's own ids. */
function withGesture(doc: ProjectDoc | undefined): ProjectDoc | undefined {
  if (!doc || !gesture || gesture.calls.length === 0) return doc;
  const rec = recordingContext(seededContext(ctx(), gesture.ids));
  const r = runOnDoc(doc, gesture.calls, rec.ctx);
  if ("problem" in r) return doc;
  // the first preview's ids, kept: later ones reuse them, then any new ones it made
  gesture.ids = rec.ids;
  return r.doc;
}

/** Shows the document: every unanswered batch, and the gesture's preview on top. Returns the
    document under the preview and the one shown. */
function show(): { under: ProjectDoc | undefined; shown: ProjectDoc | undefined } {
  const under = top();
  const doc = withGesture(under);
  if (doc) useStore.getState().showDocument(doc);
  return { under, shown: doc };
}

// ---- what you are editing ----

/**
 * What you are editing, as the page shows it (Live Checks' grace, #15: what it finds on these
 * clips waits until the edit settles). `gesture`: a gesture's preview shows, touching `clips`
 * (all it touched since it began); `end`: the gesture was committed or cancelled; `change`: a
 * change you asked (not a gesture's) shows, touching `clips`. Never for agents' or other
 * programs' changes, nor for Undo and Redo; a change of no clip (a setting) tells nothing.
 */
export type Editing =
  | { kind: "gesture"; clips: readonly string[] }
  | { kind: "change"; clips: readonly string[] }
  | { kind: "end" };

/** The clips whose values differ from `before` to `after`, each once, in id order. */
function clipsChanged(before: ProjectDoc | undefined, after: ProjectDoc | undefined): string[] {
  if (!before || !after || before === after) return [];
  const ids = new Set<string>();
  for (const v of touchedValues(before, after)) if ("path" in v && v.clip) ids.add(v.clip);
  return [...ids].sort();
}

function tellEditing(e: Editing): void {
  if (e.kind !== "end" && e.clips.length === 0) return;
  notifyAll(editingListeners, "history editing", e);
}

/** Calls `fn` with what you are editing (`Editing`); returns the unsubscribe function. */
export function subscribeEditing(fn: (e: Editing) => void): Unregister {
  editingListeners.add(fn);
  return () => editingListeners.delete(fn);
}

/** Runs each unanswered batch again from `base` (after a payload or a refusal). */
function replay(): void {
  let doc = base;
  for (const p of pending) {
    p.before = doc;
    const r = doc ? runOnDoc(doc, p.calls, seededContext(ctx(), p.ids)) : undefined;
    p.after = r && !("problem" in r) ? r.doc : undefined;
    doc = p.after ?? doc;
  }
}

/** Runs `calls` on the page's copy at once; the ids it made go to main with them (`ids`: the ones
    to make first, a gesture's). */
function runOptimistic(calls: OperationCall[], ids: readonly string[] = []): Pending {
  const before = top();
  const rec = recordingContext(seededContext(ctx(), ids));
  const r = before ? runOnDoc(before, calls, rec.ctx) : undefined;
  const p: Pending = {
    calls,
    ids: rec.ids,
    before,
    after: r && !("problem" in r) ? r.doc : undefined,
    ...(r && "problem" in r ? { problem: r } : {}),
  };
  pending.push(p);
  show();
  return p;
}

/** Main answered `p` (written, unchanged or refused): it leaves the unanswered list. */
function settle(p: Pending, written: boolean): void {
  const i = pending.indexOf(p);
  if (i < 0) return;
  pending.splice(i, 1);
  if (written) {
    // main has it now; a batch the page couldn't run leaves main's document unknown until the
    // reload main sends after the write
    base = p.after ?? base;
    if (i === 0) return;
  }
  if (!written && !p.after) return; // the page never showed it
  replay();
  show();
}

// ---- writing ----

type Written = { inverse: OperationCall[]; touched: Touched[]; exact?: Exact };
/** A change main couldn't write for a disk error, kept on screen (`write`'s `keep`). */
type Kept = { kept: ProjectWriteProblem };

/**
 * Runs `calls` on the page and through main. Main's answer, or null when refused (toast and
 * Output said why; the page shows the document from before again). `mine`: the era it was asked
 * in; an answer that comes after a project opened or closed is neither counted nor announced.
 */
async function write(
  calls: OperationCall[],
  meta: Omit<ProjectBatchMeta, "ids">,
  mine: number,
  shown?: Pending,
  ids: readonly string[] = [],
  /** Which refusals keep the change on screen, unsaved, instead of rolling it back. */
  keep: (p: ProjectWriteProblem) => boolean = () => false,
): Promise<Written | Kept | null> {
  // a change already shows (`applyBatch` ran it when asked); an undo or redo runs here
  const p = shown ?? runOptimistic(calls, ids);
  let r: ProjectBatchAnswer;
  try {
    // `heard`: main refuses an undo or redo over another program's save the page hasn't heard of
    r = await window.kinetic.project.applyBatch(calls, { ...meta, ids: p.ids, heard: clock });
  } catch (e) {
    // a malformed call (a bug, not the user's file): the command error route reports it
    if (mine === era) settle(p, false);
    throw e instanceof Error ? e : new Error(String(e));
  }
  if ("problem" in r) {
    const kept = keep(r.problem);
    if (r.reason)
      appendOutput({
        level: "warn",
        source: "Project",
        text: r.code
          ? `Change not saved (${r.code}): ${r.reason}`
          : `Change not saved: ${r.reason}`,
      });
    if (kept) {
      if (r.code) unsavedCode = r.code;
      return { kept: r.problem };
    }
    if (mine === era) settle(p, false);
    p.refused = {
      problem: r.problem,
      ...(r.reason !== undefined ? { reason: r.reason } : {}),
      ...(r.at !== undefined ? { at: { index: r.at.index } } : {}),
      ...(r.refusal !== undefined ? { refusal: r.refusal } : {}),
    };
    // a refused change is named as its row would be; an undo's or redo's calls name nothing
    sayWriteProblem(
      r.problem,
      meta.step === "change"
        ? entryName({ by: meta.by, calls, before: p.before }, names())
        : undefined,
    );
    return null;
  }
  if (mine !== era) return r;
  settle(p, r.write !== undefined);
  if (r.write !== undefined) {
    latestWrite = Math.max(latestWrite, r.write);
    clock = Math.max(clock, r.write);
    for (const call of calls) notifyAll(appliedListeners, "history applied", call);
    deliverHeld();
  }
  return r;
}

/** `at`: when it was asked (merging is timed from the asks, never from the answers). */
function record(
  calls: OperationCall[],
  w: Written,
  o: BatchOptions,
  at: number,
  before: unknown,
): void {
  const track = trackOfBatch(o);
  const last = undoStack(track).at(-1);
  if (
    o.merge !== undefined &&
    last &&
    last.merge === o.merge &&
    last.by === o.by &&
    at - last.at <= MERGE_WINDOW_MS &&
    redoStack(track).length === 0 &&
    // nothing written in between (the other track's change, an outside save, an undo): merged
    // across it, an undo would take that back too without asking
    last.seq === clock - 1
  ) {
    // every undo call, the latest first, so value-level undo takes back each step (not only the
    // first step's value). No exact bytes: main honours them only with the one batch it issued
    // them with, and a merged undo is several.
    last.calls = [...last.calls, ...calls];
    last.inverse = [...w.inverse, ...last.inverse];
    last.touched = [...last.touched, ...w.touched];
    delete last.exact;
    last.at = at;
    last.seq = clock;
    return;
  }
  // a new change on a track ends that track's redo
  entries = entries.filter((e) => e.track !== track || e.undoneSeq === undefined);
  insert({
    id: nextId++,
    calls,
    inverse: w.inverse,
    by: o.by,
    track,
    ...(o.label ? { label: o.label } : {}),
    ...(o.labelText !== undefined ? { labelText: o.labelText } : {}),
    target: "project",
    touched: w.touched,
    before: namesBefore(before, calls, w.touched),
    ...(w.exact ? { exact: w.exact } : {}),
    at,
    seq: clock,
    ...(o.merge !== undefined ? { merge: o.merge } : {}),
  });
}

/** Adds `e` in main's order (an outside edit can be told after a later write's answer). */
function insert(e: Entry): void {
  const at = entries.findIndex((x) => x.seq > e.seq);
  if (at < 0) entries.push(e);
  else entries.splice(at, 0, e);
}

/**
 * Records another program's save of project.json (main's `project:outside`): one `outside` entry
 * on `others`, at main's number for it; an agent's write from another process (`kinetic apply`)
 * is its own entry there instead, by `agent:<name>` with its label. A gesture in progress ends with nothing written: what it
 * showed was made on the document before the save.
 */
export function recordOutside(c: ProjectOutsideChange): void {
  endGestureFirst();
  latestWrite = Math.max(latestWrite, c.write);
  clock = Math.max(clock, c.write);
  if (c.touched.length > 0) {
    entries = entries.filter((e) => e.track !== "others" || e.undoneSeq === undefined);
    insert({
      id: nextId++,
      calls: [],
      inverse: c.inverse,
      by: c.by ?? "outside",
      ...(c.label ? { title: c.label } : {}),
      saved: true,
      track: "others",
      target: "project",
      touched: c.touched,
      before: namesBefore(docBeforeSave(c.inverse), [], c.touched),
      exact: c.exact,
      at: Date.now(),
      seq: c.write,
    });
    changed();
  }
  deliverHeld();
}

/** What a batch came to (`runBatch`): done, with the page's run of it and what main says it
    touched (none: nothing changed; undefined: kept unsaved, or the page couldn't run it), or
    refused (`refusal` absent: the change was asked after a project closed). */
type Outcome =
  | { ok: true; shown?: Pending; touched?: Touched[] }
  | { ok: false; refusal?: BatchRefusal };

/** A refusal of a batch: the operation's own (with `index`, which call, from 0, in a batch of
    several), or main's (`code` its problem's key). */
export type BatchRefusal = Refusal & { index?: number };

/** What `applyBatchResult` answers: the shared `ChangeResult`, or the refusal. */
export type BatchResult = { ok: true; result: ChangeResult } | { ok: false; refusal: BatchRefusal };

/**
 * Applies a batch, all or nothing, as one write and one entry (none when it changes nothing).
 * Resolves false when it was refused. With `gesture`, it ends that gesture.
 */
export async function applyBatch(calls: OperationCall[], o: BatchOptions): Promise<boolean> {
  return (await runBatch(calls, o, false)).ok;
}

/**
 * `applyBatch` for a caller that wants the agent-facing shapes (the extension API, ax.md): the
 * shared `ChangeResult`, or the `Refusal`. A change the page's own run refuses is refused here,
 * without asking main and without a toast (the caller handles it); main's refusals still toast,
 * as they are about the file or the disk. A change the disk kept unsaved answers its result.
 */
export async function applyBatchResult(
  calls: OperationCall[],
  o: Omit<BatchOptions, "gesture">,
): Promise<BatchResult> {
  const r = await runBatch(calls, o, true);
  if (!r.ok) return { ok: false, refusal: r.refusal ?? NO_PROJECT };
  const before = r.shown?.before;
  const after = r.shown?.after;
  if (!before || !after) return { ok: false, refusal: NO_PROJECT };
  return { ok: true, result: changeResult(before, after, calls, ctx(), r.touched) };
}

/** No project is open (or it closed while the batch waited). */
export const NO_PROJECT: BatchRefusal = {
  code: "project.none",
  message: "No project is open, so nothing was changed",
};

/** The refusal of a batch the page's own run refused. */
function pageRefusal(p: OperationProblem): BatchRefusal {
  return {
    ...p.refusal,
    message: p.problem,
    ...(p.at !== undefined ? { index: p.at.index } : {}),
  };
}

/** `strict`: refuse a change the page's own run refuses (or can't run: no document yet) without
    asking main, as `applyBatchResult` does. */
function runBatch(calls: OperationCall[], o: BatchOptions, strict: boolean): Promise<Outcome> {
  if (gesture && gesture.id !== o.gesture) endGestureFirst();
  // the gesture's ids go with its commit, so the write makes the ids the preview showed
  const ids = o.gesture !== undefined && gesture?.id === o.gesture ? gesture.ids : [];
  const ends = o.gesture !== undefined && gesture?.id === o.gesture;
  if (ends) setGesture(undefined);
  // your own change (not a gesture's end): Live Checks waits on its clips (`subscribeEditing`)
  const tell = (p: Pending) => {
    if (!ends && trackOfBatch(o) === "you")
      tellEditing({ kind: "change", clips: clipsChanged(p.before, p.after) });
  };
  if (calls.length === 0) {
    show();
    return Promise.resolve({ ok: true });
  }
  const at = Date.now();
  const mine = era;
  // shown now, in the same step that ends the gesture: the view never waits for the queue, and
  // never shows the document from before the drag between its last preview and its commit
  // (behind an undo or redo still queued, whose effect isn't known yet, it shows in turn)
  const early = flipsQueued === 0 ? runOptimistic(calls, ids) : undefined;
  if (early) tell(early);
  return enqueue(async (): Promise<Outcome> => {
    if (mine !== era) return { ok: false };
    const shown = early ?? runOptimistic(calls, ids);
    if (!early) tell(shown);
    if (strict && !shown.after) {
      settle(shown, false);
      return { ok: false, refusal: shown.problem ? pageRefusal(shown.problem) : NO_PROJECT };
    }
    const u: Unsaved = { calls, o, at, seq: clock, shown };
    // a new change on a track ends that track's redo: the kept changes Undo took back too
    const track = trackOfBatch(o);
    undoneKept = undoneKept.filter((k) => trackOfBatch(k.o) !== track);
    // while changes are unsaved this one waits behind them, untried, so the order on disk stays;
    // Retry Save, Undo, Redo and the ending write them (never one more ~2 s try of a held file
    // on every edit)
    if (unsaved.length > 0) {
      keep(u);
      return { ok: true, shown };
    }
    const w = await write(calls, { by: o.by, step: "change" }, mine, shown, ids, keepsChange);
    if (!w) {
      const refused = shown.refused;
      return {
        ok: false,
        ...(refused
          ? {
              refusal: {
                // the operation's own refusal when main has it, else main's problem
                ...(refused.refusal ?? {
                  code: refused.problem.key,
                  message: refused.reason ?? `The change wasn't saved (${refused.problem.key})`,
                }),
                ...(refused.at !== undefined ? { index: refused.at.index } : {}),
              },
            }
          : {}),
      };
    }
    // written, then the project closed: still what main did (never "nothing was changed")
    if (mine !== era)
      return "kept" in w ? { ok: true, shown } : { ok: true, shown, touched: w.touched };
    if ("kept" in w) {
      // the project became unsaved: the one toast for it (the badge and title show the state),
      // unless the folder is gone and the reload already said so (one toast for one event)
      keep(u);
      if (!(w.kept.key === "project.write.gone" && folderGone())) sayWriteProblem(w.kept);
      return { ok: true, shown };
    }
    if (w.touched.length > 0) {
      record(calls, w, o, at, shown.before);
      changed();
    }
    return { ok: true, shown, touched: w.touched };
  });
}

/** Keeps `u` unsaved: a new change of its track, so the track's undone entries can't be redone
    (as when a change is written, `record`). */
function keep(u: Unsaved): void {
  const track = trackOfBatch(u.o);
  entries = entries.filter((e) => e.track !== track || e.undoneSeq === undefined);
  u.names ??= namesBefore(u.shown.before, u.calls, keptTouched(u));
  unsaved.push(u);
  changed();
}

/** A refusal about the change itself (a bad value, an undo that couldn't be written back): a
    kept change refused so on Retry is dropped. Any other refusal is about the file or the disk,
    and keeps every kept change for the next Retry. */
const refusesChange = (p: ProjectWriteProblem): boolean =>
  p.key === "project.write.refused" || p.key === "project.write.undoImpossible";

/** The values a kept change sets (from the page's own run of it); none when the page couldn't run
    it. */
const keptTouched = (u: Unsaved): Touched[] =>
  u.shown.before && u.shown.after ? touchedValues(u.shown.before, u.shown.after) : [];

/**
 * Writes the unsaved changes, oldest first, each one entry once written. True once none is left;
 * false at the first that still fails (it and the later ones stay, in order). `say`: a failure
 * shows the toast again (a Retry the user asked for, an Undo that has to wait). A change refused
 * for itself (a bad value) is dropped, with its own toast; a refusal about the file (it has errors
 * now, it changed on every try) keeps them all, as a disk error does. A kept change another
 * program's later save changed the same values of asks first (`ask`: the conflict question; Keep
 * Theirs takes it back as Undo would, so Redo can put it back; closing the question leaves it
 * kept); without `ask` (the ending) it stays unsaved.
 */
async function saveUnsaved(mine: number, o: { say: boolean; ask: boolean }): Promise<boolean> {
  while (mine === era) {
    const u = unsaved[0];
    if (!u) {
      forgetCodeWhenSaved();
      return true;
    }
    const mineTouched = keptTouched(u);
    const theirs = entries.filter(
      (e) =>
        e.saved === true &&
        e.undoneSeq === undefined &&
        e.seq > u.seq &&
        touchesOverlap(mineTouched, e.touched),
    );
    if (theirs.length > 0) {
      if (!o.ask) return false;
      const answer = await chooser({
        kind: "retry",
        track: trackOfBatch(u.o),
        others: theirs,
        chosen: [
          {
            by: u.o.by,
            calls: u.calls,
            before: u.names,
            ...(u.o.label ? { label: u.o.label } : {}),
            ...(u.o.labelText !== undefined ? { labelText: u.o.labelText } : {}),
          },
        ],
        values: sharedValues(mineTouched, theirs),
      });
      if (mine !== era || unsaved[0] !== u) return false;
      // closed unanswered: it stays kept and unsaved, and the next Retry asks again
      if (answer === "dismissed") return false;
      if (answer !== true) {
        // Undo Unsaved Change: taken back as an Undo takes a kept change back, so Redo can put it back,
        // unless a later kept change of its track is still there: Redo would put it after that
        // one, out of order (a later change ends the redo of what came before it)
        unsaved.shift();
        settle(u.shown, false);
        const track = trackOfBatch(u.o);
        if (!unsaved.some((x) => trackOfBatch(x.o) === track))
          undoneKept.push({ ...u, undoneAt: clock });
        forgetCodeWhenSaved();
        changed();
        continue;
      }
    }
    const w = await write(
      u.calls,
      // a retry: main refuses it over a save this page hasn't heard of (it is told, then asked)
      { by: u.o.by, step: "change", retry: true },
      mine,
      u.shown,
      u.shown.ids,
      (p) => !refusesChange(p),
    );
    if (mine !== era) return false;
    if (w && "kept" in w) {
      if (o.say) sayWriteProblem(w.kept);
      return false;
    }
    unsaved.shift();
    if (w && w.touched.length > 0) record(u.calls, w, u.o, u.at, u.names);
    changed();
  }
  return false;
}

/** How many changes on screen main couldn't write yet (a disk error): 0 when all are saved. */
export function unsavedCount(): number {
  return unsaved.length;
}

/** Retry Save: writes the unsaved changes, in order. True once all are saved; false, with the
    toast again, when the disk still refuses. */
export function retrySave(): Promise<boolean> {
  const mine = era;
  return enqueue(() => saveUnsaved(mine, { say: true, ask: true }));
}

/** Drops the unsaved changes (the user chose to quit or close without them): the page shows the
    document as main has it. In its turn, so a Retry already on its way lands first (what it
    wrote is an entry, never dropped from the screen). */
export function discardUnsaved(): Promise<void> {
  endGestureFirst();
  return enqueue(async () => {
    undoneKept = [];
    if (unsaved.length === 0) return;
    for (const u of unsaved.splice(0)) settle(u.shown, false);
    forgetCodeWhenSaved();
    changed();
  });
}

/**
 * The ending's step (shell/app-ending.ts): waits for the changes asked, then writes the unsaved
 * ones. Rejects when some still can't be written, naming how many and the code, so the page
 * answers that it couldn't save (a restart then stops; the quit or close asked first).
 */
export async function saveUnsavedForEnding(): Promise<void> {
  const mine = era;
  if (await enqueue(() => saveUnsaved(mine, { say: false, ask: false }))) return;
  const n = unsaved.length;
  throw new Error(
    `${n} project ${n === 1 ? "change" : "changes"} not saved to project.json (${unsavedCode || "disk error"})`,
  );
}

/** Applies one change and records it for Undo. Resolves false when it was refused. */
export function applyOp(call: OperationCall, by: ChangeBy): Promise<boolean> {
  return applyBatch([call], { by });
}

// ---- gestures ----

/**
 * Starts a gesture: its moves show in the store only (`previewGesture`). Any other change while
 * it lasts (another batch, an undo or redo, an outside save, the project closing) ends it first
 * with nothing written: its preview was made on the document from before that change, so its
 * commit would write a stale call (a move of a clip a key just deleted). `onCancel` tells the
 * owner (a drag) so it stops too; the gesture's own commit and cancel don't call it.
 */
export function beginGesture(o: { onCancel?: () => void } = {}): GestureId {
  const id = nextGesture++;
  setGesture({ id, calls: [], ids: [], onCancel: o.onCancel });
  return id;
}

/**
 * Is a gesture in progress (a drag previewing its moves)? What the page shows then is the
 * gesture's preview: a view that must hold still under the pointer (the Timeline's extent) reads
 * this and waits for the end. `subscribeGesture` hears each start and end.
 */
export function gestureInProgress(): boolean {
  return gesture !== undefined;
}

/** Calls `fn` when a gesture starts or ends; returns the unsubscribe function. */
export function subscribeGesture(fn: () => void): Unregister {
  gestureListeners.add(fn);
  return () => gestureListeners.delete(fn);
}

/** Ends the gesture in progress, if any, with nothing written, and tells its owner. */
function endGestureFirst(): void {
  const g = gesture;
  if (!g) return;
  setGesture(undefined);
  show();
  g.onCancel?.();
}

/** Shows `calls` (the whole gesture so far, from its start) without writing anything. */
export function previewGesture(id: GestureId, calls: OperationCall[]): void {
  if (gesture?.id !== id) return;
  gesture.calls = calls;
  const { under, shown } = show();
  tellEditing({ kind: "gesture", clips: clipsChanged(under, shown) });
}

/** Ends the gesture with one write of its last preview (nothing when it never moved). */
export function commitGesture(id: GestureId, o: Omit<BatchOptions, "gesture">): Promise<boolean> {
  if (gesture?.id !== id) return Promise.resolve(false);
  return applyBatch(gesture.calls, { ...o, gesture: id });
}

/** Ends the gesture with nothing written (Esc, a lost pointer): the store shows what it did. */
export function cancelGesture(id: GestureId): void {
  if (gesture?.id !== id) return;
  setGesture(undefined);
  show();
}

// ---- undo and redo ----

const undoStack = (track: Track) =>
  entries.filter((e) => e.track === track && e.undoneSeq === undefined);
const redoStack = (track: Track) =>
  entries
    .filter((e) => e.track === track && e.undoneSeq !== undefined)
    .sort((a, b) => (a.undoneSeq ?? 0) - (b.undoneSeq ?? 0));

/**
 * What flipping `e` writes (its conflict footprint): the values it changed, and every value its
 * undo (or, while undone, redo) calls put back whole: a restored value at its path, a replaced
 * clip, a whole document (`undoReach`). Taken from the calls it holds now, so it follows each
 * undo and redo.
 */
const reach = (e: Entry): Touched[] => [...e.touched, ...undoReach(e.inverse)];

/**
 * `chosen`, and every later done entry (any track) that changed a value the undo of one of them
 * writes: such an undo would take that later change back too.
 */
function closure(chosen: Entry[]): Entry[] {
  const set = [...chosen];
  const first = Math.min(...chosen.map((e) => e.seq));
  const later = entries
    .filter((e) => e.undoneSeq === undefined && e.seq > first && !set.includes(e))
    .sort((a, b) => a.seq - b.seq);
  for (const e of later)
    if (set.some((s) => s.seq < e.seq && touchesOverlap(reach(s), e.touched))) set.push(e);
  return set;
}

/** Undoes `chosen` (entries of `track`), asking first when the other track has to come along. */
async function undoEntries(track: Track, chosen: Entry[], mine: number): Promise<void> {
  let all = closure(chosen);
  for (;;) {
    const others = all.filter((e) => !chosen.includes(e));
    if (others.length > 0) {
      const oldest = [...chosen].sort((a, b) => a.seq - b.seq);
      const values = sharedValues(oldest.flatMap(reach), others);
      if ((await chooser({ track, others, chosen: oldest, values })) !== true) return;
    }
    if (mine !== era || all.some((e) => !entries.includes(e) || e.undoneSeq !== undefined)) return;
    // a change recorded while the question was open (an outside save) would be taken back
    // unasked: ask again, naming it too
    const now = closure(chosen);
    if (now.length === all.length) break;
    all = now;
  }
  // the latest first, as one write
  const order = [...all].sort((a, b) => b.seq - a.seq);
  const calls = order.flatMap((e) => e.inverse);
  // byte for byte only for one entry: main checks the file is as it left it
  const single = order.length === 1 ? order[0]?.exact : undefined;
  const authors = [...new Set(order.map((e) => e.by))];
  const w = await write(
    calls,
    {
      by: order[0]?.by ?? "you",
      step: "undo",
      ...(single ? { exact: single } : {}),
      // an undo of both tracks: both authors in the crash record
      ...(authors.length > 1 ? { authors } : {}),
    },
    mine,
  );
  if (!w || "kept" in w || mine !== era) return;
  // the answer's undo calls are in reverse: the first entry's redo calls come last
  let at = w.inverse.length;
  const now = clock;
  for (const e of order) {
    const n = e.inverse.length;
    e.inverse = w.inverse.slice(at - n, at);
    at -= n;
    e.undoneSeq = now;
    if (order.length > 1) e.undoneWith = { group: now, seq: e.seq };
    else delete e.undoneWith;
    if (order.length === 1 && w.exact) e.exact = w.exact;
    else delete e.exact;
  }
  changed();
}

/** The track's newest kept change when it is the newest of all (nothing kept after it was run on
    top of it): Undo takes it back on the page alone. */
const undoableKept = (track: Track): Unsaved | undefined => {
  const last = unsaved.at(-1);
  return last && trackOfBatch(last.o) === track ? last : undefined;
};

/** The newest kept change of `track` Undo took back, when it is the track's next Redo (undone
    after any undone entry). */
const redoableKept = (track: Track) => {
  const k = undoneKept.filter((x) => trackOfBatch(x.o) === track).at(-1);
  const e = redoStack(track).at(-1);
  return k && (!e || (e.undoneSeq ?? 0) <= k.undoneAt) ? k : undefined;
};

/** Takes back the last change on `track`. A refused undo stays, so it can be tried again. A kept
    change (a disk error kept it, never written) is taken back on the page alone: no write, so it
    works while the disk still fails; its Redo puts it back, kept. */
export function undo(track: Track = "you"): Promise<void> {
  endGestureFirst();
  return enqueueFlip(async () => {
    const k = undoableKept(track);
    if (k) {
      unsaved.pop();
      settle(k.shown, false);
      undoneKept.push({ ...k, undoneAt: clock });
      forgetCodeWhenSaved();
      changed();
      return;
    }
    // the unsaved changes first: an undo comes after them on disk too
    if (!(await saveUnsaved(era, { say: true, ask: true }))) return;
    const top = undoStack(track).at(-1);
    if (top) await undoEntries(track, [top], era);
  });
}

/** The entries `undoTo(entryId)` would take back of its own track (it and the track's later done
    ones), and none when it is undone or unknown. */
function undoToChosen(entryId: number): { track: Track; chosen: Entry[] } | undefined {
  const target = entries.find((e) => e.id === entryId && e.undoneSeq === undefined);
  if (!target) return undefined;
  return {
    track: target.track,
    chosen: undoStack(target.track).filter((e) => e.seq >= target.seq),
  };
}

/**
 * What `undoTo(entryId)` would undo now, by entry id: `chosen`, its track back to it, and
 * `others`, the other track's later changes to the same values, which it asks about first ("Undo
 * both changes?"). The one rule the History's preview and the undo share.
 */
export function undoToReach(entryId: number): { chosen: Set<number>; others: Set<number> } {
  const at = undoToChosen(entryId);
  if (!at) return { chosen: new Set(), others: new Set() };
  const all = closure(at.chosen);
  return {
    chosen: new Set(at.chosen.map((e) => e.id)),
    others: new Set(all.filter((e) => !at.chosen.includes(e)).map((e) => e.id)),
  };
}

/** Undoes the entry's track back to it, that entry included, as one write. */
export function undoTo(entryId: number): Promise<void> {
  endGestureFirst();
  return enqueueFlip(async () => {
    if (!(await saveUnsaved(era, { say: true, ask: true }))) return;
    const at = undoToChosen(entryId);
    if (at) await undoEntries(at.track, at.chosen, era);
  });
}

/** Makes the last undone change on `track` again. A refused redo stays, so it can be tried again;
    one whose values the other track changed since it was undone is refused with a toast. */
export function redo(track: Track = "you"): Promise<void> {
  endGestureFirst();
  return enqueueFlip(async () => {
    const mine = era;
    const k = redoableKept(track);
    if (k) {
      // as any Redo: refused when the other track changed its values since it was undone
      const mineTouched = keptTouched(k);
      const since = entries.find(
        (o) =>
          o.track !== track &&
          o.undoneSeq === undefined &&
          o.seq > k.undoneAt &&
          touchesOverlap(mineTouched, o.touched),
      );
      if (since) {
        const kept = {
          by: k.o.by,
          calls: k.calls,
          before: k.names,
          ...(k.o.label ? { label: k.o.label } : {}),
          ...(k.o.labelText !== undefined ? { labelText: k.o.labelText } : {}),
        };
        useStore.getState().toast(redoRefusedText(kept, since, names()), "bad");
        return;
      }
      // back as it was: kept, written with the next Retry Save (or Undo, Redo, the ending)
      undoneKept.splice(undoneKept.indexOf(k), 1);
      const { undoneAt: _, ...u } = k;
      keep({ ...u, shown: runOptimistic(k.calls, k.shown.ids) });
      return;
    }
    if (!redoStack(track).at(-1)) return;
    // the unsaved changes first; a kept change of this track, once written, ends its redo (as
    // any new change does), so the entry is read only after them
    if (!(await saveUnsaved(mine, { say: true, ask: true }))) return;
    const e = redoStack(track).at(-1);
    if (!e || mine !== era) return;
    const since = entries.find(
      (o) =>
        o.track !== track &&
        o.undoneSeq === undefined &&
        o.seq > (e.undoneSeq ?? 0) &&
        // an earlier change undone in the same write and redone first: their first order
        !(
          o.undoneWith &&
          e.undoneWith &&
          o.undoneWith.group === e.undoneWith.group &&
          o.undoneWith.seq < e.undoneWith.seq
        ) &&
        touchesOverlap(reach(e), o.touched),
    );
    if (since) {
      useStore.getState().toast(redoRefusedText(e, since, names()), "bad");
      return;
    }
    const w = await write(
      e.inverse,
      { by: e.by, step: "redo", ...(e.exact ? { exact: e.exact } : {}) },
      mine,
    );
    if (!w || "kept" in w || mine !== era) return;
    e.inverse = w.inverse;
    if (w.touched.length > 0) e.touched = w.touched;
    if (w.exact) e.exact = w.exact;
    else delete e.exact;
    delete e.undoneSeq;
    e.seq = clock;
    changed();
  });
}

/** Where the Redo refusal reads names from: the document shown and the project's components,
    until the app adds setting titles (`setNameSource`, from `commands/defaults.ts`). */
const pageDocNames = (): NameSource => ({
  doc: useStore.getState().project?.load.project,
  components: pageComponents(),
});
let names: () => NameSource = pageDocNames;

/** Sets where the history's messages read names from (`ui/page-names.ts`). */
export function setNameSource(fn: () => NameSource): Unregister {
  names = fn;
  return () => {
    if (names === fn) names = pageDocNames;
  };
}

/** Sets what Undo asks when the other track changed the same values (the app wires the kit's
    question in `commands/defaults.ts`); until then it leaves them. */
export function setConflictChooser(fn: ConflictChooser): Unregister {
  chooser = fn;
  return () => {
    if (chooser === fn) chooser = async () => false;
  };
}

/** Every entry, oldest first (the History list). */
export function historyEntries(): readonly Entry[] {
  return entries;
}

/** Who made each change Undo can take back (either track), oldest first. */
export function undoAuthors(): ChangeBy[] {
  return entries.filter((e) => e.undoneSeq === undefined).map((e) => e.by);
}

/** Whether Undo can take something back now: the track's own newest kept change (on the page,
    no write), or its newest entry once nothing is unsaved. While changes are kept, an Undo of an
    entry would first save them, which is what is failing: Retry Save is the way then. */
export function canUndo(track: Track = "you"): boolean {
  if (undoableKept(track) !== undefined) return true;
  return canUndoEntries() && undoStack(track).length > 0;
}

/** Whether a saved entry can be undone now (Undo's, and the History's rows): not while a change
    is kept unsaved, as its undo would first save it, which is what is failing. */
export function canUndoEntries(): boolean {
  return unsaved.length === 0;
}

export function canRedo(track: Track = "you"): boolean {
  if (redoableKept(track)) return true;
  // a kept change of this track ends its redo once written, as a saved one does now
  return redoStack(track).length > 0 && !unsaved.some((u) => trackOfBatch(u.o) === track);
}

/** Which history this is: it changes when `clearHistory` forgets every change, so a view holding
    rows from before (the History's held rows) knows they are gone. */
export function historyEra(): number {
  return era;
}

/** Forgets every change (a project opened or closed). */
export function clearHistory(): void {
  era++;
  latestWrite = 0;
  entries = [];
  pending = [];
  unsaved = [];
  undoneKept = [];
  unsavedCode = "";
  base = undefined;
  held = undefined;
  const g = gesture;
  setGesture(undefined);
  setPageComponents(null);
  changed();
  g?.onCancel?.();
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

// ---- payloads ----

/**
 * True when a project payload was read before the newest write main has answered (its `writes`,
 * see `ProjectPayload.writes`, is lower): what it read is older than what the page already shows,
 * such as the value an Undo just wrote. False for a payload that doesn't say (it read nothing).
 */
export function readBeforeLatestWrite(writes: number | undefined): boolean {
  return writes !== undefined && writes < latestWrite;
}

function deliverHeld(): void {
  const h = held;
  if (!h || (h.p.writes ?? 0) > latestWrite) return;
  held = undefined;
  gatePayload(h.p, h.deliver);
}

/**
 * The payload filter (spec §4.3) for every project datum: a payload read before the newest
 * answered write is dropped (main sends a reload after each write); one read after a write whose
 * answer hasn't come is held until it has; the rest are delivered with every unanswered change
 * and the gesture's preview on top, so a reload never takes back what the page shows.
 */
export function gatePayload(p: ProjectPayload, deliver: (p: ProjectPayload) => void): void {
  if (p.reason === "open" || p.writes === undefined) {
    // main's count of its writes as this open read the project
    if (p.reason === "open") {
      base = undefined;
      latestWrite = p.writes ?? 0;
    }
    if (p.load && isDoc(p.load.project)) base = p.load.project;
    deliver(overlay(p));
    return;
  }
  if (readBeforeLatestWrite(p.writes)) return;
  if (p.writes > latestWrite) {
    held = { p, deliver };
    return;
  }
  if (p.load && isDoc(p.load.project)) {
    base = p.load.project;
    replay();
  }
  deliver(overlay(p));
}

/** `p` with the page's unanswered changes and gesture preview on its document. */
function overlay(p: ProjectPayload): ProjectPayload {
  if (!p.load || (pending.length === 0 && !gesture?.calls.length)) return p;
  const doc = withGesture(top());
  if (!doc) return p;
  const prefs = (doc as { prefs?: unknown }).prefs;
  return {
    ...p,
    load: { ...p.load, project: doc },
    ...(isDoc(prefs) ? { prefs } : {}),
  };
}
