/**
 * InlineNumber's field form (the Inspector's number field, look page option D): the value maths
 * (format, width, arrow steps, typed entries) and the scrub gesture, as pure code, plus the
 * markup a screen reader meets. The real window's pointer and keys are pinned in
 * app-kit-snapshots.test.ts (the showcase's fields).
 */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { userText } from "../../src/shared/strings/index.js";
import { InlineNumber, readEntry } from "../../src/ui/look/kit/InlineNumber.js";
import {
  BOX_SCRUB_PX,
  formatNumber,
  reservedChars,
  SCRUB_PX_PER_STEP,
  startScrub,
  stepMultiplier,
  stepValue,
} from "../../src/ui/look/kit/number-scrub.js";

const u = userText;
const NONE = { shiftKey: false, altKey: false };
const SHIFT = { shiftKey: true, altKey: false };
const ALT = { shiftKey: false, altKey: true };

describe("formatNumber", () => {
  it("shows the value at its decimals, and never a minus zero", () => {
    expect(formatNumber(12.5, 1)).toBe("12.5");
    expect(formatNumber(12, 2)).toBe("12.00");
    expect(formatNumber(-0, 0)).toBe("0");
    expect(formatNumber(-0.001, 1)).toBe("0.0");
    expect(formatNumber(1439)).toBe("1439");
  });
});

describe("reservedChars: the width never follows the value", () => {
  it("holds room for the widest end, sign and decimals included", () => {
    expect(reservedChars(0, 1439, 7)).toBe(4);
    expect(reservedChars(-100, 99, 7)).toBe(4);
    expect(reservedChars(0, 100, 50, 1)).toBe(5); // 100.0
    expect(reservedChars(-3600, 3600, 0, 2)).toBe(8); // -3600.00
  });
  it("an open range holds the field's default room, whatever the value", () => {
    const a = reservedChars(-Infinity, Infinity, 0, 2, 8);
    const b = reservedChars(-Infinity, Infinity, -1234.56, 2, 8);
    expect(a).toBe(b);
    expect(a).toBe(8);
  });
});

describe("arrow steps", () => {
  it("Shift steps ten times, Alt a tenth", () => {
    expect(stepMultiplier(NONE)).toBe(1);
    expect(stepMultiplier(SHIFT)).toBe(10);
    expect(stepMultiplier(ALT)).toBe(0.1);
  });
  it("steps by step, rounded to the decimals, inside min..max", () => {
    const r = { step: 1, decimals: 1, min: -10, max: 100 };
    expect(stepValue(5, 1, NONE, r)).toBe(6);
    expect(stepValue(5, -1, SHIFT, r)).toBe(-5);
    expect(stepValue(5, 1, ALT, r)).toBe(5.1);
    expect(stepValue(0.1, 1, ALT, { ...r })).toBe(0.2); // no 0.30000000000000004
    expect(stepValue(95, 1, SHIFT, r)).toBe(100);
    expect(stepValue(-9, -1, SHIFT, r)).toBe(-10);
  });
  it("a tenth step on a whole-number field still moves by one", () => {
    expect(stepValue(5, 1, ALT, { step: 1, decimals: 0, min: 0, max: 9 })).toBe(6);
  });
});

describe("typing", () => {
  it("a typed value is read, clamped and rounded to the field's decimals", () => {
    expect(readEntry("12.346", -Infinity, Infinity, undefined, 2)).toBe(12.35);
    expect(readEntry("12,5", 0, 100, undefined, 0)).toBe(13);
    expect(readEntry("500", 0, 100, undefined, 1)).toBe(100);
    expect(readEntry("abc", 0, 100, undefined, 1)).toBeUndefined();
    // without decimals, as the frame number has it
    expect(readEntry("42", 0, 100)).toBe(42);
  });
});

/** A scrub with its callbacks recorded. */
function scrub(o: Partial<Parameters<typeof startScrub>[0]> = {}) {
  const calls: string[] = [];
  const onStart = vi.fn(() => calls.push("start"));
  const onValue = vi.fn((n: number) => calls.push(`value ${n}`));
  const onEnd = vi.fn((committed: boolean) => calls.push(`end ${committed}`));
  const s = startScrub(
    {
      value: 10,
      min: -Infinity,
      max: Infinity,
      step: 1,
      decimals: 0,
      threshold: 0,
      x: 100,
      ...o,
    },
    { onStart, onValue, onEnd },
  );
  return { s, calls, onStart, onValue, onEnd };
}

