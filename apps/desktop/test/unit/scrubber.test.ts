/** The Scrubber's maths (kit/scrubber-math.ts): pointer to frame, keys, the range, the ruler's ticks. */
import { describe, expect, it } from "vitest";
import { formatTime } from "../../src/shared/time-format.js";
import {
  clampRange,
  frameAt,
  frameAtIn,
  LABEL_GAP_PX,
  labelsClear,
  nearerBracket,
  rulerMarks,
  scrubberKey,
  TICK_GAP_PX,
} from "../../src/ui/look/kit/scrubber-math.js";

describe("frameAt: where the pointer is, as a whole frame", () => {
  it("maps x across the ruler to 0..last, rounded to the nearest frame", () => {
    expect(frameAt(0, 0, 450, 449)).toBe(0);
    expect(frameAt(450, 0, 450, 449)).toBe(449);
    expect(frameAt(225, 0, 450, 449)).toBe(225);
    expect(frameAt(100.4, 100, 450, 449)).toBe(0);
    expect(frameAt(101, 100, 449, 449)).toBe(1);
  });
  it("clamps outside the ruler, and a ruler with no width or one frame gives 0 or the value", () => {
    expect(frameAt(-50, 0, 450, 449)).toBe(0);
    expect(frameAt(9999, 0, 450, 449)).toBe(449);
    expect(frameAt(10, 0, 0, 449)).toBe(0);
    expect(frameAt(10, 0, 450, 0)).toBe(0);
  });
});

describe("scrubberKey", () => {
  const plain = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };
  const shift = { ...plain, shiftKey: true };
  it("arrows step one frame, Shift a second (the app's Shift+Right), Home and End the ends", () => {
    expect(scrubberKey("ArrowRight", plain, 10, 0, 449, 30)).toBe(11);
    expect(scrubberKey("ArrowLeft", plain, 10, 0, 449, 30)).toBe(9);
    expect(scrubberKey("ArrowRight", shift, 10, 0, 449, 30)).toBe(40);
    expect(scrubberKey("ArrowRight", shift, 10, 0, 449, 24)).toBe(34);
    expect(scrubberKey("ArrowLeft", shift, 40, 0, 449, 30)).toBe(10);
    expect(scrubberKey("Home", plain, 10, 0, 449, 30)).toBe(0);
    expect(scrubberKey("End", plain, 10, 0, 449, 30)).toBe(449);
  });
  it("PageUp and PageDown step a second, as Shift does", () => {
    expect(scrubberKey("PageUp", plain, 10, 0, 449, 30)).toBe(40);
    expect(scrubberKey("PageDown", plain, 40, 0, 449, 30)).toBe(10);
    expect(scrubberKey("PageDown", plain, 5, 0, 449, 30)).toBe(0);
  });
  it("stays inside min..max", () => {
    expect(scrubberKey("ArrowRight", shift, 445, 0, 449, 30)).toBe(449);
    expect(scrubberKey("ArrowLeft", plain, 3, 3, 449, 30)).toBe(3);
    expect(scrubberKey("Home", plain, 10, 5, 20, 30)).toBe(5);
  });
  it("leaves other keys and Ctrl, Alt or Meta chords to the app", () => {
    expect(scrubberKey("ArrowUp", plain, 10, 0, 449, 30)).toBeUndefined();
    expect(scrubberKey(" ", plain, 10, 0, 449, 30)).toBeUndefined();
    expect(scrubberKey("ArrowRight", { ...plain, ctrlKey: true }, 10, 0, 449, 30)).toBeUndefined();
    expect(scrubberKey("ArrowRight", { ...plain, altKey: true }, 10, 0, 449, 30)).toBeUndefined();
    expect(scrubberKey("ArrowRight", { ...plain, metaKey: true }, 10, 0, 449, 30)).toBeUndefined();
  });
});

describe("clampRange: in stays before out", () => {
  it("moves one end inside the frames, at least a frame from the other", () => {
    expect(clampRange("in", 50, { inPoint: 10, outPoint: 100 }, 449)).toEqual({
      inPoint: 50,
      outPoint: 100,
    });
    expect(clampRange("in", 120, { inPoint: 10, outPoint: 100 }, 449)).toEqual({
      inPoint: 99,
      outPoint: 100,
    });
    expect(clampRange("out", 5, { inPoint: 10, outPoint: 100 }, 449)).toEqual({
      inPoint: 10,
      outPoint: 11,
    });
    expect(clampRange("in", -4, { inPoint: 10, outPoint: 100 }, 449)).toEqual({
      inPoint: 0,
      outPoint: 100,
    });
    expect(clampRange("out", 9999, { inPoint: 10, outPoint: 100 }, 449)).toEqual({
      inPoint: 10,
      outPoint: 449,
    });
  });
});

