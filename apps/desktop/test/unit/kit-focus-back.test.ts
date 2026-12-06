/**
 * Giving the focus back (kit/focus-modality.ts): to the opener when it can take it, else to the
 * shell's fallback (`setFocusFallback`), never left on the page's body; and when the focus counts
 * as moved on (`whenFocusMovesOn`): a parked focus and the main region's tabindex (shell/
 * focus-main.ts) outlast the window going away and back, not a script's blur. The real window is
 * `test/integration/app-palette.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  giveFocusBack,
  isParkedFocus,
  setFocusFallback,
} from "../../src/ui/look/kit/focus-modality.js";
import { focusMain } from "../../src/ui/shell/focus-main.js";

/** A focus event as the listeners read it. */
type FocusEv = { target: unknown; relatedTarget: unknown };
type Listener = (e: FocusEv) => void;
/** Something that hears focus events (an element, the page). */
class Hears {
  readonly heard: Record<string, Listener[]> = {};
  addEventListener(type: string, f: Listener) {
    if (!this.heard[type]) this.heard[type] = [];
    this.heard[type].push(f);
  }
  removeEventListener(type: string, f: Listener) {
    this.heard[type] = (this.heard[type] ?? []).filter((g) => g !== f);
  }
  fire(type: string, e: FocusEv) {
    for (const f of [...(this.heard[type] ?? [])]) f(e);
  }
  listening(type: string) {
    return (this.heard[type] ?? []).length;
  }
}
/** A page: its body, what has the focus, and its main region. */
class FakeDoc extends Hears {
  body: unknown = null;
  activeElement: unknown = null;
  main: FakeEl | null = null;
  querySelector(sel: string) {
    return sel === "main.k-dock" ? this.main : null;
  }
}
const doc = new FakeDoc();
/** An element of that page; `focus()` works only while it is in the page and enabled. A move of
    the focus says where it went (`relatedTarget`), as the browser's does. */
class FakeEl extends Hears {
  // an HTML element by what it is (isHTMLElement), as one of any window
  readonly nodeType = 1;
  readonly namespaceURI = "http://www.w3.org/1999/xhtml";
  isConnected = true;
  disabled = false;
  readonly ownerDocument = doc;
  readonly attrs = new Map<string, string>();
  focus() {
    if (!this.isConnected || this.disabled) return;
    const was = doc.activeElement;
    if (was === this) return;
    doc.activeElement = this;
    if (was instanceof FakeEl) was.fire("focusout", { target: was, relatedTarget: this });
    doc.fire("focusin", { target: this, relatedTarget: was });
  }
  set tabIndex(n: number) {
    this.attrs.set("tabindex", String(n));
  }
  hasAttribute(name: string) {
    return this.attrs.has(name);
  }
  removeAttribute(name: string) {
    this.attrs.delete(name);
  }
}
/** The window goes to the background: the focused element keeps the page's focus and hears a
    focusout that names nowhere. */
function windowAway() {
  const el = doc.activeElement as FakeEl;
  el.fire("focusout", { target: el, relatedTarget: null });
}
/** The window comes back: the focus comes back to the element that had it. */
function windowBack() {
  doc.fire("focusin", { target: doc.activeElement, relatedTarget: null });
}
/** A script's `blur()`: the focus goes to the page itself, and the focusout names nowhere. */
function blurToPage() {
  const el = doc.activeElement as FakeEl;
  doc.activeElement = doc.body;
  el.fire("focusout", { target: el, relatedTarget: null });
}

