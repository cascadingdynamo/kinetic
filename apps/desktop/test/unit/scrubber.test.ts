/** The Scrubber's maths (kit/scrubber-math.ts): pointer to frame, keys, the range, the ruler's ticks. */
import { describe, expect, it } from "vitest";
import {
  clampRange,
  frameAt,
  labelsClear,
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

describe("labelsClear: a label never sits under the playhead or a bracket", () => {
  // 450 frames over 449 px: one pixel a frame; the playhead's triangle 12 px, a bracket 8 px
  const geo = { last: 449, width: 449, labelPx: 30, headW: 12, handleW: 8 };
  const labels = [0, 100, 200, 300, 400];
  it("with nothing to avoid, every label stays", () => {
    expect(labelsClear({ ...geo, labels })).toEqual(labels);
  });
  it("hides the label the playhead is on, and one it overlaps", () => {
    // playhead at 100: zone 94..106; label 100 starts there
    expect(labelsClear({ ...geo, labels, playhead: 100 })).toEqual([0, 200, 300, 400]);
    // a label whose text (100..130) reaches the playhead's zone from the left
    expect(labelsClear({ ...geo, labels, playhead: 120 })).toEqual([0, 200, 300, 400]);
    // a playhead clear of every label's text hides nothing
    expect(labelsClear({ ...geo, labels, playhead: 160 })).toEqual(labels);
  });
  it("hides labels under the in bracket (before its point) and the out bracket (after it)", () => {
    // in at 200: bracket 192..200; the label at 200 starts right after it and stays
    expect(labelsClear({ ...geo, labels, inPoint: 200 })).toEqual(labels);
    // in at 215: bracket 207..215 sits over the text of the label at 200 (200..230)
    expect(labelsClear({ ...geo, labels, inPoint: 215 })).toEqual([0, 100, 300, 400]);
    // out at 300: bracket 300..308 is over the label at 300
    expect(labelsClear({ ...geo, labels, outPoint: 300 })).toEqual([0, 100, 200, 400]);
  });
  it("a one-frame ruler has nothing to avoid", () => {
    expect(
      labelsClear({
        last: 0,
        width: 100,
        labelPx: 30,
        headW: 12,
        handleW: 8,
        playhead: 0,
        labels: [0],
      }),
    ).toEqual([0]);
  });
});
