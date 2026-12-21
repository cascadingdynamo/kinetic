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
import {
  fieldCommits,
  InlineNumber,
  type InlineNumberFieldProps,
  readEntry,
  typingBack,
} from "../../src/ui/look/kit/InlineNumber.js";
import {
  BOX_SCRUB_PX,
  distanceScrub,
  fieldKeyStep,
  fieldKeyValue,
  formatNumber,
  reservedChars,
  SCRUB_PX_PER_STEP,
  startScrub,
  stepMultiplier,
  stepValue,
  wireScrub,
} from "../../src/ui/look/kit/number-scrub.js";

const u = userText;
const NONE = { shiftKey: false, ctrlKey: false };
const SHIFT = { shiftKey: true, ctrlKey: false };
/** Ctrl is the fine modifier: Alt+drag moves the window on several Linux desktops. */
const FINE = { shiftKey: false, ctrlKey: true };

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
  it("Shift steps ten times, Ctrl a tenth; Alt is not a modifier", () => {
    expect(stepMultiplier(NONE)).toBe(1);
    expect(stepMultiplier(SHIFT)).toBe(10);
    expect(stepMultiplier(FINE)).toBe(0.1);
    const altOnly = { shiftKey: false, ctrlKey: false, altKey: true };
    expect(stepMultiplier(altOnly)).toBe(1);
  });
  it("steps by step, rounded to the decimals, inside min..max", () => {
    const r = { step: 1, decimals: 1, min: -10, max: 100 };
    expect(stepValue(5, 1, NONE, r)).toBe(6);
    expect(stepValue(5, -1, SHIFT, r)).toBe(-5);
    expect(stepValue(5, 1, FINE, r)).toBe(5.1);
    expect(stepValue(0.1, 1, FINE, { ...r })).toBe(0.2); // no 0.30000000000000004
    expect(stepValue(95, 1, SHIFT, r)).toBe(100);
    expect(stepValue(-9, -1, SHIFT, r)).toBe(-10);
  });
  it("a tenth step on a whole-number field still moves by one", () => {
    expect(stepValue(5, 1, FINE, { step: 1, decimals: 0, min: 0, max: 9 })).toBe(6);
  });
});

describe("the spin button's keys (APG)", () => {
  const r = { step: 1, decimals: 0, min: 0, max: 100 };
  it("arrows step, PageUp/PageDown step ten, Home/End go to min and max", () => {
    expect(fieldKeyValue("ArrowUp", NONE, 5, r)).toBe(6);
    expect(fieldKeyValue("ArrowLeft", NONE, 5, r)).toBe(4);
    expect(fieldKeyValue("PageUp", NONE, 5, r)).toBe(15);
    expect(fieldKeyValue("PageDown", NONE, 5, r)).toBe(0);
    expect(fieldKeyValue("Home", NONE, 5, r)).toBe(0);
    expect(fieldKeyValue("End", NONE, 5, r)).toBe(100);
    expect(fieldKeyValue("Enter", NONE, 5, r)).toBeUndefined();
  });
  it("an open end has no Home or End", () => {
    const open = { ...r, min: -Infinity, max: Infinity };
    expect(fieldKeyValue("Home", NONE, 5, open)).toBeUndefined();
    expect(fieldKeyValue("End", NONE, 5, open)).toBeUndefined();
  });
});

