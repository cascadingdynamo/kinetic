import type { ContextMenuParams, MenuItemConstructorOptions } from "electron";

/**
 * The right-click menu of a text field, in every window of the UI session: the platform's own
 * edit menu, made of Electron's roles, so its labels, keys and language are the system's. Only in
 * a field, and only where the page left the right-click alone: Kinetic's own menus (the dock tab,
 * the Timeline key, the Inspector's key diamond) cancel it. Undo and Redo are the field's typing:
 * the roles run the field's own edit commands, never the project's history (as the macOS Edit
 * menu, app-menu.ts). Wired in ui-window.ts.
 */

/** What the menu is made from: the parts of Electron's `context-menu` params it reads, and
    whether the field is disabled (the params can't tell it from a read-only one). */
export type FieldState = { disabled?: boolean } & Pick<
  ContextMenuParams,
  | "isEditable"
  | "formControlType"
  | "spellcheckEnabled"
  | "misspelledWord"
  | "dictionarySuggestions"
  | "editFlags"
>;

/** Text inputs: a read-only one is not `isEditable`, but its text can still be copied. */
const TEXT_CONTROLS: ReadonlySet<string> = new Set([
  "input-text",
  "input-search",
  "input-email",
  "input-url",
  "input-telephone",
  "input-number",
  "input-password",
  "text-area",
]);

type Point = { x: number; y: number };

const SEP: MenuItemConstructorOptions = { type: "separator" };

/** The menu for a right-click at `p`, or null where it is no text field's. Every item is shown;
    what can't run now is greyed (nothing selected, a read-only field, an empty clipboard). */
export function textMenuTemplate(
  p: FieldState,
  clipboardEmpty: boolean,
  replace: (word: string) => void,
): MenuItemConstructorOptions[] | null {
  if (p.disabled || (!p.isEditable && !TEXT_CONTROLS.has(p.formControlType))) return null;
  const f = p.editFlags;
  const canPaste = f.canPaste && !clipboardEmpty;
  // a password's text never leaves its field
  const secret = p.formControlType === "input-password";
  const words: MenuItemConstructorOptions[] =
    p.spellcheckEnabled && p.misspelledWord
      ? p.dictionarySuggestions.map((w) => ({ label: w, click: () => replace(w) }))
      : [];
  return [
    ...words,
    ...(words.length > 0 ? [SEP] : []),
    { role: "undo", enabled: f.canUndo },
    { role: "redo", enabled: f.canRedo },
    SEP,
    ...(secret
      ? []
      : [
          { role: "cut", enabled: f.canCut } as const,
          { role: "copy", enabled: f.canCopy } as const,
        ]),
    { role: "paste", enabled: canPaste },
    ...(f.canEditRichly ? [{ role: "pasteAndMatchStyle", enabled: canPaste } as const] : []),
    { role: "delete", enabled: f.canDelete },
    SEP,
    { role: "selectAll", enabled: f.canSelectAll },
  ];
}

/**
 * Opens a field's menu, one at a time: `show` reads the clipboard, then pops the menu up (at
 * `at`, else at the pointer); `popup` calls `closed` once it is dismissed. Wired in ui-window.ts.
 */
export function textMenuOpener(
  clipboardEmpty: () => Promise<boolean>,
  popup: (items: MenuItemConstructorOptions[], at: Point | undefined, closed: () => void) => void,
  replace: (word: string) => void,
): (p: FieldState, at?: Point) => Promise<void> {
  let open = false;
  return async (p, at) => {
    // a right-click that opens no menu (a disabled field, no field) never takes the turn
    if (open || !textMenuTemplate(p, true, replace)) return;
    open = true;
    const items = textMenuTemplate(p, await clipboardEmpty(), replace);
    if (items) popup(items, at, () => (open = false));
    else open = false;
  };
}

/** Shift+F10 or the context-menu key: the keyboard's way to the menu; a held key's repeats not. */
export function opensMenu(i: {
  type: string;
  key: string;
  shift: boolean;
  control: boolean;
  alt: boolean;
  meta: boolean;
  isAutoRepeat: boolean;
}): boolean {
  if (i.type !== "keyDown" || i.isAutoRepeat) return false;
  return i.key === "ContextMenu" || (i.key === "F10" && i.shift && !i.control && !i.alt && !i.meta);
}

/** Runs in the page, sent as its text: whether the element at (x, y) in page pixels is disabled. */
export function disabledAt(x: number, y: number): boolean {
  return document.elementFromPoint(x, y)?.matches(":disabled") ?? false;
}

/**
 * Runs in the page, sent as its text (macOS only: Chromium opens no menu from the keyboard
 * there): the focused field's state as Chromium reports it on a right-click, and where its menu
 * opens (under the field, in page pixels), or null when the keyboard is in no text field. No
 * inner functions: the bundler could wrap them in a helper the page doesn't have.
 */
export function focusedField(): (FieldState & { x: number; y: number }) | null {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement)) return null;
  const area = el instanceof HTMLTextAreaElement;
  const input =
    el instanceof HTMLInputElement && /^(text|search|email|url|tel|number|password)$/.test(el.type);
  if (!area && !input && !el.isContentEditable) return null;
  const box = el as HTMLInputElement;
  const rich = !area && !input;
  const editable = rich || (!box.readOnly && !box.disabled);
  const picked = rich
    ? String(getSelection() ?? "")
    : box.value.slice(box.selectionStart ?? 0, box.selectionEnd ?? 0);
  const secret = input && box.type === "password";
  const r = el.getBoundingClientRect();
  return {
    isEditable: editable,
    disabled: !rich && box.disabled,
    formControlType: (area
      ? "text-area"
      : input
        ? `input-${box.type === "tel" ? "telephone" : box.type}`
        : "none") as FieldState["formControlType"],
    spellcheckEnabled: false,
    misspelledWord: "",
    dictionarySuggestions: [],
    editFlags: {
      canUndo: editable && document.queryCommandEnabled("undo"),
      canRedo: editable && document.queryCommandEnabled("redo"),
      canCut: editable && !secret && picked !== "",
      canCopy: !secret && picked !== "",
      canPaste: editable,
      canDelete: editable && picked !== "",
      canSelectAll: true,
      canEditRichly: rich,
    },
    x: r.left,
    y: r.bottom,
  };
}
