/**
 * The topmost open dialog takes the keyboard when focus would otherwise land on the page
 * (`focusTopDialog`, kit/Dialog.tsx): the one shown last, not the last in the page, and in it the
 * autofocus control, else its first control, else the dialog itself.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { focusTopDialog } from "../../src/ui/look/kit/Dialog.js";

const doc = { activeElement: null as unknown };
class El {
  focus() {
    doc.activeElement = this;
  }
}
/** A dialog: open, modal or not, shown n-th, holding its own controls by selector. */
class FakeDialog extends El {
  constructor(
    readonly order: number,
    readonly modal = true,
    readonly held: Record<string, El> = {},
  ) {
    super();
  }
  get dataset() {
    return { openOrder: String(this.order) };
  }
  matches(sel: string) {
    return sel === ":modal" && this.modal;
  }
  querySelector(sel: string) {
    return Object.entries(this.held).find(([k]) => sel.startsWith(k))?.[1] ?? null;
  }
  contains(el: unknown) {
    return el === this || Object.values(this.held).includes(el as El);
  }
}
const page = (...dialogs: FakeDialog[]) => ({ querySelectorAll: () => dialogs });

describe("focusTopDialog", () => {
  beforeEach(() => {
    vi.stubGlobal("document", doc);
    doc.activeElement = null;
  });
  afterEach(() => vi.unstubAllGlobals());

  it("a nested dialog closed and its opener gone: the one shown last of those still open takes it", () => {
    const done = new El();
    const settings = new FakeDialog(1, true, { "[data-autofocus]": done });
    // shown before Settings but later in the page (the top layer is not page order)
    const crash = new FakeDialog(0, true, { "[data-autofocus]": new El() });
    expect(focusTopDialog(page(settings, crash) as unknown as ParentNode)).toBe(true);
    expect(doc.activeElement).toBe(done);
  });

  it("no autofocus control: its first control, else the dialog itself", () => {
    const first = new El();
    const plain = new FakeDialog(3, true, { button: first });
    expect(focusTopDialog(page(plain) as unknown as ParentNode)).toBe(true);
    expect(doc.activeElement).toBe(first);
    const empty = new FakeDialog(4);
    expect(focusTopDialog(page(empty) as unknown as ParentNode)).toBe(true);
    expect(doc.activeElement).toBe(empty);
  });

  it("no open modal dialog: nothing takes it", () => {
    expect(focusTopDialog(page(new FakeDialog(1, false)) as unknown as ParentNode)).toBe(false);
    expect(focusTopDialog(page() as unknown as ParentNode)).toBe(false);
    expect(doc.activeElement).toBe(null);
  });
});
