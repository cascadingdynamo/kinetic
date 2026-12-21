/**
 * Settings' own undo (plan Task 6, #120; review I3): one list of what was changed in the Settings
 * window, each entry one action: a control's change, a row's reset, Reset {section}, Reset All, an
 * import run there. Ctrl+Z and Ctrl+Shift+Z in the window undo and redo the newest, and the
 * footer's Undo is the same undo (`undoSettingEntry`): never a second list over the same values.
 *
 * - An entry is undone only for the settings that still hold its `after` value (redone: its
 *   `before`). A setting changed since (from main, by an agent, by main's Ctrl+Z on a project
 *   setting) keeps its newer value; an entry left with none is dropped and the undo goes on to the
 *   next one. What was skipped is answered (`skipped`), for the caller to say.
 * - A Video edit whose undo would take back a later change of yours too (an edit since, in main or
 *   here, or an extension action you started; a frame rate's undo reaches every timing value)
 *   still holds its value: that undo stops there, undoes nothing else, and keeps the entry, which
 *   works again once that change is undone (re-review I8). A redo stops at an entry it can't redo, never going on past it.
 * - An undo writes `before` back, a value or nothing stored (a reset): a project setting's undo is
 *   one more project edit, so main's Ctrl+Z keeps working on the one history. An entry with its
 *   own way back (an import: main's restore) uses that instead and can't be redone.
 * - An undo or redo waits for the actions still writing: their entries come first. Undos and redos
 *   run one at a time. While anything still lands, Ctrl+Z and Ctrl+Shift+Z stay available: the
 *   value shows before main has it, and a key pressed then must not be dropped.
 * - The list lives as long as the window (`clearSettingsUndo` when it opens and closes): a write
 *   still in flight then is not recorded. A project closing or another one opening drops the
 *   entries that changed a project setting: undoing one would change another project.
 *
 * A text field keeps its own Ctrl+Z (the key handler leaves text entry alone).
 */
import { type EntryStep, historyClock, type LaterOwn } from "../history.js";
import { useStore } from "../store.js";
import { carryWindow } from "../window-scope.js";
import {
  getValue,
  isBad,
  isProjectSetting,
  putAsideDrafts,
  resetValue,
  setValue,
  storedValue,
} from "./registry.js";

/** The name of the value Settings' undo reads at `path` (a Video value's row name), if any. */
export function undoFactNameAt(path: readonly string[]): string | undefined {
  for (const f of facts.values())
    if (f.path.length === path.length && f.path.every((p, i) => p === path[i])) return f.name();
  return undefined;
}

/** Values Settings changes that are not registry settings (the project's Video settings): how
    each is read, by its id here. All are the open project's. */
export interface UndoFact {
  /** Its value now. */
  read: () => SettingSnap;
  /** Its name, as its row shows it (the footer lists it). */
  name: () => string;
  /** Where the history records its changes (`["settings", "fps"]`): who changed it last. */
  path: readonly string[];
}
const facts = new Map<string, UndoFact>();

/** Lets Settings' undo read value `id` (not a registry setting); returns the stop. */
export function registerUndoFact(id: string, fact: UndoFact): () => void {
  facts.set(id, fact);
  return () => {
    if (facts.get(id) === fact) facts.delete(id);
  };
}

/** Value `id`'s fact, when it is one (not a registry setting). */
export const undoFactOf = (id: string): UndoFact | undefined => facts.get(id);

/** What a setting held: its stored value, or undefined for nothing stored (the default). `bad`: it
    couldn't use what was stored, and `value` is the default in use. */
export type SettingSnap = { value: unknown; bad?: true } | undefined;

export interface SettingChange {
  id: string;
  before: SettingSnap;
  after: SettingSnap;
}

