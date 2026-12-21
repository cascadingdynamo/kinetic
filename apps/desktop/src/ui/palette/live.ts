/**
 * The palette's entries while it is open, kept live by class: a provider tells of its own changes
 * (`subscribeEntries`), and on top of that every row's check and availability follow whatever
 * they read, the same way for every command. A `checked` or a `when` reads the store, a setting,
 * the panels on screen, what can be undone (the project's and Settings'), or state of its own that
 * calls `commandStatesChanged` (the window's full screen, Focus Mode). On any of those the rows'
 * states are read again, and a change in one of them is a change of the entries. Nothing here
 * knows a command by name.
 *
 * Only while subscribed (the palette is open): playback moves the store every frame, and with no
 * palette nothing needs the rows.
 */
import { subscribeCommandStates } from "../commands/registry.js";
import { subscribeHistory } from "../history.js";
import { subscribeOnScreen } from "../panels/on-screen.js";
import { subscribeSettings } from "../settings/registry.js";
import { subscribeSettingsUndo } from "../settings/undo.js";
import { useStore } from "../store.js";
import { listEntries, subscribeEntries } from "./entries.js";

/** What of the rows can change without their provider saying so: each row's check and reason. */
function rowStates(): string {
  return JSON.stringify(
    listEntries().map((e) => [
      e.id,
      e.gutter && "check" in e.gutter ? e.gutter.check : null,
      e.unavailable ?? null,
    ]),
  );
}

/**
 * Calls `cb` whenever something a command's `checked` or `when` reads may have changed: the store, a
 * setting, the panels on screen, what can be undone, or a state that calls `commandStatesChanged`.
 * The palette and the Mac's menu bar both follow it. Returns the stop.
 */
export function subscribeCommandInputs(cb: () => void): () => void {
  const offs = [
    useStore.subscribe(cb),
    subscribeSettings(cb),
    subscribeOnScreen(cb),
    subscribeHistory(cb),
    subscribeSettingsUndo(cb),
    subscribeCommandStates(cb),
  ];
  return () => {
    for (const off of offs) off();
  };
}

let version = 0;
/** Bumped on every change a live subscription hears: the snapshot for useSyncExternalStore. */
export function getLiveEntriesVersion(): number {
  return version;
}

/**
 * Subscribes to the entries as the open palette needs them: a provider's change, or a change in
 * any row's check, availability or reason. Returns an unsubscribe.
 */
export function subscribeLiveEntries(cb: () => void): () => void {
  let states = rowStates();
  const heard = () => {
    version++;
    cb();
  };
  const check = () => {
    const now = rowStates();
    if (now === states) return;
    states = now;
    heard();
  };
  const offs = [
    subscribeEntries(() => {
      states = rowStates();
      heard();
    }),
    subscribeCommandInputs(check),
  ];
  return () => {
    for (const off of offs) off();
  };
}
