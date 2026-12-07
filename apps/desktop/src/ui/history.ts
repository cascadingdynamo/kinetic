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
 * **Code files** (plan Task 48A): a write, create, rename or delete of a file under `components/`
 * (`applyCodeChange`) is one entry too, on its author's track, `target: { file }`, touching that
 * file. Main's code files service makes it and answers the change that undoes it; Undo and Redo
 * run those changes, and main refuses one over a file changed since (its hash), with one toast.
 * Code entries take their place among the project's writes (`codeSeq`), so Ctrl+Z walks both in
 * the order they were made. (Other programs' saves of code files, and the question when the
 * other track changed the same file, come with plan Task 26.)
 *
 * Changes run one at a time, in the order asked. A batch that changes nothing makes no entry. The
 * history lasts while the project is open (`clearHistory` on open and close).
 */
import {
  createOperationContext,
  type OperationCall,
  type ProjectDoc,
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
import { type CodeAnswer, type CodeChange, NO_PROJECT_REFUSAL } from "../shared/code-files.js";
import type { ComponentTable } from "../shared/component-table.js";
import {
  keepsChange,
  type ProjectWriteProblem,
  projectWriteText,
} from "../shared/project-write.js";
import { type StringKey, t } from "../shared/strings/index.js";
import { notifyAll } from "./listeners.js";
import { appendOutput } from "./output/log.js";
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

/** The file's bytes before and after a write, as main hashed them (`ProjectWriteExact`). */
type Exact = { before: string; after: string };

/** Repeated changes on one target this close together join one entry (spec §4.3). */
export const MERGE_WINDOW_MS = 1000;

/** Saves of one code file by one author this close together join one entry (the editor saves
    after each pause in typing; one Undo per save would be far too fine). */
export const CODE_MERGE_GAP_MS = 10_000;
/** ...as long as the entry is younger than this, so one Undo never takes back a long session. */
export const CODE_MERGE_SPAN_MS = 60_000;
/** The most text the code entries keep for Undo and Redo (UTF-16 bytes, as the page holds it):
    past it, the oldest go stale. A save keeps the file's whole text from before (up to 1 MiB). */
const CODE_HISTORY_BYTES = 64 * 1024 * 1024;
let codeHistoryCap = CODE_HISTORY_BYTES;
/** Sets the code history's size (tests); `undefined` puts the default back. */
export function setCodeHistoryCap(bytes: number | undefined): void {
  codeHistoryCap = bytes ?? CODE_HISTORY_BYTES;
}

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
  /** An agent's own words for its change (a `kinetic apply` batch's label), shown as written. */
  title?: string;
  /** Another process saved it (another program, or an agent's `kinetic apply`): its undo puts the
      document from before back whole. */
  saved?: true;
  /** project.json, or a code file (a rename: its new name). */
  target: "project" | { file: string };
  /** A code entry's change (main's code files service): while done, the change that undoes it;
      while undone, the one that redoes it. Its `calls` and `inverse` are empty. */
  code?: CodeChange;
  /** A code entry that can no longer be undone or redone (its file changed since, or it was
      dropped from the code history's size): kept in the list, passed by Undo and Redo. */
  stale?: true;
  /** When a code entry's first save was made (ms): saves that keep coming join it, up to
      `CODE_MERGE_SPAN_MS` from here. */
  startedAt?: number;
  /** The values it changed (main's answer): what conflicts are told by. */
  touched: Touched[];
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
  /** The gesture this batch ends (`beginGesture`). */
  gesture?: GestureId;
  /** A key naming the target of a repeated change (a nudge, a typed step): the same key on the
      same track within `MERGE_WINDOW_MS` joins the previous entry. */
  merge?: string;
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
}

/** Answers true to undo both (or write the kept change over theirs), false to leave them (Keep
    Both; Keep Theirs, which takes the kept change back as an Undo would), "dismissed" when the
    question was closed unanswered (nothing changes; a kept change stays kept). */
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
const codeListeners = new Set<(change: CodeChange) => void>();
let chooser: ConflictChooser = async () => false;
/** The props the open project's components declare (the Preview's worker), as main has them. */
let components: ComponentTable | null = null;

