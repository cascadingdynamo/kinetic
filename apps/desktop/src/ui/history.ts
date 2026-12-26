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
 * (`history.undoOthers`, `history.redoOthers`); Undo Agent Change takes an agent's whole request
 * back (`requestGroups`) and Redo Agent Change puts it back whole (`redoGroup`). Undo runs an
 * entry's undo calls on the document as it is now, value by value, so the other track's later
 * changes to other values stay; main writes it byte for byte while project.json is still as that
 * entry left it. When a later entry on the other track touched one of the same values, Undo asks
 * (`setConflictChooser`): undo both, the later one first, as one write, or leave it. Redo runs
 * the undo's own undo calls, so it never makes new ids; a value the other track changed since the
 * undo refuses the redo with a toast.
 * A later whole-clip move on the other track is not asked about (owner, #282): the undo or redo
 * follows it, its calls moved by the same frames (`rebaseCalls`), so the clip stays where it was
 * moved; a call that can't follow (it takes the clip out, a whole document) still asks. Undos and
 * redos are changes too (`Step`, `laterOf`): an entry's calls meet every write since its own last
 * one, the other track's flips included, so no flip leaves another entry's calls stale.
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
 * the order they were made. Outside saves are observations on the others track. Undo asks
 * before taking later changes to the same files back across tracks (Task 26).
 *
 * Changes run one at a time, in the order asked. A batch that changes nothing makes no entry. The
 * history lasts while the project is open (`clearHistory` on open and close).
 */
import { say } from "@kinetic/engine";
import {
  type Asset,
  type ChangeResult,
  changeResult,
  clashesWith,
  createOperationContext,
  isShiftMarker,
  lockedTrackOfRefusal,
  mergeTouched,
  moveStartsBy,
  movesOnly,
  type OperationCall,
  type OperationProblem,
  type ProjectDoc,
  type Refusal,
  rebaseCalls,
  recordingContext,
  applyBatch as runOnDoc,
  seededContext,
  shiftsOf,
  startShifts,
  type Touched,
  touchedValues,
  touchesOverlap,
  undoFootprint,
  undoFrameRate,
  unfollowableClips,
} from "@kinetic/project";
import type {
  DraftAcceptance,
  ProjectBatchAnswer,
  ProjectBatchMeta,
  ProjectChangeBy,
  ProjectOutsideChange,
  ProjectPayload,
  ShownRefusal,
  SnapshotAnswer,
} from "../shared/bridge.js";
import {
  type CodeAnswer,
  type CodeChange,
  type CodeFile,
  MAX_CODE_BYTES,
  NO_PROJECT_REFUSAL,
} from "../shared/code-files.js";
import { namesBefore } from "../shared/names-before.js";
import {
  keepsChange,
  type ProjectWriteProblem,
  projectWriteText,
  refusesChange,
} from "../shared/project-write.js";
import { assetFiles } from "../shared/relink.js";
import type { RenderState } from "../shared/render-recovery.js";
import { type StringKey, t } from "../shared/strings/index.js";
import {
  docBeforeSave,
  entryName,
  type Named,
  type NameSource,
  redoAfterUndoneText,
  redoRefusedText,
} from "./history-names.js";
import { nextTurn } from "./history-turn.js";
import { notifyAll } from "./listeners.js";
import { appendOutput } from "./output/log.js";
import { pageComponents, setPageComponents, subscribePageComponents } from "./page-components.js";
import { allProblems, useStore } from "./store.js";
import { carryWindow, runningInWindow } from "./window-scope.js";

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
  /** The label's English text when it was recorded: an extension's strings go when it stops, and
      its entries stay readable (`historyLabel`). */
  labelText?: string;
  /** An agent's own words for its change (a `kinetic apply` batch's label), shown as written. */
  title?: string;
  /** The agent's request it belongs to (`kinetic apply --request`): `requestGroups`. */
  request?: string;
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
  /** Its last write's place among the writes (`Step`): what its calls were made for. */
  pos: Pos;
  merge?: string;
  /** The window it was asked in (`runningInWindow`: Settings' for an edit made there); none: the
      main window, or no window (an agent, a button of main). */
  window?: string;
}

export interface BatchOptions extends Pick<ProjectBatchMeta, "relink"> {
  by: ChangeBy;
  label?: StringKey;
  /** The label's English text, kept on the entry (`Entry.labelText`); without a label, the
      entry's words. */
  labelText?: string;
  /** The gesture this batch ends (`beginGesture`). */
  gesture?: GestureId;
  /** A key naming the target of a repeated change (a nudge, a typed step): the same key on the
      same track within `MERGE_WINDOW_MS` joins the previous entry. */
  merge?: string;
  /** Told the id of the entry it was recorded in (a merged change: the entry it joined); not
      called when it changed nothing or was refused. Settings' undo links its own entry to it. */
  entry?: (id: number) => void;
  /** Its track, when the caller decides it (`trackOf(by)` otherwise): an extension's batch is
      yours only when the user started it. */
  track?: Track;
  /** The ids its run makes first, in order (an agent's draft keeps the ids it proposed). */
  ids?: readonly string[];
  /** An agent's draft the creator accepts (#401): main writes it only as reviewed. Never kept
      unsaved for a later Retry Save, which would write it unchecked. */
  draft?: DraftAcceptance;
}