/** One action's changes, undone (and redone) together. */
export interface SettingsUndoEntry {
  changes: readonly SettingChange[];
  /** An undo or redo that failed partway: the changes it had already written back. The entry
      stays where it was with the rest (review m1), and the next step finishes it. */
  moved?: readonly SettingChange[];
  /** Its own way back (an import: main's restore of what it changed, where that still holds; a
      Video edit: the history's undo of its entry), answering what it did (`OwnWay`; nothing:
      done). Default: each setting's `before` written back. */
  undo?: () => Promise<OwnWay | undefined | void>;
  /** Its own way forward again, beside `undo` (a Video edit: the history's redo of its entry).
      An entry with `undo` and no `redo` (an import) can't be redone: Ctrl+Shift+Z is off at it. */
  redo?: () => Promise<OwnWay>;
  /** Whether `redo` can run now (a Video edit: while its entry is the history's next Redo);
      Ctrl+Shift+Z is off at it otherwise (re-review minor 1: never a silent skip). */
  canRedo?: () => boolean;
  /** The history's clock when its change (or its last undo or redo here) landed: who changed a
      project value after it is read from the history after this (`lastChangeTo`, I7). */
  since?: number;
  /** What it is one of (a Video edit: its history entry): an action recorded with the same link
      right after it joins it, as the history merged them (a quick run of arrow steps). */
  link?: unknown;
}

/**
 * What an entry's own way back or forward did (the history's `EntryStep`): "done"; "kept": nothing
 * changed and the entry stays where it is, to be tried again (a question's Cancel, a refused
 * write: whoever refused said why; re-review I5); "gone": it can't any more, so the entry is left
 * as a setting changed elsewhere is (a redo: it stays, and the redo stops there); `{ laterOwn }`:
 * a later change of yours is in the way, so the value and the entry stay and that change is named
 * (I6, re-review I8).
 */
export type OwnWay = EntryStep;

/** How settings are read and written here (the settings registry; tests use a fake). */
export interface SettingStore {
  snap(id: string): SettingSnap;
  set(id: string, value: unknown): Promise<void>;
  reset(id: string): Promise<void>;
}

const REGISTRY: SettingStore = {
  snap: (id) =>
    storedValue(id) === undefined
      ? undefined
      : { value: getValue(id), ...(isBad(id) ? { bad: true } : {}) },
  set: (id, v) => setValue(id, v),
  reset: (id) => resetValue(id),
};
let store: SettingStore = REGISTRY;
let done: SettingsUndoEntry[] = [];
/** When each entry's action started: entries keep that order, however their writes land. */
const startedAt = new WeakMap<SettingsUndoEntry, number>();
/** An entry an undo that failed partway replaced with what is left of it (m1): the footer's
    offer still names the first, and its Undo finishes the second (review-t7 minor 2). */
const replacedBy = new WeakMap<SettingsUndoEntry, SettingsUndoEntry>();
const current = (e: SettingsUndoEntry): SettingsUndoEntry => {
  let c = e;
  for (let n = replacedBy.get(c); n; n = replacedBy.get(c)) c = n;
  return c;
};
/** What each action still writing held before it started, by the order it started in: a failed
    write hands its `before` on to the next action on the same setting (`handOn`). */
interface PendingAction {
  before: Map<string, SettingSnap>;
  entry?: SettingsUndoEntry;
  write?: Promise<unknown>;
}
const pending = new Map<number, PendingAction>();
let actions = 0;
let undone: SettingsUndoEntry[] = [];
/** The window's life: a write that started in an earlier one is not recorded. */
let life = 0;
/** Undos and redos run one at a time, in the order they were asked for: each starts from where
    the one before left the lists. */
let steps: Promise<unknown> = Promise.resolve();
/** Undos and redos asked for and not finished. */
let stepping = 0;
/** Whether something is still landing (an action's writes, an undo or redo): a value already
    shows before main has it, so a key pressed now must still run and wait its turn. */
const busy = () => pending.size > 0 || stepping > 0;
const listeners = new Set<() => void>();
const changed = () => {
  for (const l of [...listeners]) l();
};

/** What setting `id` holds now, as a snapshot. */
export function snapOf(id: string): SettingSnap {
  const fact = facts.get(id);
  return fact ? fact.read() : store.snap(id);
}

const same = (a: SettingSnap, b: SettingSnap): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Whether writing `before` back takes `c` back: not when nothing changed, nor when the setting
    held a value it can't use (no write stores that, and the default in its place would be a choice
    nobody made). */
const undoable = (c: SettingChange): boolean => !same(c.before, c.after) && !c.before?.bad;

/** Uses `s` to read and write; returns the way back to the registry. */
export function setSettingStore(s: SettingStore): () => void {
  store = s;
  return () => {
    if (store === s) store = REGISTRY;
  };
}

/** What each of `ids` holds now, to record a change against once it has landed (`recordAction`). */
export function snapshot(ids: readonly string[]): Map<string, SettingSnap> {
  return new Map(ids.map((id) => [id, snapOf(id)]));
}

