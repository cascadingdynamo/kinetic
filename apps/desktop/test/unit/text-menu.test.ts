/**
 * A text field's right-click menu (text-menu.ts): the platform's edit menu from Electron's roles,
 * only in a field, every item shown and greyed by the field's state.
 */
import { describe, expect, it, vi } from "vitest";
import {
  type FieldState,
  opensMenu,
  textMenuOpener,
  textMenuTemplate,
} from "../../src/main/text-menu.js";

const flags = (on: boolean): FieldState["editFlags"] => ({
  canUndo: on,
  canRedo: on,
  canCut: on,
  canCopy: on,
  canPaste: on,
  canDelete: on,
  canSelectAll: on,
  canEditRichly: false,
});
const field = (o: Partial<FieldState> = {}): FieldState => ({
  isEditable: true,
  formControlType: "input-text",
  spellcheckEnabled: false,
  misspelledWord: "",
  dictionarySuggestions: [],
  editFlags: flags(true),
  ...o,
});
const roles = (p: FieldState, empty = false) =>
  (textMenuTemplate(p, empty, () => {}) ?? []).map((i) =>
    i.type === "separator" ? "|" : `${i.role ?? i.label}${i.enabled === false ? "-" : ""}`,
  );

describe("textMenuTemplate", () => {
  it("in an editable field: Undo, Redo, Cut, Copy, Paste, Delete, Select All", () => {
    expect(roles(field())).toEqual([
      "undo",
      "redo",
      "|",
      "cut",
      "copy",
      "paste",
      "delete",
      "|",
      "selectAll",
    ]);
  });

  it("nowhere but a field: no menu where Kinetic has none", () => {
    expect(
      textMenuTemplate(field({ isEditable: false, formControlType: "none" }), false, () => {}),
    ).toBeNull();
    expect(
      textMenuTemplate(
        field({ isEditable: false, formControlType: "input-checkbox" }),
        false,
        () => {},
      ),
    ).toBeNull();
  });

  it("greys what the field can't do now: nothing selected, nothing to undo", () => {
    const f = field({
      editFlags: {
        ...flags(true),
        canCut: false,
        canCopy: false,
        canUndo: false,
        canDelete: false,
      },
    });
    expect(roles(f)).toEqual([
      "undo-",
      "redo",
      "|",
      "cut-",
      "copy-",
      "paste",
      "delete-",
      "|",
      "selectAll",
    ]);
  });

  it("a read-only field still has its menu, with only Copy and Select All", () => {
    const ro = field({
      isEditable: false,
      formControlType: "text-area",
      editFlags: { ...flags(false), canCopy: true, canSelectAll: true },
    });
    expect(roles(ro)).toEqual([
      "undo-",
      "redo-",
      "|",
      "cut-",
      "copy",
      "paste-",
      "delete-",
      "|",
      "selectAll",
    ]);
  });

  it("a disabled field has no menu: nothing in it can be selected, copied or typed", () => {
    expect(
      textMenuTemplate(
        field({
          isEditable: false,
          disabled: true,
          editFlags: { ...flags(false), canSelectAll: true },
        }),
        false,
        () => {},
      ),
    ).toBeNull();
  });

  it("greys Paste with nothing on the clipboard", () => {
    expect(roles(field(), true)).toContain("paste-");
  });

  it("a password field offers no Cut or Copy", () => {
    const r = roles(field({ formControlType: "input-password" }));
    expect(r).not.toContain("cut");
    expect(r).not.toContain("copy");
    expect(r).toContain("paste");
  });

  it("Paste and Match Style only where the field takes rich text", () => {
    expect(roles(field())).not.toContain("pasteAndMatchStyle");
    const rich = field({
      formControlType: "none",
      editFlags: { ...flags(true), canEditRichly: true },
    });
    expect(roles(rich)).toContain("pasteAndMatchStyle");
    expect(roles(rich, true)).toContain("pasteAndMatchStyle-");
  });

  it("spelling suggestions first, only when the field checks spelling", () => {
    const replace = vi.fn();
    const typo = { misspelledWord: "teh", dictionarySuggestions: ["the", "ten"] };
    expect(roles(field(typo))[0]).toBe("undo");
    const items =
      textMenuTemplate(field({ ...typo, spellcheckEnabled: true }), false, replace) ?? [];
    expect(items.slice(0, 3).map((i) => i.label ?? i.type)).toEqual(["the", "ten", "separator"]);
    items[0]?.click?.({} as never, undefined, {} as never);
    expect(replace).toHaveBeenCalledWith("the");
  });
});

describe("textMenuOpener", () => {
  const opener = () => {
    const shown: string[][] = [];
    let close = () => {};
    const show = textMenuOpener(
      async () => false,
      (items, _at, closed) => {
        shown.push(items.flatMap((i) => (i.role ? [i.role] : [])));
        close = closed;
      },
      () => {},
    );
    return { show, shown, close: () => close() };
  };

  it("one menu at a time: none while one is open, the next once it is closed", async () => {
    const o = opener();
    await Promise.all([o.show(field()), o.show(field())]);
    await o.show(field());
    expect(o.shown).toHaveLength(1);
    o.close();
    await o.show(field());
    expect(o.shown).toHaveLength(2);
  });

  it("a right-click that opens no menu never swallows the next one", async () => {
    const o = opener();
    const off = field({ isEditable: false, disabled: true });
    const ro = field({ isEditable: false, editFlags: { ...flags(false), canCopy: true } });
    // both arrive before the first one's clipboard read has answered
    await Promise.all([o.show(off), o.show(ro)]);
    expect(o.shown).toHaveLength(1);
  });
});

describe("opensMenu", () => {
  const k = (key: string, o: Partial<Parameters<typeof opensMenu>[0]> = {}) =>
    opensMenu({
      type: "keyDown",
      key,
      shift: false,
      control: false,
      alt: false,
      meta: false,
      isAutoRepeat: false,
      ...o,
    });
  it("Shift+F10 and the context-menu key, on key down only", () => {
    expect(k("F10", { shift: true })).toBe(true);
    expect(k("ContextMenu")).toBe(true);
    expect(k("F10")).toBe(false);
    expect(k("F10", { shift: true, meta: true })).toBe(false);
    expect(k("ContextMenu", { type: "keyUp" })).toBe(false);
  });
  it("not a held key's repeats: holding Shift+F10 opens one menu", () => {
    expect(k("F10", { shift: true, isAutoRepeat: true })).toBe(false);
    expect(k("ContextMenu", { isAutoRepeat: true })).toBe(false);
  });
});
