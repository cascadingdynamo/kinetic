/**
 * Giving the focus back (kit/focus-modality.ts): to the opener when it can take it, else to the
 * shell's fallback (`setFocusFallback`), never left on the page's body. The real window is
 * `test/integration/app-palette.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  giveFocusBack,
  isParkedFocus,
  setFocusFallback,
} from "../../src/ui/look/kit/focus-modality.js";

/** A page: its body and what has the focus. */
const doc = { body: null as unknown, activeElement: null as unknown };
/** An element of that page; `focus()` works only while it is in the page and enabled. */
class FakeEl {
  isConnected = true;
  disabled = false;
  readonly ownerDocument = doc;
  readonly heard: Record<string, (() => void)[]> = {};
  focus() {
    if (!this.isConnected || this.disabled) return;
    const was = doc.activeElement;
    doc.activeElement = this;
    if (was instanceof FakeEl && was !== this) was.fire("focusout");
  }
  addEventListener(type: string, f: () => void) {
    if (!this.heard[type]) this.heard[type] = [];
    this.heard[type].push(f);
  }
  fire(type: string) {
    const fs = this.heard[type] ?? [];
    this.heard[type] = [];
    for (const f of fs) f();
  }
}

describe("giveFocusBack", () => {
  let offs: (() => void)[] = [];
  beforeEach(() => {
    vi.stubGlobal("HTMLElement", FakeEl);
    vi.stubGlobal("document", doc);
    doc.body = new FakeEl();
    doc.activeElement = doc.body;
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

  it("a parked focus stops being parked when it leaves that element", () => {
    const region = new FakeEl();
    offs.push(setFocusFallback(() => (region.focus(), true)));
    giveFocusBack(null);
    expect(isParkedFocus(region)).toBe(true);
    new FakeEl().focus(); // the user moves on
    expect(isParkedFocus(region)).toBe(false);
  });
});