/**
 * Runs `write` (an action of the Settings window that changes the settings `ids`) and records it
 * as one entry once it has landed (`ok`), with what each of them held before and what the action
 * put in place (the ones that changed). `undo`: its own way back. Resolves with `write`'s answer.
 * A write still in flight when the window closes is not recorded.
 *
 * What the action put in place is read as its write starts (the registry shows a value at once,
 * before main has it, a project setting's too), not when it lands: a second change to the same
 * setting started meanwhile already shows by then (review N1). An action whose values arrive only
 * as it lands (an import: main changes them) is read then. Entries keep the order their actions
 * started in, however their writes land.
 */
export async function recordAction<T>(
  ids: readonly string[],
  write: () => Promise<T>,
  o: {
    ok?: (answer: T) => boolean;
    undo?: SettingsUndoEntry["undo"];
    redo?: SettingsUndoEntry["redo"];
    canRedo?: SettingsUndoEntry["canRedo"];
    /** Its link, read once it has landed (`SettingsUndoEntry.link`). */
    link?: () => unknown;
    /** The history's clock its change was written at, read once it has landed (default: the
        clock then). */
    since?: () => number | undefined;
    /** What the settings held before, when the action already shows its values as it starts (a
        scrub's moves): read now otherwise. */
    before?: ReadonlyMap<string, SettingSnap>;
    /** A multi-row reset knows which writes succeeded, even if another edit already shows. */
    after?: ReadonlyMap<string, SettingSnap>;
    /** Told the entry it recorded (the footer's Undo undoes that one). */
    entry?: (e: SettingsUndoEntry) => void;
  } = {},
): Promise<T> {
  const order = ++actions;
  const before = o.before ? new Map(o.before) : snapshot(ids);
  const action: PendingAction = { before };
  pending.set(order, action);
  let landed: Promise<T>;
  try {
    landed = write();
  } catch (error) {
    pending.delete(order);
    throw error;
  }
  // what the action put in place itself (the registry's write shows its value at once)
  const put = snapshot(ids);
  action.write = landed;
  let answer: T;
  try {
    answer = await landed;
  } catch (error) {
    if (pending.delete(order)) handOn(order, before, put);
    throw error;
  }
  // A closed window or a project switch already discarded this action.
  if (!pending.delete(order)) return answer;
  if (o.ok && !o.ok(answer)) {
    handOn(order, before, put);
    return answer;
  }
  const changes = ids
    .filter((id) => !o.after || o.after.has(id))
    .map((id) => {
      const b = before.get(id);
      const now = put.get(id);
      return { id, before: b, after: o.after ? o.after.get(id) : same(b, now) ? snapOf(id) : now };
    })
    .filter((c) => (o.undo ? !same(c.before, c.after) : undoable(c)));
  if (changes.length > 0) {
    const entry = record(changes, order, {
      ...(o.undo ? { undo: o.undo } : {}),
      ...(o.redo ? { redo: o.redo } : {}),
      ...(o.canRedo ? { canRedo: o.canRedo } : {}),
      link: o.link?.(),
      since: o.since?.() ?? historyClock(),
    });
    action.entry = entry;
    o.entry?.(entry);
  }
  return answer;
}

/**
 * A write that failed (started as `order`) while a later action on the same setting had started:
 * the registry keeps the later value, so what the failed one put in place shows until then and the
 * later action took it as its `before`. That action gets the failed one's `before` instead, so its
 * undo reaches past the value that was never stored (review-t7 minor 1). A failed write that was
 * the newest is rolled back by the registry, and nothing is handed on.
 */
