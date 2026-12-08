/**
 * Quitting or closing with unsaved changes (plan Task 20): the changes a disk error kept are never
 * dropped silently. The window's close is held while any are unsaved; a held close (or Close
 * Project, or opening another project) asks first. "Quit Without Saving" drops them and quits;
 * Cancel keeps everything. With nothing unsaved nothing is asked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const closeRequests: string[] = [];
vi.mock("../../src/ui/windows/index.js", () => ({
  requestCloseWindow: vi.fn(async (key: string) => {
    closeRequests.push(key);
  }),
}));

let answer = false;
const asked: { title: string; action: string; variant?: string }[] = [];
vi.mock("../../src/ui/look/kit/confirm.js", () => ({
  confirm: vi.fn(async (o: { title: string; action: string; variant?: string }) => {
    asked.push(o);
    return answer;
  }),
}));

type History = typeof import("../../src/ui/history.js");
type Ending = typeof import("../../src/ui/shell/unsaved-ending.js");
let h: History;
let ending: Ending;
let held: boolean[];
/** The unsaved counts told with each hold. */
let counts: (number | undefined)[];
let closed: number;

beforeEach(async () => {
  answer = false;
  asked.length = 0;
  held = [];
  counts = [];
  closed = 0;
  vi.stubGlobal("window", {
    kinetic: {
      project: {
        applyBatch: vi.fn(async () => ({
          problem: { key: "project.write.readOnly" },
          reason: "project.json is read-only",
          code: "EACCES",
        })),
      },
      output: { append: vi.fn(async () => {}) },
      window: {
        setCloseHeld: vi.fn(async (on: boolean, count?: number) => {
          held.push(on);
          counts.push(count);
        }),
      },
    },
    close: () => void closed++,
  });
  vi.resetModules();
  h = await import("../../src/ui/history.js");
  ending = await import("../../src/ui/shell/unsaved-ending.js");
  const store = await import("../../src/ui/store.js");
  h.gatePayload(
    {
      dir: "/p",
      name: "p",
      load: { project: { settings: {}, tracks: [], assets: [] }, componentCode: "", assets: [] },
      problems: [],
      changed: [],
      reason: "open",
      writes: 0,
    },
    (p) => store.useStore.getState().applyPayload(p),
  );
});
afterEach(() => vi.unstubAllGlobals());

const keepOne = () =>
  h.applyBatch([{ type: "setProjectPref", payload: { id: "test.prefs.a", value: 1 } }], {
    by: "you",
  });

describe("unsaved changes at the end", () => {
  it("nothing unsaved: nothing is asked, the close goes on", async () => {
    expect(await ending.confirmLoseUnsaved("close")).toBe(true);
    expect(asked).toEqual([]);
  });

  it("asks before closing; Cancel keeps the changes", async () => {
    await keepOne();
    expect(await ending.confirmLoseUnsaved("close")).toBe(false);
    expect(asked[0]).toMatchObject({
      title: "Close without saving changes?",
      action: "Close Without Saving",
      variant: "danger",
    });
    expect(h.unsavedCount()).toBe(1);
  });

  it("the danger answer drops them, then the close goes on", async () => {
    await keepOne();
    answer = true;
    expect(await ending.confirmLoseUnsaved("close")).toBe(true);
    expect(h.unsavedCount()).toBe(0);
  });

  it("holds the window's close while changes are unsaved, or a question is open", async () => {
    const off = ending.holdCloseWhileUnsaved();
    expect(held.at(-1)).toBe(false);
    await keepOne();
    expect(held.at(-1)).toBe(true);
    // the count goes with it, for a Windows session end's log
    expect(counts.at(-1)).toBe(1);
    ending.questionHeld(true);
    await h.discardUnsaved();
    expect(held.at(-1)).toBe(true);
    ending.questionHeld(false);
    expect(held.at(-1)).toBe(false);
    off();
  });

  it("a held close with unsaved changes asks to quit; Quit Without Saving lets the window close", async () => {
    const off = ending.holdCloseWhileUnsaved();
    await keepOne();
    await ending.closeBlocked();
    expect(asked[0]?.title).toBe("Quit without saving changes?");
    expect(closed).toBe(0);
    answer = true;
    await ending.closeBlocked();
    expect(h.unsavedCount()).toBe(0);
    expect(held.at(-1)).toBe(false);
    expect(closed).toBe(1);
    off();
  });

  it("another window's held close (Settings' X) with changes unsaved asks nothing: it closes as its X does (ADR 0016)", async () => {
    closeRequests.length = 0;
    const off = ending.holdCloseWhileUnsaved();
    await keepOne();
    await ending.closeBlocked("settings");
    expect(asked).toEqual([]);
    expect(closed).toBe(0);
    expect(closeRequests).toEqual(["settings"]);
    // the main window's held close still asks
    await ending.closeBlocked("main");
    expect(asked[0]?.title).toBe("Quit without saving changes?");
    expect(closeRequests).toEqual(["settings"]);
    off();
  });

  it("another window's held close after the unsaved changes were saved still closes it (review minor 3)", async () => {
    closeRequests.length = 0;
    await ending.closeBlocked("settings");
    expect(asked).toEqual([]);
    expect(closeRequests).toEqual(["settings"]);
  });
});

describe("the Code Editor's typing a save refused joins the one question (review 48B C2)", () => {
  /** A source like the Code Editor's: files a refused save holds. */
  function source(files: string[]) {
    const fns = new Set<() => void>();
    let held = [...files];
    const src = {
      files: () => held,
      subscribe: (fn: () => void) => {
        fns.add(fn);
        return () => fns.delete(fn);
      },
      discard: vi.fn(() => {
        held = [];
        for (const fn of fns) fn();
      }),
    };
    return {
      src,
      set(next: string[]) {
        held = next;
        for (const fn of fns) fn();
      },
    };
  }

  it("holds the main window's close while a source holds a file, and counts it", async () => {
    const off = ending.holdCloseWhileUnsaved();
    const s = source([]);
    const offSrc = ending.registerUnsavedSource(s.src);
    expect(held.at(-1)).toBe(false);
    s.set(["components/Title.ts"]);
    expect(held.at(-1)).toBe(true);
    expect(counts.at(-1)).toBe(1);
    offSrc();
    expect(held.at(-1)).toBe(false);
    off();
  });

  it("the quit asks once, naming the file; Quit Without Saving lets it go and quits", async () => {
    const off = ending.holdCloseWhileUnsaved();
    const s = source(["components/Title.ts"]);
    const offSrc = ending.registerUnsavedSource(s.src);
    await ending.closeBlocked();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      title: "Quit without saving changes?",
      body: "Your typing in Title.ts isn't in the file.",
    });
    expect(closed).toBe(0);
    answer = true;
    await ending.closeBlocked();
    expect(s.src.discard).toHaveBeenCalledTimes(1);
    expect(closed).toBe(1);
    offSrc();
    off();
  });

  it("with project changes too, one question names both", async () => {
    await keepOne();
    const s = source(["components/Title.ts", "components/Logo.ts"]);
    const offSrc = ending.registerUnsavedSource(s.src);
    expect(await ending.confirmLoseUnsaved("close")).toBe(false);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      title: "Close without saving changes?",
      body: "1 change isn't in project.json, and your typing in 2 code files isn't in them.",
    });
    offSrc();
  });
});