/** A batch the page shows that main hasn't answered yet. */
interface Pending {
  calls: OperationCall[];
  ids: string[];
  /** The document before it and after it (the page's copy; `after` absent: the page couldn't run
      it, main decides). */
  before: ProjectDoc | undefined;
  after: ProjectDoc | undefined;
}
/** The document main has, as far as the page knows (the last payload, plus each answered write). */
let base: ProjectDoc | undefined;
let pending: Pending[] = [];
/** A payload read after a write whose answer hasn't come: delivered once it has. */
let held: { p: ProjectPayload; deliver: (p: ProjectPayload) => void } | undefined;
/** The gesture in progress: its calls so far, and the ids its first preview made (each preview
    and its commit make the same ones). */
let gesture: { id: GestureId; calls: OperationCall[]; ids: string[] } | undefined;
let nextGesture = 1;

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

const ctx = () => createOperationContext(components);
const isDoc = (v: unknown): v is ProjectDoc =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The open project's folder is gone (a reload said so; Live Checks shows it). */
const folderGone = (): boolean =>
  allProblems(useStore.getState()).some((p) => p.code === "project-folder-gone");

/** A write's problem, as its one toast, keyed by the problem (`project.ts` asks by key whether
    a gone folder was said already). */
const sayWriteProblem = (p: ProjectWriteProblem): void =>
  useStore.getState().toast(projectWriteText(p), "bad", undefined, p.key);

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

/** Shows the document: every unanswered batch, and the gesture's preview on top. */
function show(): void {
  const doc = withGesture(top());
  if (doc) useStore.getState().showDocument(doc);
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
    sayWriteProblem(r.problem);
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
function record(calls: OperationCall[], w: Written, o: BatchOptions, at: number): void {
  const track = trackOf(o.by);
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
    target: "project",
    touched: w.touched,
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
  if (gesture) {
    gesture = undefined;
    show();
  }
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
      exact: c.exact,
      at: Date.now(),
      seq: c.write,
    });
    changed();
  }
  deliverHeld();
}

/**
 * Applies a batch, all or nothing, as one write and one entry (none when it changes nothing).
 * Resolves false when it was refused. With `gesture`, it ends that gesture.
 */
export function applyBatch(calls: OperationCall[], o: BatchOptions): Promise<boolean> {
  // the gesture's ids go with its commit, so the write makes the ids the preview showed
  const ids = o.gesture !== undefined && gesture?.id === o.gesture ? gesture.ids : [];
  if (o.gesture !== undefined && gesture?.id === o.gesture) gesture = undefined;
  if (calls.length === 0) {
    show();
    return Promise.resolve(true);
  }
  const at = Date.now();
  const mine = era;
  // shown now, in the same step that ends the gesture: the view never waits for the queue, and
  // never shows the document from before the drag between its last preview and its commit
  // (behind an undo or redo still queued, whose effect isn't known yet, it shows in turn)
  const early = flipsQueued === 0 ? runOptimistic(calls, ids) : undefined;
  return enqueue(async () => {
    if (mine !== era) return false;
    const shown = early ?? runOptimistic(calls, ids);
    const u: Unsaved = { calls, o, at, seq: clock, shown };
    // a new change on a track ends that track's redo: the kept changes Undo took back too
    const track = trackOf(o.by);
    undoneKept = undoneKept.filter((k) => trackOf(k.o.by) !== track);
    // while changes are unsaved this one waits behind them, untried, so the order on disk stays;
    // Retry Save, Undo, Redo and the ending write them (never one more ~2 s try of a held file
    // on every edit)
    if (unsaved.length > 0) {
      keep(u);
      return true;
    }
    const w = await write(calls, { by: o.by, step: "change" }, mine, shown, ids, keepsChange);
    if (!w) return false;
    if (mine !== era) return true;
    if ("kept" in w) {
      // the project became unsaved: the one toast for it (the badge and title show the state),
      // unless the folder is gone and the reload already said so (one toast for one event)
      keep(u);
      if (!(w.kept.key === "project.write.gone" && folderGone())) sayWriteProblem(w.kept);
      return true;
    }
    if (w.touched.length > 0) {
      record(calls, w, o, at);
      changed();
    }
    return true;
  });
}