describe("rulerMarks", () => {
  const marks = (last: number, fps: number, width: number, labelPx = 30) =>
    rulerMarks({ last, fps, width, labelPx });

  it("puts majors on whole seconds and labels on majors, every label with room for its text", () => {
    for (const [last, fps, width] of [
      [449, 30, 600],
      [449, 30, 200],
      [1439, 24, 900],
      [3599, 60, 1200],
      [30 * 3600 + 10, 30, 800],
    ] as const) {
      const m = marks(last, fps, width);
      const ppf = width / last;
      for (const f of m.major) expect(f % fps, `${f}`).toBe(0);
      for (const f of m.labels) expect(m.major, `${f}`).toContain(f);
      const gaps = m.labels.slice(1).map((f, i) => (f - (m.labels[i] as number)) * ppf);
      for (const g of gaps) expect(g).toBeGreaterThanOrEqual(30);
      for (const f of m.labels) expect(f * ppf + 30).toBeLessThanOrEqual(width);
      // minor ticks never closer than the gap, and every major is on one
      const minorGap = ((m.minor[1] ?? 0) - (m.minor[0] ?? 0)) * ppf;
      if (m.minor.length > 1) expect(minorGap).toBeGreaterThanOrEqual(TICK_GAP_PX);
      for (const f of m.major) expect(m.minor).toContain(f);
    }
  });

  it("a wide ruler ticks every frame, a narrow one less often", () => {
    expect(marks(29, 30, 600).minor).toHaveLength(30);
    const narrow = marks(449, 30, 200);
    expect(narrow.minor.length).toBeLessThan(450);
    expect(narrow.minor.length).toBeGreaterThan(10);
  });

  it("the labels' frames don't depend on the format, only their room", () => {
    // wider label text spaces them out; the ticks stay where they were
    const a = marks(449, 30, 600, 24);
    const b = marks(449, 30, 600, 70);
    expect(b.minor).toEqual(a.minor);
    expect(b.major).toEqual(a.major);
    expect(b.labels.length).toBeLessThan(a.labels.length);
  });

  it("no width or one frame: nothing to draw but frame 0", () => {
    expect(marks(449, 30, 0)).toEqual({ minor: [], major: [], labels: [] });
    expect(marks(0, 30, 600).labels).toEqual([0]);
  });
});

describe("rulerMarks: the label step", () => {
  it("steps by multiples of the major step, so a close ruler gets 4 s, not 10 s", () => {
    // the Preview's demo ruler: 450 frames at 30 fps over 355 px, labels of 60 px
    const m = rulerMarks({ last: 449, fps: 30, width: 355, labelPx: 60 });
    expect(m.major.slice(0, 3)).toEqual([0, 60, 120]); // 2 s majors
    expect(m.labels).toEqual([0, 120, 240, 360]); // 4 s: more than the two a 10 s step leaves
  });
  it("a narrow label gets the first step: 2 s, the major step itself", () => {
    const m = rulerMarks({ last: 449, fps: 30, width: 355, labelPx: 26 });
    expect(m.labels.every((f) => f % 60 === 0)).toBe(true);
    expect(m.labels.length).toBeGreaterThanOrEqual(7); // every 2 s up to the room
    expect(m.labels.slice(0, 3)).toEqual([0, 60, 120]);
  });
  it("is the first multiple with room for the label and its gap, whatever the width", () => {
    for (const [last, fps, width, labelPx] of [
      [449, 30, 355, 60],
      [449, 30, 355, 26],
      [1439, 24, 900, 70],
      [3599, 60, 300, 70],
    ] as const) {
      const m = rulerMarks({ last, fps, width, labelPx });
      const ppf = width / last;
      const step = (m.labels[1] ?? 0) - (m.labels[0] ?? 0);
      if (m.labels.length < 2) continue;
      expect(step * ppf).toBeGreaterThanOrEqual(labelPx + LABEL_GAP_PX);
      for (const f of m.labels) expect(f % ((m.major[1] ?? 1) - (m.major[0] ?? 0))).toBe(0);
    }
  });
});