describe("giveFocusBack", () => {
  let offs: (() => void)[] = [];
  beforeEach(() => {
    vi.stubGlobal("HTMLElement", FakeEl);
    vi.stubGlobal("document", doc);
    doc.body = new FakeEl();
    doc.activeElement = doc.body;
    doc.heard.focusin = [];
  });
  afterEach(() => {
    for (const off of offs) off();
    offs = [];
    vi.unstubAllGlobals();
  });

  it("gives it back to the opener when it can take it; the fallback is not asked", () => {
    const fallback = vi.fn(() => true);
    offs.push(setFocusFallback(fallback));
    const opener = new FakeEl();
    expect(giveFocusBack(opener)).toBe(true);
    expect(doc.activeElement).toBe(opener);
    expect(fallback).not.toHaveBeenCalled();
  });

  it("an opener that is gone, can't take it, or was the body: the fallback takes it", () => {
    const fallback = vi.fn(() => true);
    offs.push(setFocusFallback(fallback));
    const gone = new FakeEl();
    gone.isConnected = false;
    const disabled = new FakeEl();
    disabled.disabled = true;
    for (const el of [gone, disabled, doc.body, null]) expect(giveFocusBack(el)).toBe(true);
    expect(fallback).toHaveBeenCalledTimes(4);
  });

  // review F7: a window's fallback is its own; another window's focus is never moved
  it("an opener in another window: that window's fallback takes it, never main's", () => {
    const mainFallback = vi.fn(() => true);
    offs.push(setFocusFallback(mainFallback));
    const other = { body: null, activeElement: null };
    const otherFallback = vi.fn(() => true);
    offs.push(setFocusFallback(otherFallback, other as unknown as Document));
    const gone = Object.assign(new FakeEl(), { isConnected: false });
    Object.defineProperty(gone, "ownerDocument", { value: other });
    expect(giveFocusBack(gone)).toBe(true);
    expect(otherFallback).toHaveBeenCalledOnce();
    expect(mainFallback).not.toHaveBeenCalled();
    // a window with no fallback of its own: nothing takes it, main's focus stays
    const third = Object.assign(new FakeEl(), { isConnected: false });
    Object.defineProperty(third, "ownerDocument", { value: { body: null } });
    expect(giveFocusBack(third)).toBe(false);
    expect(mainFallback).not.toHaveBeenCalled();
  });

  it("with no fallback set, says nothing took it", () => {
    const gone = new FakeEl();
    gone.isConnected = false;
    expect(giveFocusBack(gone)).toBe(false);
  });

  it("taking a fallback away leaves a newer one in place", () => {
    const first = vi.fn(() => true);
    const second = vi.fn(() => true);
    const offFirst = setFocusFallback(first);
    offs.push(setFocusFallback(second));
    offFirst(); // the older one's off must not remove the newer one
    giveFocusBack(null);
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    offs.pop()?.();
    expect(giveFocusBack(null)).toBe(false);
  });

  it("what the fallback focused is parked: a later restore is not", () => {
    const region = new FakeEl();
    offs.push(setFocusFallback(() => (region.focus(), true)));
    expect(giveFocusBack(null)).toBe(true);
    expect(isParkedFocus(region)).toBe(true);
    const opener = new FakeEl();
    giveFocusBack(opener);
    expect(isParkedFocus(opener)).toBe(false);
    expect(isParkedFocus(region)).toBe(false);
    expect(isParkedFocus(null)).toBe(false);
  });

  it("a restore that works stops watching the parked focus", () => {
    const region = new FakeEl();
    offs.push(setFocusFallback(() => (region.focus(), true)));
    giveFocusBack(null);
    expect(region.listening("focusout")).toBe(1);
    // the region goes from the page without a focus event (removed), then a restore works
    region.isConnected = false;
    doc.activeElement = doc.body;
    expect(giveFocusBack(new FakeEl())).toBe(true);
    expect(region.listening("focusout")).toBe(0);
  });

  it("a parked focus stops being parked when it leaves that element", () => {
    const region = new FakeEl();
    offs.push(setFocusFallback(() => (region.focus(), true)));
    giveFocusBack(null);
    expect(isParkedFocus(region)).toBe(true);
    new FakeEl().focus(); // the user moves on
    expect(isParkedFocus(region)).toBe(false);
  });

  it("the window going away and coming back leaves a parked focus parked", () => {
    const region = new FakeEl();
    offs.push(
      setFocusFallback(() => {
        region.focus();
        return true;
      }),
    );
    giveFocusBack(null);
    windowAway();
    windowBack();
    expect(isParkedFocus(region)).toBe(true);
    // and the user moving on afterwards still ends it
    new FakeEl().focus();
    expect(isParkedFocus(region)).toBe(false);
  });

  it("a script's blur to the page ends it at the next focus anywhere else", () => {
    const region = new FakeEl();
    offs.push(
      setFocusFallback(() => {
        region.focus();
        return true;
      }),
    );
    giveFocusBack(null);
    blurToPage();
    expect(isParkedFocus(region)).toBe(true); // nothing has the focus yet
    new FakeEl().focus();
    expect(isParkedFocus(region)).toBe(false);
    expect(doc.listening("focusin")).toBe(0); // stopped listening once it ended
  });
});

describe("focusMain: the main region's tabindex lasts only while it holds the focus", () => {
  beforeEach(() => {
    vi.stubGlobal("HTMLElement", FakeEl);
    doc.body = new FakeEl();
    doc.activeElement = doc.body;
    doc.heard.focusin = [];
    doc.main = new FakeEl();
  });
  afterEach(() => vi.unstubAllGlobals());
  const main = () => doc.main as FakeEl;
  const focusIt = () => focusMain(doc as unknown as Document);

  it("takes the focus with a tabindex, which goes once the focus moves on", () => {
    expect(focusIt()).toBe(true);
    expect(main().hasAttribute("tabindex")).toBe(true);
    new FakeEl().focus();
    expect(main().hasAttribute("tabindex")).toBe(false);
  });

  it("keeps it while the window is away: the focus comes back to the region", () => {
    focusIt();
    windowAway();
    windowBack();
    expect(main().hasAttribute("tabindex")).toBe(true);
    new FakeEl().focus();
    expect(main().hasAttribute("tabindex")).toBe(false);
  });

  it("a script's blur to the page: the tabindex goes at the next focus anywhere else", () => {
    focusIt();
    blurToPage();
    new FakeEl().focus();
    expect(main().hasAttribute("tabindex")).toBe(false);
  });

  it("no main region: nothing takes it", () => {
    doc.main = null;
    expect(focusIt()).toBe(false);
  });
});
