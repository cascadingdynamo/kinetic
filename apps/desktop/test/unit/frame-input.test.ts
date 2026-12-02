/** What the Preview's frame editor accepts (#29): frames, m:ss.ff timecode and seconds, clamped. */
import { describe, expect, it } from "vitest";
import { clampNumber, parseNumber } from "../../src/ui/look/kit/NumberField.js";
import { formatTime } from "../../src/ui/panels/preview/clock.js";
import { parseFrameInput } from "../../src/ui/panels/preview/frame-input.js";

const at30 = (text: string) => parseFrameInput(text, { fps: 30, last: 4499 });

describe("parseFrameInput", () => {
  it("reads a frame number", () => {
    expect(at30("120")).toBe(120);
    expect(at30(" 120 ")).toBe(120);
    expect(at30("0")).toBe(0);
  });

  it("refuses a fractional frame number instead of rounding it (time is whole frames)", () => {
    expect(at30("12.4")).toBeUndefined();
    expect(at30("12.6")).toBeUndefined();
    expect(at30("12.0")).toBeUndefined();
  });

  it("refuses a comma, so 1,000 never means frame 1", () => {
    for (const bad of ["12,6", "1,000", "2,5s", "0:02,10"]) expect(at30(bad), bad).toBeUndefined();
  });

  it("clamps to the project's frames", () => {
    expect(at30("9999")).toBe(4499);
    expect(at30("-5")).toBe(0);
    expect(at30("4499")).toBe(4499);
    expect(at30("1:00:00")).toBeUndefined();
    expect(at30("59:00")).toBe(4499);
  });

  it("reads m:ss.ff timecode, as the readout shows it", () => {
    expect(at30("1:23.10")).toBe(83 * 30 + 10);
    expect(at30("0:02")).toBe(60);
    expect(at30("1:23")).toBe(83 * 30);
    expect(at30("1:23.5")).toBe(83 * 30 + 5);
    expect(at30("0:00.00")).toBe(0);
  });

  it("refuses a timecode with seconds past 59 or frames past the second", () => {
    expect(at30("1:60")).toBeUndefined();
    expect(at30("0:01.30")).toBeUndefined();
    expect(at30("0:01.29")).toBe(59);
    expect(at30("1:2:3")).toBeUndefined();
    expect(at30(":12")).toBeUndefined();
  });

  it("reads seconds with an s", () => {
    expect(at30("2s")).toBe(60);
    expect(at30("2 s")).toBe(60);
    expect(at30("2S")).toBe(60);
    expect(at30("2.5s")).toBe(75);
    expect(at30("0.5s")).toBe(15);
    expect(at30("999s")).toBe(4499);
  });

  it("refuses anything else", () => {
    for (const bad of ["", "  ", "s", "2x", "abc", "12f", "1e3", "Infinity", "0x10", "--1", "1:2x"])
      expect(at30(bad), bad).toBeUndefined();
  });

  it("uses whole frames per second for timecode, as formatTime does (29.97 counts 30)", () => {
    const o = { fps: 29.97, last: 9000 };
    expect(parseFrameInput("0:01.00", o)).toBe(30);
    expect(parseFrameInput("1s", o)).toBe(30);
  });

  it("reads back every frame the readout's timecode shows", () => {
    for (const fps of [24, 25, 30, 60])
      for (const f of [0, 1, fps - 1, fps, 59 * fps + 3, 61 * fps + fps - 1])
        expect(parseFrameInput(formatTime(f, fps), { fps, last: 100_000 }), `${f} at ${fps}`).toBe(
          f,
        );
  });

  it("a project with one frame has only frame 0", () => {
    expect(parseFrameInput("5", { fps: 30, last: 0 })).toBe(0);
  });
});

describe("NumberField's parsing and clamping (what the frame editor is built on)", () => {
  it("clampNumber keeps a number inside min..max", () => {
    expect(clampNumber(5, 0, 10)).toBe(5);
    expect(clampNumber(-1, 0, 10)).toBe(0);
    expect(clampNumber(11, 0, 10)).toBe(10);
  });
  it("parseNumber clamps, and refuses what is not a number", () => {
    expect(parseNumber("12", 0, 10)).toBe(10);
    expect(parseNumber("1,5")).toBe(1.5);
    expect(parseNumber("")).toBeUndefined();
    expect(parseNumber("x")).toBeUndefined();
  });
});