describe("labelsClear: a label never sits under a bracket", () => {
  // 450 frames over 449 px: one pixel a frame; a bracket 8 px; each label 30 px wide
  const geo = { last: 449, width: 449, widthOf: () => 30, handleW: 8 };
  const labels = [0, 100, 200, 300, 400];
  it("with no range, every label stays", () => {
    expect(labelsClear({ ...geo, labels })).toEqual(labels);
  });
  it("hides a label under the in bracket (before its point) or the out bracket (after it)", () => {
    // in at 200: bracket 192..200; the label at 200 starts right after it and stays
    expect(labelsClear({ ...geo, labels, inPoint: 200 })).toEqual(labels);
    // in at 215: bracket 207..215 sits over the text of the label at 200 (200..230)
    expect(labelsClear({ ...geo, labels, inPoint: 215 })).toEqual([0, 100, 300, 400]);
    // out at 300: bracket 300..308 is over the label at 300
    expect(labelsClear({ ...geo, labels, outPoint: 300 })).toEqual([0, 100, 200, 400]);
  });
  it("uses each label's own width: a short label is not hidden by a bracket clear of it", () => {
    // out at 106: bracket 106..114. The label "0" at 100 is 6 px wide (100..106): clear; a wide
    // one (30 px) is under it
    const wide = (f: number) => (f === 100 ? 30 : 6);
    expect(labelsClear({ ...geo, labels, outPoint: 106, widthOf: () => 6 })).toEqual(labels);
    expect(labelsClear({ ...geo, labels, outPoint: 106, widthOf: wide })).toEqual([
      0, 200, 300, 400,
    ]);
  });
  it("a one-frame ruler has nothing to avoid", () => {
    expect(
      labelsClear({ last: 0, width: 100, widthOf: () => 30, handleW: 8, labels: [0] }),
    ).toEqual([0]);
  });
  it("the timecode demo ruler keeps at least two labels", () => {
    // the Preview's second ruler: timecode labels, range 60..330, the playhead anywhere
    const widest = formatTime(449, 30, "timecode", "label");
    const m = rulerMarks({ last: 449, fps: 30, width: 355, labelPx: widest.length * 6 + 4 });
    const kept = labelsClear({
      labels: m.labels,
      last: 449,
      width: 355,
      widthOf: (f) => formatTime(f, 30, "timecode", "label").length * 6 + 4,
      handleW: 8,
      inPoint: 60,
      outPoint: 330,
    });
    expect(kept.length).toBeGreaterThanOrEqual(2);
  });
});

describe("a zoomed ruler (the Timeline's: a window on the frames)", () => {
  // 4 px a frame, frame 0 at x = -400: the ruler shows frames 100 to 200 of 0..899
  const w = { scale: 4, offset: -400 };
  it("frameAtIn: the frame under x through the window, whole and inside 0..last", () => {
    expect(frameAtIn(0, 0, 899, w)).toBe(100);
    expect(frameAtIn(401.9, 0, 899, w)).toBe(200);
    expect(frameAtIn(402.1, 10, 899, w)).toBe(198);
    expect(frameAtIn(-9999, 0, 899, w)).toBe(0);
    expect(frameAtIn(99999, 0, 899, w)).toBe(899);
  });
  it("ticks and labels only the frames the window shows, at the window's scale", () => {
    const m = rulerMarks({ last: 899, fps: 30, width: 400, labelPx: 30, window: w });
    // 4 px a frame: a minor tick every 2 frames (5 px apart), majors on whole seconds
    expect(m.minor[0]).toBe(100);
    expect(m.minor.at(-1)).toBe(200);
    expect(m.minor[1]).toBe(102);
    expect(m.major).toEqual([120, 150, 180]);
    // every label inside the box, its text too
    for (const f of m.labels) {
      const x = w.offset + f * w.scale;
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x + 30).toBeLessThanOrEqual(400);
    }
    expect(m.labels.length).toBeGreaterThan(0);
  });
  it("zoomed in so far that a second is wider than the box, marks and labels frames", () => {
    // 64 px a frame from frame 280: the 400 px box shows frames 280 to 286, no whole second
    const m = rulerMarks({
      last: 899,
      fps: 30,
      width: 400,
      labelPx: 30,
      window: { scale: 64, offset: -280 * 64 },
    });
    expect(m.labels.length).toBeGreaterThan(1);
    expect(m.labels.some((f) => f % 30 !== 0)).toBe(true);
  });
  it("the whole ruler is the window that fits it: the same marks as before", () => {
    const whole = rulerMarks({ last: 449, fps: 30, width: 450, labelPx: 30 });
    const fit = rulerMarks({
      last: 449,
      fps: 30,
      width: 450,
      labelPx: 30,
      window: { scale: 450 / 449, offset: 0 },
    });
    expect(fit).toEqual(whole);
  });
  it("labelsClear places the brackets through the window", () => {
    const labels = [120, 150, 180];
    const kept = labelsClear({
      labels,
      last: 899,
      width: 400,
      widthOf: () => 30,
      handleW: 8,
      inPoint: 151,
      window: w,
    });
    // the in bracket sits just before frame 151's x (604 - 400 = 204): it covers 196..204,
    // which frame 150's label (200..230) runs under
    expect(kept).toEqual([120, 180]);
  });
});

it("a two-frame range at Fit picks the nearer bracket despite overlapping 24 px targets", () => {
  const range = { inPoint: 40, outPoint: 41 };
  const fit = { scale: 0.5, offset: 0 };
  expect(nearerBracket(20, range, fit)).toBe("in");
  expect(nearerBracket(20.5, range, fit)).toBe("out");
  expect(nearerBracket(21.5, range, { ...fit, offset: 2 })).toBe("in");
});
