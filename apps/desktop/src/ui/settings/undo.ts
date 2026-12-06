/**
 * Settings' own undo (plan Task 6, #120): Ctrl+Z and Ctrl+Shift+Z in the Settings window undo and
 * redo the settings changed there, one control's change (or one row's reset) at a time. The
 * controls call `recordSettingChange` once a write has landed. An undo writes `before` back, a
 * value or nothing stored (a reset); a project setting's write is a new project edit, so Ctrl+Z
 * in the main window keeps working on the one history. The list lives while the window is open
 * (`clearSettingsUndo` when it closes). A text field keeps its own Ctrl+Z (the key handler leaves
 * text entry alone).
 */
import { getValue, resetValue, setValue, storedValue } from "./registry.js";

/** What a setting held: its stored value, or undefined for nothing stored (the default). */
export type SettingSnap = { value: unknown } | undefined;

export interface SettingChange {
  id: string;
  before: SettingSnap;
  after: SettingSnap;
}

/** How a snapshot is written back (the settings registry; tests use a fake). */
export interface SettingWriter {
  set(id: string, value: unknown): Promise<void>;
  reset(id: string): Promise<void>;
}

const REGISTRY: SettingWriter = { set: (id, v) => setValue(id, v), reset: (id) => resetValue(id) };
let writer: SettingWriter = REGISTRY;
let done: SettingChange[] = [];
let undone: SettingChange[] = [];
const listeners = new Set<() => void>();
const changed = () => {
  for (const l of [...listeners]) l();
};

/** What setting `id` holds now, as a snapshot. */
export function snapOf(id: string): SettingSnap {
  return storedValue(id) === undefined ? undefined : { value: getValue(id) };
}

/** Runs `write` (a control's save or a row's reset of `id`) and records the change once it has
    landed (`ok`) and changed something. Resolves with `write`'s answer. */
export async function recorded(id: string, write: () => Promise<boolean>): Promise<boolean> {
  const before = snapOf(id);
  const ok = await write();
  const after = snapOf(id);
  if (ok && JSON.stringify(before) !== JSON.stringify(after))
    recordSettingChange({ id, before, after });
  return ok;
}

/** Uses `w` to write; returns the way back to the registry. */
export function setSettingWriter(w: SettingWriter): () => void {
  writer = w;
  return () => {
    if (writer === w) writer = REGISTRY;
  };
}

/** Notes a change a Settings control made (after its write landed); it drops what could be redone. */
export function recordSettingChange(c: SettingChange): void {
  done.push(c);
  undone = [];
  changed();
}

const write = (id: string, snap: SettingSnap): Promise<void> =>
  snap === undefined ? writer.reset(id) : writer.set(id, snap.value);

/** Undoes the newest change: writes its `before` back. A write that fails keeps it in place. */
export async function undoSetting(): Promise<void> {
  const c = done.at(-1);
  if (!c) return;
  await write(c.id, c.before);
  done.pop();
  undone.push(c);
  changed();
}

/** Redoes the newest undone change: writes its `after` again. */
export async function redoSetting(): Promise<void> {
  const c = undone.at(-1);
  if (!c) return;
  await write(c.id, c.after);
  undone.pop();
  done.push(c);
  changed();
}

export function canUndoSetting(): boolean {
  return done.length > 0;
}

export function canRedoSetting(): boolean {
  return undone.length > 0;
}

/** Forgets every change (the Settings window closed). */
export function clearSettingsUndo(): void {
  done = [];
  undone = [];
  changed();
}

/** Calls `fn` whenever what can be undone or redone changes; returns the stop. */
export function subscribeSettingsUndo(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