function handOn(
  order: number,
  before: ReadonlyMap<string, SettingSnap>,
  put: ReadonlyMap<string, SettingSnap>,
): void {
  for (const [id, b] of before) {
    if (same(b, put.get(id))) continue;
    let next: { order: number; had: SettingSnap; take: (s: SettingSnap) => void } | undefined;
    for (const [o, { before: snaps }] of pending) {
      if (o > order && snaps.has(id) && (!next || o < next.order))
        next = { order: o, had: snaps.get(id), take: (s) => snaps.set(id, s) };
    }
    for (const e of done) {
      const o = startedAt.get(e) ?? 0;
      const c = e.changes.find((x) => x.id === id);
      if (c && o > order && (!next || o < next.order))
        next = {
          order: o,
          had: c.before,
          take: (s) => {
            c.before = s;
          },
        };
    }
    // only when the next action started from the failed one's value: one that started from a
    // value someone else wrote in between (an agent) keeps it, so its undo gives that back
    // (review minor 1)
    if (next && same(next.had, put.get(id))) next.take(b);
  }
  // a landed entry whose change now ends where it starts changes nothing
  const kept = done
    .map((e) => ({
      e,
      changes: e.changes.filter(e.undo ? (c) => !same(c.before, c.after) : undoable),
    }))
    .filter(({ e, changes }) => changes.length > 0 || e.undo !== undefined);
  if (
    kept.length !== done.length ||
    kept.some(({ e, changes }) => changes.length !== e.changes.length)
  ) {
    done = kept.map(({ e, changes }) => {
      if (changes.length === e.changes.length) return e;
      const n: SettingsUndoEntry = { ...e, changes };
      startedAt.set(n, startedAt.get(e) ?? 0);
      replacedBy.set(e, n);
      return n;
    });
    changed();
  }
}

/** `recordAction` for one setting's write that answers whether it landed. */
export function recorded(id: string, write: () => Promise<boolean>): Promise<boolean> {
  return recordAction([id], write, { ok: (ok) => ok });
}

/** Notes an action's changes (after its writes landed); it drops what could be redone. */
export function recordSettingChange(
  changes: SettingChange | readonly SettingChange[],
  undo?: SettingsUndoEntry["undo"],
): SettingsUndoEntry {
  return record(Array.isArray(changes) ? changes : [changes as SettingChange], ++actions, {
    ...(undo ? { undo } : {}),
    since: historyClock(),
  });
}

/** Puts an entry on the list in the order its action started (`order`). */
function record(
  changes: readonly SettingChange[],
  order: number,
  o: Omit<SettingsUndoEntry, "changes" | "moved">,
): SettingsUndoEntry {
  const { link } = o;
  // joined as the history joined them: one entry from the first's `before` to this `after`; the
  // newest with the same link, even with another action between them (re-review minor 5)
  const at = link === undefined ? -1 : done.findLastIndex((e) => e.link === link);
  const last = done[at];
  if (last) {
    const joined: SettingsUndoEntry = {
      ...last,
      changes: [
        ...last.changes.map((c) => {
          const now = changes.find((x) => x.id === c.id);
          return now ? { ...c, after: now.after } : c;
        }),
        ...changes.filter((x) => !last.changes.some((c) => c.id === x.id)),
      ],
      ...(o.since !== undefined ? { since: o.since } : {}),
    };
    startedAt.set(joined, startedAt.get(last) ?? order);
    replacedBy.set(last, joined);
    done[at] = joined;
    undone = [];
    changed();
    return joined;
  }
  const entry: SettingsUndoEntry = { changes };
  for (const [k, v] of Object.entries(o)) if (v !== undefined) Object.assign(entry, { [k]: v });
  startedAt.set(entry, order);
  const later = done.findIndex((e) => (startedAt.get(e) ?? 0) > order);
  if (later < 0) done.push(entry);
  else done.splice(later, 0, entry);
  undone = [];
  changed();
  return entry;
}

const write = (id: string, snap: SettingSnap): Promise<void> =>
  snap === undefined ? store.reset(id) : store.set(id, snap.value);

/** The settings that were changed elsewhere, so an undo or redo left them alone. */
export interface Skipped {
  skipped: readonly string[];
  /** For each skipped one, the history's clock when Settings' change of it landed (`since`). */
  since?: ReadonlyMap<string, number>;
  /** The skipped ones a later change of yours is in the way of, with that change (`OwnWay`
      `{ laterOwn }`): their values still hold, and their entries stay. */
  laterOwn?: ReadonlyMap<string, LaterOwn>;
}

/** While writes overlap, reserve one action per key press in start order, newest first.
    An action keeps its order when it lands. If it refuses or its project closes, its
    press cannot fall through to an unrelated entry. */
const claimed = new Set<number>();
function claimUndo(): { order: number; action: Pick<PendingAction, "entry"> } | undefined {
  const entry = done.findLast((e) => !claimed.has(startedAt.get(e) ?? 0));
  const landed = entry && startedAt.get(entry);
  const writing = [...pending].findLast(([order]) => !claimed.has(order));
  if (writing && writing[0] > (landed ?? 0)) return { order: writing[0], action: writing[1] };
  if (entry && landed !== undefined) return { order: landed, action: { entry } };
  return undefined;
}

