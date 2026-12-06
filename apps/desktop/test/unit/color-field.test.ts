/**
 * ColorField: the markup a screen reader meets, and its rules (color-field-logic.ts): typing a
 * hex code, Enter, blur and Esc, an outside change, the alpha, and the picker's one-gesture
 * session. The real window's keys and pointer are pinned in app-look.test.ts.
 */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { userText } from "../../src/shared/strings/index.js";
import { ColorField, type ColorFieldProps } from "../../src/ui/look/kit/ColorField.js";
import {
  alphaByte,
  alphaPercent,
  blurHex,
  escapeHex,
  HEX_IDLE,
  pickerSession,
  readColor,
  rgbHex,
  settleHex,
  typeHex,
  withAlphaPercent,
  withPicked,
} from "../../src/ui/look/kit/color-field-logic.js";

const render = (value: string, extra: Partial<ColorFieldProps> = {}) =>
  renderToStaticMarkup(
    h(ColorField, { name: userText("Fill"), value, onChange: () => {}, ...extra }),
  );

describe("ColorField markup", () => {
  it("is a group named by its visible name, with a named swatch, hex box and alpha field", () => {
    const html = render("#ff6a4d");
    expect(html).toContain('role="group"');
    expect(html).toMatch(/aria-labelledby="([^"]+)-name"/);
    expect(html).toMatch(/id="[^"]+-name" class="k-inline-num-name">Fill</);
    expect(html).toContain('aria-label="Pick Color"');
    expect(html).toContain('aria-label="Hex Color"');
    expect(html).toContain("Alpha");
  });
  it("the hex box shows and takes #rrggbb only", () => {
    const html = render("#2a6df480");
    expect(html).toMatch(
      /class="k-colorfield-hex"[^>]*maxLength="7"|maxLength="7"[^>]*class="k-colorfield-hex"/,
    );
    expect(html).toContain('value="#2a6df4"');
    expect(html).not.toContain('value="#2a6df480"');
  });
  it("alphas that differ show the mixed mark in the alpha box, the hex as it is (review C1)", () => {
    const html = render("#ff6a4d80", { alphaMixed: true });
    expect(html).toContain('value="#ff6a4d"');
    expect(html).toContain('value="\u2013"');
    expect(html).not.toContain('value="50"');
  });
  it("shows alpha as a percent, and the opaque colour as 100", () => {
    expect(render("#FF6A4D")).toContain('value="100"');
    const half = render("#2a6df480");
    expect(half).toContain('value="50"');
    expect(half).toContain("--k-colorfield:#2a6df480");
  });
  it("the swatch is the picker's own colour input, RGB only", () => {
    const html = render("#2a6df480");
    expect(html).toContain('type="color"');
    expect(
      html.match(/type="color"[^>]*value="#2a6df4"|value="#2a6df4"[^>]*type="color"/),
    ).not.toBeNull();
  });
  it("gives the alpha no name column of its own, and reserves no error line", () => {
    const html = render("#ff6a4d");
    expect(html).toContain("k-inline-num--compact");
    expect(html).not.toContain("k-field-error");
    expect(html).not.toContain("aria-invalid");
    expect(html).not.toContain('role="alert"');
  });
  it("mixed: a split swatch and an empty hex box with a dash", () => {
    const html = render("#3a8dde", { mixed: true });
    expect(html).toContain("data-mixed");
    expect(html).toContain('placeholder="\u2013"'.replace("\u2013", "–"));
    expect(html).toMatch(
      /class="k-colorfield-hex"[^>]*value=""|value=""[^>]*class="k-colorfield-hex"/,
    );
  });
  it("disabled disables the parts", () => {
    const html = render("#ff6a4d", { disabled: true });
    expect(html).toContain("k-colorfield--disabled");
    expect(html.match(/disabled=""/g)?.length).toBeGreaterThanOrEqual(3);
  });
});

describe("the hex box", () => {
  const value = "#ff6a4d";
  it("typing makes a draft, not yet wrong", () => {
    expect(typeHex("#12")).toEqual({ draft: "#12", invalid: false });
  });
  it("shows and takes RGB only: #rrggbb", () => {
    expect(rgbHex(readColor("#2a6df480"))).toBe("#2a6df4");
    expect(rgbHex(readColor("#FF6A4D"))).toBe("#ff6a4d");
  });
  it("Enter or leaving keeps a colour as the engine writes it", () => {
    expect(settleHex(typeHex("#00FF00"), value)).toEqual({ state: HEX_IDLE, commit: "#00ff00" });
    expect(settleHex(typeHex(" #00ff00 "), value)).toEqual({ state: HEX_IDLE, commit: "#00ff00" });
  });
  it("a missing # is added", () => {
    expect(settleHex(typeHex("00ff00"), value).commit).toBe("#00ff00");
  });
  it("keeps the value's alpha: alpha is the % field's", () => {
    expect(settleHex(typeHex("#00ff00"), "#ff6a4d80")).toEqual({
      state: HEX_IDLE,
      commit: "#00ff0080",
    });
  });
  it("the value's own RGB typed again commits nothing", () => {
    expect(settleHex(typeHex("#FF6A4D"), value)).toEqual({ state: HEX_IDLE, commit: undefined });
    expect(settleHex(typeHex("#ff6a4d"), "#ff6a4d80")).toEqual({
      state: HEX_IDLE,
      commit: undefined,
    });
  });
  it("a mixed field keeps a typed code even when it is the first value's own (review C1)", () => {
    // the value is one clip's; the others differ, so the same code is still a change for them
    expect(settleHex(typeHex("#FF6A4D"), value, true)).toEqual({
      state: HEX_IDLE,
      commit: "#ff6a4d",
    });
    expect(blurHex(typeHex("#ff6a4d"), value, true).commit).toBe("#ff6a4d");
  });
  it("nothing typed settles to nothing", () => {
    expect(settleHex(HEX_IDLE, value)).toEqual({ state: HEX_IDLE, commit: undefined });
  });
  it("a code that is not a colour keeps the draft and is invalid", () => {
    // eight digits are not taken: alpha is not typed here
    for (const bad of ["red", "#12", "#gggggg", "#ff6a4d80", ""]) {
      const r = settleHex(typeHex(bad), value);
      expect(r.commit, bad).toBeUndefined();
      expect(r.state, bad).toEqual({ draft: bad, invalid: true });
    }
  });
  it("leaving the box keeps a good code, as InlineNumber does", () => {
    expect(blurHex(typeHex("#00FF00"), value)).toEqual({ state: HEX_IDLE, commit: "#00ff00" });
    expect(blurHex(typeHex("00ff00"), "#ff6a4d80").commit).toBe("#00ff0080");
  });
  it("leaving the box with a bad code drops the draft quietly: no flag, no tip", () => {
    for (const bad of ["red", "#12", "#ff6a4d80", ""])
      expect(blurHex(typeHex(bad), value), bad).toEqual({ state: HEX_IDLE, commit: undefined });
    // Enter is where a bad code is told about
    expect(settleHex(typeHex("#12"), value).state.invalid).toBe(true);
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