describe("a step on mixed values (review R1): how far, never one clip's value", () => {
  const r = { step: 1, decimals: 0, min: 0, max: 100 };
  it("an arrow moves by its step, unclamped: the first clip at an end still moves the others", () => {
    expect(fieldKeyStep("ArrowUp", NONE, r)).toBe(1);
    expect(fieldKeyStep("ArrowDown", NONE, r)).toBe(-1);
    // a partial clamp never shortens it (first clip at 95, max 100)
    expect(fieldKeyStep("ArrowUp", SHIFT, r)).toBe(10);
    expect(fieldKeyStep("PageDown", NONE, r)).toBe(-10);
  });
  it("is never rounded from a clip's value, and a tenth on whole numbers still moves one", () => {
    expect(fieldKeyStep("ArrowUp", FINE, { ...r, decimals: 1 })).toBe(0.1);
    expect(fieldKeyStep("ArrowUp", FINE, r)).toBe(1);
    expect(fieldKeyStep("ArrowUp", NONE, { ...r, step: 0.25, decimals: 2 })).toBe(0.25);
  });
  it("Home, End and other keys are no step (Home and End set them all)", () => {
    for (const k of ["Home", "End", "Enter", "a"]) expect(fieldKeyStep(k, NONE, r)).toBeUndefined();
  });
  it("a scrub on mixed values reports its distance, never clamped at one clip's end", () => {
    const calls: number[] = [];
    const s = startScrub(
      { ...distanceScrub({ step: 1, decimals: 0 }), threshold: 0, x: 100 },
      { onStart: () => {}, onValue: (n) => calls.push(n), onEnd: () => {} },
    );
    s.move(100 + 3 * SCRUB_PX_PER_STEP, NONE);
    s.move(100 - 2 * SCRUB_PX_PER_STEP, NONE);
    expect(calls).toEqual([3, -2]);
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

describe("fieldCommits: each way in tells onCommit how the value came (via)", () => {
  const field = (value: number, mixed = false) => {
    const onCommit = vi.fn();
    return { onCommit, c: fieldCommits(() => ({ value, mixed, onCommit })) };
  };

  it("typed, a key step and a scrub's move each name themselves", () => {
    const { onCommit, c } = field(10);
    c.typed(12);
    c.step(11);
    c.scrub(14);
    expect(onCommit.mock.calls).toEqual([
      [12, "typed"],
      [11, "step"],
      [14, "scrub"],
    ]);
  });

  it("a typed value or a step equal to the value commits nothing; on a mixed field it does", () => {
    const same = field(10);
    same.c.typed(10);
    same.c.step(10);
    expect(same.onCommit).not.toHaveBeenCalled();
    const mixed = field(10, true);
    mixed.c.typed(10);
    mixed.c.step(10);
    expect(mixed.onCommit.mock.calls).toEqual([
      [10, "typed"],
      [10, "step"],
    ]);
  });

  it("a scrub's move always commits (a cancel puts the start value back through it)", () => {
    const { onCommit, c } = field(10);
    c.scrub(10);
    expect(onCommit).toHaveBeenCalledWith(10, "scrub");
  });
});

describe("typingBack: where Enter or Esc gives the focus once a command opened typing", () => {
  const field = { name: "the field's input" } as unknown as Element;
  const button = { name: "a button" } as unknown as Element;
  it("where the focus was, when it came from somewhere else", () => {
    expect(typingBack(null, button, field)).toEqual({ el: button, how: undefined });
  });

  it("already in the field: what it noted before stays (null: it stays in the field)", () => {
    // before: the field itself was noted, so Enter blurred it instead of keeping the focus
    expect(typingBack(null, field, field)).toBeNull();
    const clicked = { el: button, how: "pointer" as const };
    expect(typingBack(clicked, field, field)).toBe(clicked);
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
  it("Shift scrubs ten times as fast, Ctrl a tenth, from where the pointer is", () => {
    const fast = scrub();
    fast.s.move(100 + 4 * SCRUB_PX_PER_STEP, SHIFT);
    expect(fast.onValue).toHaveBeenLastCalledWith(50);
    const slow = scrub({ decimals: 1 });
    slow.s.move(100 + 4 * SCRUB_PX_PER_STEP, FINE);
    expect(slow.onValue).toHaveBeenLastCalledWith(10.4);
    // let go of Ctrl part way: the next pixels count at full speed, without a jump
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
  it("never reports a value if a competing gesture refused the start", () => {
    const onValue = vi.fn();
    const onEnd = vi.fn();
    const s = startScrub(
      { value: 20, min: 0, max: 100, step: 1, decimals: 0, x: 0, threshold: 0 },
      { onStart: () => s.cancel(), onValue, onEnd },
    );
    s.move(40, NONE);
    expect(onEnd).toHaveBeenCalledWith(false);
    expect(onValue).not.toHaveBeenCalled();
  });
  it("a move that changes nothing calls nothing", () => {
    const { s, onValue } = scrub();
    s.move(101, NONE);
    expect(onValue).not.toHaveBeenCalled();
  });
});

describe("scrub on a mixed field", () => {
  it("Esc reports committed: false without committing one value over all of them", () => {
    const { s, calls } = scrub({ restoreOnCancel: false });
    s.move(100 + 3 * SCRUB_PX_PER_STEP, NONE);
    s.cancel();
    expect(calls).toEqual(["start", "value 13", "end false"]);
  });
});

/** A pointer event as the wiring reads it. */
const pointer = (type: string, clientX = 0) =>
  Object.assign(new Event(type), { clientX, shiftKey: false, ctrlKey: false });

describe("wireScrub: which pointer event ends the gesture how", () => {
  function wired(threshold = 0) {
    const el = new EventTarget();
    const win = new EventTarget();
    const r = scrub({ threshold });
    const onClick = vi.fn();
    const abort = wireScrub({ target: el, keys: win, scrub: r.s, onClick });
    return { el, win, ...r, onClick, abort };
  }
  it("ignores moves, cancellation and releases from other pointers", () => {
    const el = new EventTarget();
    const r = scrub({ threshold: 0 });
    wireScrub({ target: el, keys: new EventTarget(), scrub: r.s, pointerId: 7 });
    for (const type of ["pointermove", "pointerup", "pointercancel", "lostpointercapture"]) {
      el.dispatchEvent(Object.assign(pointer(type, 200), { pointerId: 8 }));
    }
    expect(r.calls).toEqual([]);
    el.dispatchEvent(Object.assign(pointer("pointermove", 120), { pointerId: 7 }));
    el.dispatchEvent(Object.assign(pointer("pointerup", 120), { pointerId: 7 }));
    expect(r.calls).toEqual(["start", "value 15", "end true"]);
  });
  it("a release keeps the scrub", () => {
    const w = wired();
    w.el.dispatchEvent(pointer("pointermove", 120));
    w.el.dispatchEvent(pointer("pointerup", 120));
    expect(w.calls).toEqual(["start", "value 15", "end true"]);
  });
  it("a release before it started is a click", () => {
    const w = wired(BOX_SCRUB_PX);
    w.el.dispatchEvent(pointer("pointermove", 102));
    w.el.dispatchEvent(pointer("pointerup", 102));
    expect(w.calls).toEqual([]);
    expect(w.onClick).toHaveBeenCalledOnce();
  });
  for (const lost of ["pointercancel", "lostpointercapture"])
    it(`${lost} without a release cancels: start value back, committed: false`, () => {
      const w = wired();
      w.el.dispatchEvent(pointer("pointermove", 120));
      w.el.dispatchEvent(pointer(lost));
      w.el.dispatchEvent(pointer("pointerup", 140));
      expect(w.calls).toEqual(["start", "value 15", "value 10", "end false"]);
      expect(w.onClick).not.toHaveBeenCalled();
    });
  it("Esc cancels, stops the key there, and the release after it is no click", () => {
    const w = wired(BOX_SCRUB_PX);
    w.el.dispatchEvent(pointer("pointermove", 120));
    const esc = Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape" });
    w.win.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);
    w.el.dispatchEvent(pointer("pointerup", 120));
    expect(w.calls).toEqual(["start", "value 15", "value 10", "end false"]);
    expect(w.onClick).not.toHaveBeenCalled();
  });
  // Esc ends the drag, as a lost pointer does: it stops listening and gives the pointer back,
  // so a move after it reaches no scrub (a Scrub without its own guard would follow it).
  it("Esc stops listening and releases the pointer: a move and release after it reach nothing", () => {
    const el = Object.assign(new EventTarget(), {
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
      hasPointerCapture: () => true,
    });
    const win = new EventTarget();
    const scrubSpy = { started: true, move: vi.fn(), end: vi.fn(), cancel: vi.fn() };
    wireScrub({ target: el, keys: win, scrub: scrubSpy, pointerId: 7 });
    expect(el.setPointerCapture).toHaveBeenCalledWith(7);
    el.dispatchEvent(pointer("pointermove", 120));
    win.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape" }));
    expect(scrubSpy.cancel).toHaveBeenCalledOnce();
    expect(el.releasePointerCapture).toHaveBeenCalledWith(7);
    el.dispatchEvent(pointer("pointermove", 200));
    el.dispatchEvent(pointer("lostpointercapture"));
    el.dispatchEvent(pointer("pointerup", 200));
    win.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape" }));
    expect(scrubSpy.move).toHaveBeenCalledOnce();
    expect(scrubSpy.end).not.toHaveBeenCalled();
    expect(scrubSpy.cancel).toHaveBeenCalledOnce();
  });
  // review T1: a field in another window (Settings) hears Esc in its own window, not main's
  it("with no `keys`, Esc is heard in the target's own window", () => {
    const child = new EventTarget();
    const el = Object.assign(new EventTarget(), {
      nodeType: 1,
      ownerDocument: { nodeType: 9, defaultView: child },
    });
    const scrubSpy = { started: true, move: vi.fn(), end: vi.fn(), cancel: vi.fn() };
    wireScrub({ target: el, scrub: scrubSpy });
    const esc = Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape" });
    child.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);
    expect(scrubSpy.cancel).toHaveBeenCalledOnce();
  });
  it("a release gives the pointer back too", () => {
    const el = Object.assign(new EventTarget(), {
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
      hasPointerCapture: () => true,
    });
    const scrubSpy = { started: true, move: vi.fn(), end: vi.fn(), cancel: vi.fn() };
    wireScrub({ target: el, keys: new EventTarget(), scrub: scrubSpy, pointerId: 3 });
    el.dispatchEvent(pointer("pointerup", 200));
    expect(el.releasePointerCapture).toHaveBeenCalledWith(3);
    expect(scrubSpy.end).toHaveBeenCalledOnce();
  });
  it("a move with no button held is the release, at that move, and nothing listens after", () => {
    const w = wired();
    w.el.dispatchEvent(Object.assign(pointer("pointermove", 120), { buttons: 1 }));
    w.el.dispatchEvent(Object.assign(pointer("pointermove", 140), { buttons: 0 }));
    w.el.dispatchEvent(pointer("pointermove", 200));
    w.el.dispatchEvent(pointer("pointerup", 200));
    expect(w.calls).toEqual(["start", "value 15", "value 20", "end true"]);
    expect(w.onClick).not.toHaveBeenCalled();
  });
  // macOS: a drag move handled after the release reports no button, and the capture goes with it.
  it("a capture lost with no button held is the release; one lost while held cancels", () => {
    const up = wired();
    up.el.dispatchEvent(Object.assign(pointer("pointermove", 120), { buttons: 1 }));
    up.el.dispatchEvent(Object.assign(pointer("lostpointercapture", 140), { buttons: 0 }));
    up.el.dispatchEvent(pointer("pointerup", 200));
    expect(up.calls).toEqual(["start", "value 15", "value 20", "end true"]);
    const held = wired();
    held.el.dispatchEvent(Object.assign(pointer("pointermove", 120), { buttons: 1 }));
    held.el.dispatchEvent(Object.assign(pointer("lostpointercapture", 140), { buttons: 1 }));
    held.el.dispatchEvent(pointer("pointerup", 200));
    expect(held.calls).toEqual(["start", "value 15", "value 10", "end false"]);
  });
  it("abort (the field unmounting mid-scrub) cancels, and nothing listens after", () => {
    const w = wired();
    w.el.dispatchEvent(pointer("pointermove", 120));
    w.abort();
    w.el.dispatchEvent(pointer("pointermove", 200));
    w.el.dispatchEvent(pointer("pointerup", 200));
    expect(w.calls).toEqual(["start", "value 15", "value 10", "end false"]);
  });
});

type FieldStep = (field: {
  type(text: string): void;
  key(key: string): void;
  press(id: number, box?: boolean): void;
  send(type: string, id: number, x?: number): void;
}) => void;

/** Run an input step per server render, using the field's real handlers and capture listeners. */
function FieldProbe({
  run,
  target,
  ...events
}: Pick<
  InlineNumberFieldProps,
  "onCommit" | "onDraftChange" | "onGestureEnd" | "onGestureStart" | "gestureStart"
> & {
  run: FieldStep;
  target: EventTarget;
}) {
  const { type: Field, props } = InlineNumber({
    name: u("Width"),
    value: 20,
    min: 0,
    max: 100,
    scrub: true,
    ...events,
    error: { what: u("Invalid number."), fix: u("Type a number.") },
  });
  const view = Field(props);
  const [name, , box] = view.props.children;
  const input = box.props.children[0].props;
  run({
    type(value) {
      input.onFocus({ currentTarget: { select: vi.fn() } });
      input.onChange({ target: { value } });
    },
    key: (key) => input.onKeyDown({ key, ...NONE, preventDefault: vi.fn() }),
    press: (pointerId, onBox) =>
      (onBox ? box : name).props.onPointerDown({
        currentTarget: target,
        clientX: 0,
        button: 0,
        pointerId,
        preventDefault: vi.fn(),
      }),
    send: (type, pointerId, x) =>
      target.dispatchEvent(Object.assign(pointer(type, x), { pointerId })),
  });
  return view;
}

function replayField(...steps: FieldStep[]) {
  const target = Object.assign(new EventTarget(), {
    nodeType: 1,
    ownerDocument: { defaultView: new EventTarget() },
  });
  const events = { onDraftChange: vi.fn(), onCommit: vi.fn(), onGestureEnd: vi.fn() };
  let turn = 0;
  renderToStaticMarkup(h(FieldProbe, { ...events, target, run: (f) => steps[turn++]?.(f) }));
  expect(turn).toBeGreaterThanOrEqual(steps.length);
  return events;
}

describe("field input ownership", () => {
  it.each([false, true])("can cancel a still press before movement or a click (box %s)", (box) => {
    const target = Object.assign(new EventTarget(), {
      nodeType: 1,
      ownerDocument: { defaultView: new EventTarget() },
    });
    const onGestureStart = vi.fn((cancel: () => void) => cancel());
    const onGestureEnd = vi.fn();
    const onCommit = vi.fn();
    renderToStaticMarkup(
      h(FieldProbe, {
        target,
        gestureStart: "press",
        onGestureStart,
        onGestureEnd,
        onCommit,
        run: ({ press, send }) => {
          press(7, box);
          expect(onGestureStart).toHaveBeenCalledOnce();
          if (!box) send("pointermove", 7, 4);
          send("pointerup", 7);
        },
      }),
    );
    expect(onGestureEnd.mock.calls).toEqual([[false]]);
    expect(onCommit).not.toHaveBeenCalled();
  });
  it("does not commit a stray step from the same field while scrubbing", () => {
    const result = replayField(
      (f) => f.type(""),
      (f) => {
        f.press(1);
        f.send("pointermove", 1, 40);
      },
      (f) => {
        f.key("ArrowUp");
        f.send("pointercancel", 1);
      },
    );
    expect(result.onCommit.mock.calls).toEqual([
      [30, "scrub"],
      [20, "scrub"],
    ]);
    expect(result.onGestureEnd.mock.calls).toEqual([[false]]);
  });
  it.each([
    ["", "Enter"],
    ["bad", "ArrowUp"],
    ["bad", "PageDown"],
    ["19", "ArrowUp"],
  ])("reports the cleared draft after %s and %s without a blur", (value, key) => {
    const result = replayField(
      (f) => f.type(value),
      (f) => f.key(key),
    );
    expect(result.onDraftChange.mock.calls).toEqual([[value], [null]]);
  });
  it("reports dropping invalid typing at the start of a label scrub", () => {
    const result = replayField(
      (f) => f.type("invalid"),
      (f) => {
        f.press(1);
        f.send("pointerup", 1);
      },
    );
    expect(result.onDraftChange.mock.calls).toEqual([["invalid"], [null]]);
    expect(result.onCommit).not.toHaveBeenCalled();
  });
  it.each(["pointerup", "pointercancel", "lostpointercapture"])(
    "allows one pointer per field, including pending presses ending with %s",
    (end) => {
      const result = replayField(({ press, send }) => {
        press(1);
        press(2, true);
        send("pointermove", 2, 60);
        send("pointerup", 2);
        send(end, 1);
        press(3);
        send("pointermove", 3, 40);
        press(4);
        send("pointermove", 4, 60);
        send("pointerup", 4);
        send("pointerup", 3);
      });
      expect(result.onCommit.mock.calls).toEqual([[30, "scrub"]]);
      expect(result.onGestureEnd.mock.calls).toEqual([[true]]);
    },
  );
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
  it("a mixed field that scrubs must hear how the gesture ended (a type error otherwise)", () => {
    const props = {
      name: u("Scale"),
      value: 100,
      onCommit: () => {},
      error: { what: u("Not a number."), fix: u("Type a number.") },
    };
    const mixed: boolean = Math.random() < 2;
    // @ts-expect-error: scrub + possibly mixed needs onGestureEnd (Esc must put every clip back)
    h(InlineNumber, { ...props, scrub: true, mixed });
    expect(field({ mixed, onGestureEnd: () => {} })).toContain('aria-valuetext="Mixed"');
    // without scrub, or never mixed, it is optional
    h(InlineNumber, { ...props, mixed });
    h(InlineNumber, { ...props, scrub: true });
  });
  it("a value wider than the room grows to the left over the name, the room stays", () => {
    const html = field({ value: -123456789.5, decimals: 1, min: undefined, max: undefined });
    expect(html).toMatch(/--k-inline-num-ch:8;/);
    expect(html).toMatch(/--k-inline-num-len:12/);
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