/** Keeps `u` unsaved: a new change of its track, so the track's undone entries can't be redone
    (as when a change is written, `record`). */
function keep(u: Unsaved): void {
  const track = trackOf(u.o.by);
  entries = entries.filter((e) => e.track !== track || e.undoneSeq === undefined);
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
      const answer = await chooser({ kind: "retry", track: trackOf(u.o.by), others: theirs });
      if (mine !== era || unsaved[0] !== u) return false;
      // closed unanswered: it stays kept and unsaved, and the next Retry asks again
      if (answer === "dismissed") return false;
      if (answer !== true) {
        // Keep Theirs: taken back as an Undo takes a kept change back, so Redo can put it back,
        // unless a later kept change of its track is still there: Redo would put it after that
        // one, out of order (a later change ends the redo of what came before it)
        unsaved.shift();
        settle(u.shown, false);
        const track = trackOf(u.o.by);
        if (!unsaved.some((x) => trackOf(x.o.by) === track))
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
    if (w && w.touched.length > 0) record(u.calls, w, u.o, u.at);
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

/** Starts a gesture: its moves show in the store only (`previewGesture`). */
export function beginGesture(): GestureId {
  gesture = { id: nextGesture++, calls: [], ids: [] };
  return gesture.id;
}

/** Shows `calls` (the whole gesture so far, from its start) without writing anything. */
export function previewGesture(id: GestureId, calls: OperationCall[]): void {
  if (gesture?.id !== id) return;
  gesture.calls = calls;
  show();
}

/** Ends the gesture with one write of its last preview (nothing when it never moved). */
export function commitGesture(id: GestureId, o: Omit<BatchOptions, "gesture">): Promise<boolean> {
  if (gesture?.id !== id) return Promise.resolve(false);
  return applyBatch(gesture.calls, { ...o, gesture: id });
}

/** Ends the gesture with nothing written (Esc, a lost pointer): the store shows what it did. */
export function cancelGesture(id: GestureId): void {
  if (gesture?.id !== id) return;
  gesture = undefined;
  show();
}

// ---- code files ----

/** Steps between two of main's write numbers a code entry may take (`codeSeq`). */
const CODE_STEPS = 2 ** 20;
let codeStep = 0;
let codeStepAt = -1;

/**
 * An order for a code entry, or its undo or redo, among the writes: after main's newest number
 * (`clock`), before its next one. Main numbers only project.json's writes (the payload filter
 * counts them), so code changes take fractions in between.
 */
function codeSeq(): number {
  if (codeStepAt !== clock) {
    codeStepAt = clock;
    codeStep = 0;
  }
  codeStep = Math.min(codeStep + 1, CODE_STEPS - 1);
  return clock + codeStep / CODE_STEPS;
}

/** The file a code change names last (a rename's new name). */
const fileOf = (c: CodeChange): string => (c.kind === "rename" ? c.to : c.file);

const NO_PROJECT: CodeAnswer = { refusal: NO_PROJECT_REFUSAL };

/**
 * Makes one change to the code files through main (`window.kinetic.code.apply`), in turn with the
 * project's changes, and records it as one entry on `by`'s track (none when it changed nothing).
 * Gives main's answer; a refusal is the caller's to show (the editor knows the file it is about).
 */
export function applyCodeChange(
  change: CodeChange,
  o: { by: ChangeBy; label?: StringKey },
): Promise<CodeAnswer> {
  const mine = era;
  return enqueue(async () => {
    if (mine !== era) return NO_PROJECT;
    const r = await window.kinetic.code.apply(change);
    if ("refusal" in r || mine !== era) return r;
    if (r.touched.length > 0) {
      const track = trackOf(o.by);
      const now = Date.now();
      const last = joinable(change, track, o.by, now);
      if (last?.code?.kind === "write" && r.undo.kind === "write") {
        // the same entry, now taking the file back from this save: the first text, the new hash
        last.code = { ...last.code, expect: r.undo.expect };
        last.touched = mergeTouched(last.touched, r.touched);
        last.at = now;
        last.seq = codeSeq();
      } else {
        // a new change on a track ends that track's redo
        entries = entries.filter((e) => e.track !== track || e.undoneSeq === undefined);
        undoneKept = undoneKept.filter((k) => trackOf(k.o.by) !== track);
        insert({
          id: nextId++,
          calls: [],
          inverse: [],
          by: o.by,
          track,
          ...(o.label ? { label: o.label } : {}),
          target: { file: fileOf(change) },
          code: r.undo,
          touched: r.touched,
          at: now,
          startedAt: now,
          seq: codeSeq(),
        });
      }
      capCodeHistory();
      notifyAll(codeListeners, "history code", change);
      changed();
    }
    return r;
  });
}

/**
 * The entry a save of `change` joins, or undefined: the track's newest entry is a write of the
 * same file by the same author, its last save within `CODE_MERGE_GAP_MS` and its first within
 * `CODE_MERGE_SPAN_MS`, the save made on the very bytes the last one left, nothing written since
 * (main's writes, any other entry, an undo) and nothing to redo. Merged across anything else, one Undo would take that back too.
 */
function joinable(change: CodeChange, track: Track, by: ChangeBy, now: number): Entry | undefined {
  if (change.kind !== "write") return undefined;
  const last = undoStack(track).at(-1);
  if (
    !last?.code ||
    last.code.kind !== "write" ||
    typeof last.target !== "object" ||
    last.target.file !== change.file ||
    // the save goes on from exactly the bytes the last one left: not from another program's
    // save, which makes no entry (until Task 26) and a merged Undo would take back unasked
    last.code.expect !== change.expect ||
    last.by !== by ||
    now - last.at > CODE_MERGE_GAP_MS ||
    now - (last.startedAt ?? last.at) > CODE_MERGE_SPAN_MS ||
    redoStack(track).length > 0 ||
    Math.floor(last.seq) !== clock ||
    entries.some((e) => e !== last && (e.seq > last.seq || (e.undoneSeq ?? -1) > last.seq))
  )
    return undefined;
  return last;
}

const mergeTouched = (a: Touched[], b: Touched[]): Touched[] => {
  const seen = new Set(a.map((x) => JSON.stringify(x)));
  return [...a, ...b.filter((x) => !seen.has(JSON.stringify(x)))];
};

/** What a code entry holds for Undo or Redo (UTF-16 bytes). */
const codeBytes = (e: Entry) => (e.code && "text" in e.code ? e.code.text.length * 2 : 0);

/** Makes the oldest code entries stale while the text they hold is over the cap (one Output
    line when any did). */
function capCodeHistory(): void {
  let total = entries.reduce((n, e) => n + codeBytes(e), 0);
  if (total <= codeHistoryCap) return;
  const oldest = entries
    .filter((e) => codeBytes(e) > 0)
    .sort((a, b) => (a.undoneSeq ?? a.seq) - (b.undoneSeq ?? b.seq));
  let dropped = 0;
  for (const e of oldest) {
    if (total <= codeHistoryCap) break;
    total -= codeBytes(e);
    goStale(e);
    dropped++;
  }
  appendOutput({
    level: "info",
    source: "Code",
    text: t("history.code.capped", {
      count: dropped,
      mib: Math.round(codeHistoryCap / 1024 / 1024),
    }),
  });
}

/** Undo and Redo pass `e` from now on; it stays in the list. */
function goStale(e: Entry): void {
  delete e.code;
  e.stale = true;
}

/** Refusals that pass with time (a full or busy disk, a read-only folder, no project open, a
    components link whose drive isn't there now): the
    entry stays, to try again. Any other refusal is about the files as they are now (changed,
    gone, a name taken, a link): the entry can't be undone any more and goes stale. */
const PASSING_REFUSALS: ReadonlySet<string> = new Set([
  "code.diskFull",
  "code.readOnly",
  "code.unreadable",
  "code.busy",
  "code.ioFailed",
  "code.noProject",
  "code.unavailable",
]);

/**
 * The toast of a refused code Undo or Redo, by main's refusal code: the file and the cause. The
 * `Stale` ones can't be done any more (the entry goes stale); the `Failed` ones may pass
 * (`PASSING_REFUSALS`); any other code is a stale one that Output explains. A name taken is the
 * name the change would make: the rename's new name, or the file a create makes.
 */
function codeRefusalText(step: "undo" | "redo", change: CodeChange, code: string) {
  const undo = step === "undo";
  const v = { file: fileOf(change), name: change.kind === "rename" ? change.to : change.file };
  switch (code) {
    case "code.changed":
      return undo ? t("history.code.undoStale.changed", v) : t("history.code.redoStale.changed", v);
    case "code.missing":
      return undo ? t("history.code.undoStale.missing", v) : t("history.code.redoStale.missing", v);
    case "code.exists":
      return undo ? t("history.code.undoStale.exists", v) : t("history.code.redoStale.exists", v);
    case "code.diskFull":
      return undo
        ? t("history.code.undoFailed.diskFull", v)
        : t("history.code.redoFailed.diskFull", v);
    case "code.readOnly":
      return undo
        ? t("history.code.undoFailed.readOnly", v)
        : t("history.code.redoFailed.readOnly", v);
    case "code.unreadable":
      return undo
        ? t("history.code.undoFailed.noAccess", v)
        : t("history.code.redoFailed.noAccess", v);
    case "code.busy":
      return undo ? t("history.code.undoFailed.busy", v) : t("history.code.redoFailed.busy", v);
    case "code.ioFailed":
      return undo ? t("history.code.undoFailed.disk", v) : t("history.code.redoFailed.disk", v);
    case "code.noProject":
      return undo
        ? t("history.code.undoFailed.noProject", v)
        : t("history.code.redoFailed.noProject", v);
    case "code.unavailable":
      return undo
        ? t("history.code.undoFailed.noFolder", v)
        : t("history.code.redoFailed.noFolder", v);
    default:
      return undo ? t("history.code.undoStale.other", v) : t("history.code.redoStale.other", v);
  }
}

/** Undoes or redoes a code entry: runs its change through main. False when main refused (one
    toast, the cause in Output). A refusal that passes with time (`PASSING_REFUSALS`) leaves the
    entry as it was; any other makes it stale, so the next Undo goes past it. */
async function flipCode(e: Entry, step: "undo" | "redo", mine: number): Promise<boolean> {
  const change = e.code;
  if (!change) return false;
  const r = await window.kinetic.code.apply(change);
  if (mine !== era) return false;
  if ("refusal" in r) {
    appendOutput({
      level: "warn",
      source: "Code",
      text: `${step === "undo" ? "Undo" : "Redo"} not done (${r.refusal.code}): ${r.refusal.message}`,
    });
    const gone = !PASSING_REFUSALS.has(r.refusal.code);
    if (gone) goStale(e);
    useStore.getState().toast(codeRefusalText(step, change, r.refusal.code), "bad");
    if (gone) changed();
    return false;
  }
  e.code = r.undo;
  if (step === "undo") e.undoneSeq = codeSeq();
  else {
    delete e.undoneSeq;
    e.seq = codeSeq();
  }
  delete e.undoneWith;
  notifyAll(codeListeners, "history code", change);
  changed();
  return true;
}

/** Undoes `chosen` (entries of `track`, code and project mixed), newest first: each run of
    project entries as one write (`undoEntries`), each code entry alone. Stops at the first that
    isn't undone. */
async function undoMixed(track: Track, chosen: Entry[], mine: number): Promise<void> {
  const order = [...chosen].sort((a, b) => b.seq - a.seq);
  while (order.length > 0 && mine === era) {
    const first = order[0] as Entry;
    if (first.code) {
      order.shift();
      // one gone stale (its file changed since) is passed, as Undo passes it
      if (!(await flipCode(first, "undo", mine)) && !first.stale) return;
      continue;
    }
    const n = order.findIndex((e) => e.code !== undefined);
    const run = order.splice(0, n < 0 ? order.length : n);
    await undoEntries(track, run, mine);
    if (run.some((e) => e.undoneSeq === undefined)) return;
  }
}

/** Calls `fn` with each code change main has just written (a change, an undo or a redo): the
    editor shows the file's new text in place. */
export function onCodeApplied(fn: (change: CodeChange) => void): Unregister {
  codeListeners.add(fn);
  return () => codeListeners.delete(fn);
}

// ---- undo and redo ----

const undoStack = (track: Track) =>
  entries.filter((e) => e.track === track && e.undoneSeq === undefined && !e.stale);
const redoStack = (track: Track) =>
  entries
    .filter((e) => e.track === track && e.undoneSeq !== undefined && !e.stale)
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
    if (others.length > 0 && (await chooser({ track, others })) !== true) return;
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
  return last && trackOf(last.o.by) === track ? last : undefined;
};

/** The newest kept change of `track` Undo took back, when it is the track's next Redo (undone
    after any undone entry). */
const redoableKept = (track: Track) => {
  const k = undoneKept.filter((x) => trackOf(x.o.by) === track).at(-1);
  const e = redoStack(track).at(-1);
  return k && (!e || (e.undoneSeq ?? 0) <= k.undoneAt) ? k : undefined;
};

/** Takes back the last change on `track`. A refused undo stays, so it can be tried again. A kept
    change (a disk error kept it, never written) is taken back on the page alone: no write, so it
    works while the disk still fails; its Redo puts it back, kept. */
export function undo(track: Track = "you"): Promise<void> {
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
    if (top?.code) await flipCode(top, "undo", era);
    else if (top) await undoEntries(track, [top], era);
  });
}

