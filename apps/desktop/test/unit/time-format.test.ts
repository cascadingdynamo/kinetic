/** The time format setting's one formatter and the parser Go to frame uses (#53, #29). */
import { describe, expect, it } from "vitest";
import {
  formatTime,
  parseTime,
  TIME_FORMATS,
  type TimeFormat,
  timeChars,
} from "../../src/shared/time-format.js";
import { clampNumber, parseNumber } from "../../src/ui/look/kit/NumberField.js";

const HOUR = (fps: number) => 3600 * fps;

describe("formatTime", () => {
  it("seconds: two decimals and an s", () => {
    expect(formatTime(0, 30, "seconds")).toBe("0.00s");
    expect(formatTime(45, 30, "seconds")).toBe("1.50s");
    expect(formatTime(1, 24, "seconds")).toBe("0.04s");
    expect(formatTime(36, 24, "seconds")).toBe("1.50s");
    expect(formatTime(1, 60, "seconds")).toBe("0.02s");
    expect(formatTime(90, 60, "seconds")).toBe("1.50s");
  });

  it("seconds past one hour keep counting seconds", () => {
    expect(formatTime(HOUR(30) + 45, 30, "seconds")).toBe("3601.50s");
    expect(formatTime(HOUR(24) + 12, 24, "seconds")).toBe("3600.50s");
    expect(formatTime(HOUR(60) + 30, 60, "seconds")).toBe("3600.50s");
  });

  it("timecode: hh:mm:ss:ff, frames into the second", () => {
    expect(formatTime(0, 30, "timecode")).toBe("00:00:00:00");
    expect(formatTime(45, 30, "timecode")).toBe("00:00:01:15");
    expect(formatTime(23, 24, "timecode")).toBe("00:00:00:23");
    expect(formatTime(24 * 75 + 2, 24, "timecode")).toBe("00:01:15:02");
    expect(formatTime(59, 60, "timecode")).toBe("00:00:00:59");
    expect(formatTime(HOUR(30) + 30 * 62 + 4, 30, "timecode")).toBe("01:01:02:04");
    expect(formatTime(HOUR(24), 24, "timecode")).toBe("01:00:00:00");
    expect(formatTime(HOUR(60) * 2 + 61, 60, "timecode")).toBe("02:00:01:01");
  });

  it("frames: the frame number", () => {
    expect(formatTime(0, 30, "frames")).toBe("0");
    expect(formatTime(45, 24, "frames")).toBe("45");
    expect(formatTime(HOUR(60) + 1, 60, "frames")).toBe("216001");
  });

  it("counts whole frames per second (29.97 counts 30), never a negative or fractional frame", () => {
    expect(formatTime(30, 29.97, "timecode")).toBe("00:00:01:00");
    expect(formatTime(30, 29.97, "seconds")).toBe("1.00s");
    expect(formatTime(-5, 30, "frames")).toBe("0");
    expect(formatTime(1.4, 30, "frames")).toBe("1");
  });

  it("a ruler label drops the decimals of a whole second only, so sub-second labels keep one width", () => {
    expect(formatTime(60, 30, "seconds", "label")).toBe("2s");
    expect(formatTime(45, 30, "seconds", "label")).toBe("1.50s");
    // frame labels side by side (zoomed in far): 8.80s next to 8.83s, not 8.8s
    expect(formatTime(264, 30, "seconds", "label")).toBe("8.80s");
    expect(formatTime(265, 30, "seconds", "label")).toBe("8.83s");
    expect(formatTime(60, 30, "timecode", "label")).toBe("00:00:02:00");
    expect(formatTime(60, 30, "frames", "label")).toBe("60");
  });

  it("holds room for the widest time up to the last frame", () => {
    expect(timeChars(449, 30, "seconds")).toBe("14.97s".length);
    expect(timeChars(299, 30, "seconds")).toBe("9.97s".length);
    expect(timeChars(449, 30, "frames")).toBe(3);
    expect(timeChars(449, 30, "timecode")).toBe(11);
    for (const f of TIME_FORMATS)
      for (const n of [0, 1, 29, 30, 299, 300, 449])
        expect(formatTime(n, 30, f).length, `${f} ${n}`).toBeLessThanOrEqual(timeChars(449, 30, f));
  });
});

const at30 = (text: string) => parseTime(text, 30, 4499);