/**
 * Moves the newest entry of `from` to `to`, writing `to`'s side back for each setting that still
 * holds the other side; an entry whose settings all changed elsewhere is dropped and the next one
 * is tried. A write that fails keeps the entry where it was.
 */
function step(dir: "undo" | "redo", only?: SettingsUndoEntry): Promise<Skipped> {
  // what an entry's own way back says goes where the undo ran, after these waits too
  const back = carryWindow();
  const at = life;
  const reserve = dir === "undo" && !only && pending.size > 0;
  const target = reserve ? claimUndo() : undefined;
  if (reserve && !target) return Promise.resolve({ skipped: [] });
  if (target) claimed.add(target.order);
  stepping++;
  const run = steps.then(async () => {
    await Promise.allSettled([...pending.values()].map((action) => action.write));
    if (at !== life || (target && !target.action.entry)) return { skipped: [] };
    return stepNow(dir, back, target?.action.entry ?? only);
  });
  steps = run.catch(() => {});
  return run.finally(() => {
    if (target) claimed.delete(target.order);
    stepping--;
  });
}

async function stepNow(
  dir: "undo" | "redo",
  back: ReturnType<typeof carryWindow>,
  only: SettingsUndoEntry | undefined,
): Promise<Skipped> {
  const skipped: string[] = [];
  const since = new Map<string, number>();
  const laterOwn = new Map<string, LaterOwn>();
  const answer = (): Skipped => ({
    skipped,
    ...(since.size > 0 ? { since } : {}),
    ...(laterOwn.size > 0 ? { laterOwn } : {}),
  });
  // the footer's Undo of one entry: only while it is still the newest, after the waits (m2)
  if (only && done.at(-1) !== current(only)) return answer();
  for (;;) {
    const from = dir === "undo" ? done : undone;
    const to = dir === "undo" ? undone : done;
    const e = from.at(-1);
    if (!e) break;
    const moved = e.moved ?? [];
    // its own way, when it has one: an entry with an undo of its own and no redo can't be redone
    // (Ctrl+Shift+Z is off at it, `canRedoSetting`), so a redo stops at it, never skipping it
    if (dir === "redo" && e.undo && !e.redo) break;
    const ownWay = dir === "undo" ? e.undo : e.redo;
    const holds = (c: SettingChange) => same(snapOf(c.id), dir === "undo" ? c.after : c.before);
    const live = e.changes.filter(holds);
    const skip = (cs: readonly SettingChange[]) => {
      for (const c of cs) {
        skipped.push(c.id);
        if (e.since !== undefined) since.set(c.id, e.since);
      }
    };
    skip(e.changes.filter((c) => !holds(c)));
    /** The entry leaves `from`; what this step changed goes to `to` as one entry. */
    const settle = (changes: readonly SettingChange[]) => {
      // Another edit may already have taken the top spot while a row was saving.
      const at = from.indexOf(e);
      if (at < 0) return;
      from.splice(at, 1);
      if (changes.length > 0) {
        const { moved: _m, ...rest } = e;
        // who changes them after this step is read from the history after it (I7)
        const kept: SettingsUndoEntry = {
          ...rest,
          changes,
          ...(e.since !== undefined ? { since: historyClock() } : {}),
        };
        startedAt.set(kept, startedAt.get(e) ?? 0);
        to.push(kept);
      }
      changed();
    };
    if (live.length === 0) {
      // what an earlier, failed step already wrote back makes this one's step
      settle(moved);
      // the footer's Undo undoes its own entry or nothing, never the one before (minor 2)
      if (moved.length > 0 || only) break;
      continue;
    }
    if (ownWay) {
      const did = (await back(() => ownWay())) ?? "done";
      // nothing changed (a question's Cancel, a refused write): the entry stays, to try again (I5);
      // a redo that can't (a new change in main ended the history's redo) stops there too, as
      // Ctrl+Shift+Z is off at it: a key pressed while something landed never skips it
      if (did === "kept" || (did === "gone" && dir === "redo")) break;
      if (typeof did === "object") {
        // a later change of yours is in the way: the value is still this entry's, so it stays
        // where it is, nothing older is undone in this press, and that change is named (I8)
        skipped.push(...live.map((c) => c.id));
        for (const c of live) laterOwn.set(c.id, did.laterOwn);
        break;
      }
      if (did === "gone") {
        // left as a setting changed elsewhere is
        skip(live);
        settle(moved);
        if (moved.length > 0 || only) break;
        continue;
      }
    } else {
      const written: SettingChange[] = [];
      const edits = putAsideDrafts(live.map((c) => c.id));
      try {
        // written as from this window: who wrote it last is Settings' (re-review minor 4)
        for (const c of live) {
          if (!holds(c) || !edits.get(c.id)?.current()) {
            skip([c]);
            continue;
          }
          await back(() => write(c.id, dir === "undo" ? c.before : c.after));
          written.push(c);
        }
      } catch (error) {
        // the entry stays whole (m1): what was written back is kept apart, so the next step
        // neither writes it again nor calls it changed elsewhere
        if (written.length > 0) {
          const rest: SettingsUndoEntry = {
            ...e,
            changes: e.changes.filter((c) => !written.includes(c)),
            moved: [...moved, ...written],
          };
          startedAt.set(rest, startedAt.get(e) ?? 0);
          replacedBy.set(e, rest);
          const at = from.indexOf(e);
          if (at >= 0) from[at] = rest;
          changed();
        }
        throw error;
      } finally {
        for (const c of live) edits.get(c.id)?.finish?.(written.includes(c));
      }
      settle([...moved, ...written]);
      break;
    }
    settle([...moved, ...live]);
    break;
  }
  return answer();
}

