/**
 * Live Checks' grace (#15): a new finding on a clip you are editing is counted at once but not
 * listed until the edit settles: the gesture ends, or 1.5 s pass after your last change. What was
 * already listed for that clip stays listed; other clips, and agents' changes, wait for nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GRACE_MS, heldBack, startChecksGrace, subscribeGrace } from "../../src/ui/checks/grace.js";
import { checkCounts, listChecks } from "../../src/ui/checks/registry.js";
import { createKineticApi } from "../../src/ui/extension-api/host.js";
import type { ApiCheck } from "../../src/ui/extension-api/index.js";
import type { Editing } from "../../src/ui/history.js";

let checks: ApiCheck[] = [];
const sourceListeners = new Set<() => void>();
function setChecks(next: ApiCheck[]): void {
  checks = next;
  for (const l of sourceListeners) l();
}
const editing = new Set<(e: Editing) => void>();
const tell = (e: Editing) => {
  for (const l of editing) l(e);
};
const onClip = (clip: string, code: string): ApiCheck => ({
  severity: "warning",
  message: `${code} on ${clip}`,
  code,
  clip,
});
/** The messages listed (not held back). */
const listed = () =>
  listChecks()
    .filter((e) => !heldBack(e))
    .map((e) => e.message);

const offs: (() => void)[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  checks = [];
  offs.push(
    createKineticApi("test").registerCheckSource({
      id: "test.src",
      get: () => checks,
      subscribe: (l) => {
        sourceListeners.add(l);
        return () => sourceListeners.delete(l);
      },
    }),
  );
  offs.push(
    startChecksGrace((fn) => {
      editing.add(fn);
      return () => editing.delete(fn);
    }),
  );
});
afterEach(() => {
  for (const off of offs.splice(0).reverse()) off();
  vi.useRealTimers();
});

describe("Live Checks' grace", () => {
  it("a finding that appears on the clip you changed is counted at once and listed after 1.5 s", () => {
    setChecks([onClip("c1", "a")]);
    tell({ kind: "change", clips: ["c1"] });
    setChecks([onClip("c1", "a"), onClip("c1", "b"), onClip("c2", "c")]);
    expect(checkCounts().warnings).toBe(3);
    // the one already listed stays; the other clip's is listed at once
    expect(listed()).toEqual(["a on c1", "c on c2"]);
    const spy = vi.fn();
    offs.push(subscribeGrace(spy));
    vi.advanceTimersByTime(GRACE_MS - 1);
    expect(listed()).toEqual(["a on c1", "c on c2"]);
    expect(spy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(spy).toHaveBeenCalled();
    expect(listed()).toEqual(["a on c1", "b on c1", "c on c2"]);
  });

  it("each change of the clip starts the 1.5 s again (typing)", () => {
    tell({ kind: "change", clips: ["c1"] });
    setChecks([onClip("c1", "b")]);
    vi.advanceTimersByTime(1000);
    tell({ kind: "change", clips: ["c1"] });
    vi.advanceTimersByTime(1000);
    expect(listed()).toEqual([]);
    vi.advanceTimersByTime(GRACE_MS - 1000);
    expect(listed()).toEqual(["b on c1"]);
  });

  it("a gesture holds its clips' new findings until it ends, however long it lasts", () => {
    tell({ kind: "gesture", clips: ["c1"] });
    setChecks([onClip("c1", "b")]);
    vi.advanceTimersByTime(GRACE_MS * 4);
    expect(listed()).toEqual([]);
    expect(checkCounts().warnings).toBe(1);
    tell({ kind: "gesture", clips: ["c1", "c2"] });
    setChecks([onClip("c1", "b"), onClip("c2", "d")]);
    expect(listed()).toEqual([]);
    tell({ kind: "end" });
    expect(listed()).toEqual(["b on c1", "d on c2"]);
  });

  it("a finding that goes away while held and comes back after is listed as any other", () => {
    tell({ kind: "change", clips: ["c1"] });
    setChecks([onClip("c1", "b")]);
    setChecks([]);
    vi.advanceTimersByTime(GRACE_MS);
    setChecks([onClip("c1", "b")]);
    expect(listed()).toEqual(["b on c1"]);
  });

  it("a hold ends on time when the wall clock steps back (it never compares clocks)", () => {
    tell({ kind: "change", clips: ["c1"] });
    setChecks([{ severity: "error", message: "boom", code: "x", clip: "c1" }]);
    vi.setSystemTime(Date.now() - 5);
    vi.advanceTimersByTime(GRACE_MS);
    expect(listed()).toEqual(["boom"]);
  });

  it("a hold ends on time when the wall clock lags its timer (a timer that fires early)", () => {
    tell({ kind: "change", clips: ["c1"] });
    setChecks([onClip("c1", "b")]);
    // the timer fires while Date.now() still reads 1 ms before the hold's end
    vi.setSystemTime(Date.now() - 1);
    vi.advanceTimersByTime(GRACE_MS);
    expect(listed()).toEqual(["b on c1"]);
  });

  it("a hold never outlives GRACE_MS after the last change once its gesture has ended", () => {
    tell({ kind: "gesture", clips: ["c1"] });
    tell({ kind: "change", clips: ["c1"] });
    setChecks([onClip("c1", "b")]);
    vi.advanceTimersByTime(GRACE_MS * 2);
    expect(listed()).toEqual([]);
    tell({ kind: "end" });
    // the change's time is long past: the end of the gesture ends the hold
    expect(listed()).toEqual(["b on c1"]);
  });

  it("a gesture that ends before the change's time keeps the hold until that time", () => {
    tell({ kind: "gesture", clips: ["c1"] });
    tell({ kind: "change", clips: ["c1"] });
    setChecks([onClip("c1", "b")]);
    tell({ kind: "end" });
    expect(listed()).toEqual([]);
    vi.advanceTimersByTime(GRACE_MS);
    expect(listed()).toEqual(["b on c1"]);
  });

  it("a finding with no clip is never held", () => {
    tell({ kind: "change", clips: ["c1"] });
    setChecks([{ severity: "error", message: "bad fps" }]);
    expect(listed()).toEqual(["bad fps"]);
  });

  it("stops holding when stopped", () => {
    tell({ kind: "gesture", clips: ["c1"] });
    setChecks([onClip("c1", "b")]);
    for (const off of offs.splice(1).reverse()) off();
    expect(listed()).toEqual(["b on c1"]);
  });
});
