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
import { useStore } from "../store.js";
import { carryWindow } from "../window-scope.js";
import { getValue, listSettings, resetValue, setValue, storedValue } from "./registry.js";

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

/** What a setting held: its stored value, or undefined for nothing stored (the default). */
export type SettingSnap = { value: unknown } | undefined;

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
      Video edit: the history's undo of its entry); such an entry can't be redone. Default: each
      setting's `before` written back. */
  undo?: () => Promise<void>;
  /** What it is one of (a Video edit: its history entry): an action recorded with the same link
      right after it joins it, as the history merged them (a quick run of arrow steps). */
  link?: unknown;
}

/** How settings are read and written here (the settings registry; tests use a fake). */
export interface SettingStore {
  snap(id: string): SettingSnap;
  set(id: string, value: unknown): Promise<void>;
  reset(id: string): Promise<void>;
}

const REGISTRY: SettingStore = {
  snap: (id) => (storedValue(id) === undefined ? undefined : { value: getValue(id) }),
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
const pending = new Map<number, Map<string, SettingSnap>>();
let actions = 0;
let undone: SettingsUndoEntry[] = [];
/** The window's life: a write that started in an earlier one is not recorded. */
let life = 0;
/** Actions whose writes haven't landed yet: an undo or redo waits for them, so a Ctrl+Z pressed
    right after a change (its value already shown) undoes that change, not the one before. */
const inFlight = new Set<Promise<unknown>>();
/** Undos and redos run one at a time, in the order they were asked for: each starts from where
    the one before left the lists. */
let steps: Promise<unknown> = Promise.resolve();
/** Undos and redos asked for and not finished. */
let stepping = 0;
/** Whether something is still landing (an action's writes, an undo or redo): a value already
    shows before main has it, so a key pressed now must still run and wait its turn. */
const busy = () => inFlight.size > 0 || stepping > 0;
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
    undo?: () => Promise<void>;
    /** Its link, read once it has landed (`SettingsUndoEntry.link`). */
    link?: () => unknown;
    /** Told the entry it recorded (the footer's Undo undoes that one). */
    entry?: (e: SettingsUndoEntry) => void;
  } = {},
): Promise<T> {
  const at = life;
  const order = ++actions;
  const before = snapshot(ids);
  pending.set(order, before);
  let landed: Promise<T>;
  try {
    landed = write();
  } catch (error) {
    pending.delete(order);
    throw error;
  }
  // what the action put in place itself (the registry's write shows its value at once)
  const put = snapshot(ids);
  inFlight.add(landed);
  let answer: T;
  try {
    answer = await landed;
  } catch (error) {
    if (at === life) handOn(order, before, put);
    throw error;
  } finally {
    inFlight.delete(landed);
    pending.delete(order);
  }
  if (at !== life) return answer;
  if (o.ok && !o.ok(answer)) {
    handOn(order, before, put);
    return answer;
  }
  const changes = ids
    .map((id) => {
      const b = before.get(id);
      const now = put.get(id);
      return { id, before: b, after: same(b, now) ? snapOf(id) : now };
    })
    .filter((c) => !same(c.before, c.after));
  if (changes.length > 0) {
    const entry = record(changes, o.undo, order, o.link?.());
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
    for (const [o, snaps] of pending) {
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
    .map((e) => ({ e, changes: e.changes.filter((c) => !same(c.before, c.after)) }))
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
  undo?: () => Promise<void>,
): SettingsUndoEntry {
  return record(Array.isArray(changes) ? changes : [changes as SettingChange], undo, ++actions);
}

/** Puts an entry on the list in the order its action started (`order`). */
function record(
  changes: readonly SettingChange[],
  undo: (() => Promise<void>) | undefined,
  order: number,
  link?: unknown,
): SettingsUndoEntry {
  const last = done.at(-1);
  if (link !== undefined && last?.link === link) {
    // joined as the history joined them: one entry from the first's `before` to this `after`
    const joined: SettingsUndoEntry = {
      ...last,
      changes: [
        ...last.changes.map((c) => {
          const now = changes.find((x) => x.id === c.id);
          return now ? { ...c, after: now.after } : c;
        }),
        ...changes.filter((x) => !last.changes.some((c) => c.id === x.id)),
      ],
    };
    startedAt.set(joined, startedAt.get(last) ?? order);
    replacedBy.set(last, joined);
    done[done.length - 1] = joined;
    undone = [];
    changed();
    return joined;
  }
  const entry: SettingsUndoEntry = {
    changes,
    ...(undo ? { undo } : {}),
    ...(link !== undefined ? { link } : {}),
  };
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
}

/**
 * Moves the newest entry of `from` to `to`, writing `to`'s side back for each setting that still
 * holds the other side; an entry whose settings all changed elsewhere is dropped and the next one
 * is tried. A write that fails keeps the entry where it was.
 */
function step(dir: "undo" | "redo", only?: SettingsUndoEntry): Promise<Skipped> {
  // what an entry's own way back says goes where the undo ran, after these waits too
  const back = carryWindow();
  stepping++;
  const run = steps.then(() => stepNow(dir, back, only));
  steps = run.catch(() => {});
  return run.finally(() => {
    stepping--;
  });
}

async function stepNow(
  dir: "undo" | "redo",
  back: ReturnType<typeof carryWindow>,
  only: SettingsUndoEntry | undefined,
): Promise<Skipped> {
  await Promise.allSettled([...inFlight]);
  const skipped: string[] = [];
  // the footer's Undo of one entry: only while it is still the newest, after the waits (m2)
  if (only && done.at(-1) !== current(only)) return { skipped };
  for (;;) {
    const from = dir === "undo" ? done : undone;
    const to = dir === "undo" ? undone : done;
    const e = from.at(-1);
    if (!e) break;
    const moved = e.moved ?? [];
    const ownWay = dir === "undo" && e.undo !== undefined;
    const holds = (c: SettingChange) => same(snapOf(c.id), dir === "undo" ? c.after : c.before);
    const live = e.changes.filter(holds);
    for (const c of e.changes) if (!holds(c)) skipped.push(c.id);
    /** The entry leaves `from`; what this step changed goes to `to` as one entry. */
    const settle = (changes: readonly SettingChange[]) => {
      from.pop();
      if (changes.length > 0) {
        const { moved: _m, ...rest } = e;
        const kept: SettingsUndoEntry = { ...rest, changes };
        startedAt.set(kept, startedAt.get(e) ?? 0);
        to.push(kept);
      }
      changed();
    };
    if (dir === "redo" && e.undo) {
      settle([]);
      continue;
    }
    if (live.length === 0) {
      // what an earlier, failed step already wrote back makes this one's step
      settle(moved);
      // the footer's Undo undoes its own entry or nothing, never the one before (minor 2)
      if (moved.length > 0 || only) break;
      continue;
    }
    if (ownWay) await back(() => e.undo?.());
    else {
      const written: SettingChange[] = [];
      try {
        for (const c of live) {
          await write(c.id, dir === "undo" ? c.before : c.after);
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
          from[from.length - 1] = rest;
          changed();
        }
        throw error;
      }
    }
    settle([...moved, ...live]);
    break;
  }
  return { skipped };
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

/** Whether Ctrl+Shift+Z has something to redo: an entry, or an undo still landing. */
export function canRedoSetting(): boolean {
  return undone.length > 0 || busy();
}

/** Forgets every change and any write still in flight (the Settings window opened or closed). */
export function clearSettingsUndo(): void {
  life++;
  // what still lands from the closed window is not recorded, so nothing waits for it
  inFlight.clear();
  pending.clear();
  done = [];
  undone = [];
  changed();
}

/** Drops the entries that changed a project setting (the project closed, or another opened). */
function dropProjectEntries(): void {
  const project = new Set(
    listSettings()
      .filter((d) => d.scope === "project" || d.scope === "project-local")
      .map((d) => d.id),
  );
  const keep = (e: SettingsUndoEntry) =>
    !e.changes.some((c) => project.has(c.id) || facts.has(c.id));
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
