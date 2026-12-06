/**
 * Whether the user started an extension's action (Task 30 review, I3): its own command running,
 * or user activation after a press in its own UI; never inside a host callback.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  asCallback,
  commandRun,
  noteUserInput,
  ownerOfTarget,
  startedByUser,
} from "../../src/ui/extension-host/user-action.js";

afterEach(() => {
  noteUserInput({ isTrusted: true, target: null });
  vi.unstubAllGlobals();
});

/** An element inside a root whose attribute `attr` is `id`. */
const inside = (attr: string, id: string) => ({
  closest: () => ({ getAttribute: (a: string) => (a === attr ? id : null) }),
});

describe("startedByUser", () => {
  it("while the owner's command runs, until its promise settles; not for another owner", async () => {
    let seen: boolean[] = [];
    let release!: () => void;
    const run = commandRun("a", async () => {
      seen.push(startedByUser("a"), startedByUser("b"));
      await new Promise<void>((r) => {
        release = r;
      });
      seen.push(startedByUser("a"));
    });
    const done = run();
    expect(startedByUser("a")).toBe(true);
    release();
    await done;
    expect(seen).toEqual([true, false, true]);
    expect(startedByUser("a")).toBe(false);
    seen = [];
  });

  it("never in a run an agent or another extension asked for, even while the user's own run of the owner is open", async () => {
    let release!: () => void;
    const open = commandRun("a", () => new Promise<void>((r) => (release = r)))();
    expect(startedByUser("a")).toBe(true);
    expect(startedByUser("a", () => "agent:bot")).toBe(false);
    expect(startedByUser("a", () => "extension:b")).toBe(false);
    expect(startedByUser("a", () => undefined)).toBe(true);
    release();
    await open;
  });

  it("a throwing command ends its window", () => {
    const run = commandRun("a", () => {
      throw new Error("x");
    });
    expect(() => run()).toThrow("x");
    expect(startedByUser("a")).toBe(false);
  });

  it("never inside a callback, nor a command an agent or another extension ran", () => {
    const seen: boolean[] = [];
    let by: string | undefined;
    const run = commandRun(
      "a",
      () => {
        seen.push(startedByUser("a"));
      },
      () => by,
    );
    asCallback(() => run());
    by = "agent:helper";
    run();
    by = "extension:b";
    run();
    by = undefined;
    run();
    expect(seen).toEqual([false, false, false, true]);
  });

  it("a press outside the owner's UI ends a command that hasn't settled (R2)", async () => {
    let release!: () => void;
    const run = commandRun("a", () => new Promise<void>((r) => (release = r)));
    const done = run();
    // a press in its own panel keeps it the user's
    noteUserInput({ isTrusted: true, target: inside("data-panel-host", "a.panel") });
    expect(startedByUser("a")).toBe(true);
    // a script's event changes nothing
    noteUserInput({ isTrusted: false, target: null });
    expect(startedByUser("a")).toBe(true);
    // a press anywhere else (Kinetic's own UI, another extension's) ends it
    noteUserInput({ isTrusted: true, target: inside("data-panel-host", "b.panel") });
    expect(startedByUser("a")).toBe(false);
    release();
    await done;
    expect(startedByUser("a")).toBe(false);
  });

  it("a held key's auto-repeat is no new press: it neither ends a run nor moves the last press (M1)", () => {
    let release!: () => void;
    const run = commandRun("a", () => new Promise<void>((r) => (release = r)));
    noteUserInput({ isTrusted: true, target: inside("data-panel-host", "a.panel") });
    void run();
    // the shortcut's key, still held, repeats after the run began, wherever focus is
    noteUserInput({
      isTrusted: true,
      target: null,
      timeStamp: performance.now() + 1,
      repeat: true,
    });
    expect(startedByUser("a")).toBe(true);
    release();
  });

  it("the press that ran a command doesn't end it, though it is noted after the run began", () => {
    const pressedAt = performance.now();
    let seen: boolean | undefined;
    const run = commandRun("a", () => {
      // a shortcut's handler runs it before a later listener notes the same key press
      noteUserInput({ isTrusted: true, target: null, timeStamp: pressedAt });
      seen = startedByUser("a");
    });
    run();
    expect(seen).toBe(true);
  });

  it("a later run still counts after a press ended an earlier one; each run ends on its own", async () => {
    let releaseFirst!: () => void;
    let releaseSecond!: () => void;
    const first = commandRun("a", () => new Promise<void>((r) => (releaseFirst = r)))();
    noteUserInput({ isTrusted: true, target: null, timeStamp: performance.now() });
    const second = commandRun("a", () => new Promise<void>((r) => (releaseSecond = r)))();
    expect(startedByUser("a")).toBe(true);
    releaseFirst();
    await first;
    expect(startedByUser("a")).toBe(true);
    releaseSecond();
    await second;
    expect(startedByUser("a")).toBe(false);
  });
});

describe("ownerOfTarget", () => {
  it("the owner of the panel, status item or section the press is in; null for Kinetic's own", () => {
    expect(ownerOfTarget(inside("data-panel-host", "ext.panel"))).toBe("ext");
    expect(ownerOfTarget(inside("data-status-slot", "check-count.item"))).toBe("check-count");
    expect(ownerOfTarget(inside("data-inspector-section", "ext.size"))).toBe("ext");
    expect(ownerOfTarget(inside("data-panel-host", "timeline"))).toBeNull();
    expect(ownerOfTarget({ closest: () => null })).toBeNull();
    expect(ownerOfTarget(null)).toBeNull();
  });
});
