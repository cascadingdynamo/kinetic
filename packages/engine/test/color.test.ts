import { describe, expect, it } from "vitest";
import { formatColor, lerpColor, parseColor } from "../src/color.js";

describe("color", () => {
  it("parses", () => {
    expect(parseColor("#22D3A6")).toEqual([34, 211, 166, 255]);
    expect(parseColor("#22d3a680")).toEqual([34, 211, 166, 128]);
    expect(parseColor("red")).toBeNull();
    expect(parseColor("#fff")).toBeNull();
  });
  it("formats", () => {
    expect(formatColor([34, 211, 166, 255])).toBe("#22d3a6");
    expect(formatColor([255, 0, 0, 128])).toBe("#ff000080");
  });
  it("lerps", () => {
    expect(lerpColor("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(lerpColor("#ff000000", "#ff0000ff", 0.5)).toBe("#ff000080");
  });
  it("throws naming the bad value", () => {
    expect(() => lerpColor("#000000", "nope", 0.5)).toThrow(/"nope"/);
    expect(() => lerpColor("bad", "#000000", 0.5)).toThrow(/"bad"/);
  });
});