/** Undoes the newest entry (see `step`). */
export function undoSetting(): Promise<Skipped> {
  return step("undo");
}

/** Redoes the newest undone entry (see `step`). */
export function redoSetting(): Promise<Skipped> {
  return step("redo");
}

/** The footer's Undo of `entry`: the same undo, while `entry` is still the newest. */
export async function undoSettingEntry(entry: SettingsUndoEntry): Promise<Skipped> {
  if (done.at(-1) !== current(entry)) return { skipped: [] };
  // asked again once the writes in flight have landed: a newer action may have come (m2)
  return await step("undo", entry);
}

/** The newest entry (the footer offers its Undo while it stays the newest). */
export function newestSettingEntry(): SettingsUndoEntry | undefined {
  return done.at(-1);
}

/** Whether Ctrl+Z has something to undo: an entry, or one still landing (see `busy`). */
export function canUndoSetting(): boolean {
  return done.length > 0 || busy();
}

/** Whether Ctrl+Shift+Z has something to redo: an entry it can redo now (not one with its own
    way back and none forward, an import; a Video edit while the history can redo it), or an undo
    still landing. */
export function canRedoSetting(): boolean {
  if (busy()) return true;
  const e = undone.at(-1);
  if (!e) return false;
  if (!e.undo) return true;
  return e.redo !== undefined && (e.canRedo?.() ?? true);
}

/** Forgets every change and any write still in flight (the Settings window opened or closed). */
export function clearSettingsUndo(): void {
  life++;
  // what still lands from the closed window is not recorded, so nothing waits for it
  pending.clear();
  done = [];
  undone = [];
  changed();
}

/** Drops the entries that changed a project setting (the project closed, or another opened). */
function dropProjectEntries(): void {
  const belongs = (id: string) => isProjectSetting(id) || facts.has(id);
  for (const [order, action] of pending)
    if ([...action.before.keys()].some(belongs)) pending.delete(order);
  const keep = (e: SettingsUndoEntry) => !e.changes.some((c) => belongs(c.id));
  const d = done.filter(keep);
  const u = undone.filter(keep);
  if (d.length === done.length && u.length === undone.length) return;
  done = d;
  undone = u;
  changed();
}

let watching: (() => void) | undefined;
/** Starts dropping project entries when the open project changes (once; the store outlives it). */
export function watchProjectForSettingsUndo(): () => void {
  if (watching) return watching;
  const off = useStore.subscribe((s, prev) => {
    if (s.project?.dir !== prev.project?.dir) dropProjectEntries();
  });
  watching = () => {
    off();
    watching = undefined;
  };
  return watching;
}

/** Calls `fn` whenever what can be undone or redone changes; returns the stop. */
export function subscribeSettingsUndo(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
