/**
 * The attribute a text field carries when it lends the app the Ctrl shortcuts it doesn't use
 * itself: the code editor's content (ui/code/view/). The app's key handler (`installKeyHandler`,
 * registry.ts) leaves every key of an ordinary text field alone; a key that reaches it from a
 * lending field, with Ctrl (or ⌘) held and not taken by the field, runs its command, except the
 * keys in `KEPT_BY_FIELD`, which stay the field's. Constants only, so the code view's own bundle
 * can import them.
 */
export const LENDS_SHORTCUTS = "data-lends-shortcuts";

/**
 * The Ctrl keys a lending field always keeps, whether or not the app binds them: its own undo
 * and redo, and the keys a text field handles natively, not through its keymap (so the field
 * can't mark them taken): the clipboard, select all and deleting by word. The one list the key
 * handler and the conflict table (test/unit/code-view-keys.test.ts) both read.
 */
export const KEPT_BY_FIELD: readonly string[] = [
  "Ctrl+Z",
  "Ctrl+Shift+Z",
  "Ctrl+Y",
  "Ctrl+C",
  "Ctrl+X",
  "Ctrl+V",
  "Ctrl+Shift+V",
  "Ctrl+Insert",
  "Ctrl+A",
  "Ctrl+Backspace",
  "Ctrl+Delete",
];