describe("scrub", () => {
  it("each SCRUB_PX_PER_STEP pixels is one step, and it is one gesture", () => {
    const { s, calls } = scrub();
    s.move(100 + 10 * SCRUB_PX_PER_STEP, NONE);
    s.move(100 + 12 * SCRUB_PX_PER_STEP, NONE);
    s.end();
    expect(calls).toEqual(["start", "value 20", "value 22", "end true"]);
  });
  it("Shift scrubs ten times as fast, Alt a tenth, from where the pointer is", () => {
    const fast = scrub();
    fast.s.move(100 + 4 * SCRUB_PX_PER_STEP, SHIFT);
    expect(fast.onValue).toHaveBeenLastCalledWith(50);
    const slow = scrub({ decimals: 1 });
    slow.s.move(100 + 4 * SCRUB_PX_PER_STEP, ALT);
    expect(slow.onValue).toHaveBeenLastCalledWith(10.4);
    // let go of Alt part way: the next pixels count at full speed, without a jump
    slow.s.move(100 + 5 * SCRUB_PX_PER_STEP, NONE);
    expect(slow.onValue).toHaveBeenLastCalledWith(11.4);
  });
  it("on the box it starts only once the pointer has moved BOX_SCRUB_PX", () => {
    const { s, calls, onEnd } = scrub({ threshold: BOX_SCRUB_PX });
    s.move(100 + BOX_SCRUB_PX - 1, NONE);
    s.move(100 - (BOX_SCRUB_PX - 1), NONE);
    expect(calls).toEqual([]);
    expect(s.started).toBe(false);
    s.end();
    // a click that wobbled: no gesture at all (the field starts typing)
    expect(onEnd).not.toHaveBeenCalled();
    const moved = scrub({ threshold: BOX_SCRUB_PX });
    moved.s.move(100 + 2 * SCRUB_PX_PER_STEP, NONE);
    expect(moved.s.started).toBe(true);
    expect(moved.calls).toEqual(["start", "value 12"]);
  });
  it("stays inside min..max, and comes back as soon as the pointer does", () => {
    const { s, onValue } = scrub({ min: 0, max: 12 });
    s.move(100 + 10 * SCRUB_PX_PER_STEP, NONE);
    expect(onValue).toHaveBeenLastCalledWith(12);
    // one step back from past the end: one step down, no dead zone to win back first
    s.move(100 + 9 * SCRUB_PX_PER_STEP, NONE);
    expect(onValue).toHaveBeenLastCalledWith(11);
  });
  it("Esc during a scrub puts the start value back and reports committed: false", () => {
    const { s, calls } = scrub();
    s.move(100 + 5 * SCRUB_PX_PER_STEP, NONE);
    s.cancel();
    expect(calls).toEqual(["start", "value 15", "value 10", "end false"]);
    // and nothing after that
    s.move(300, NONE);
    s.end();
    expect(calls).toHaveLength(4);
  });
  it("Esc before the scrub moved anything reports nothing", () => {
    const { s, calls } = scrub({ threshold: BOX_SCRUB_PX });
    s.cancel();
    expect(calls).toEqual([]);
  });
  it("a move that changes nothing calls nothing", () => {
    const { s, onValue } = scrub();
    s.move(101, NONE);
    expect(onValue).not.toHaveBeenCalled();
  });
});

const field = (over: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    h(InlineNumber, {
      name: u("Rotation"),
      value: 12.5,
      decimals: 1,
      min: -3600,
      max: 3600,
      unit: u("°"),
      scrub: true,
      onCommit: () => {},
      error: { what: u("Not a number."), fix: u("Type a number.") },
      ...over,
    }),
  );

describe("InlineNumber field: what a screen reader meets", () => {
  it("one spin button, named by the name shown, with its value, range and unit", () => {
    const html = field();
    expect(html).toContain('role="spinbutton"');
    expect(html).toMatch(/aria-labelledby="([^"]+)"/);
    const id = html.match(/aria-labelledby="([^"]+)"/)?.[1];
    expect(html).toContain(`id="${id}"`);
    expect(html).toContain('aria-valuenow="12.5"');
    expect(html).toContain('aria-valuemin="-3600"');
    expect(html).toContain('aria-valuemax="3600"');
    expect(html).toContain('aria-valuetext="12.5 °"');
    expect(html).toContain('value="12.5"');
    expect(html).toMatch(/<span class="k-inline-num-unit" aria-hidden="true">°<\/span>/);
    expect(html).toContain('tabindex="0"');
  });
  it("an open range says no minimum or maximum", () => {
    const html = field({ min: undefined, max: undefined });
    expect(html).not.toContain("aria-valuemin");
    expect(html).not.toContain("aria-valuemax");
  });
  it("the name is the scrub handle only when it scrubs", () => {
    expect(field()).toContain("k-inline-num--scrub");
    expect(field({ scrub: false })).not.toContain("k-inline-num--scrub");
  });
  it("mixed values show the mixed mark and say so", () => {
    const html = field({ mixed: true });
    expect(html).toContain('value="–"');
    expect(html).toContain('aria-valuetext="Mixed"');
    expect(html).not.toContain("aria-valuenow");
  });
  it("disabled: dimmed, out of the Tab order, no scrub handle", () => {
    const html = field({ disabled: true });
    expect(html).toContain("k-inline-num--disabled");
    expect(html).toContain('disabled=""');
    expect(html).not.toContain('tabindex="0"');
    expect(html).not.toContain("k-inline-num--scrub");
  });
  it("the width is the same for 0 and -1234.56", () => {
    const width = (value: number) =>
      field({ value, decimals: 2, min: undefined, max: undefined }).match(
        /--k-inline-num-ch:(\d+)/,
      )?.[1];
    expect(width(0)).toBeDefined();
    expect(width(0)).toBe(width(-1234.56));
  });
});
