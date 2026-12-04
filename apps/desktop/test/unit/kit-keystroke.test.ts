/**
 * The rest of a keystroke under way when an overlay opens does not act in it (kit/keystroke.ts):
 * its keypress and repeats are dropped, its keyup's default too; a new press acts. The real window
 * is `test/integration/app-palette.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endHeldKeystrokes, trackKeystrokes } from "../../src/ui/look/kit/keystroke.js";

type Init = { key: string; code: string; repeat?: boolean };
/** Dispatches a key event on `win` and says what reached the page and whether its default stays. */
function send(win: EventTarget, type: string, init: Init) {
  let reached = false;
  const hear = () => {
    reached = true;
  };
  win.addEventListener(type, hear);
  const e = Object.assign(new Event(type, { cancelable: true }), { repeat: false, ...init });
  win.dispatchEvent(e);
  win.removeEventListener(type, hear);
  return { reached, prevented: e.defaultPrevented };
}
const ENTER = { key: "Enter", code: "Enter" };

describe("a keystroke under way when an overlay opens", () => {
  let win: EventTarget;
  beforeEach(() => {
    win = new EventTarget();
    trackKeystrokes(win as unknown as Window);
  });
  afterEach(() => {
    // nothing carries over to the next test
    win.dispatchEvent(new Event("blur"));
    vi.useRealTimers();
  });

  it("its keypress and repeats are dropped, its keyup keeps listeners but loses its default", () => {
    send(win, "keydown", ENTER);
    endHeldKeystrokes();
    expect(send(win, "keypress", ENTER)).toEqual({ reached: false, prevented: true });
    expect(send(win, "keydown", { ...ENTER, repeat: true })).toEqual({
      reached: false,
      prevented: true,
    });
    expect(send(win, "keyup", ENTER)).toEqual({ reached: true, prevented: true });
    // the next press acts in the new place
    expect(send(win, "keydown", ENTER)).toEqual({ reached: true, prevented: false });
    expect(send(win, "keypress", ENTER)).toEqual({ reached: true, prevented: false });
    expect(send(win, "keyup", ENTER)).toEqual({ reached: true, prevented: false });
  });

  it("a key not held when it opened acts; a modifier held is never dropped", () => {
    send(win, "keydown", { key: "Control", code: "ControlLeft" });
    send(win, "keydown", { key: "k", code: "KeyK" });
    endHeldKeystrokes();
    expect(send(win, "keypress", { key: "a", code: "KeyA" })).toEqual({
      reached: true,
      prevented: false,
    });
    expect(send(win, "keyup", { key: "Control", code: "ControlLeft" })).toEqual({
      reached: true,
      prevented: false,
    });
    expect(send(win, "keyup", { key: "k", code: "KeyK" }).prevented).toBe(true);
  });

  it("nothing held: nothing is dropped", () => {
    endHeldKeystrokes();
    expect(send(win, "keypress", ENTER)).toEqual({ reached: true, prevented: false });
  });

  it("the window losing focus forgets what was held", () => {
    send(win, "keydown", ENTER);
    endHeldKeystrokes();
    win.dispatchEvent(new Event("blur"));
    expect(send(win, "keypress", ENTER)).toEqual({ reached: true, prevented: false });
  });
  it("a keypress without a code: only the first, in the same task, is dropped", () => {
    vi.useFakeTimers();
    const NO_CODE = { key: "Enter", code: "" };
    send(win, "keydown", ENTER);
    endHeldKeystrokes();
    expect(send(win, "keypress", NO_CODE)).toEqual({ reached: false, prevented: true });
    expect(send(win, "keypress", NO_CODE)).toEqual({ reached: true, prevented: false });
    send(win, "keyup", ENTER);
    // a later task: no longer dropped
    send(win, "keydown", ENTER);
    endHeldKeystrokes();
    vi.runAllTimers();
    expect(send(win, "keypress", NO_CODE)).toEqual({ reached: true, prevented: false });
    send(win, "keyup", ENTER);
    // nothing held when it ended: nothing armed
    endHeldKeystrokes();
    expect(send(win, "keypress", NO_CODE)).toEqual({ reached: true, prevented: false });
  });

  it("a fresh keydown after a missed keyup acts", () => {
    send(win, "keydown", ENTER);
    endHeldKeystrokes();
    // its keyup never came (another window had it); the key goes down again
    expect(send(win, "keydown", ENTER)).toEqual({ reached: true, prevented: false });
    expect(send(win, "keypress", ENTER)).toEqual({ reached: true, prevented: false });
    expect(send(win, "keyup", ENTER)).toEqual({ reached: true, prevented: false });
  });

  it("a key pressed while another is ending acts; the ending one is still dropped", () => {
    send(win, "keydown", ENTER);
    endHeldKeystrokes();
    const A = { key: "a", code: "KeyA" };
    expect(send(win, "keydown", A)).toEqual({ reached: true, prevented: false });
    expect(send(win, "keypress", A)).toEqual({ reached: true, prevented: false });
    expect(send(win, "keyup", A)).toEqual({ reached: true, prevented: false });
    expect(send(win, "keypress", ENTER)).toEqual({ reached: false, prevented: true });
    expect(send(win, "keyup", ENTER).prevented).toBe(true);
  });
});
