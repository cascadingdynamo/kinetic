/**
 * The attribute a text field carries when it lends the app the Ctrl shortcuts it doesn't use
 * itself: the code editor's content (ui/code/view/). The app's key handler (`installKeyHandler`,
 * registry.ts) leaves every key of an ordinary text field alone; a key that reaches it from a
 * lending field, with Ctrl (or ⌘) held and not taken by the field, runs its command, except the
 * editing keys (Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y), which stay the field's. A constant only, so the
 * code view's own bundle can import it.
 */
export const LENDS_SHORTCUTS = "data-lends-shortcuts";
