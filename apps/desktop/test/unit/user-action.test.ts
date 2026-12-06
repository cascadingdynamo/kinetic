/**
 * Whether the user started an extension's action (Task 30 review, I3): its own command running,
 * or user activation after a press in its own UI; never inside a host callback.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  asCallback,
  commandRun,
  notByUser,
  noteUserInput,
  ownerOfTarget,
  startedByUser,
} from "../../src/ui/extension-host/user-action.js";

afterEach(() => {
  noteUserInput({ isTrusted: true, target: null });
  vi.unstubAllGlobals();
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

  it("a throwing command ends its window", () => {
    const run = commandRun("a", () => {
      throw new Error("x");
    });
    expect(() => run()).toThrow("x");
    expect(startedByUser("a")).toBe(false);
  });

  it("never inside a callback, nor a command run on the extension's own", () => {
    const seen: boolean[] = [];
    const run = commandRun("a", () => {
      seen.push(startedByUser("a"));
    });
    asCallback(() => run());
    notByUser(() => run());
    expect(seen).toEqual([false, false]);
  });
});

/** An element inside a root whose attribute `attr` is `id`. */
const inside = (attr: string, id: string) => ({
  closest: () => ({ getAttribute: (a: string) => (a === attr ? id : null) }),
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