describe("parseTime", () => {
  it("reads each format's own text back to its frame", () => {
    expect(parseTime("1.5s", 30, 4499)).toBe(45);
    expect(parseTime("00:00:01:15", 30, 4499)).toBe(45);
    expect(parseTime("45", 30, 4499)).toBe(45);
  });

  it("reads back every frame each format shows, at 24, 30 and 60 fps, past an hour too", () => {
    for (const fps of [24, 25, 30, 60])
      for (const f of [0, 1, fps - 1, fps, 59 * fps + 3, 61 * fps + fps - 1, HOUR(fps) + 7])
        for (const format of TIME_FORMATS)
          expect(
            parseTime(formatTime(f, fps, format), fps, HOUR(fps) * 2),
            `${format} ${f} at ${fps}`,
          ).toBe(f);
  });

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
    for (const bad of ["12,6", "1,000", "2,5s", "0:02,10", "00:00:01,15"])
      expect(at30(bad), bad).toBeUndefined();
  });

  it("clamps to the project's frames", () => {
    expect(at30("9999")).toBe(4499);
    expect(at30("-5")).toBe(0);
    expect(at30("4499")).toBe(4499);
    expect(at30("1:00:00")).toBeUndefined();
    expect(at30("59:00")).toBe(4499);
    expect(at30("01:00:00:00")).toBe(4499);
  });

  // One rule (as Go to frame): malformed text is refused; a well-formed time that is negative or
  // past the end clamps to 0..last, in every format. A field past its range (ss 60, ff 30 at
  // 30 fps) is not a time at all, so it stays refused.
  it("clamps a well-formed time that is negative or past the end, in every format", () => {
    const cases: [string, number][] = [
      ["-1", 0],
      ["+3", 3],
      ["4500", 4499],
      ["-1s", 0],
      ["-0.5s", 0],
      ["-2 s", 0],
      ["+1s", 30],
      ["9999.5s", 4499],
      ["-00:00:01:00", 0],
      ["-00:00:00:00", 0],
      ["+00:00:01:00", 30],
      ["99:00:00:00", 4499],
      ["-0:02", 0],
      ["-1:23.10", 0],
      ["+0:02", 60],
      ["999:00", 4499],
    ];
    for (const [text, frame] of cases) expect(at30(text), text).toBe(frame);
    for (const format of TIME_FORMATS)
      expect(at30(`-${formatTime(45, 30, format)}`), format).toBe(0);
    for (const format of TIME_FORMATS)
      expect(parseTime(formatTime(4000, 30, format), 30, 449), format).toBe(449);
  });

  it("refuses a sign that is not in front, or two of them", () => {
    for (const bad of ["1-s", "--1s", "+-1", "00:-1:00:00", "0:-2", "- ", "-s", "-:02", "1s-"])
      expect(at30(bad), bad).toBeUndefined();
  });

  it("reads hh:mm:ss:ff timecode, and refuses minutes or seconds past 59 or frames past the second", () => {
    expect(at30("00:01:23:10")).toBe(83 * 30 + 10);
    expect(at30("0:0:2:0")).toBe(60);
    expect(at30("00:00:01:29")).toBe(59);
    expect(at30("00:00:01:30")).toBeUndefined();
    expect(at30("00:00:60:00")).toBeUndefined();
    expect(at30("00:60:00:00")).toBeUndefined();
    expect(at30("00:00:01:15:00")).toBeUndefined();
  });

  it("still reads m:ss.ff, the readout's format before the setting", () => {
    expect(at30("1:23.10")).toBe(83 * 30 + 10);
    expect(at30("0:02")).toBe(60);
    expect(at30("1:23")).toBe(83 * 30);
    expect(at30("1:23.5")).toBe(83 * 30 + 5);
    expect(at30("0:00.00")).toBe(0);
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

  it("uses whole frames per second (29.97 counts 30)", () => {
    expect(parseTime("00:00:01:00", 29.97, 9000)).toBe(30);
    expect(parseTime("1s", 29.97, 9000)).toBe(30);
  });

  it("a project with one frame has only frame 0", () => {
    expect(parseTime("5", 30, 0)).toBe(0);
  });

  it("every format is a known one", () => {
    const all: TimeFormat[] = ["seconds", "timecode", "frames"];
    expect([...TIME_FORMATS]).toEqual(all);
  });
});

describe("NumberField's parsing and clamping (what parseTime is built on)", () => {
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