/** What Undo asks when the other track changed the same values since (`setConflictChooser`). */
export interface Conflict {
  /** "undo" (default): Undo would take `others` back too. "retry": a kept change (a disk error
      kept it unsaved) would be written over `others`, another program's later saves of the same
      values. */
  kind?: "undo" | "retry" | "rewind";
  /** The track being undone (or whose kept change is written). */
  track: Track;
  /** The later entries on the other track that Undo would take back too (or that the kept change
      would write over). */
  others: readonly Entry[];
  /** A rewind (`kind: "rewind"`, `rewindOf`): the undone entries it makes done again, oldest
      first (`others` are then the done ones it undoes besides `chosen`). */
  returning?: readonly Entry[];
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
  // a move's marker names nothing its start doesn't already (`SHIFT`)
  const theirs = others.flatMap((o) => o.touched).filter((v) => !isShiftMarker(v));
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

/** A write's place among the writes: main's number for it, then its place among the entries one
    flip wrote (the first flipped first). */
type Pos = readonly [number, number];
const comparePos = (a: Pos, b: Pos): number => a[0] - b[0] || a[1] - b[1];
const isAfter = (a: Pos, b: Pos): boolean => comparePos(a, b) > 0;

/**
 * One write of one entry (#282 fix round 1): its change (merged steps included), an undo or a
 * redo, with the values it changed. An undo or redo is a change too: an entry's calls hold the
 * values as they were at its own last write (`Entry.pos`), so every write since, flips included,
 * is what flipping it meets (`laterOf`). Kept after the entry leaves the history (a redo ended by
 * a new change): what it wrote stays written.
 */
interface Step {
  entry: number;
  at: Pos;
  kind: "do" | "undo" | "redo";
  touched: Touched[];
  /** How far it moved each clip's start, as the page ran it (`startShifts`); undefined when the
      page couldn't run it. */
  starts?: ReadonlyMap<string, number>;
  /** How its entry is named (a toast can name it after the entry left the history). */
  named: Named;
  /** Its place in `heard`: a plan reads only the writes heard of before it started (`Upto`). */
  heardAt: number;
  /** Its entry as this write left it (#282 fix round 2): `state.inverse` takes this write back on
      the document it wrote, so the writes since a place can be taken back one by one, latest
      first, through documents that each were the file once (`rewindOf`). */
  state: EntryState;
}

/** What an entry's flips depend on, as one write left it (`Step.state`). */
interface EntryState {
  inverse: OperationCall[];
  touched: Touched[];
  seq: number;
  undoneSeq?: number;
  pos: Pos;
}

const stateOf = (e: Entry): EntryState => ({
  inverse: e.inverse,
  touched: e.touched,
  seq: e.seq,
  ...(e.undoneSeq !== undefined ? { undoneSeq: e.undoneSeq } : {}),
  pos: e.pos,
});

/** Puts `e` as `st` says (no exact bytes: they were issued for other calls). */
function setState(e: Entry, st: EntryState): void {
  e.inverse = st.inverse;
  e.touched = st.touched;
  e.seq = st.seq;
  e.pos = st.pos;
  if (st.undoneSeq !== undefined) e.undoneSeq = st.undoneSeq;
  else delete e.undoneSeq;
  delete e.exact;
}

// ---- state ----

let entries: Entry[] = [];
/** Every entry of this history by id, also the ones a new change took off the History (a
    rewind can bring one back, `rewindOf`). */
let known = new Map<number, Entry>();
/** Every write of every entry, in place order (`Step`, `addStep`). */
let steps: Step[] = [];
/** The same writes by entry, each list in place order. */
let stepsOf = new Map<number, Step[]>();
/** Every write in the order the page heard of it (`addStep`): a plan made over several turns of
    the page (`pacedClosure`, the History's preview) reads the ones heard of meanwhile, and is made
    again only when one of them can change it (`canChange`). */
let heard: Step[] = [];
/** An undo's plan has run for `BUSY_AFTER_MS` and goes on (`historyBusy`). */
let busy = false;
/** Undo plans being made over several turns (`pacedClosure`): the History's preview waits. */
let planning = 0;
/** What the undo being planned undoes, as its question would name it first (`saidBusy`). */
let planningNamed: Named | undefined;
/** A press ignored while busy was said, once per busy time (re-review 3, m3). */
let saidBusy = false;
/** The ids of `entries`, the History. */
let listed = new Set<number>();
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
const codeListeners = new Set<(change: CodeChange, restoredDraft?: string) => void>();
const lockListeners = new Set<(track: string) => void>();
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
/** The files main last read or reported a problem for. A new path can keep the same asset id. */
let lookedAt: ReadonlyMap<string, Asset | undefined> = new Map();
/** A stable snapshot for the Assets panel. The Preview also asks on every frame. */
let awaited: { assets: unknown; read: typeof lookedAt; ids: readonly string[] } | undefined;
const NO_FILES: readonly string[] = [];
/** Keep the latest drawable read and any later failure until its write is answered. */
type DeferredPayload = { p: ProjectPayload; deliver: (p: ProjectPayload) => void };
let held: (DeferredPayload & { failure?: DeferredPayload }) | undefined;
/** The gesture in progress: its calls so far, and the ids its first preview made (each preview
    and its commit make the same ones), and its owner's word for an end it didn't ask for. */
type Gesture = {
  id: GestureId;
  calls: OperationCall[];
  ids: string[];
  onCancel?: (() => void) | undefined;
  /** The track whose lock refuses the preview now (`previewGesture`), if one does. */
  refused?: string | undefined;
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
  /** The original units survive a reload replaying the pending edit. */
  fps?: number;
  shown: Pending;
  /** What names it, kept when it was kept (`namesBefore`; `shown.before` changes with reloads). */
  names?: unknown;
  /** The window it was asked in (`Entry.window`). */
  window?: string;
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
const sayWriteProblem = (p: ProjectWriteProblem, change?: string, refusal?: Refusal): void =>
  askedIn(() =>
    useStore.getState().toast(projectWriteText(p, change, refusal), "bad", undefined, p.key),
  );

function logWriteProblem(reason: string, code?: string): void {
  appendOutput({
    level: "warn",
    source: "Project",
    text: code ? `Change not saved (${code}): ${reason}` : `Change not saved: ${reason}`,
  });
}

/** The window the queued job running now was asked in (`carryWindow`, taken when it was asked):
    what it says goes there, Settings' window for an edit made in it (owner G2, review I2). Jobs
    run one at a time, so the one running now owns it. */
let askedIn: ReturnType<typeof carryWindow> = (fn) => fn();

/** Runs `job` after every change asked for before it; what it says goes to the window it was
    asked in (`back`: taken now, in the asking step). */
function enqueue<T>(job: () => Promise<T>, back = carryWindow()): Promise<T> {
  const run = queue.then(() => {
    askedIn = back;
    return job();
  });
  queue = run.catch(() => {});
  return run;
}

/** An Undo requested before a write answers belongs to that write. A refusal or
    no-op must never turn the press into an Undo of the previous entry. */
interface Landing {
  entry?: number;
  kept?: Pending;
}
const landing: Record<Track, Set<Landing>> = { you: new Set(), others: new Set() };

function enqueueChange<T>(
  track: Track,
  job: (target: Landing) => Promise<T>,
  schedule: typeof enqueue = enqueue,
): Promise<T> {
  const writes = landing[track];
  const target: Landing = {};
  writes.add(target);
  const run = schedule(async () => {
    try {
      return await job(target);
    } finally {
      writes.delete(target);
      if (!writes.size && target.entry === undefined && !target.kept) changed();
    }
  });
  if (writes.size === 1) changed();
  return run;
}

/** Undos and redos queued and not yet ended: a change asked behind one shows in its turn. */
let flipsQueued = 0;

/** `enqueue` for an undo or a redo (its calls are known only when its turn comes). */
function enqueueFlip<T>(job: () => Promise<T>): Promise<T> {
  flipsQueued++;
  return enqueue(async () => {
    try {
      return await job();
    } finally {
      flipsQueued--;
    }
  });
}

// ---- the steps, indexed (#282 fix round 2: an undo reads only the writes after a place) ----

/** The first index of `list` (in place order) whose place is after `pos`. */
function firstAfter(list: readonly Step[], pos: Pos): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (isAfter((list[mid] as Step).at, pos)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** Puts `s` in its place among `list` (place order). */
function placeIn(list: Step[], s: Step): void {
  list.splice(firstAfter(list, s.at), 0, s);
}

function addStep(s: Omit<Step, "heardAt"> & { heardAt?: number }): void {
  const step = s as Step;
  step.heardAt = heard.length;
  heard.push(step);
  placeIn(steps, step);
  const own = stepsOf.get(step.entry);
  if (own) placeIn(own, step);
  else stepsOf.set(step.entry, [step]);
}

/** How much of `heard` a plan reads: the writes heard of before it started (re-review 3, N4: a
    save told while it is made is left to `canChange`, so a plan always ends). */
type Upto = number;
const heardBefore = (s: Step, upto: Upto): boolean => s.heardAt < upto;

/** Moves `s` to the place `at` (a merged change's one write takes the later one's place). */
function moveStep(s: Step, at: Pos): void {
  for (const list of [steps, stepsOf.get(s.entry) ?? []]) {
    const i = list.indexOf(s);
    if (i >= 0) list.splice(i, 1);
  }
  s.at = at;
  addStep(s);
}

/**
 * The place a flip's first entry takes (its `[clock, i]`, the next ones after it): after every
 * write so far. A flip whose writes change nothing (two undos of one value that cancel) gets no
 * number of its own from main, so it goes after the last write that has the same number.
 */
function nextPlace(): number {
  const step = steps.at(-1)?.at;
  // a code entry's write takes a place too, with no step (`codePos`)
  const last = step && codeAt && isAfter(step, codeAt) ? step : (codeAt ?? step);
  return last && last[0] === clock ? last[1] + 1 : 0;
}

/** The writes of entry `id` after `pos`, in place order. */
function stepsAfter(id: number, pos: Pos): Step[] {
  const own = stepsOf.get(id) ?? [];
  return own.slice(firstAfter(own, pos));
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
  if (gesture) gesture.refused = undefined;
  if (!doc || !gesture || gesture.calls.length === 0) return doc;
  const rec = recordingContext(seededContext(ctx(), gesture.ids));
  const r = runOnDoc(doc, gesture.calls, rec.ctx);
  if ("problem" in r) {
    gesture.refused = lockedTrackOfRefusal(r.refusal);
    return doc;
  }
  // the first preview's ids, kept: later ones reuse them, then any new ones it made
  gesture.ids = rec.ids;
  return r.doc;
}

/** The document under the gesture's preview, for a drag to see whether what it moves changed: the
    preview can hide it on the page (a key's move writes its old value back). */
export const documentUnderGesture = (): unknown => top();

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
  /** The track whose lock the gesture this commits already showed as refusing it (its drag cued
      that lock), so a refusal by that lock tells no listener again: one cue per refused gesture. */
  cued?: string,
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
    const reason = r.reason ?? r.refusal?.message;
    if (reason) logWriteProblem(reason, r.code);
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
    // a lock refused it: the track's lock toggle is shown as the cause (#55)
    if (r.problem.key === "project.write.trackLocked" && mine === era && r.problem.track !== cued)
      notifyAll(lockListeners, "track lock refused", r.problem.track);
    // a refused change is named as its row would be; an undo's or redo's calls name nothing
    sayWriteProblem(
      r.problem,
      meta.step === "change"
        ? entryName({ by: meta.by, calls, before: p.before }, names())
        : undefined,
      r.refusal,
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
  madeIn: string | undefined,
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
    last.touched = mergeTouched(last.touched, w.touched);
    delete last.exact;
    last.at = at;
    last.seq = clock;
    // one write with the one before it (nothing was written in between)
    const step = stepsOf.get(last.id)?.at(-1);
    last.pos = [clock, 0];
    if (step) {
      moveStep(step, last.pos);
      step.touched = mergeTouched(step.touched, w.touched);
      step.named = namedOf(last);
      step.state = stateOf(last);
    }
    o.entry?.(last.id);
    return;
  }
  // a new change on a track ends that track's redo
  endRedo(track);
  const id = nextId++;
  insert({
    id,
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
    pos: [clock, 0],
    ...(o.merge !== undefined ? { merge: o.merge } : {}),
    ...(madeIn !== undefined ? { window: madeIn } : {}),
  });
  o.entry?.(id);
}

const namedOf = (e: Entry): Named => ({
  by: e.by,
  calls: e.calls,
  touched: e.touched,
  ...(e.label ? { label: e.label } : {}),
  ...(e.labelText !== undefined ? { labelText: e.labelText } : {}),
  ...(e.title ? { title: e.title } : {}),
  ...(e.before !== undefined ? { before: e.before } : {}),
});

/** Adds `e` in main's order (an outside edit can be told after a later write's answer), with its
    change as its first write. */
function insert(e: Entry): void {
  addStep({
    entry: e.id,
    at: e.pos,
    kind: "do",
    touched: e.touched,
    named: namedOf(e),
    state: stateOf(e),
  });
  known.set(e.id, e);
  listEntry(e);
}

/** Puts `e` on the History in main's order. */
function listEntry(e: Entry): void {
  const at = entries.findIndex((x) => x.seq > e.seq);
  if (at < 0) entries.push(e);
  else entries.splice(at, 0, e);
  listed.add(e.id);
  if (!documentOf.has(e)) documentOf.set(e, activeDocument);
}

/** A new change on `track` ends its redo: its undone entries leave the History (`known` keeps
    them, with their writes). */
function endRedo(track: Track): void {
  entries = entries.filter((e) => {
    const stays = e.track !== track || e.undoneSeq === undefined;
    if (!stays) listed.delete(e.id);
    return stays;
  });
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
    endRedo("others");
    insert({
      id: nextId++,
      calls: [],
      inverse: c.inverse,
      by: c.by ?? "outside",
      ...(c.label ? { title: c.label } : {}),
      ...(c.request ? { request: c.request } : {}),
      saved: true,
      track: "others",
      target: "project",
      touched: c.touched,
      before: namesBefore(docBeforeSave(c.inverse), [], c.touched),
      exact: c.exact,
      at: Date.now(),
      seq: c.write,
      pos: [c.write, 0],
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
export type BatchRefusal = ShownRefusal & { index?: number };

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
  message: say`No project is open, so nothing was changed`,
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
  const ending = o.gesture !== undefined && gesture?.id === o.gesture ? gesture : undefined;
  const ids = ending ? ending.ids : (o.ids ?? []);
  // the lock its last preview was refused by: the drag already showed it (`previewGesture`)
  const cued = ending?.refused;
  if (ending) setGesture(undefined);
  // your own change (not a gesture's end): Live Checks waits on its clips (`subscribeEditing`)
  const tell = (p: Pending) => {
    if (!ending && trackOfBatch(o) === "you")
      tellEditing({ kind: "change", clips: clipsChanged(p.before, p.after) });
  };
  if (calls.length === 0) {
    show();
    return Promise.resolve({ ok: true });
  }
  const at = Date.now();
  const mine = era;
  // read before any wait: who asked for it, and from which window (`Entry.window`)
  const madeIn = runningInWindow();
  // shown now, in the same step that ends the gesture: the view never waits for the queue, and
  // never shows the document from before the drag between its last preview and its commit
  // (behind an undo or redo still queued, whose effect isn't known yet, it shows in turn)
  const early = flipsQueued === 0 ? runOptimistic(calls, ids) : undefined;
  if (early) tell(early);
  const track = trackOfBatch(o);
  return enqueueChange(track, async (target): Promise<Outcome> => {
    if (mine !== era) return { ok: false };
    const shown = early ?? runOptimistic(calls, ids);
    if (!early) tell(shown);
    if (strict && !shown.after) {
      settle(shown, false);
      return { ok: false, refusal: shown.problem ? pageRefusal(shown.problem) : NO_PROJECT };
    }
    const options: BatchOptions = {
      ...o,
      entry(id) {
        target.entry = id;
        o.entry?.(id);
      },
    };
    const u: Unsaved = {
      calls,
      o: options,
      at,
      seq: clock,
      shown,
      ...(madeIn ? { window: madeIn } : {}),
    };
    // a new change on a track ends that track's redo: the kept changes Undo took back too
    undoneKept = undoneKept.filter((k) => trackOfBatch(k.o) !== track);
    // while changes are unsaved this one waits behind them, untried, so the order on disk stays;
    // Retry Save, Undo, Redo and the ending write them (never one more ~2 s try of a held file
    // on every edit)
    if (o.draft && unsaved.length > 0) {
      settle(shown, false);
      return {
        ok: false,
        refusal: { code: "project.unsaved", message: t("drafts.error.unsaved") },
      };
    }
    if (unsaved.length > 0) {
      target.kept = shown;
      keep(u);
      return { ok: true, shown };
    }
    const meta: ProjectBatchMeta = {
      by: o.by,
      step: "change",
      ...(o.draft ? { draft: o.draft } : {}),
      ...(o.relink ? { relink: o.relink } : {}),
    };
    const w = await write(calls, meta, mine, shown, ids, o.draft ? () => false : keepsChange, cued);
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
      target.kept = shown;
      keep(u);
      if (!(w.kept.key === "project.write.gone" && folderGone())) sayWriteProblem(w.kept);
      return { ok: true, shown };
    }
    if (w.touched.length > 0) {
      record(calls, w, options, at, shown.before, madeIn);
      changed();
    }
    return { ok: true, shown, touched: w.touched };
  });
}

/** Keeps `u` unsaved: a new change of its track, so the track's undone entries can't be redone
    (as when a change is written, `record`). */
function keep(u: Unsaved): void {
  const track = trackOfBatch(u.o);
  endRedo(track);
  const touched = keptTouched(u);
  u.names ??= namesBefore(u.shown.before, u.calls, touched);
  const fps = undoFrameRate(u.shown.before, undoFootprint(touched, u.calls));
  if (fps !== undefined) u.fps ??= fps;
  unsaved.push(u);
  changed();
}

/** The values a kept change sets (from the page's own run of it); none when the page couldn't run
    it. */
const keptTouched = (u: Unsaved): Touched[] =>
  u.shown.before && u.shown.after ? touchedValues(u.shown.before, u.shown.after) : [];

const keptName = (u: Unsaved): Named => ({
  by: u.o.by,
  calls: u.calls,
  before: u.names,
  ...(u.o.label ? { label: u.o.label } : {}),
  ...(u.o.labelText !== undefined ? { labelText: u.o.labelText } : {}),
});

/** The rate change itself may be unsaved, undone or dropped during Retry. */
function rateMatches(u: Unsaved, doc: ProjectDoc | undefined, say: boolean): boolean {
  if (u.fps === undefined || u.fps === undoFrameRate(doc)) return true;
  if (say) {
    const text = t("history.unsaved.frameRate", {
      fps: u.fps,
      name: entryName(keptName(u), names()),
    });
    askedIn(() => useStore.getState().toast(text, "bad"));
  }
  return false;
}

const relinkPath = (a: Asset): Touched => ({ path: ["assets", a.id, "path"] });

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
    let relink = u.o.relink;
    // Replay can show no difference when another editor picked the very same file.
    const mineTouched = relink?.files.map(relinkPath) ?? undoFootprint(keptTouched(u), u.calls);
    const theirs = entries.filter(
      (e) =>
        e.saved === true &&
        e.undoneSeq === undefined &&
        e.seq > u.seq &&
        touchesOverlap(mineTouched, e.touched),
    );
    if (theirs.length > 0) {
      if (!o.ask) return false;
      const values = sharedValues(mineTouched, theirs);
      const chosen = keptName(u);
      if (relink) {
        // Pin the files this question names before a reload can replay the change again.
        // Replace covers only overlapping paths, never a different kind of file.
        const files = assetFiles(u.shown.before);
        const reviewed = relink.files.map((original) => {
          const current = files.get(original.id);
          return current?.type === original.type && touchesOverlap([relinkPath(original)], values)
            ? current
            : original;
        });
        relink = { ...relink, files: reviewed };
      }
      const answer = await askedIn(() =>
        chooser({
          kind: "retry",
          track: trackOfBatch(u.o),
          others: theirs,
          chosen: [relink ? { ...chosen, before: { assets: relink.files } } : chosen],
          values,
        }),
      );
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
    if (!rateMatches(u, u.shown.before, o.say)) return false;
    const w = await write(
      u.calls,
      // a retry: main refuses it over a save this page hasn't heard of (it is told, then asked)
      { by: u.o.by, step: "change", retry: true, ...(relink ? { relink } : {}) },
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
    if (w && w.touched.length > 0) record(u.calls, w, u.o, u.at, u.names, u.window);
    changed();
  }
  return false;
}

/** Resolves once every change asked for so far has been answered: written, refused or kept. */
export const changesAnswered = (): Promise<void> => queue.then(() => {});

/** How long a close, a quit or an export waits for changes still on their way: longer than a write
    waits for another Kinetic's (10 s). Past it a close or an export doesn't happen: it would go
    without them. A quit goes on: its ending waits for them once more, within its own bound. */
export const ANSWER_WAIT_MS = 15_000;

/** `changesAnswered`; false when that takes too long. */
export const changesAnsweredInTime = (): Promise<boolean> => answeredInTime(changesAnswered());

/** Waits for `answers`, `ANSWER_WAIT_MS` at most; false when they take longer. */
export async function answeredInTime(answers: Promise<unknown>): Promise<boolean> {
  let bound: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((r) => {
    bound = setTimeout(() => r(false), ANSWER_WAIT_MS);
  });
  try {
    return await Promise.race([answers.then(() => true), late]);
  } finally {
    clearTimeout(bound);
  }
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
    wrote is an entry, never dropped from the screen). `now` (a quit) doesn't take its turn: a write
    that never answers would hold it for ever. */
export function discardUnsaved(now = false): Promise<void> {
  endGestureFirst();
  const drop = async () => {
    undoneKept = [];
    if (unsaved.length === 0) return;
    for (const u of unsaved.splice(0)) settle(u.shown, false);
    forgetCodeWhenSaved();
    changed();
  };
  return now ? drop() : enqueue(drop);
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
export function endGestureFirst(): void {
  const g = gesture;
  if (!g) return;
  setGesture(undefined);
  show();
  g.onCancel?.();
}

/**
 * Shows `calls` (the whole gesture so far, from its start) without writing anything. Returns the
 * id of the track whose lock refuses them (the shared lock rule, run on the page's copy), so a
 * drag can show the lock as the cause while it lasts; undefined when no lock does.
 */
export function previewGesture(id: GestureId, calls: OperationCall[]): string | undefined {
  if (gesture?.id !== id) return undefined;
  gesture.calls = calls;
  const { under, shown } = show();
  const refused = gesture.refused;
  tellEditing({ kind: "gesture", clips: clipsChanged(under, shown) });
  return refused;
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

/** The place of the newest code write (`codePos`): code writes have no `Step` (their flips never
    meet the project's values), so `nextPlace` reads it besides the steps. */
let codeAt: Pos | undefined;

/** A code write's place among the writes: after every write so far. */
function codePos(): Pos {
  preview = undefined;
  codeAt = [clock, nextPlace()];
  return codeAt;
}

/** A code file's entry (a change to a file under `components/`), done, undone or stale. */
const isCode = (e: Entry): boolean => typeof e.target === "object";

/** The file a code change names last (a rename's new name). */
const fileOf = (c: CodeChange): string => (c.kind === "rename" ? c.to : c.file);

const NO_PROJECT_CODE: CodeAnswer = { refusal: NO_PROJECT_REFUSAL };

/** Code entries never add a project Step. Observed saves use this same path without
    asking main to write the bytes it just read. */
function addCodeEntry(
  file: string,
  code: CodeChange,
  touched: Touched[],
  by: ChangeBy,
  at: number,
  label?: StringKey,
): Entry {
  const track = trackOf(by);
  endRedo(track);
  undoneKept = undoneKept.filter((k) => trackOfBatch(k.o) !== track);
  const e: Entry = {
    id: nextId++,
    calls: [],
    inverse: [],
    by,
    track,
    ...(label ? { label } : {}),
    target: { file },
    code,
    touched,
    at,
    startedAt: at,
    seq: codeSeq(),
    pos: codePos(),
  };
  known.set(e.id, e);
  listEntry(e);
  return e;
}

/** A recovery holds typing that never reached disk. Its value is the entry
    whose bytes it was recorded on, if known. Undo restores the draft; Redo
    puts the observed bytes back and protects that draft again. */
const drafts = new WeakMap<Entry, number | undefined>();
const pendingDraft = (e: Entry) => drafts.has(e) && e.undoneSeq === undefined;

/** The last known change of these bytes, including undo and redo. */
function lastCode(file: string): Entry | undefined {
  let last: Entry | undefined;
  for (const e of known.values()) {
    if (!isCode(e) || !e.touched.some((t) => "file" in t && t.file === file)) continue;
    if (!last || isAfter(e.pos, last.pos)) last = e;
  }
  return last;
}

/** Commit an observation only in the tab and project that requested it, and
    only while a fresh read in the write queue still finds those exact bytes.
    False leaves the caller's typing in the editor, including an unwriteable draft. */
export function recordOutsideCode(
  disk: CodeFile,
  previous: string,
  current: () => boolean,
  recovery?: string,
): Promise<boolean> {
  const mine = era;
  const live = () => mine === era && current();
  return enqueue(async () => {
    if (!live()) return false;
    const { file, text, hash } = disk;
    const read = await window.kinetic.code.read(file).catch(() => null);
    if (
      !live() ||
      !read ||
      "refusal" in read ||
      read.file !== file ||
      read.hash !== hash ||
      read.text !== text
    )
      return false;
    const last = lastCode(file);
    const observed =
      last?.code && "expect" in last.code && last.code.file === file && last.code.expect === hash;
    const draft = recovery !== undefined && recovery !== text;
    if (draft) {
      if (
        observed &&
        last &&
        pendingDraft(last) &&
        last.code?.kind === "write" &&
        last.code.text === recovery
      )
        return true;
      // Main can only restore UTF-8 text within the file limit. Don't promise
      // an Undo that can never succeed, or let the cap drop another unsaved draft.
      const held = entries.reduce((n, e) => (pendingDraft(e) ? n + codeBytes(e) : n), 0);
      if (
        held + recovery.length * 2 > codeHistoryCap ||
        recovery.includes("\u0000") ||
        !recovery.isWellFormed() ||
        new TextEncoder().encode(recovery).length > MAX_CODE_BYTES
      )
        return false;
    }
    const record = (before: string, by: ChangeBy) =>
      addCodeEntry(
        file,
        { kind: "write", file, text: before, expect: hash },
        [{ file }],
        by,
        Date.now(),
      );
    let anchor = last;
    if (!observed && previous !== text) anchor = record(previous, "outside");
    else if (!draft) return true;
    if (draft) drafts.set(record(recovery, "you"), anchor?.id);
    capCodeHistory();
    changed();
    return true;
  });
}

/**
 * Makes one change to the code files through main (`window.kinetic.code.apply`), in turn with the
 * project's changes, and records it as one entry on `by`'s track (none when it changed nothing).
 * Gives main's answer; a refusal is the caller's to show (the editor knows the file it is about).
 */
export function applyCodeChange(
  change: CodeChange,
  o: { by: ChangeBy; label?: StringKey; current?: () => boolean },
): Promise<CodeAnswer> {
  const mine = era;
  const track = trackOf(o.by);
  return enqueueChange(track, async (target) => {
    if (mine !== era || (o.current && !o.current())) return NO_PROJECT_CODE;
    const r = await window.kinetic.code.apply(change);
    if ("refusal" in r || mine !== era) return r;
    if (r.touched.length > 0) {
      const now = Date.now();
      const last = joinable(change, track, o.by, now);
      if (last?.code?.kind === "write" && r.undo.kind === "write") {
        // the same entry, now taking the file back from this save: the first text, the new hash
        target.entry = last.id;
        last.code = { ...last.code, expect: r.undo.expect };
        last.touched = mergeTouched(last.touched, r.touched);
        last.at = now;
        last.seq = codeSeq();
        last.pos = codePos();
      } else {
        target.entry = addCodeEntry(fileOf(change), r.undo, r.touched, o.by, now, o.label).id;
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
    last?.code?.kind !== "write" ||
    typeof last.target !== "object" ||
    last.target.file !== change.file ||
    drafts.has(last) ||
    // The save goes on from exactly the bytes the last one left.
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

/** What a code entry holds for Undo or Redo (UTF-16 bytes). */
const codeBytes = (e: Entry) => (e.code && "text" in e.code ? e.code.text.length * 2 : 0);

/** If the cap removes a later write, keep its identity for confirmation,
    never its text. Restoring the draft can then replace only the exact bytes
    we observed. Main returns those bytes as the inverse for Redo. */
const cappedWrites = new WeakMap<Entry, Entry>();
function retainDraftConflict(write: Entry): void {
  if (write.undoneSeq !== undefined || write.code?.kind !== "write") return;
  for (const d of entries) {
    if (
      pendingDraft(d) &&
      d.code?.kind === "write" &&
      d.code.file === write.code.file &&
      isAfter(write.pos, d.pos) &&
      drafts.get(d) !== write.id
    ) {
      d.code = { ...d.code, expect: write.code.expect };
      cappedWrites.set(d, write);
    }
  }
}

/** Makes the oldest code entries stale while the text they hold is over the cap (one Output
    line when any did). */
function capCodeHistory(): void {
  let total = entries.reduce((n, e) => n + codeBytes(e), 0);
  if (total <= codeHistoryCap) return;
  const oldest = entries
    .filter((e) => codeBytes(e) > 0 && !pendingDraft(e))
    .sort((a, b) => (a.undoneSeq ?? a.seq) - (b.undoneSeq ?? b.seq));
  let dropped = 0;
  for (const e of oldest) {
    if (total <= codeHistoryCap) break;
    total -= codeBytes(e);
    retainDraftConflict(e);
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
    // A recovery may be the only copy. An unseen save refuses the write,
    // but must not erase the draft before the watcher can record that save.
    const gone = !pendingDraft(e) && !PASSING_REFUSALS.has(r.refusal.code);
    if (gone) goStale(e);
    useStore.getState().toast(codeRefusalText(step, change, r.refusal.code), "bad");
    if (gone) changed();
    return false;
  }
  // A pending draft made no write itself. Follow only a successful flip
  // of the exact observation beneath it, never an intervening write.
  if (change.kind === "write" && r.hash) {
    for (const d of entries) {
      // A draft is a virtual transition from typing to observed bytes. Once
      // undone, its predecessor must accept the restored typing as its input.
      // Only follow that exact pair, never an unseen file version.
      if (
        (drafts.get(e) === d.id ||
          (cappedWrites.has(e) && cappedWrites.get(e) === cappedWrites.get(d)) ||
          (drafts.get(e) !== undefined && drafts.get(e) === cappedWrites.get(d)?.id)) &&
        d.code?.kind === "write" &&
        d.code.file === change.file &&
        d.code.expect === change.expect
      )
        d.code = { ...d.code, expect: r.hash };
      if (
        pendingDraft(d) &&
        drafts.get(d) === e.id &&
        d.code?.kind === "write" &&
        d.code.expect === change.expect
      )
        d.code = { ...d.code, expect: r.hash };
    }
  }
  // Keep the evicted write's identity across Redo. Several pending drafts
  // can share its bytes, even when their own observations have expired.
  e.code = r.undo;
  if (step === "undo") e.undoneSeq = codeSeq();
  else {
    delete e.undoneSeq;
    e.seq = codeSeq();
  }
  e.pos = codePos();
  if (pendingDraft(e) && r.undo.kind === "write")
    notifyAll(codeListeners, "history code", change, r.undo.text);
  else notifyAll(codeListeners, "history code", change);
  changed();
  return true;
}

/** Follow later writes on the other track, including the other name of a
    rename. Inactive recovery entries have not changed any bytes. */
function codeOthers(chosen: readonly Entry[]): Entry[] {
  const own = chosen.filter((e) => e.code);
  if (!own.length) return [];
  const track = own[0]?.track;
  const files = new Set<string>();
  const selected = new Set(own);
  // An observation beneath a selected draft is already accounted for by
  // that draft. An earlier selection on the same file still has to cross it.
  const soleAnchor = new Map<string, number | undefined>();
  const others: Entry[] = [];
  for (const e of entries.filter((e) => e.code && e.undoneSeq === undefined).sort(byPos)) {
    if (pendingDraft(e) && !selected.has(e)) continue;
    const paths = e.touched.flatMap((t) => ("file" in t ? [t.file] : []));
    if (!selected.has(e)) {
      if (e.track === track || !paths.some((file) => files.has(file))) continue;
      if (paths.every((file) => !files.has(file) || soleAnchor.get(file) === e.id)) continue;
      others.push(e);
    }
    for (const file of paths) {
      const anchor = pendingDraft(e) ? drafts.get(e) : undefined;
      if (!files.has(file)) soleAnchor.set(file, anchor);
      else if (soleAnchor.get(file) !== anchor) soleAnchor.delete(file);
      files.add(file);
    }
  }
  for (const d of own) {
    const capped = cappedWrites.get(d);
    if (capped && !others.includes(capped)) others.push(capped);
  }
  return others;
}

/** Undoes `chosen` (entries of `track`, code and project mixed), newest first: each run of
    project entries as one write (`undoEntries`), each code entry alone. Stops at the first that
    isn't undone. */
async function undoMixed(track: Track, chosen: Entry[], mine: number): Promise<void> {
  const others = codeOthers(chosen);
  if (others.length) {
    const question: Conflict = {
      track,
      chosen,
      others,
      values: sharedValues(
        chosen.flatMap((e) => e.touched),
        others,
      ),
    };
    if ((await askedIn(() => chooser(question))) !== true || mine !== era) return;
  }
  // Capped writes still require confirmation, but have no inverse left to run.
  const order = [...chosen, ...others.filter((e) => !e.stale)].sort((a, b) =>
    comparePos(b.pos, a.pos),
  );
  while (order.length > 0 && mine === era) {
    const first = order[0] as Entry;
    if (first.code) {
      order.shift();
      // one gone stale (its file changed since) is passed, as Undo passes it
      if (!(await flipCode(first, "undo", mine)) && (!first.stale || others.length)) return;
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
export function onCodeApplied(
  fn: (change: CodeChange, restoredDraft?: string) => void,
): Unregister {
  codeListeners.add(fn);
  return () => codeListeners.delete(fn);
}

// ---- snapshot restores (Task 42) ----

/** Only main owns the bytes of an entire restore, including its code files.
    Keep the single-use token out of the History rows and the operation API.
    Like code entries these don't enter the project-only replay planner. */
const snapshots = new WeakMap<Entry, string>();
// A redo belongs to the document on which it was first done. Its position
// alone is not enough: redoing a restore puts that restore after its edits.
let activeDocument = 0;
const documentOf = new WeakMap<Entry, number>();
let snapshotReady = () => true;

/** The editor checks for unsaved typing synchronously. Waiting for a save
    inside the history queue could wait for the very job running this check. */
export function setSnapshotGuard(ready: () => boolean): Unregister {
  snapshotReady = ready;
  return () => {
    if (snapshotReady === ready) snapshotReady = () => true;
  };
}

/** When main drops a preimage, the entry that would use it and every
    change on a document we can no longer reach stay visible but inactive.
    A restore links the document it started on to the one named by its id.
    Undo and Redo move its position, so position alone cannot tell which
    side of a lost link is still reachable. */
function expireSnapshots(tokens: readonly string[]) {
  const expired = new Set(tokens);
  for (const e of entries) {
    const token = snapshots.get(e);
    if (token && expired.has(token)) goStale(e);
  }
  // Walk back from the current document to the oldest reachable one.
  const reachable = new Set([activeDocument]);
  let link = known.get(activeDocument);
  while (link && !link.stale) {
    const previous = documentOf.get(link) ?? 0;
    reachable.add(previous);
    link = known.get(previous);
  }
  // known is in creation order: every restore precedes its own edits.
  for (const e of known.values()) {
    if (!listed.has(e.id) || e.stale) continue;
    if (!reachable.has(documentOf.get(e) ?? 0)) goStale(e);
    else if (snapshots.has(e)) reachable.add(e.id);
  }
  preview = undefined;
}

async function writeSnapshot(token: string, mine: number): Promise<SnapshotAnswer> {
  if (mine !== era) return { refusal: NO_PROJECT };
  if (!snapshotReady())
    return {
      refusal: { code: "snapshot.dirty", message: t("history.snapshot.dirty") },
    };
  const r = await window.kinetic.project.restoreSnapshot({ token });
  if ("refusal" in r || mine !== era) return r;
  if (r.expired?.length) {
    // The inverse for this step replaces its old token in flipSnapshot.
    expireSnapshots(r.expired.filter((id) => id !== token));
    if (!r.undo) changed();
  }
  if (r.write !== undefined) {
    latestWrite = Math.max(latestWrite, r.write);
    clock = Math.max(clock, r.write);
  }
  // The load can be absent when a component no longer builds. The document
  // and code entries must still reflect the actual bytes main wrote.
  const doc = r.doc ?? r.load?.project;
  if (isDoc(doc) && (r.write === undefined || r.write === latestWrite)) {
    base = doc;
    replay();
    show();
  }
  for (const change of r.changes ?? []) notifyAll(codeListeners, "history code", change);
  deliverHeld();
  return r;
}

export function restoreSnapshot(token: string): Promise<SnapshotAnswer> {
  const mine = era;
  endGestureFirst();
  return enqueueChange(
    "you",
    async (target): Promise<SnapshotAnswer> => {
      if (mine !== era) return { refusal: NO_PROJECT };
      if (unsaved.length > 0)
        return { refusal: { code: "snapshot.dirty", message: t("history.snapshot.dirty") } };
      const r = await writeSnapshot(token, mine);
      if ("refusal" in r || !r.undo || mine !== era) return r;
      endRedo("you");
      undoneKept = undoneKept.filter((k) => trackOfBatch(k.o) !== "you");
      const e: Entry = {
        id: nextId++,
        by: "you",
        track: "you",
        target: "project",
        label: "history.snapshot.restore",
        calls: [],
        inverse: [],
        touched: r.touched,
        at: Date.now(),
        seq: codeSeq(),
        pos: codePos(),
      };
      snapshots.set(e, r.undo);
      known.set(e.id, e);
      listEntry(e);
      target.entry = e.id;
      activeDocument = e.id;
      changed();
      return r;
    },
    enqueueFlip,
  );
}

async function flipSnapshot(e: Entry, step: "undo" | "redo", mine: number): Promise<boolean> {
  const token = snapshots.get(e);
  if (!token) return false;
  const r = await writeSnapshot(token, mine);
  if (mine !== era) return false;
  if ("refusal" in r) {
    const { code, message } = r.refusal;
    appendOutput({
      level: "warn",
      source: "Project",
      text: `Snapshot ${step} refused (${code}): ${message}`,
    });
    if (code === "snapshot.expired") {
      expireSnapshots([token]);
      changed();
    }
    askedIn(() =>
      useStore
        .getState()
        .toast(
          code === "snapshot.dirty" ? t("history.snapshot.dirty") : t("history.snapshot.refused"),
          "bad",
        ),
    );
    return false;
  }
  if (!r.undo) return false;
  snapshots.set(e, r.undo);
  activeDocument = step === "undo" ? (documentOf.get(e) ?? 0) : e.id;
  e.pos = codePos();
  if (step === "undo") e.undoneSeq = codeSeq();
  else {
    delete e.undoneSeq;
    e.seq = codeSeq();
  }
  changed();
  return true;
}

/** Undo across a whole-tree restore must return to exactly its postimage.
    Later edits from either track are in the way, even on separate files.
    Resolve them newest first and use their individual exact bytes. */
function snapshotSpan(chosen: readonly Entry[]): Entry[] {
  const first = chosen[0];
  if (!first || !activeDocument) return [];
  const active = entries.filter(
    (e) => !e.stale && e.undoneSeq === undefined && !isAfter(first.pos, e.pos),
  );
  const boundary = active.filter((e) => snapshots.has(e)).sort(byPos)[0];
  return boundary ? active.filter((e) => !isAfter(boundary.pos, e.pos)).sort(byPos) : [];
}

async function undoChosen(track: Track, chosen: Entry[], mine: number): Promise<void> {
  const span = snapshotSpan(chosen);
  if (span.length) {
    const others = span.filter((e) => e.track !== track);
    if (others.length) {
      const question: Conflict = {
        track,
        chosen,
        others,
        values: sharedValues([{ path: [] }], others),
      };
      if ((await askedIn(() => chooser(question))) !== true || mine !== era) return;
    }
    // A save while the question was open must not join the undo unseen.
    if (!sameIds(span, snapshotSpan(chosen))) return;
    // Check before undoing even the first entry. The editor may have picked
    // up unsaved typing while the other track's question was open.
    if (!snapshotReady()) {
      askedIn(() => useStore.getState().toast(t("history.snapshot.dirty"), "bad"));
      return;
    }
    for (const e of span.reverse()) {
      // A previous step may itself have used up the preimage budget.
      if (mine !== era || e.stale) return;
      if (snapshots.has(e)) {
        if (!(await flipSnapshot(e, "undo", mine))) return;
      } else if (e.code) {
        if (!(await flipCode(e, "undo", mine))) return;
      } else if ((await undoEntries(e.track, [e], mine)) !== "done") return;
    }
    chosen = chosen.filter((e) => !e.stale && e.undoneSeq === undefined);
  }
  if (!chosen.length || mine !== era) return;
  if (chosen.some(isCode)) await undoMixed(track, chosen, mine);
  else await undoEntries(track, chosen, mine);
}

// ---- undo and redo ----

const byPos = (a: Entry, b: Entry) => comparePos(a.pos, b.pos);
const undoStack = (track: Track) =>
  entries.filter((e) => e.track === track && e.undoneSeq === undefined && !e.stale).sort(byPos);
/** Oldest first: the last is the next Redo, the latest undone (in a write that undid several, the
    oldest of them: it was undone last, so it comes back first). */
const redoStack = (track: Track) =>
  entries.filter((e) => e.track === track && e.undoneSeq !== undefined && !e.stale).sort(byPos);

/** Whole values and frame units the current inverse depends on. */
const reach = (e: Entry): Touched[] => undoFootprint(e.touched, e.inverse);

/** What a write the page couldn't run may have changed, for an entry flipped by it: all it
    reaches, and no move (so nothing can follow it). */
const reachNoMove = (e: Entry): Touched[] => reach(e).filter((t) => !isShiftMarker(t));

/**
 * What one other entry wrote since `e`'s last write, as flipping `e` meets it (#282 fix round 1).
 * An entry's writes since then cancel in pairs (a change and its undo, an undo and its redo: the
 * same values back, any moves followed), so only an entry with an odd number of them counts,
 * with all they changed. `under`: the entry was there before `e`'s last write, so this is its
 * undo or redo made under `e`'s change.
 */
interface Later {
  entry: number;
  /** The entry, while it is in the history. */
  e: Entry | undefined;
  named: Named;
  touched: Touched[];
  under: boolean;
  /** How far its writes moved each clip's start; undefined when the page couldn't run one. */
  starts: Map<string, number> | undefined;
  /** Its whole-clip moves (`shiftsOf` what it touched). */
  moves: Map<string, number>;
}

/** The writes of one entry as flipping another meets them (`Later`), from its writes since. */
function laterFrom(id: number, list: Step[]): Later {
  list.sort((a, b) => comparePos(a.at, b.at));
  let starts: Map<string, number> | undefined = new Map();
  for (const s of list) {
    if (!s.starts || !starts) {
      starts = undefined;
      continue;
    }
    for (const [clip, d] of s.starts) starts.set(clip, (starts.get(clip) ?? 0) + d);
  }
  const touched = list.flatMap((s) => s.touched);
  return {
    entry: id,
    e: listed.has(id) ? known.get(id) : undefined,
    named: (list.at(-1) as Step).named,
    touched,
    under: (list[0] as Step).kind !== "do",
    starts,
    moves: shiftsOf(touched),
  };
}

/** Adds `b`'s numbers into `a` (`sign` -1 takes them out), dropping the ones that come to 0. */
function addInto(a: Map<string, number>, b: ReadonlyMap<string, number>, sign: 1 | -1): void {
  for (const [k, d] of b) {
    const v = (a.get(k) ?? 0) + sign * d;
    if (v === 0) a.delete(k);
    else a.set(k, v);
  }
}

/** How far a Later moved each clip's start beyond its whole-clip moves (an undo made under). */
function underStarts(l: Later): Map<string, number> | undefined {
  if (!l.under || !l.starts) return undefined;
  const out = new Map(l.starts);
  addInto(out, l.moves, -1);
  return out;
}

const hasAny = (path: readonly string[]): boolean => path.slice(0, 2).includes("#any");

/** The index keys of a touched value (`Tally`): where a reach that may overlap it looks. */
function touchKeys(y: Touched): string[] {
  if ("file" in y) return [`F|${y.file}`];
  if (y.clip === undefined) return [y.path.length === 0 ? "G" : "N"];
  if (y.clip === "#any" || hasAny(y.path)) return ["W"];
  const [p0, p1] = y.path;
  if (p0 === undefined) return [`E|${y.clip}`, `S|${y.clip}`];
  if (p1 === undefined) return [`E|${y.clip}|${p0}`, `S|${y.clip}`, `S|${y.clip}|${p0}`];
  return [`E|${y.clip}|${p0}|${p1}`, `S|${y.clip}`, `S|${y.clip}|${p0}`];
}

/** The keys a reach value looks in: every touched value it may overlap is under one of them;
    null: any may. */
function reachKeys(x: Touched): string[] | null {
  if ("file" in x) return [`F|${x.file}`, "G", "W"];
  if (x.clip === undefined) return x.path.length === 0 ? null : ["N", "G", "W"];
  if (x.clip === "#any" || hasAny(x.path)) return null;
  const [p0, p1] = x.path;
  const c = x.clip;
  if (p0 === undefined) return [`S|${c}`, "G", "W"];
  if (p1 === undefined) return [`E|${c}`, `S|${c}|${p0}`, "G", "W"];
  return [`E|${c}`, `E|${c}|${p0}`, `E|${c}|${p0}|${p1}`, "G", "W"];
}

/** What a flip checks once per entry, not once per write it meets. */
interface Prep {
  e: Entry;
  reach: Touched[];
  carried: Set<string>;
  unfollowable: "all" | Set<string>;
}
const prep = (e: Entry): Prep => ({
  e,
  reach: reach(e),
  carried: carriedBy(e),
  unfollowable: unfollowableClips(e.inverse),
});

/** At most this many candidates in a long inner scan before checking the slice clock (#314). */
const PLAN_SCAN_CHUNK = 64;

/**
 * Writes gathered entry by entry, with the entries that have an odd number of them (`laterOf`):
 * a plan adds the writes after each entry it flips as it goes back, so it reads each write once.
 * It keeps each counted entry's `Later` indexed by the values it touched and the clips it moved,
 * and the sums of their moves, so a flip looks only at the ones it may clash with (`clashing`)
 * and follows the sums (`follow`): the cost of a plan grows with the history, not its square
 * (#282 fix round 2).
 */
class Tally {
  private readonly by = new Map<number, Step[]>();
  private readonly counted = new Map<number, Later>();
  private readonly index = new Map<string, Set<number>>();
  private readonly moves = new Map<string, number>();
  private readonly under = new Map<string, number>();

  add(s: Step): void {
    const list = this.by.get(s.entry);
    if (list) list.push(s);
    else this.by.set(s.entry, [s]);
    const was = this.counted.get(s.entry);
    if (was) this.leave(was);
    if ((list?.length ?? 1) % 2 === 1)
      this.enter(laterFrom(s.entry, [...(this.by.get(s.entry) as Step[])]));
  }

  private keysOf(l: Later): Set<string> {
    const keys = new Set(l.touched.flatMap(touchKeys));
    for (const clip of l.moves.keys()) keys.add(`M|${clip}`);
    if (l.moves.size > 0) keys.add("M");
    return keys;
  }

  private enter(l: Later): void {
    this.counted.set(l.entry, l);
    for (const k of this.keysOf(l)) {
      const set = this.index.get(k);
      if (set) set.add(l.entry);
      else this.index.set(k, new Set([l.entry]));
    }
    addInto(this.moves, l.moves, 1);
    const u = underStarts(l);
    if (u) addInto(this.under, u, 1);
  }

  private leave(l: Later): void {
    this.counted.delete(l.entry);
    for (const k of this.keysOf(l)) this.index.get(k)?.delete(l.entry);
    addInto(this.moves, l.moves, -1);
    const u = underStarts(l);
    if (u) addInto(this.under, u, -1);
  }

  /** What flipping entry `skip` meets of the writes added (`laterOf`). */
  view(skip: number): Later[] {
    return [...this.counted.values()].filter((l) => l.entry !== skip);
  }

  /** Candidate ids for a clash, in index order. A broad reach checks every counted write. */
  private *candidates(p: Prep): Generator<number> {
    const keys = new Set<string>();
    for (const x of p.reach) {
      const at = reachKeys(x);
      if (!at) {
        yield* this.counted.keys();
        return;
      }
      for (const k of at) keys.add(k);
    }
    if (p.unfollowable === "all") keys.add("M");
    else for (const clip of p.unfollowable) keys.add(`M|${clip}`);
    for (const k of keys) {
      const ids = this.index.get(k);
      if (ids) yield* ids;
    }
  }

  /** Visit each clash once. A single clip's removal may reach thousands of later moves:
      check the clock during the scan, before collecting all those clashes would block a turn. */
  *clashing(p: Prep, take: (l: Later) => void): Generator<void> {
    const seen = new Set<number>();
    let n = 0;
    for (const id of this.candidates(p)) {
      if (++n % PLAN_SCAN_CHUNK === 0) yield;
      if (id === p.e.id || seen.has(id)) continue;
      seen.add(id);
      const l = this.counted.get(id) as Later;
      if (clashes(p, l)) take(l);
    }
  }

  /** `p.e`'s calls made to follow them all (`followCalls`), from the sums. */
  follow(p: Prep): OperationCall[] | null {
    const calls = rebaseCalls(p.e.inverse, this.moves);
    if (!calls) return null;
    const extra = new Map<string, number>();
    for (const clip of p.carried) {
      const d = this.under.get(clip) ?? 0;
      if (d !== 0) extra.set(clip, d);
    }
    return moveStartsBy(calls, extra);
  }

  /** Whether any of them is counted besides `skip`. */
  any(skip: number): boolean {
    return [...this.counted.keys()].some((id) => id !== skip);
  }
}

/** The writes since `e`'s last write, entry by entry (`Later`); `extra`: writes the flip being
    planned makes first. */
function laterOf(e: Entry, extra: readonly Step[] = [], upto: Upto = heard.length): Later[] {
  const tally = new Tally();
  for (let i = firstAfter(steps, e.pos); i < steps.length; i++) {
    const s = steps[i] as Step;
    if (heardBefore(s, upto)) tally.add(s);
  }
  for (const s of extra) tally.add(s);
  return tally.view(e.id);
}

/** The clips `e`'s calls only move (a whole-clip move's undo or redo, `movesOnly`): they follow
    any change of the clip's start made under them. */
function carriedBy(e: Entry): Set<string> {
  const out = new Set<string>();
  for (const clip of shiftsOf(e.touched).keys()) if (movesOnly(e.inverse, clip)) out.add(clip);
  return out;
}

/**
 * Whether flipping `p.e` now would take back part of `l`, written since: they share a value
 * (`clashesWith`), or `l` moved a clip whole and `e`'s calls can't follow the move
 * (`rebaseCalls`). A later whole-clip move alone is followed (#282); so is any change of a clip's
 * start made under `e` when `e` only moves that clip (`carriedBy`).
 */
function clashes(p: Prep, l: Later): boolean {
  const carried = l.under && l.starts ? p.carried : undefined;
  return (
    clashesWith(p.reach, l.touched, carried) ||
    (l.moves.size > 0 && rebaseCalls(p.e.inverse, l.moves) === null)
  );
}

/** `e`'s calls made to follow `view` (none of which `clashes`): moved by its whole-clip moves,
    and a clip `e` only moves by its start's other changes made under it. Null: can't follow. */
function followCalls(e: Entry, view: readonly Later[]): OperationCall[] | null {
  const moves = new Map<string, number>();
  const under = new Map<string, number>();
  for (const l of view) {
    addInto(moves, l.moves, 1);
    const u = underStarts(l);
    if (u) addInto(under, u, 1);
  }
  const calls = rebaseCalls(e.inverse, moves);
  if (!calls) return null;
  const extra = new Map<string, number>();
  for (const clip of carriedBy(e)) {
    const d = under.get(clip) ?? 0;
    if (d !== 0) extra.set(clip, d);
  }
  return moveStartsBy(calls, extra);
}

const sameCalls = (a: readonly OperationCall[], b: readonly OperationCall[]): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/** The ones of `view` `e`'s calls follow (a move, or a start changed under a clip it moves). */
const followed = (e: Entry, view: readonly Later[]): Later[] => {
  const carried = carriedBy(e);
  return view.filter(
    (l) => l.moves.size > 0 || (l.under && [...carried].some((c) => (l.starts?.get(c) ?? 0) !== 0)),
  );
};

/** The write an undo of `e`, `i`th of its plan, is planned as: from `doc` to `next` when the page
    ran it, else what its undo reaches. */
function plannedStep(
  e: Entry,
  i: number,
  doc: ProjectDoc | undefined,
  next: ProjectDoc | undefined,
): Step {
  return {
    entry: e.id,
    at: [Number.POSITIVE_INFINITY, i],
    // planned, not heard of: every plan reads it
    heardAt: -1,
    kind: "undo",
    touched: doc && next ? touchedValues(doc, next) : reachNoMove(e),
    ...(doc && next ? { starts: startShifts(doc, next) } : {}),
    named: namedOf(e),
    // what it leaves is known once main answers (`undoEntries`)
    state: stateOf(e),
  };
}

/** Runs `calls` on `doc` (the page's copy): the document after, or undefined when refused. */
function tryOn(doc: ProjectDoc | undefined, calls: OperationCall[]): ProjectDoc | undefined {
  if (!doc) return undefined;
  const r = runOnDoc(doc, calls, ctx());
  return "problem" in r ? undefined : r.doc;
}

/** An undo of several entries as one write, worked out on the page's copy before it is written. */
interface UndoPlan {
  /** The entries, the latest first, and the calls of each. */
  order: Entry[];
  calls: OperationCall[][];
  /** Their writes, in order, at a place after every write so far. */
  steps: Step[];
  /** Some calls were made to follow a later change: not the bytes main issued. */
  followed: boolean;
  /** Done entries that must be undone too (the conflict question names them). */
  pull: Entry[];
  /** An entry it can't undo by following, and the write in the way (one no question can take
      back by undoing it: an undo made since, of a change older than the entry). */
  blocked?: { e: Entry; by: Later };
  /** The track whose lock refuses an entry's calls (#55): nothing is pulled or blocked from
      there, so no question is asked, and the undo is refused on the page with the lock's own
      refusal and toast, never sent (`refuseForLock`). `order`, `calls` and `steps` still hold
      the whole set (review I1, m2). */
  locked?: { track: string; reason: string; relock?: Named };
}

/**
 * Plans undoing `set`, the latest first, each entry's calls following what was written since it
 * (`laterOf`, its fellows' undos in this write included) and tried on the page's copy (#282 fix
 * round 1). Asks for more (`pull`) when an entry's calls would take back a later done entry's
 * change, when calls made to follow a change are refused (before frame 0, onto another clip:
 * the change they followed comes along instead), and when these undos would leave a later done
 * entry unable to be undone right (below). Blocked when what is in the way can't come along by
 * being undone: an undo made since, of a change older than the entry (the undo then rewinds
 * instead, `rewindOf`).
 *
 * A lock is an outcome, not a reason to pull (#55, PR #309 review I1): each entry's own calls run
 * on the page's copy, as the set's earlier entries leave it, before anything is pulled or blocked
 * for it. When a locked track refuses them, the planning stops (`UndoPlan.locked`): no clash,
 * follow, make-room or later-done pulls from there on, those found before dropped, no rewind, so
 * no question whose yes the lock would refuse (or that would take the lock back unasked). An
 * entry of the set that unlocks the track before it (an undo back across your own lock) still
 * lets the next ones run. The copy runs only while each entry before has run on it: after an
 * entry refused for another reason, the next ones get no lock check this round (review m3). The
 * round that pulls what makes room runs them again; a rewind asks, naming them.
 *
 * Cost (#282 fix round 2): the entries go latest first, so the writes after each one are the
 * ones after the one before it plus a few more; a `Tally` adds each write once. The check of the
 * later done entries reads only the ones a fresh undo can reach (made while one of `set` was
 * done), and their full view only when the fresh undos change what their calls follow.
 */
function* planUndo(set: readonly Entry[], upto: Upto): Generator<void, UndoPlan> {
  const order = [...set].sort((a, b) => comparePos(b.pos, a.pos));
  const plan: UndoPlan = { order, calls: [], steps: [], followed: false, pull: [] };
  const inSet = new Set(set);
  const pull = new Set<Entry>();
  const pullOrBlock = (e: Entry, l: Later) => {
    if (l.e && l.e.undoneSeq === undefined && !inSet.has(l.e)) pull.add(l.e);
    else plan.blocked ??= { e, by: l };
  };
  let doc = top();
  const tally = new Tally();
  // A delayed outside save can splice into the middle of steps at any yield. heardBefore
  // excludes the new write, but only a stable order keeps the cursor from skipping an old one.
  const oldest = order.at(-1);
  const later = oldest ? steps.slice(firstAfter(steps, oldest.pos)) : [];
  let cursor = later.length;
  for (const [i, e] of order.entries()) {
    yield;
    // every write after this entry's last one: the ones after the entry before it are in already
    let scanned = 0;
    while (cursor > 0 && isAfter((later[cursor - 1] as Step).at, e.pos)) {
      const s = later[--cursor] as Step;
      if (heardBefore(s, upto)) tally.add(s);
      if (++scanned % PLAN_SCAN_CHUNK === 0) yield;
    }
    const p = prep(e);
    const own = tally.follow(p) ?? e.inverse;
    const moved = !sameCalls(own, e.inverse);
    if (moved) plan.followed = true;
    // its own calls first, on the copy as the set's earlier entries leave it: a lock that refuses
    // them stops the planning before anything is pulled (see above); the set's calls all stay
    // (review I1, m2: a write that gets through, the lock gone meanwhile, is never a part of it)
    const run = doc ? runOnDoc(doc, own, ctx()) : undefined;
    if (run && "problem" in run) {
      const track = lockedTrackOfRefusal(run.refusal);
      if (track !== undefined) {
        const relock = plan.steps.findLast((s) =>
          touchesOverlap(s.touched, [{ path: ["tracks", track, "locked"] }]),
        )?.named;
        plan.locked = { track, reason: run.problem, ...(relock ? { relock } : {}) };
      }
    }
    if (plan.locked !== undefined) {
      const step = plannedStep(e, i, undefined, undefined);
      plan.steps.push(step);
      tally.add(step);
      plan.calls.push(own);
      pull.clear();
      delete plan.blocked;
      doc = undefined;
      continue;
    }
    const next = run && !("problem" in run) ? run.doc : undefined;
    yield* tally.clashing(p, (l) => pullOrBlock(e, l));
    // calls made to follow a change that the operations refuse: that change comes along instead
    if (!next && moved) for (const l of followed(e, tally.view(e.id))) pullOrBlock(e, l);
    // its own calls refused (a later change took the place it goes back to, say): the done
    // changes whose undo makes room come along (`makeRoom`, re-review 2 I2); none can, so the
    // writes since are taken back instead (`rewindOf`)
    if (doc && !next && !moved && tally.any(e.id)) {
      const room = yield* makeRoom(e, doc, tally.view(e.id), inSet, upto);
      if (room) for (const x of room) pull.add(x);
      else plan.blocked ??= { e, by: tally.view(e.id)[0] as Later };
    }
    const step = plannedStep(e, i, doc, next);
    plan.steps.push(step);
    tally.add(step);
    plan.calls.push(own);
    doc = next;
  }
  if (pull.size === 0 && !plan.blocked && plan.locked === undefined)
    yield* laterDone(set, plan, doc, pull, upto);
  // oldest first, as the question names them
  if (pull.size) yield;
  plan.pull = [...pull].sort(byPos);
  return plan;
}

/**
 * The done entries written since `e` whose undo lets `e`'s own calls run on `doc`, where a later
 * change refuses them (re-review 2, I2: moving a clip back onto a clip added there since): the
 * fewest the page's tries find, the latest first; one alone when one does. Undefined when even
 * all of them don't (an undone change is in the way: a knot, `rewindOf`).
 */
function* makeRoom(
  e: Entry,
  doc: ProjectDoc,
  view: readonly Later[],
  inSet: ReadonlySet<Entry>,
  upto: Upto,
): Generator<void, Entry[] | undefined> {
  const done = view
    .flatMap((l) => (l.e && l.e.undoneSeq === undefined && !inSet.has(l.e) ? [l.e] : []))
    .sort((a, b) => comparePos(b.pos, a.pos));
  // each one's undo as it would run now: following what was written since it
  const undoOf = new Map<Entry, OperationCall[]>();
  const callsOf = (x: Entry): OperationCall[] => {
    let calls = undoOf.get(x);
    if (!calls) {
      calls = followCalls(x, laterOf(x, [], upto)) ?? x.inverse;
      undoOf.set(x, calls);
    }
    return calls;
  };
  /** Whether undoing `xs` (the latest first) on `doc` lets `e`'s calls run. */
  const fits = (xs: readonly Entry[]): boolean => {
    let d: ProjectDoc | undefined = doc;
    for (const x of xs) d = tryOn(d, callsOf(x)) ?? d;
    return tryOn(d, e.inverse) !== undefined;
  };
  for (const x of done) {
    yield;
    if (fits([x])) return [x];
  }
  // none alone: the latest ones until they make room, then each left out that isn't needed
  const some: Entry[] = [];
  let room = false;
  for (const x of done) {
    yield;
    some.push(x);
    room = fits(some);
    if (room) break;
  }
  if (!room) return undefined;
  for (const x of [...some].reverse()) {
    yield;
    const without = some.filter((y) => y !== x);
    if (fits(without)) some.splice(some.indexOf(x), 1);
  }
  return some;
}

/**
 * Each done entry these undos pass under (made while one of them was done): its own undo has to
 * stay possible and right, so when they change what it would set, or its calls could no longer
 * follow, it comes along now, asked about; left behind, its undo could never be done while they
 * stay undone (an outside save's undo would put them back, say).
 */
function* laterDone(
  set: readonly Entry[],
  plan: UndoPlan,
  doc: ProjectDoc | undefined,
  pull: Set<Entry>,
  upto: Upto,
): Generator<void, void> {
  // The fresh steps also identify the entries in the set. Build the index in chunks: even a
  // plan covering the entire history (no later entries to check) needs turns here.
  const fresh = new Map<number, Step>();
  let from: Pos | undefined;
  let scanned = 0;
  for (const [i, e] of plan.order.entries()) {
    if (++scanned % PLAN_SCAN_CHUNK === 0) yield;
    fresh.set(e.id, plan.steps[i] as Step);
    const first = stepsOf.get(e.id)?.[0]?.at;
    if (first && (!from || comparePos(first, from) < 0)) from = first;
  }
  if (!from) return;
  // As in planUndo, a save inserted before the current entry must not shift this traversal.
  for (const r of entries.slice()) {
    if (++scanned % PLAN_SCAN_CHUNK === 0) yield;
    if (r.undoneSeq !== undefined || fresh.has(r.id) || !isAfter(r.pos, from)) continue;
    // a code entry's undo changes a file, never the project's values
    if (isCode(r)) continue;
    // made after the plan started: `canChange` tells whether it matters
    const made = stepsOf.get(r.id)?.[0];
    if (made && !heardBefore(made, upto)) continue;
    yield;
    // what the fresh undos add to its view (an entry done when it was made: an even number of
    // writes since, with the undo odd) and take out of it (an odd number: the undo cancels it)
    const added: Later[] = [];
    const gone: Later[] = [];
    for (const f of set) {
      if (++scanned % PLAN_SCAN_CHUNK === 0) yield;
      const since = stepsAfter(f.id, r.pos);
      if (since.length % 2 === 0) added.push(laterFrom(f.id, [...since, fresh.get(f.id) as Step]));
      else gone.push(laterFrom(f.id, since));
    }
    if (added.length === 0) continue;
    const p = prep(r);
    if (added.some((l) => clashes(p, l))) {
      pull.add(r);
      continue;
    }
    // its calls follow nothing the fresh undos change: they stay as they were
    const unmoved = (ls: Later[]) =>
      ls.length === 0 || sameCalls(followCalls(r, ls) ?? [], r.inverse);
    if (unmoved(added) && unmoved(gone)) continue;
    const own = followCalls(r, laterOf(r, plan.steps, upto));
    const was = followCalls(r, laterOf(r, [], upto)) ?? [];
    if (own && !sameCalls(own, was) && !tryOn(doc, own)) pull.add(r);
  }
}

/**
 * Undoing `chosen` when following can't (`UndoPlan.blocked`, #282 fix round 2): every write since
 * the earliest of them is taken back, the latest first, each by the calls its entry held right
 * after it (`Step.state`), so every document on the way was the file once; every entry those
 * writes were made by goes back to how it was then. CLAUDE.md rule 3: every change stays
 * undoable, so where following would leave a knot (an undo that needs a redo that is refused),
 * this takes everything since back, asked first with its own question (re-review 2, I1): an undo
 * made since, of a change older or newer than `chosen`, is taken back too, so that change comes
 * back as done, and the question says so.
 */
interface Rewind {
  /** The writes to take back, the latest first. */
  steps: Step[];
  /** The done entries besides `chosen` it undoes, oldest first. */
  back: Entry[];
  /** The undone entries it makes done again (an undo of each was written since), oldest first. */
  returning: Entry[];
}

function rewindOf(chosen: readonly Entry[], upto: Upto): Rewind {
  let from = chosen[0]?.pos ?? ([Number.POSITIVE_INFINITY, 0] as Pos);
  for (const e of chosen) if (comparePos(e.pos, from) < 0) from = e.pos;
  // its own last write and every one after it
  const list = steps
    .slice(firstAfter(steps, [from[0], from[1] - 1]))
    .filter((s) => heardBefore(s, upto))
    .reverse();
  // each entry's first write taken back: it ends as it was before that one
  const firstBack = new Map<number, Step>();
  for (const s of list) firstBack.set(s.entry, s);
  const back: Entry[] = [];
  const returning: Entry[] = [];
  for (const [id, s] of firstBack) {
    const e = known.get(id);
    if (!e || chosen.includes(e)) continue;
    const done = listed.has(id) && e.undoneSeq === undefined;
    // before an undo it was done; before its change or a redo, undone (or not made yet)
    const endsDone = s.kind === "undo";
    if (done && !endsDone) back.push(e);
    else if (!done && endsDone) returning.push(e);
  }
  return { steps: list, back: back.sort(byPos), returning: returning.sort(byPos) };
}

type Closure = { chosenCount: number; set: Entry[]; plan: UndoPlan; rewind?: Rewind };

/** `chosen` and every done entry that has to be undone with it (`planUndo`), and the plan; when
    the plan is blocked, the rewind that takes its place. */
function* closureOf(chosen: Entry[]): Generator<void, Closure> {
  // the writes heard of before it starts: one told meanwhile is for `canChange`
  const upto = heard.length;
  // Only project entries reach the planner. A mixed preview also selects code entries,
  // so its full selection length cannot tell us where the pulled entries start.
  const chosenCount = chosen.length;
  let set = [...chosen];
  for (;;) {
    const plan = yield* planUndo(set, upto);
    // a lock refuses it: nothing more to plan, nothing to ask (`refuseForLock`, #55); `pull`
    // is empty then too, but this says why it ends
    if (plan.locked !== undefined) return { chosenCount, set, plan };
    if (plan.blocked) return { chosenCount, set, plan, rewind: rewindOf(chosen, upto) };
    // each round adds at least one entry, so this ends
    if (plan.pull.length === 0) return { chosenCount, set, plan };
    yield;
    set = [...set, ...plan.pull];
  }
}

/** `closureOf`, at once: the last try of a plan the writes kept changing (`pacedClosure`), and
    `undoToReach`. */
function closure(chosen: Entry[]): Closure {
  const g = closureOf(chosen);
  for (;;) {
    const r = g.next();
    if (r.done) return r.value;
  }
}

/** How long a plan runs before the history says it is busy (`historyBusy`): a quicker one never
    shows it, so it doesn't flash. */
const BUSY_AFTER_MS = 200;
/** Half a 60 Hz frame for planning, leaving room for the last step, input and drawing (#314). */
const SLICE_MS = 8;

/**
 * Runs `g` in `SLICE_MS` slices with a turn of the page between them (re-review 2, m2). `stop`,
 * read at each turn, ends it with undefined (the History's preview, no longer wanted); `slow`
 * is called once a slice ends `BUSY_AFTER_MS` or more after `start`.
 */
async function sliced<T>(
  g: Generator<void, T>,
  o: { start: number; stop?: () => boolean; slow?: () => void },
): Promise<T | undefined> {
  let slice = performance.now();
  let r = g.next();
  while (!r.done) {
    const now = performance.now();
    if (now - slice >= SLICE_MS) {
      if (now - o.start >= BUSY_AFTER_MS) o.slow?.();
      await nextTurn();
      if (o.stop?.()) return undefined;
      slice = performance.now();
    }
    r = g.next();
  }
  return r.value;
}

/** What a plan reads (`canChange`): the values its entries' undos reach and its writes change,
    and the clips among them. Made once per plan. */
const footprints = new WeakMap<Closure, { values: Touched[]; clips: Set<string>; all: boolean }>();
function footprintOf(c: Closure) {
  let f = footprints.get(c);
  if (!f) {
    const values = [...c.set.flatMap(reach), ...c.plan.steps.flatMap((s) => s.touched)];
    const clips = new Set<string>();
    let all = false;
    for (const v of values) {
      if ("file" in v) continue;
      if (v.clip === undefined) all ||= v.path.length === 0;
      else if (v.clip === "#any") all = true;
      else clips.add(v.clip);
    }
    f = { values, clips, all };
    footprints.set(c, f);
  }
  return f;
}

/**
 * Whether `s`, a write heard of after `c` was planned (an outside save told meanwhile), can make
 * the plan another one (re-review 3, N4): it is a write of an entry the plan undoes, or of
 * `track` (an undoTo of it would undo it too), or a rewind (it takes back every write since); or
 * it changed a value the plan's undos reach or write, or one its own entry's undo reaches
 * (`laterDone` would ask about it), or moved a clip they name (calls follow moves). Anything
 * else is a save of values and clips the plan doesn't reach, which can't change it.
 */
function canChange(c: Closure, s: Step, track?: Track): boolean {
  if (c.rewind || c.set.some((e) => e.id === s.entry)) return true;
  const x = known.get(s.entry);
  if (!x || (track !== undefined && x.track === track)) return true;
  const f = footprintOf(c);
  const moved = (ts: readonly Touched[]) =>
    [...shiftsOf(ts).keys()].some((clip) => f.all || f.clips.has(clip));
  return (
    touchesOverlap(s.touched, f.values) ||
    touchesOverlap(reach(x), f.values) ||
    moved(s.touched) ||
    moved(reach(x))
  );
}

/** Whether one of the writes heard of since `mark` (`heard`'s length then) can change `c`. */
const changedSince = (c: Closure, mark: number, track?: Track): boolean =>
  heard.slice(mark).some((s) => canChange(c, s, track));

/**
 * Whether `c` has to be planned again before it is written: a write heard of since `mark` can
 * change it (`changedSince`), or, when any was heard, its calls no longer run on the page's
 * document (re-review 4, m6). `canChange` reads what the plan reaches, so a save that moves
 * another clip into the spot an undo puts its clip back to passes it; main would refuse the
 * write for the overlap and the toast would blame saving, where the undo only needed asking. So
 * the calls are tried once more (one run, not a plan) right before the write. A rewind is never
 * tried: every write heard of changes it already, and neither is a plan a lock stopped (review
 * I1): its footprint and calls don't hold the lock, so a save that unlocks the track would pass
 * them, and a write of what the lock had stopped would go out unasked.
 */
const stale = (c: Closure, mark: number): boolean =>
  changedSince(c, mark) ||
  (heard.length > mark &&
    (c.plan.locked !== undefined ||
      (!c.rewind && tryOn(top(), c.plan.calls.flat()) === undefined)));

/** One pass of an undo's plan (`pacedClosure`): which plan (counted from the page's start),
    which pass of it, and whether it was made at once. What tests count (re-review 4, m7). */
export interface PlanPass {
  plan: number;
  pass: number;
  atOnce: boolean;
}
const planPassListeners = new Set<(p: PlanPass) => void>();
let plans = 0;
/** Calls `fn` at the start of each pass of an undo's plan. */
export function onPlanPass(fn: (p: PlanPass) => void): Unregister {
  planPassListeners.add(fn);
  return () => planPassListeners.delete(fn);
}

/**
 * `closureOf` in slices (`sliced`): after `BUSY_AFTER_MS` the history is busy until it ends. A
 * write heard of meanwhile makes it plan again only when it can change the plan (`canChange`;
 * re-review 3, N4: an agent saving other values every few hundred ms never restarts it) or its
 * calls no longer run on the page's document (`stale`, re-review 4, m6), and at most once: when the writes heard of during that second plan can change it too, the plan is made
 * a last time at once, on the history as it is then, so nothing is heard of between it and the
 * write that follows (the page's turns are what let a save be told). The plan is always of the
 * history as it is when it is written, and it always ends.
 */
async function pacedClosure(chosen: Entry[]): Promise<Closure> {
  const start = performance.now();
  const plan = ++plans;
  planning++;
  planningNamed = [...chosen].sort(byPos)[0];
  try {
    for (let pass = 0; ; pass++) {
      const mark = heard.length;
      notifyAll(planPassListeners, "plan pass", { plan, pass, atOnce: false });
      const c = (await sliced(closureOf(chosen), {
        start,
        slow: () => {
          if (busy) return;
          busy = true;
          changed();
        },
      })) as Closure;
      if (!stale(c, mark)) return c;
      if (pass === 1) {
        notifyAll(planPassListeners, "plan pass", { plan, pass: 2, atOnce: true });
        return closure(chosen);
      }
    }
  } finally {
    planning--;
    if (planning === 0) planningNamed = undefined;
    if (busy && planning === 0) {
      busy = false;
      saidBusy = false;
      changed();
    }
    // the History's preview waited for the plan
    if (planning === 0 && aimed !== null) aimUndoPreview(aimed);
  }
}

/**
 * A press of Undo, Redo or a History row while the history is busy (`historyBusy`) is dropped
 * (re-review 2, m2: pressed again because nothing showed yet). The first one in a busy time says
 * so with one toast naming the undo being planned (re-review 3, m3); later ones say nothing more.
 */
function dropWhileBusy(): Promise<void> {
  if (!saidBusy) {
    saidBusy = true;
    const name = planningNamed ? entryName(planningNamed, names()) : undefined;
    if (name !== undefined) useStore.getState().toast(t("history.busy.ignored", { name }));
  }
  return Promise.resolve();
}

/** The entries an undo of `chosen` would take back besides them, or bring back (a rewind's): the
    History's preview marks them. None when a lock refuses it (`UndoPlan.locked`): it takes
    nothing back, so it asks nothing. */
const othersOf = (c: Closure): Entry[] =>
  c.plan.locked !== undefined
    ? []
    : c.rewind
      ? [...c.rewind.back, ...c.rewind.returning]
      : // closureOf starts with chosen and only appends pulls. Skip the prefix in one pass.
        c.set.slice(c.chosenCount);

/** The question an undo of `chosen` asks, when it takes more than them back (or brings any back). */
function conflictOf(track: Track, chosen: readonly Entry[], c: Closure): Conflict | undefined {
  const oldest = [...chosen].sort(byPos);
  if (c.rewind) {
    const { back, returning } = c.rewind;
    if (back.length === 0 && returning.length === 0) return undefined;
    return { kind: "rewind", track, others: back, returning, chosen: oldest, values: [] };
  }
  const others = othersOf(c);
  if (others.length === 0) return undefined;
  const values = sharedValues(oldest.flatMap(reach), others);
  // undoing a later change that locked or unlocked a track flips the lock back: the question
  // says so, though the lock isn't one of the values they share (PR #309 review M1)
  for (const v of others.flatMap(lockFlips))
    if (!values.some((x) => sameTouched(x, v))) values.push(v);
  return { track, others, chosen: oldest, values };
}

/** The track locks `e` changed (`{ path: ["tracks", <id>, "locked"] }`). */
const lockFlips = (e: Entry): Touched[] =>
  e.touched.filter(
    (v) =>
      !("file" in v) && v.clip === undefined && v.path[0] === "tracks" && v.path[2] === "locked",
  );

const sameTouched = (a: Touched, b: Touched): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Whether two questions name the same entries (an outside save told while one was open). */
const sameQuestion = (a: Conflict | undefined, b: Conflict | undefined): boolean =>
  a?.kind === b?.kind &&
  sameIds(a?.others ?? [], b?.others ?? []) &&
  sameIds(a?.returning ?? [], b?.returning ?? []);
const sameIds = (a: readonly Entry[], b: readonly Entry[]): boolean =>
  a.length === b.length && a.every((e, i) => e.id === b[i]?.id);

/**
 * An undo a lock stopped (`UndoPlan.locked`), refused as main refuses a write the lock refuses:
 * the lock's toast, and its listeners cue the track's lock. It is never sent: its plan asked
 * nothing, and when another program unlocked the track meanwhile (main tells the save before
 * the reload that shows it, so the plan may still have run on the locked copy) main would write
 * it, taking back the other track's change unasked (review I1).
 */
function refuseForLock({ track, reason, relock }: NonNullable<UndoPlan["locked"]>): void {
  const tracks = top()?.tracks;
  const current = Array.isArray(tracks)
    ? tracks.find((x): x is ProjectDoc => isDoc(x) && x.id === track)
    : undefined;
  const name = typeof current?.name === "string" && current.name !== "" ? current.name : track;
  if (relock && current?.locked !== true) {
    logWriteProblem(`Undo would restore a lock. ${reason}`);
    sayWriteProblem({
      key: "project.write.relock",
      track: name,
      change: entryName(relock, names()),
    });
    return;
  }
  logWriteProblem(reason);
  notifyAll(lockListeners, "track lock refused", track);
  sayWriteProblem({ key: "project.write.trackLocked", track, name });
}

/**
 * What an undo or redo of one chosen entry did (`undoEntry`, `redoEntry`): "done"; "kept": nothing
 * changed and the entry is as it was (the question's Cancel or its X, a refused or failed write, a
 * project opened meanwhile: the history said why where it had something to say); "gone": the
 * history can't (the entry is no longer there, already undone, or no longer the next redo);
 * `{ laterOwn }`: undoing it would take back a later change of its own track too, and nothing
 * changed (`undoEntry`, I6, re-review I8): the newest such change, to name.
 */
export type EntryStep = "done" | "kept" | "gone" | { laterOwn: LaterOwn };

/** A later change of the same track in the way of an undo out of turn (`EntryStep`). */
export interface LaterOwn {
  /** Who made it: you, or an extension whose action you started. */
  by: ChangeBy;
  /** The window it was asked in (`Entry.window`). */
  window?: string;
  /** The values it changed. */
  touched: readonly Touched[];
}

/** The newest change of `track` itself the plan `c` also undoes (or brings back): a
    later one, as only an undo of an older entry out of turn has (`undoEntry`). */
function laterOwnOf(track: Track, c: Closure): LaterOwn | undefined {
  const own = othersOf(c).filter((e) => e.track === track);
  const e = own.sort((a, b) => a.seq - b.seq).at(-1);
  if (!e) return undefined;
  return { by: e.by, touched: e.touched, ...(e.window !== undefined ? { window: e.window } : {}) };
}

/**
 * Undoes `chosen` (entries of `track`), asking first when the other track has to come along; the
 * question is asked in the window the undo was (`askedIn`). `leaveOwnLater`: when the plan would
 * take back a later change of `track` itself as well, it does nothing (`{ laterOwn }`) instead of
 * asking: the conflict question is only ever about the other track (re-review I6).
 */
async function undoEntries(
  track: Track,
  chosen: Entry[],
  mine: number,
  o: { leaveOwnLater?: boolean } = {},
): Promise<EntryStep> {
  let c = await pacedClosure(chosen);
  for (;;) {
    if (mine !== era) return "kept";
    if (o.leaveOwnLater) {
      const later = laterOwnOf(track, c);
      if (later) return { laterOwn: later };
    }
    const q = conflictOf(track, chosen, c);
    if (!q) break;
    const mark = heard.length;
    // Cancel, or closed: nothing changes (the answer is the user's)
    if ((await askedIn(() => chooser(q))) !== true) return "kept";
    // a project opened or closed while the question was open: this history is gone
    if (mine !== era) return "kept";
    if (!stale(c, mark)) break;
    // a change recorded while the question was open (an outside save) would be taken back
    // unasked, changes the plan, or makes its calls refused: ask again when it changes the
    // question
    const now = await pacedClosure(chosen);
    const same = sameQuestion(q, conflictOf(track, chosen, now));
    c = now;
    if (same) break;
  }
  // a lock stopped the plan (#55): refused here, never sent (review I1)
  if (c.plan.locked !== undefined) {
    refuseForLock(c.plan.locked);
    return "kept";
  }
  if (c.rewind) return (await rewind(c.rewind, chosen, mine)) ? "done" : "kept";
  const { plan } = c;
  const { order } = plan;
  // byte for byte only for one entry as it left the file: main checks the bytes are still its
  // own; calls moved to follow a later change are not the ones main issued them with
  const single = order.length === 1 && !plan.followed ? order[0]?.exact : undefined;
  const authors = [...new Set(order.map((e) => e.by))];
  const w = await write(
    plan.calls.flat(),
    {
      by: order[0]?.by ?? "you",
      step: "undo",
      ...(single ? { exact: single } : {}),
      // an undo of both tracks: both authors in the crash record
      ...(authors.length > 1 ? { authors } : {}),
    },
    mine,
  );
  if (!w || "kept" in w || mine !== era) return "kept";
  // the answer's undo calls are in reverse: the first entry's redo calls come last
  let at = w.inverse.length;
  const now = clock;
  const first = nextPlace();
  order.forEach((e, i) => {
    const n = plan.calls[i]?.length ?? 0;
    e.inverse = w.inverse.slice(at - n, at);
    at -= n;
    e.undoneSeq = now;
    e.pos = [now, first + i];
    if (order.length === 1 && w.exact) e.exact = w.exact;
    else delete e.exact;
    // as planned (and as the question was asked): what the page's run of it changed
    addStep({ ...(plan.steps[i] as Step), at: e.pos, state: stateOf(e) });
  });
  changed();
  return "done";
}

/**
 * Takes back the writes of `rw` as one write (`rewindOf`), each by its entry's calls right after
 * it; each entry ends as it was before its first write taken back, or, when that write made it,
 * undone with the calls that put it back (main's answer).
 */
async function rewind(rw: Rewind, chosen: readonly Entry[], mine: number): Promise<boolean> {
  // the page's run of each, for the writes' values and moves
  const runs: { touched: Touched[]; starts?: ReadonlyMap<string, number> }[] = [];
  let doc = top();
  for (const s of rw.steps) {
    const next = tryOn(doc, s.state.inverse);
    runs.push(
      doc && next
        ? { touched: touchedValues(doc, next), starts: startShifts(doc, next) }
        : { touched: s.touched.filter((t) => !isShiftMarker(t)) },
    );
    doc = next;
  }
  const authors = [
    ...new Set([...chosen, ...rw.steps.flatMap((s) => known.get(s.entry) ?? [])].map((e) => e.by)),
  ];
  const w = await write(
    rw.steps.flatMap((s) => s.state.inverse),
    {
      by: chosen[0]?.by ?? "you",
      step: "undo",
      ...(authors.length > 1 ? { authors } : {}),
    },
    mine,
  );
  if (!w || "kept" in w || mine !== era) return false;
  let at = w.inverse.length;
  const now = clock;
  const first = nextPlace();
  rw.steps.forEach((s, j) => {
    const k = first + j;
    const n = s.state.inverse.length;
    // the calls that make this write again, on the document taking it back left
    const again = w.inverse.slice(at - n, at);
    at -= n;
    const e = known.get(s.entry);
    if (!e) return;
    const own = stepsOf.get(s.entry) ?? [];
    const prev = own[own.indexOf(s) - 1];
    // as it was before this write; a write that made it leaves it undone, `again` its redo
    const state: EntryState = prev
      ? prev.state
      : { inverse: again, touched: e.touched, seq: e.seq, undoneSeq: now, pos: [now, k] };
    const run = runs[j] as (typeof runs)[number];
    addStep({
      entry: s.entry,
      at: [now, k],
      kind: s.kind === "undo" ? "redo" : "undo",
      touched: run.touched,
      ...(run.starts ? { starts: run.starts } : {}),
      named: s.named,
      state,
    });
    setState(e, state);
    if (prev && !listed.has(e.id)) listEntry(e);
  });
  changed();
  return true;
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
  // a press dropped while busy changes nothing, so the gesture goes on
  if (busy) return dropWhileBusy();
  endGestureFirst();
  const mine = era;
  // Each press claims one unanswered edit, newest first.
  const target = [...landing[track]].at(-1);
  if (target) landing[track].delete(target);
  return enqueueFlip(async () => {
    if (mine !== era) return;
    const k = undoableKept(track);
    if (k) {
      if (target && target.kept !== k.shown) return;
      unsaved.pop();
      settle(k.shown, false);
      undoneKept.push({ ...k, undoneAt: clock });
      forgetCodeWhenSaved();
      changed();
      return;
    }
    // the unsaved changes first: an undo comes after them on disk too
    if (target && target.entry === undefined && !target.kept) return;
    if (!(await saveUnsaved(mine, { say: true, ask: true })) || mine !== era) return;
    const chosen = undoTop(track);
    const top = chosen.at(-1);
    if (top && (!target || top.id === target.entry)) await undoChosen(track, chosen, mine);
  });
}

/** What Undo of `track` takes back: its newest done entry; Undo Agent Change, the newest
    request's done steps on the top of the stack, as `undoTo` its first step would (#289). */
function undoTop(track: Track): Entry[] {
  const stack = undoStack(track);
  const top = stack.at(-1);
  if (track !== "others" || !top) return stack.slice(-1);
  const steps = requestGroups(entries).find((g) => g.steps.includes(top))?.steps ?? [top];
  let from = stack.length - 1;
  while (from > 0 && steps.includes(stack[from - 1] as Entry)) from--;
  return stack.slice(from);
}

/** One agent request's entries on the History (#289): `steps` in write order. */
export interface RequestGroup {
  by: ChangeBy;
  /** Absent: an entry without a request, a group of one. */
  request?: string;
  steps: Entry[];
}

/**
 * The others track's entries of `entries` (in write order) as request groups: a maximal run of
 * one agent's entries with the same request. Your own entries may sit between its steps; another
 * agent's or another program's entry ends the run, done, undone or stale. The one rule the
 * History, Undo and Redo read, each over the whole History list (`historyEntries()`), so they
 * group alike.
 */
export function requestGroups(entries: readonly Entry[]): RequestGroup[] {
  const groups: RequestGroup[] = [];
  for (const e of entries) {
    if (e.track !== "others") continue;
    const last = groups.at(-1);
    if (e.request !== undefined && last?.request === e.request && last.by === e.by)
      last.steps.push(e);
    else
      groups.push({
        by: e.by,
        ...(e.request !== undefined ? { request: e.request } : {}),
        steps: [e],
      });
  }
  return groups;
}

/** The entries `undoTo(entryId)` would take back of its own track (it and the track's later done
    ones), and none when it is undone or unknown. */
function undoToChosen(entryId: number): { track: Track; chosen: Entry[] } | undefined {
  const found = listedEntry(entryId);
  const target = found?.undoneSeq === undefined ? found : undefined;
  if (!target) return undefined;
  return {
    track: target.track,
    chosen: undoStack(target.track).filter((e) => comparePos(e.pos, target.pos) >= 0),
  };
}

/** The project's entries of `chosen`: a code entry is undone on its own (`flipCode`), so no
    project undo plan reads it. */
const projectOnly = (chosen: readonly Entry[]): Entry[] =>
  chosen.filter((e) => !isCode(e) && !snapshots.has(e));

/** Both previews show the same dependencies across the project and its source files. */
function previewOthers(plan: Closure, chosen: readonly Entry[]): Set<number> {
  const crossed = snapshotSpan(chosen).filter((e) => e.track !== chosen[0]?.track);
  return new Set([...othersOf(plan), ...codeOthers(chosen), ...crossed].map((e) => e.id));
}

/** Which rows an undoTo would undo, by entry id (`undoToReach`, `undoToPreview`). */
export interface UndoReach {
  chosen: Set<number>;
  others: Set<number>;
}

/**
 * What `undoTo(entryId)` would undo now, by entry id: `chosen`, its track back to it, and
 * `others`, the other track's later changes to the same values, which it asks about first ("Undo
 * both changes?"). The one rule the History's preview and the undo share. Planned at once:
 * the page uses `undoToPreview`, which plans in slices.
 */
export function undoToReach(entryId: number): UndoReach {
  const at = undoToChosen(entryId);
  if (!at) return { chosen: new Set(), others: new Set() };
  return {
    chosen: new Set(at.chosen.map((e) => e.id)),
    others: previewOthers(closure(projectOnly(at.chosen)), at.chosen),
  };
}

/** Direct Undo, Redo and Undo To must skip the same expired rows as the stacks. */
function listedEntry(entryId: number): Entry | undefined {
  const e = listed.has(entryId) ? known.get(entryId) : undefined;
  return e?.stale ? undefined : e;
}

/**
 * Undoes the one entry `entryId` out of turn (Settings' undo of an edit made there: its Video
 * edits), asking first as any undo does when a later change of the other track has to come along,
 * in the window it was asked in. When the undo would take back a later change of its own track
 * too (your own edit in the main window since: an fps change's undo reaches every later timing
 * change), it changes nothing and says so by its answer, never with the agents' question
 * (re-review I6). Resolves with what it did (`EntryStep`).
 */
export function undoEntry(entryId: number): Promise<EntryStep> {
  // a press dropped while busy changes nothing, so the gesture goes on
  if (busy) return dropWhileBusy().then(() => "kept");
  endGestureFirst();
  let did: EntryStep = "kept";
  return enqueueFlip(async () => {
    if (!(await saveUnsaved(era, { say: true, ask: true }))) return;
    const e = listedEntry(entryId);
    if (!e || e.undoneSeq !== undefined) {
      did = "gone";
      return;
    }
    const span = snapshotSpan([e]);
    if (span.length) {
      const later = span.filter((other) => other !== e && other.track === e.track).at(-1);
      if (later) did = { laterOwn: later };
      else {
        await undoChosen(e.track, [e], era);
        did = e.undoneSeq === undefined ? "kept" : "done";
      }
    } else did = await undoEntries(e.track, [e], era, { leaveOwnLater: true });
  }).then(() => did);
}

/** Whether `redoEntry(entryId)` can redo it now: it is undone and its track's next Redo. */
export function canRedoEntry(entryId: number): boolean {
  const e = listedEntry(entryId);
  return (
    e !== undefined &&
    e.undoneSeq !== undefined &&
    redoStack(e.track).at(-1) === e &&
    !redoableKept(e.track)
  );
}

/**
 * Redoes the one entry `entryId` (Settings' redo of a Video edit it undid), only while it is its
 * track's next Redo (`canRedoEntry`): "gone" otherwise. A redo refused for a later change says
 * why, as Redo does, and answers "kept".
 */
export function redoEntry(entryId: number): Promise<EntryStep> {
  if (busy) return dropWhileBusy().then(() => "kept");
  endGestureFirst();
  let did: EntryStep = "kept";
  return enqueueFlip(async () => {
    const mine = era;
    if (!canRedoEntry(entryId)) {
      did = "gone";
      return;
    }
    if (!(await saveUnsaved(mine, { say: true, ask: true }))) return;
    // a kept change saved meanwhile is a new change of its track: it ends the redo
    const e = listedEntry(entryId);
    if (!e || mine !== era || !canRedoEntry(entryId)) {
      did = "gone";
      return;
    }
    did = (await redoOne(e, mine)) ? "done" : "kept";
  }).then(() => did);
}

/** The history's clock: the newest write it has recorded. Settings' undo notes it when its own
    change lands, so `lastChangeTo` names only what came after. */
export const historyClock = (): number => clock;

/**
 * Who changed the value at `path` (`["prefs", id]`, `["settings", "fps"]`) last after `since` (the
 * history's clock when Settings' change landed): the newest entry whose change or undo was written
 * after it, with `undone` when its undo was the last change. Entries no longer on the History (a
 * new change ended their redo) still count: their undo was written. Undefined when none did, so
 * the caller never names someone whose change came before (re-review I7).
 */
export function lastChangeTo(
  path: readonly string[],
  since: number,
): { by: ChangeBy; undone: boolean } | undefined {
  return lastChangeAt([{ path: [...path] }], since);
}

/** `lastChangeTo` for any values (a clip's: `{ clip, path }`); the Inspector names who wrote a
    value while it was typed by it (#663). `ownBefore` (ms): a change of yours asked by then and
    not undone isn't counted, though main answered after `since` (your Enter, then a keystroke). */
export function lastChangeAt(
  at: readonly Touched[],
  since: number,
  ownBefore?: number,
): { by: ChangeBy; undone: boolean } | undefined {
  let best: { by: ChangeBy; undone: boolean; at: number } | undefined;
  for (const e of known.values()) {
    const when = Math.max(e.seq, e.undoneSeq ?? 0);
    if (when <= since || !touchesOverlap(e.touched, at)) continue;
    // shortcut: a redo of yours asked before `ownBefore` is skipped too (it keeps its ask time)
    if (ownBefore !== undefined && e.by === "you" && e.undoneSeq === undefined && e.at <= ownBefore)
      continue;
    if (!best || when >= best.at) best = { by: e.by, undone: e.undoneSeq !== undefined, at: when };
  }
  return best && { by: best.by, undone: best.undone };
}

// ---- the History's preview (re-review 3, N3) ----

/** The preview made last: the plan, the row's `others`, and how much of `heard` it has seen. */
let preview:
  | { id: number; era: number; track: Track; plan: Closure; others: Set<number>; seen: number }
  | undefined;
/** The preview being made, in slices; `stop` ends it at its next turn. */
let previewJob: { id: number; stop: boolean } | undefined;
/** The row the History points at (`aimUndoPreview`), null for none. */
let aimed: number | null = null;
const previewListeners = new Set<() => void>();
let previewVersion = 0;

/** Whether the preview made last still holds for row `entryId`: nothing heard of since can
    change its plan (`canChange`, the row's track included: a later change of it is undone too). */
function previewHolds(entryId: number): boolean {
  const p = preview;
  if (!p || p.id !== entryId || p.era !== era) return false;
  if (changedSince(p.plan, p.seen, p.track)) return false;
  p.seen = heard.length;
  return true;
}

/**
 * The History's preview of row `entryId` (`undoToReach`'s answer), as far as it is known: never
 * planned here, so it is cheap to read while drawing. `chosen` is read now; `others` is the
 * preview made in slices after `aimUndoPreview`, or undefined until it is ready.
 */
export function undoToPreview(entryId: number): { chosen: Set<number>; others?: Set<number> } {
  const at = undoToChosen(entryId);
  if (!at) return { chosen: new Set() };
  const chosen = new Set(at.chosen.map((e) => e.id));
  return previewHolds(entryId) && preview ? { chosen, others: preview.others } : { chosen };
}

/**
 * Points the History's preview at row `entryId` (null: at none). Its plan is made in the same
 * slices as an undo's (`sliced`), never while the page draws, never while an undo is planned
 * (it starts when that ends), and once per row while nothing heard of since can change it
 * (`previewHolds`: an agent saving other values keeps it). Subscribers
 * (`subscribeUndoPreview`) hear when one is ready.
 */
export function aimUndoPreview(entryId: number | null): void {
  aimed = entryId;
  if (previewJob && previewJob.id !== entryId) {
    previewJob.stop = true;
    previewJob = undefined;
  }
  if (entryId === null || previewJob || planning > 0 || previewHolds(entryId)) return;
  const job = { id: entryId, stop: false };
  previewJob = job;
  void makePreview(job);
}

async function makePreview(job: { id: number; stop: boolean }): Promise<void> {
  const mine = era;
  const stop = () => job.stop || mine !== era || planning > 0;
  // a turn first: never in the step that drew the row
  await nextTurn();
  try {
    for (;;) {
      if (stop()) return;
      const at = undoToChosen(job.id);
      if (!at) return;
      const mark = heard.length;
      const lastCodeAt = codeAt;
      const plan = await sliced(closureOf(projectOnly(at.chosen)), {
        start: performance.now(),
        stop,
      });
      if (plan === undefined || stop()) return;
      // a write heard of meanwhile that can change it: made again (in slices: nothing freezes)
      if (lastCodeAt !== codeAt || changedSince(plan, mark, at.track)) continue;
      const others = previewOthers(plan, at.chosen);
      preview = { id: job.id, era, track: at.track, plan, others, seen: heard.length };
      previewVersion++;
      notifyAll(previewListeners, "history preview");
      return;
    }
  } finally {
    if (previewJob === job) previewJob = undefined;
  }
}

/** Calls `fn` when the History's preview of the row aimed at is ready (`undoToPreview`). */
export function subscribeUndoPreview(fn: () => void): Unregister {
  previewListeners.add(fn);
  return () => previewListeners.delete(fn);
}

/** Changes whenever a preview is ready (for `useSyncExternalStore`). */
export const undoPreviewVersion = (): number => previewVersion;

/** Undoes the entry's track back to it, that entry included, as one write. */
export function undoTo(entryId: number): Promise<void> {
  // a press dropped while busy changes nothing, so the gesture goes on
  if (busy) return dropWhileBusy();
  endGestureFirst();
  return enqueueFlip(async () => {
    if (!(await saveUnsaved(era, { say: true, ask: true }))) return;
    const at = undoToChosen(entryId);
    if (!at) return;
    await undoChosen(at.track, at.chosen, era);
  });
}

/** Makes the last undone change on `track` again. A refused redo stays, so it can be tried again;
    one whose values the other track changed since it was undone is refused with a toast. */
export function redo(track: Track = "you"): Promise<void> {
  // a press dropped while busy changes nothing, so the gesture goes on
  if (busy) return dropWhileBusy();
  endGestureFirst();
  return enqueueFlip(async () => {
    const mine = era;
    const k = redoableKept(track);
    if (k) {
      // as any Redo: refused when the other track changed its values since it was undone
      const mineTouched = undoFootprint(keptTouched(k), k.calls);
      if (!rateMatches(k, top(), true)) return;
      const since = entries.find(
        (o) =>
          o.track !== track &&
          o.undoneSeq === undefined &&
          o.seq > k.undoneAt &&
          touchesOverlap(mineTouched, o.touched),
      );
      if (since) {
        askedIn(() =>
          useStore.getState().toast(redoRefusedText(keptName(k), since, names()), "bad"),
        );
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
    // Redo Agent Change puts the request Undo Agent Change took back again whole
    const group =
      track === "others" ? requestGroups(entries).find((g) => g.steps.includes(e)) : undefined;
    if (group && group.steps.length > 1) await redoGroup(group, mine);
    else await redoOne(e, mine);
  });
}

/**
 * Redoes the undone steps of `group` (its track's next Redo and the ones undone with it), oldest
 * first, as one write: each on `redoOne`'s checks, meeting the steps redone before it in this
 * write (`laterOf`'s extra). One step refused refuses the whole redo, with Redo's toast; nothing
 * is written. Resolves whether it was written.
 */
async function redoGroup(group: RequestGroup, mine: number): Promise<boolean> {
  // the group's steps on the top of the redo stack, the next Redo (its oldest undone) first
  const stack = redoStack("others");
  const order: Entry[] = [];
  for (let i = stack.length - 1; i >= 0 && group.steps.includes(stack[i] as Entry); i--)
    order.push(stack[i] as Entry);
  if (order.length < 2) return order[0] ? redoOne(order[0], mine) : false;
  if (order.some((e) => documentOf.get(e) !== activeDocument)) {
    askedIn(() => useStore.getState().toast(t("history.snapshot.different"), "bad"));
    return false;
  }
  const calls: OperationCall[][] = [];
  const planned: Step[] = [];
  let doc = top();
  for (const [i, e] of order.entries()) {
    const view = laterOf(e, planned);
    const since = view.find((l) => clashes(prep(e), l));
    if (since) {
      redoRefused(e, since);
      return false;
    }
    const own = followCalls(e, view) ?? e.inverse;
    const after = tryOn(doc, own);
    if (!after && !sameCalls(own, e.inverse)) {
      const by = followed(e, view)[0];
      if (by) {
        redoRefused(e, by);
        return false;
      }
    }
    planned.push({ ...plannedStep(e, i, doc, after), kind: "redo" });
    calls.push(own);
    doc = after;
  }
  const w = await write(calls.flat(), { by: group.by, step: "redo" }, mine);
  if (!w || "kept" in w || mine !== era) return false;
  // the answer's undo calls are in reverse: the first step's come last
  let at = w.inverse.length;
  const first = nextPlace();
  order.forEach((e, i) => {
    const n = calls[i]?.length ?? 0;
    e.inverse = w.inverse.slice(at - n, at);
    at -= n;
    delete e.exact;
    delete e.undoneSeq;
    e.seq = clock;
    e.pos = [clock, first + i];
    addStep({ ...(planned[i] as Step), at: e.pos, state: stateOf(e) });
  });
  changed();
  return true;
}

/** Makes `e` (its track's newest undone entry) again; resolves whether it was written. */
async function redoOne(e: Entry, mine: number): Promise<boolean> {
  if (documentOf.get(e) !== activeDocument) {
    askedIn(() => useStore.getState().toast(t("history.snapshot.different"), "bad"));
    return false;
  }
  if (snapshots.has(e)) return flipSnapshot(e, "redo", mine);
  if (e.code) return flipCode(e, "redo", mine);
  // every write since its undo, flips included (`laterOf`): one that changed its values, or a
  // move it can't follow, refuses it; whole-clip moves (and its clip's start changed under it,
  // when it only moves the clip) it follows
  const view = laterOf(e);
  const p = prep(e);
  const since = view.find((l) => clashes(p, l));
  if (since) {
    redoRefused(e, since);
    return false;
  }
  const own = followCalls(e, view) ?? e.inverse;
  const moved = !sameCalls(own, e.inverse);
  const before = top();
  const after = tryOn(before, own);
  // calls made to follow a change that the operations refuse (before frame 0, onto another
  // clip): refused like a clash, naming that change
  if (!after && moved) {
    const by = followed(e, view)[0];
    if (by) {
      redoRefused(e, by);
      return false;
    }
  }
  const exact = moved ? undefined : e.exact;
  const w = await write(own, { by: e.by, step: "redo", ...(exact ? { exact } : {}) }, mine);
  if (!w || "kept" in w || mine !== era) return false;
  e.inverse = w.inverse;
  if (w.touched.length > 0) e.touched = w.touched;
  if (w.exact) e.exact = w.exact;
  else delete e.exact;
  delete e.undoneSeq;
  e.seq = clock;
  e.pos = [clock, nextPlace()];
  addStep({
    entry: e.id,
    at: e.pos,
    kind: "redo",
    touched: before && after ? touchedValues(before, after) : reachNoMove(e),
    ...(before && after ? { starts: startShifts(before, after) } : {}),
    named: namedOf(e),
    state: stateOf(e),
  });
  changed();
  return true;
}

/** Redo of `e` refused, `l` (written since its undo) in the way: a toast naming it. */
function redoRefused(e: Entry, l: Later): void {
  const text =
    l.e && l.e.undoneSeq === undefined
      ? redoRefusedText(namedOf(e), l.e, names())
      : redoAfterUndoneText(namedOf(e), l.named, names());
  askedIn(() => useStore.getState().toast(text, "bad"));
}

/** Where the Redo refusal reads names from: the document shown and the project's components,
    until the app adds setting titles (`setNameSource`, from `commands/defaults.ts`). */
const pageDocNames = (): NameSource => ({
  doc: useStore.getState().project?.load.project,
  components: pageComponents(),
});
let names: () => NameSource = pageDocNames;

/** Where the history's messages read names from now: Settings' undo names a change with it. */
export const historyNames = (): NameSource => names();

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
  if (landing[track].size) return true;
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

/**
 * Whether an undo is still working out what to take back after `BUSY_AFTER_MS` (a plan over
 * thousands of writes, re-review 2 m2): the app shows the progress cursor, and an Undo, Redo or
 * History click made meanwhile is dropped (pressed again because nothing showed yet), never run
 * after it. Subscribers (`subscribeHistory`) hear it start and end.
 */
export function historyBusy(): boolean {
  return busy;
}

/** Which history this is: it changes when `clearHistory` forgets every change, so a view holding
    rows from before (the History's held rows) knows they are gone. */
export function historyEra(): number {
  return era;
}

/** Forgets every change (a project opened or closed). */
export function clearHistory(): void {
  era++;
  activeDocument = 0;
  heard = [];
  preview = undefined;
  if (previewJob) previewJob.stop = true;
  previewJob = undefined;
  latestWrite = 0;
  // main numbers each open project's writes from 0 again
  clock = 0;
  entries = [];
  known = new Map();
  codeAt = undefined;
  listed = new Set();
  steps = [];
  stepsOf = new Map();
  pending = [];
  landing.you.clear();
  landing.others.clear();
  unsaved = [];
  undoneKept = [];
  unsavedCode = "";
  base = undefined;
  lookedAt = new Map();
  awaited = undefined;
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
 * Calls `fn` with a track's id each time main refuses a change because that track is locked (a
 * Timeline drag, a key, an Inspector field, an extension: every page change goes through here),
 * so the track's lock toggle can be shown as the cause. Returns the stop.
 */
export function onTrackLockRefused(fn: (track: string) => void): Unregister {
  lockListeners.add(fn);
  return () => lockListeners.delete(fn);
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
  if (h.failure) gatePayload(h.failure.p, h.failure.deliver);
}

/** Main can report a crash for the next preview before we can start its worker. */
export function gateRenderState(id: number, recovery: RenderState | undefined): void {
  if (held && held.p.load?.previewId === id) {
    held.p = { ...held.p, load: { ...held.p.load, recovery } };
    return;
  }
  useStore.getState().setRenderState(id, recovery);
}

/**
 * The payload filter (spec §4.3) for every project datum: a payload read before the newest
 * answered write is dropped (main sends a reload after each write); one read after a write whose
 * answer hasn't come is held until it has; the rest are delivered with every unanswered change
 * and the gesture's preview on top, so a reload never takes back what the page shows.
 */
export function gatePayload(p: ProjectPayload, deliver: (p: ProjectPayload) => void): void {
  // Main can already have numbered a newer write whose answer the page is still waiting for.
  if (p.superseded) return;
  if (p.reason === "open" || p.writes === undefined) {
    // main's count of its writes as this open read the project
    if (p.reason === "open") {
      base = undefined;
      latestWrite = p.writes ?? 0;
      // the writes are numbered per open project: entries are ordered by this project's numbers
      clock = latestWrite;
    }
    if (p.load && isDoc(p.load.project)) base = p.load.project;
    lookedAt = assetFiles(base);
    deliver(overlay(p));
    return;
  }
  if (readBeforeLatestWrite(p.writes)) return;
  if (p.previousPageWrite) {
    // The old page owned the reply. Replay only this page's edits on the new base.
    latestWrite = p.writes;
    clock = Math.max(clock, p.writes);
  }
  if (p.writes > latestWrite) {
    if (!p.load && held?.p.load) held.failure = { p, deliver };
    else held = { p, deliver };
    return;
  }
  if (p.load && isDoc(p.load.project)) {
    base = p.load.project;
    replay();
  }
  // a read that failed is over too: nothing in what main has is still on its way
  lookedAt = assetFiles(base);
  deliver(overlay(p));
}

/**
 * The assets whose files an edit just added or changed. Until main reads them, a clip lacking
 * one isn't an error and a finding about the old file can't say whether to Find or Replace.
 * A failed read ends the wait too, as does a change the disk refused, which no read follows.
 */
export function awaitedAssets(): readonly string[] {
  if (unsaved.length > 0) return NO_FILES;
  const shown = useStore.getState().project?.load.project;
  if (!isDoc(shown)) return NO_FILES;
  if (awaited?.read === lookedAt && awaited.assets === shown.assets) return awaited.ids;
  const ids: string[] = [];
  for (const [id, file] of assetFiles(shown)) {
    const read = lookedAt.get(id);
    if (!lookedAt.has(id) || file?.path !== read?.path || file?.type !== read?.type) ids.push(id);
  }
  awaited = { assets: shown.assets, read: lookedAt, ids: ids.length ? ids : NO_FILES };
  return awaited.ids;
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