/** Undoes the entry's track back to it, that entry included, as one write. */
export function undoTo(entryId: number): Promise<void> {
  return enqueueFlip(async () => {
    if (!(await saveUnsaved(era, { say: true, ask: true }))) return;
    const target = entries.find((e) => e.id === entryId && e.undoneSeq === undefined);
    if (!target) return;
    const chosen = undoStack(target.track).filter((e) => e.seq >= target.seq);
    if (chosen.some((e) => e.code)) await undoMixed(target.track, chosen, era);
    else await undoEntries(target.track, chosen, era);
  });
}

/** Makes the last undone change on `track` again. A refused redo stays, so it can be tried again;
    one whose values the other track changed since it was undone is refused with a toast. */
export function redo(track: Track = "you"): Promise<void> {
  return enqueueFlip(async () => {
    const mine = era;
    const k = redoableKept(track);
    if (k) {
      // as any Redo: refused when the other track changed its values since it was undone
      const mineTouched = keptTouched(k);
      const since = entries.some(
        (o) =>
          o.track !== track &&
          o.undoneSeq === undefined &&
          o.seq > k.undoneAt &&
          touchesOverlap(mineTouched, o.touched),
      );
      if (since) {
        useStore.getState().toast(t("history.redo.changedSince"), "bad");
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
    const since = entries.some(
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
      useStore.getState().toast(t("history.redo.changedSince"), "bad");
      return;
    }
    if (e.code) {
      await flipCode(e, "redo", mine);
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
  return unsaved.length === 0 && undoStack(track).length > 0;
}

export function canRedo(track: Track = "you"): boolean {
  if (redoableKept(track)) return true;
  // a kept change of this track ends its redo once written, as a saved one does now
  return redoStack(track).length > 0 && !unsaved.some((u) => trackOf(u.o.by) === track);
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
  gesture = undefined;
  components = null;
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

/** The open project's component table (the Preview publishes it after each load), for the page's
    own run of each change; null: none (they didn't build). */
export function setPageComponents(table: ComponentTable | null): void {
  components = table;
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
