/**
 * ColorField: the markup a screen reader meets, and its rules (color-field-logic.ts): typing a
 * hex code, Enter, blur and Esc, an outside change, the alpha, and the picker's one-gesture
 * session. The real window's keys and pointer are pinned in app-look.test.ts.
 */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { userText } from "../../src/shared/strings/index.js";
import { ColorField } from "../../src/ui/look/kit/ColorField.js";
import {
  alphaByte,
  alphaPercent,
  escapeHex,
  HEX_IDLE,
  pickerSession,
  readColor,
  settleHex,
  typeHex,
  withAlphaPercent,
  withPicked,
} from "../../src/ui/look/kit/color-field-logic.js";

const render = (value: string) =>
  renderToStaticMarkup(h(ColorField, { name: userText("Fill"), value, onChange: () => {} }));

describe("ColorField markup", () => {
  it("is a named group with a named swatch, hex box and alpha field", () => {
    const html = render("#ff6a4d");
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Fill"');
    expect(html).toContain('aria-label="Pick Colour"');
    expect(html).toContain('aria-label="Hex Colour"');
    expect(html).toContain("Alpha");
  });
  it("shows the code as kept and alpha 100% for an opaque colour", () => {
    const html = render("#FF6A4D");
    expect(html).toContain('value="#ff6a4d"');
    expect(html).toContain('value="100"');
  });
  it("shows #rrggbbaa and the alpha as a percent for a see-through colour", () => {
    const html = render("#2a6df480");
    expect(html).toContain('value="#2a6df480"');
    expect(html).toContain('value="50"');
    expect(html).toContain('type="color"');
    expect(html).toContain('value="#2a6df4"');
  });
  it("holds the one error line's room with no error, and marks nothing invalid", () => {
    const html = render("#ff6a4d");
    expect(html.match(/k-colorfield-error/g)).toHaveLength(1);
    expect(html).not.toContain("aria-invalid");
  });
  it("gives the alpha no name column of its own", () => {
    expect(render("#ff6a4d")).toContain("k-inline-num--compact");
  });
});

describe("the hex box", () => {
  const value = "#ff6a4d";
  it("typing makes a draft, not yet wrong", () => {
    expect(typeHex("#12")).toEqual({ draft: "#12", invalid: false });
  });
  it("Enter or leaving keeps a colour as the engine writes it", () => {
    expect(settleHex(typeHex("#00FF00"), value)).toEqual({ state: HEX_IDLE, commit: "#00ff00" });
    expect(settleHex(typeHex(" #00ff0080 "), value)).toEqual({
      state: HEX_IDLE,
      commit: "#00ff0080",
    });
    // alpha 100%, written long, is written short
    expect(settleHex(typeHex("#00ff00ff"), value).commit).toBe("#00ff00");
  });
  it("the value typed again commits nothing, and shows the value", () => {
    expect(settleHex(typeHex("#FF6A4D"), value)).toEqual({ state: HEX_IDLE, commit: undefined });
  });
  it("nothing typed settles to nothing", () => {
    expect(settleHex(HEX_IDLE, value)).toEqual({ state: HEX_IDLE, commit: undefined });
  });
  it("a code that is not a colour keeps the draft and is invalid", () => {
    for (const bad of ["red", "#12", "#gggggg", "ff6a4d", ""]) {
      const r = settleHex(typeHex(bad), value);
      expect(r.commit, bad).toBeUndefined();
      expect(r.state, bad).toEqual({ draft: bad, invalid: true });
    }
  });
  it("Esc puts back the last kept colour and clears the flag", () => {
    const bad = settleHex(typeHex("#12"), value).state;
    expect(escapeHex(bad)).toEqual({ state: HEX_IDLE, handled: true });
    expect(escapeHex(typeHex("#12"))).toEqual({ state: HEX_IDLE, handled: true });
  });
  it("Esc with nothing to undo is not the field's", () => {
    expect(escapeHex(HEX_IDLE).handled).toBe(false);
  });
});

describe("alpha and the picker", () => {
  it("alpha is a percent shown, a byte kept, and 100% writes the short form", () => {
    expect(alphaPercent(255)).toBe(100);
    expect(alphaPercent(128)).toBe(50);
    expect(alphaByte(50)).toBe(128);
    for (let p = 0; p <= 100; p++) expect(alphaPercent(alphaByte(p))).toBe(p);
    expect(withAlphaPercent(readColor("#2a6df4"), 50)).toBe("#2a6df480");
    expect(withAlphaPercent(readColor("#2a6df480"), 100)).toBe("#2a6df4");
  });
  it("the picker changes RGB and keeps the alpha", () => {
    expect(withPicked(readColor("#2a6df480"), "#102030")).toBe("#10203080");
    expect(withPicked(readColor("#2a6df4"), "nonsense")).toBeUndefined();
  });
  it("one session: start once, end once, whatever happens between", () => {
    const start = vi.fn();
    const end = vi.fn();
    const s = pickerSession({ start, end });
    s.end(); // nothing open: nothing to end
    expect(end).not.toHaveBeenCalled();
    s.input();
    s.input();
    s.input();
    expect(start).toHaveBeenCalledTimes(1);
    s.end(); // the picker's change
    s.end(); // the blur after it
    expect(end).toHaveBeenCalledTimes(1);
    expect(end).toHaveBeenCalledWith(true);
    s.input(); // the next session starts again
    expect(start).toHaveBeenCalledTimes(2);
  });
});
