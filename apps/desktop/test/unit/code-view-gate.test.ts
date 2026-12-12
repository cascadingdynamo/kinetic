/**
 * The code view's gate (plan Task 25A, #249): typing is told (`onChange`) and saved (`onSave`)
 * after a pause, on blur and on flush, and never while an IME composition is open: a change made
 * mid-composition is told once it ends. Pure, with a fake timer.
 */
import { describe, expect, it } from "vitest";
import { createEditGate } from "../../src/ui/code/view/gate.js";

function rig() {
  let doc = "a";
  let composing = false;
  const timers = new Map<number, () => void>();
  let next = 1;
  const changes: string[] = [];
  const saves: string[] = [];
  const gate = createEditGate({
    read: () => doc,
    composing: () => composing,
    onChange: (d) => changes.push(d),
    onSave: (d) => saves.push(d),
    delayMs: 500,
    timers: {
      set: (fn) => {
        timers.set(next, fn);
        return next++;
      },
      clear: (h) => timers.delete(h as number),
    },
  });
  return {
    gate,
    changes,
    saves,
    type(d: string) {
      doc = d;
      gate.edited();
    },
    compose(on: boolean) {
      composing = on;
    },
    /** Runs the pending timers (the pause passed). */
    pause() {
      for (const [h, fn] of [...timers]) {
        timers.delete(h);
        fn();
      }
    },
    pending: () => timers.size,
  };
}

describe("the code view's gate", () => {
  it("drops a pending save when the owner replaces the document and saves the next edit", () => {
    const r = rig();
    r.type("ab");
    r.gate.replaced();
    expect(r.pending()).toBe(0);
    r.gate.flush();
    expect(r.saves).toEqual([]);
    r.type("abc");
    r.pause();
    expect(r.saves).toEqual(["abc"]);
  });

  it("tells each change at once and saves after the pause, once", () => {
    const r = rig();
    r.type("ab");
    r.type("abc");
    expect(r.changes).toEqual(["ab", "abc"]);
    expect(r.saves).toEqual([]);
    expect(r.pending()).toBe(1);
    r.pause();
    expect(r.saves).toEqual(["abc"]);
    r.pause();
    expect(r.saves).toEqual(["abc"]);
  });

  it("tells nothing and saves nothing while a composition is open", () => {
    const r = rig();
    r.compose(true);
    r.type("aか");
    r.type("a漢");
    expect(r.changes).toEqual([]);
    expect(r.pending()).toBe(0);
    r.gate.blurred();
    r.pause();
    expect(r.saves).toEqual([]);
    r.compose(false);
    r.gate.settle();
    expect(r.changes).toEqual(["a漢"]);
    r.pause();
    expect(r.saves).toEqual(["a漢"]);
  });

  it("a pause that ends mid-composition doesn't save; the composition's end starts it again", () => {
    const r = rig();
    r.type("ab");
    r.compose(true);
    r.pause();
    expect(r.saves).toEqual([]);
    r.compose(false);
    r.gate.settle();
    r.pause();
    expect(r.saves).toEqual(["ab"]);
  });

  it("settle with nothing held tells nothing", () => {
    const r = rig();
    r.gate.settle();
    expect(r.changes).toEqual([]);
    expect(r.pending()).toBe(0);
  });

  it("blur saves at once; flush tells and saves even mid-composition (the window is closing)", () => {
    const r = rig();
    r.type("ab");
    r.gate.blurred();
    expect(r.saves).toEqual(["ab"]);
    expect(r.pending()).toBe(0);
    r.compose(true);
    r.type("abか");
    r.gate.flush();
    expect(r.changes).toEqual(["ab", "abか"]);
    expect(r.saves).toEqual(["ab", "abか"]);
  });

  it("after dispose nothing is told or saved", () => {
    const r = rig();
    r.type("ab");
    r.gate.dispose();
    r.pause();
    r.gate.flush();
    expect(r.saves).toEqual([]);
  });
});
