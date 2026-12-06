/**
 * The code views' keys. Inside a focused edit view the editor's own keys come first (typing,
 * moving, selecting, indenting, folding, its own Undo and Redo); every Ctrl shortcut it doesn't
 * use goes on to the app's commands (the Ctrl+K palette, Ctrl+, Settings), because the content
 * lends them (`LENDS_SHORTCUTS`, the app's key handler). The editor always takes Ctrl+Z,
 * Ctrl+Shift+Z and Ctrl+Y, even with nothing to undo, so the app's Undo never runs from inside
 * it (spec §10: in a focused editor they are the editor's own). The conflicts between the two
 * sets are listed in apps/desktop/test/unit/code-view-keys.test.ts.
 *
 * A read view takes no keys but Ctrl+A (select all, within the code): it has no caret, so the
 * arrows and paging keys scroll it natively, and Space and the app's other keys stay the app's.
 */
import {
  defaultKeymap,
  historyKeymap,
  indentWithTab,
  redo,
  selectAll,
  simplifySelection,
  temporarilySetTabFocusMode,
  undo,
} from "@codemirror/commands";
import { foldKeymap } from "@codemirror/language";
import type { Command, KeyBinding } from "@codemirror/view";

/** Always handled, so the key never reaches the app or the browser's own undo. */
const always =
  (run: Command): Command =>
  (v) => {
    run(v);
    return true;
  };

/** The editor's Undo and Redo keys, the app's on every system (Ctrl+Y and Ctrl+Shift+Z). */
const HISTORY_KEYS: readonly KeyBinding[] = [
  { key: "Mod-z", run: always(undo), preventDefault: true },
  { key: "Mod-y", run: always(redo), preventDefault: true },
  { key: "Mod-Shift-z", run: always(redo), preventDefault: true },
];

/**
 * Esc: first makes several cursors one (or a selection a cursor); otherwise lets the next Tab
 * leave the editor (Tab indents there: without this the keyboard could not get out, WCAG 2.1.2).
 * Ctrl+M switches Tab between indenting and moving focus (CodeMirror's own).
 */
const ESCAPE: KeyBinding = {
  key: "Escape",
  run: (v) => simplifySelection(v) || temporarilySetTabFocusMode(v),
};

/** An edit view's keys, in the order they are tried. */
export const EDIT_KEYS: readonly KeyBinding[] = [
  ESCAPE,
  ...HISTORY_KEYS,
  ...defaultKeymap,
  ...historyKeymap,
  ...foldKeymap,
  indentWithTab,
];

/** A read view's keys. */
export const READ_KEYS: readonly KeyBinding[] = [{ key: "Mod-a", run: selectAll }];
