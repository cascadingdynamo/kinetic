/**
 * The UI's minimal history (`ui/history.ts`, plan Task 10): each change to the project is an
 * operation applied through main, with its inverse kept for Undo and Redo. The bridge is faked by
 * running the real `applyOperationToText` on an in-memory project.json.
 */
import { applyOperationToText, createOperationContext, type OperationCall } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type History = typeof import("../../src/ui/history.js");
type Store = typeof import("../../src/ui/store.js");

const START = '{\n  "schemaVersion": 1,\n  "settings": {}\n}\n';
let file: string;
let calls: OperationCall[];
let refuseNext: { key: string } | undefined;
let writes: number;
let h: History;
let store: Store;

const set = (id: string, value?: unknown): OperationCall => ({
  type: "setProjectPref",
  payload: value === undefined ? { id } : { id, value },
});
const prefs = () => (JSON.parse(file) as { prefs?: Record<string, unknown> }).prefs;

beforeEach(async () => {
  file = START;
  calls = [];
  refuseNext = undefined;
  writes = 0;
  vi.stubGlobal("window", {
    kinetic: {
      project: {
        applyOperation: vi.fn(async (call: OperationCall) => {
          calls.push(call);
          if (refuseNext) {
            const problem = refuseNext;
            refuseNext = undefined;
            return { problem, reason: "refused for the test" };
          }
          const r = applyOperationToText(file, call, createOperationContext());
          if ("problem" in r)
            return { problem: { key: "project.write.refused" }, reason: r.problem };
          file = r.text;
          return { inverse: r.inverse, write: ++writes };
        }),
      },
      output: { append: vi.fn(async () => {}) },
    },
  });
  vi.resetModules();
  h = await import("../../src/ui/history.js");
  store = await import("../../src/ui/store.js");
});
afterEach(() => vi.unstubAllGlobals());

describe("exact undo bytes (I2)", () => {
  it("Undo and Redo hand main the bytes' hashes its answer gave, each for its own step", async () => {
    let n = 0;
    const fn = vi.fn(async (_call: OperationCall, exact?: { before: string; after: string }) => {
      n++;
      return {
        inverse: set("test.prefs.flag"),
        write: n,
        exact: { before: `b${n}`, after: `a${n}` },
        got: exact,
      };
    });
    (
      window as unknown as { kinetic: { project: { applyOperation: unknown } } }
    ).kinetic.project.applyOperation = fn;
    await h.applyOp(set("test.prefs.flag", true), "you");
    await h.undo();
    await h.redo();
    expect(fn.mock.calls.map((c) => c[1])).toEqual([
      undefined,
      { before: "b1", after: "a1" },
      { before: "b2", after: "a2" },
    ]);
  });
});

describe("history", () => {
  it("apply, undo, redo: a round trip", async () => {
    expect(h.canUndo()).toBe(false);
    expect(await h.applyOp(set("test.prefs.flag", true), "you")).toBe(true);
    expect(prefs()).toEqual({ "test.prefs.flag": true });
    expect(h.canUndo()).toBe(true);
    expect(h.canRedo()).toBe(false);

    await h.undo();
    expect(file).toBe(START);
    expect(h.canUndo()).toBe(false);
    expect(h.canRedo()).toBe(true);

    await h.redo();
    expect(prefs()).toEqual({ "test.prefs.flag": true });
    expect(h.canUndo()).toBe(true);
    expect(h.canRedo()).toBe(false);
  });

  it("a new change clears Redo", async () => {
    await h.applyOp(set("test.prefs.a", 1), "you");
    await h.undo();
    expect(h.canRedo()).toBe(true);
    await h.applyOp(set("test.prefs.b", 2), "you");
    expect(h.canRedo()).toBe(false);
  });

  it("undo after an outside edit of the same pref sets the value from before Kinetic's change", async () => {
    await h.applyOp(set("test.prefs.n", 1), "you");
    await h.applyOp(set("test.prefs.n", 2), "you");
    // the user edits the file by hand: n becomes 7, and another member changes too
    file = file
      .replace('"test.prefs.n": 2', '"test.prefs.n": 7')
      .replace('"settings": {}', '"settings": {"x": 1}');
    await h.undo();
    expect(prefs()).toEqual({ "test.prefs.n": 1 });
    expect(JSON.parse(file).settings).toEqual({ x: 1 });
    // redo takes back exactly what the undo did: the hand-written 7 returns, never lost
    await h.redo();
    expect(prefs()).toEqual({ "test.prefs.n": 7 });
    expect(JSON.parse(file).settings).toEqual({ x: 1 });
  });

  it("a refused change shows a bad toast with its problem and adds nothing to history", async () => {
    refuseNext = { key: "project.write.hasErrors" };
    expect(await h.applyOp(set("test.prefs.flag", true), "you")).toBe(false);
    expect(h.canUndo()).toBe(false);
    const toasts = store.useStore.getState().toasts;
    expect(toasts).toHaveLength(1);
    expect(toasts[0]?.tone).toBe("bad");
    expect(toasts[0]?.text).toBe(
      "Couldn't save the change to project.json. Fix its errors, then try again.",
    );
  });

  it("the undo-impossible refusal names the pref, with no confirmation", async () => {
    refuseNext = { key: "project.write.undoImpossible", id: "test.prefs.big" } as never;
    await h.applyOp(set("test.prefs.big"), "you");
    expect(store.useStore.getState().toasts[0]?.text).toBe(
      "Couldn't change “test.prefs.big”: undo can't put its current value back. Fix its value in project.json, then try again.",
    );
    expect(store.useStore.getState().toasts[0]?.actions).toBeUndefined();
  });

  it("a refused undo keeps the entry, so Undo can be tried again", async () => {
    await h.applyOp(set("test.prefs.flag", true), "you");
    refuseNext = { key: "project.write.readOnly" };
    await h.undo();
    expect(h.canUndo()).toBe(true);
    expect(h.canRedo()).toBe(false);
    expect(prefs()).toEqual({ "test.prefs.flag": true });
    await h.undo();
    expect(file).toBe(START);
  });

  it("changes run one at a time, in order", async () => {
    const a = h.applyOp(set("test.prefs.n", 1), "you");
    const u = h.undo();
    const b = h.applyOp(set("test.prefs.n", 2), "you");
    await Promise.all([a, u, b]);
    expect(calls.map((c) => (c.payload as { value?: unknown }).value)).toEqual([1, undefined, 2]);
    expect(prefs()).toEqual({ "test.prefs.n": 2 });
    expect(h.canRedo()).toBe(false);
  });

  it("clearHistory empties both stacks and tells subscribers", async () => {
    const heard = vi.fn();
    h.subscribeHistory(heard);
    await h.applyOp(set("test.prefs.a", 1), "you");
    await h.undo();
    heard.mockClear();
    h.clearHistory();
    expect(h.canUndo()).toBe(false);
    expect(h.canRedo()).toBe(false);
    expect(heard).toHaveBeenCalled();
  });

  it("tells operation listeners what each applied call did", async () => {
    const seen: OperationCall[] = [];
    h.onOperationApplied((c) => seen.push(c));
    await h.applyOp(set("test.prefs.a", 1), "you");
    await h.undo();
    expect(seen).toEqual([set("test.prefs.a", 1), set("test.prefs.a")]);
  });
});
