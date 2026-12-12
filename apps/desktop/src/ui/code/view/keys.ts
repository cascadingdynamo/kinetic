/**
 * The code views' keys. Inside a focused edit view the editor's own keys come first (typing,
 * moving, selecting, indenting, folding, its own Undo and Redo); every Ctrl shortcut it doesn't
 * use goes on to the app's commands (the Ctrl+K palette, Ctrl+, Settings), because the content
 * lends them (`LENDS_SHORTCUTS`, the app's key handler), except the keys it keeps natively
 * (`KEPT_BY_FIELD`: the clipboard, select all, deleting by word). The editor always takes Ctrl+Z,
 * Ctrl+Shift+Z and Ctrl+Y, even with nothing to undo, so the app's Undo never runs from inside
 * it (spec §10: in a focused editor they are the editor's own). The conflicts between the two
 * sets are listed in apps/desktop/test/unit/code-view-keys.test.ts.
 *
 * A read view takes Ctrl+A (select all, within the code) and the keys that scroll it (it has no
 * caret: `READ_KEYS`); Space and the app's other keys stay the app's. Both views take Ctrl+Up and
 * Ctrl+Down (with Shift, a page) to scroll the code (owner, 2026-12-06).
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
import type { Command, EditorView, KeyBinding } from "@codemirror/view";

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

/** Scrolls a view's code: `dy`/`dx` in its scroller's pixels (clamped by the browser in a
    real view, here too). Never moves the cursor. */
const scrollBy =
  (by: (v: EditorView, el: HTMLElement) => { top?: number; left?: number }): Command =>
  (v) => {
    const el = v.scrollDOM;
    const to = by(v, el);
    const clamp = (n: number, max: number) => Math.max(0, Math.min(n, Math.max(0, max)));
    if (to.top !== undefined) el.scrollTop = clamp(to.top, el.scrollHeight - el.clientHeight);
    if (to.left !== undefined) el.scrollLeft = clamp(to.left, el.scrollWidth - el.clientWidth);
    return true;
  };
/** A page: the scroller's height less a line, so the line at the edge stays in sight. */
const page = (v: EditorView, el: HTMLElement) => el.clientHeight - v.defaultLineHeight;

/**
 * Ctrl+Up and Ctrl+Down scroll the code a line, Ctrl+Shift+Up and Ctrl+Shift+Down a page, in a
 * focused view of either mode, without moving the cursor (owner, 2026-12-06: as most editors
 * do; the Preview's pan keys stay the Preview's outside the code). Ctrl on every system, as the
 * owner named it: "Mod-" would be Cmd on macOS and take its start and end of the document.
 */
const CTRL_SCROLL_KEYS: readonly KeyBinding[] = [
  { key: "Ctrl-ArrowUp", run: scrollBy((v, el) => ({ top: el.scrollTop - v.defaultLineHeight })) },
  {
    key: "Ctrl-ArrowDown",
    run: scrollBy((v, el) => ({ top: el.scrollTop + v.defaultLineHeight })),
  },
  { key: "Ctrl-Shift-ArrowUp", run: scrollBy((v, el) => ({ top: el.scrollTop - page(v, el) })) },
  {
    key: "Ctrl-Shift-ArrowDown",
    run: scrollBy((v, el) => ({ top: el.scrollTop + page(v, el) })),
  },
];

/** An edit view's keys, in the order they are tried. */
export const EDIT_KEYS: readonly KeyBinding[] = [
  ESCAPE,
  ...HISTORY_KEYS,
  ...CTRL_SCROLL_KEYS,
  ...defaultKeymap,
  ...historyKeymap,
  ...foldKeymap,
  indentWithTab,
];

/** A step sideways: a few characters, as the arrows scroll a page. */
const STEP_CHARS = 4;

/**
 * A read view's keys: select all, and the keys that scroll it. It has no caret, so these scroll
 * the code; taken here, they never reach the app (Home and End would jump the Preview's frames,
 * Left and Right step them: 25A review I4). Space stays the app's (play).
 */
export const READ_KEYS: readonly KeyBinding[] = [
  { key: "Mod-a", run: selectAll },
  { key: "ArrowUp", run: scrollBy((v, el) => ({ top: el.scrollTop - v.defaultLineHeight })) },
  { key: "ArrowDown", run: scrollBy((v, el) => ({ top: el.scrollTop + v.defaultLineHeight })) },
  {
    key: "ArrowLeft",
    run: scrollBy((v, el) => ({ left: el.scrollLeft - STEP_CHARS * v.defaultCharacterWidth })),
  },
  {
    key: "ArrowRight",
    run: scrollBy((v, el) => ({ left: el.scrollLeft + STEP_CHARS * v.defaultCharacterWidth })),
  },
  { key: "PageUp", run: scrollBy((v, el) => ({ top: el.scrollTop - page(v, el) })) },
  { key: "PageDown", run: scrollBy((v, el) => ({ top: el.scrollTop + page(v, el) })) },
  { key: "Home", run: scrollBy(() => ({ top: 0, left: 0 })) },
  { key: "End", run: scrollBy((_v, el) => ({ top: el.scrollHeight })) },
  { key: "Mod-Home", run: scrollBy(() => ({ top: 0, left: 0 })) },
  { key: "Mod-End", run: scrollBy((_v, el) => ({ top: el.scrollHeight })) },
  ...CTRL_SCROLL_KEYS,
];
