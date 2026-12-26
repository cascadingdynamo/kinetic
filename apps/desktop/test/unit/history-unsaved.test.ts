/**
 * Disk errors keep the edit (plan Task 20, spec §4.2): main's write fails with a disk error
 * (ENOSPC, EACCES, EROFS, EBUSY after its retries, a vanished folder), the change stays on screen
 * and is marked unsaved; the next change or Retry writes it first, then the new one. One toast
 * when the project becomes unsaved (and when a Retry the user asked for fails), an Output line
 * with the code for every failed write. The bridge is faked by the real `applyBatchToText` on an
 * in-memory project.json, failing with the code the test sets.
 */
import { applyBatchToText, createOperationContext, type OperationCall } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectBatchMeta, ProjectPayload } from "../../src/shared/bridge.js";
import type { OutputEntry } from "../../src/shared/output-entry.js";
import { keepsChange, type ProjectWriteProblem } from "../../src/shared/project-write.js";

type History = typeof import("../../src/ui/history.js");
type Store = typeof import("../../src/ui/store.js");
type Out = typeof import("../../src/ui/output/log.js");

const DOC = { schemaVersion: 2, settings: { fps: 30, durationFrames: 10 }, tracks: [], assets: [] };
let file: string;
let writes: number;
/** The disk error every write fails with, or none. */
let failing: { key: ProjectWriteProblem["key"]; code: string } | undefined;
let asked: OperationCall[][];
let h: History;
let store: Store;
let out: Out;

const set = (id: string, value: unknown): OperationCall => ({
  type: "setProjectPref",
  payload: { id, value },
});
const prefs = () => (JSON.parse(file) as { prefs?: Record<string, unknown> }).prefs;
const shownPrefs = () =>
  (
    store.useStore.getState().project?.load.project as
      | { prefs?: Record<string, unknown> }
      | undefined
  )?.prefs;
const toasts = () => store.useStore.getState().toasts;
const outputLines = () => out.listOutput().map((e: OutputEntry) => e.text);

async function main(batch: OperationCall[], _meta: ProjectBatchMeta) {
  asked.push(batch);
  if (failing)
    return {
      problem: { key: failing.key },
      reason: `Couldn't write project.json: ${failing.code} for the test`,
      code: failing.code,
    };
  const r = applyBatchToText(file, batch, createOperationContext());
  if ("problem" in r) return { problem: { key: "project.write.refused" }, reason: r.problem };
  if (r.touched.length === 0) return { inverse: r.inverse, touched: [] };
  file = r.text;
  writes++;
  return { inverse: r.inverse, touched: r.touched, write: writes };
}

const payload = (over: Partial<ProjectPayload> = {}): ProjectPayload => ({
  dir: "/p",
  name: "p",
  load: { project: JSON.parse(file), componentCode: "", assets: [] },
  problems: [],
  changed: ["project.json"],
  reason: "reload",
  writes,
  ...over,
});

beforeEach(async () => {
  file = `${JSON.stringify(DOC, null, 2)}\n`;
  writes = 0;
  failing = undefined;
  asked = [];
  vi.stubGlobal("window", {
    kinetic: {
      project: { applyBatch: vi.fn(main) },
      output: { append: vi.fn(async () => {}) },
    },
  });
  vi.resetModules();
  h = await import("../../src/ui/history.js");
  store = await import("../../src/ui/store.js");
  out = await import("../../src/ui/output/log.js");
  h.gatePayload(payload({ reason: "open", writes: 0 }), (p) =>
    store.useStore.getState().applyPayload(p),
  );
});
afterEach(() => vi.unstubAllGlobals());

const CODES = [
  ["project.write.diskFull", "ENOSPC", "Couldn't save project.json: the disk is full."],
  ["project.write.readOnly", "EACCES", "Couldn't save project.json: it's read-only."],
  ["project.write.readOnlyDisk", "EROFS", "Couldn't save project.json: the disk is read-only."],
  ["project.write.busy", "EBUSY", "Couldn't save project.json: another program is using it."],
  ["project.write.gone", "ENOENT", "Couldn't save project.json: it or its folder is missing."],
  ["project.write.ioFailed", "EIO", "Couldn't save project.json."],
] as const;

describe("a disk error keeps the change unsaved", () => {
  it.each(CODES)("%s (%s): toast, Output line with the code, unsaved", async (key, code, what) => {
    failing = { key, code };
    expect(await h.applyBatch([set("test.prefs.a", 1)], { by: "you" })).toBe(true);
    // still on screen, not on disk, no entry yet (main gave no undo)
    expect(shownPrefs()).toEqual({ "test.prefs.a": 1 });
    expect(prefs()).toBeUndefined();
    expect(h.unsavedCount()).toBe(1);
    // Undo can take it back on the page alone (no write)
    expect(h.canUndo()).toBe(true);
    expect(h.historyEntries()).toHaveLength(0);
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]?.tone).toBe("bad");
    expect(toasts()[0]?.text.startsWith(what)).toBe(true);
    expect(toasts()[0]?.text).toContain("“Retry Save”");
    expect(outputLines()).toContainEqual(expect.stringContaining(`(${code})`));
    expect(keepsChange({ key } as ProjectWriteProblem)).toBe(true);
  });

  it("the next change waits behind it, untried; Retry writes both, in order, as entries", async () => {
    failing = { key: "project.write.diskFull", code: "ENOSPC" };
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    failing = undefined;
    await h.applyBatch([set("test.prefs.b", 2)], { by: "you" });
    // not tried again on every edit (a held file on Windows takes ~2 s per try)
    expect(asked).toEqual([[set("test.prefs.a", 1)]]);
    expect(h.unsavedCount()).toBe(2);
    expect(await h.retrySave()).toBe(true);
    expect(prefs()).toEqual({ "test.prefs.a": 1, "test.prefs.b": 2 });
    expect(asked.slice(1)).toEqual([[set("test.prefs.a", 1)], [set("test.prefs.b", 2)]]);
    expect(h.unsavedCount()).toBe(0);
    expect(h.historyEntries()).toHaveLength(2);
    await h.undo();
    expect(prefs()).toEqual({ "test.prefs.a": 1 });
  });

  it("while it still fails, a later change joins the unsaved ones untried, with no second toast", async () => {
    failing = { key: "project.write.readOnly", code: "EACCES" };
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    await h.applyBatch([set("test.prefs.b", 2)], { by: "you" });
    expect(h.unsavedCount()).toBe(2);
    expect(shownPrefs()).toEqual({ "test.prefs.a": 1, "test.prefs.b": 2 });
    // the second waits behind the first, untried, so the order on disk stays
    expect(asked).toEqual([[set("test.prefs.a", 1)]]);
    expect(toasts()).toHaveLength(1);
  });

  it("Retry writes them all; a Retry that fails says so again", async () => {
    failing = { key: "project.write.diskFull", code: "ENOSPC" };
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    const first = toasts()[0]?.id;
    expect(await h.retrySave()).toBe(false);
    // raised again (the same words replace the old toast)
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]?.id).not.toBe(first);
    failing = undefined;
    expect(await h.retrySave()).toBe(true);
    expect(prefs()).toEqual({ "test.prefs.a": 1 });
    expect(h.unsavedCount()).toBe(0);
    expect(h.canUndo()).toBe(true);
    // nothing unsaved: Retry has nothing to do
    expect(await h.retrySave()).toBe(true);
    expect(asked).toHaveLength(3);
  });

  it("a reload while unsaved keeps the change on what it read", async () => {
    failing = { key: "project.write.diskFull", code: "ENOSPC" };
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    // another program's save lands meanwhile
    file = file.replace('"tracks"', '"prefs": { "test.prefs.x": 9 },\n  "tracks"');
    h.gatePayload(payload(), (p) => store.useStore.getState().applyPayload(p));
    expect(shownPrefs()).toEqual({ "test.prefs.x": 9, "test.prefs.a": 1 });
    failing = undefined;
    await h.retrySave();
    expect(prefs()).toEqual({ "test.prefs.x": 9, "test.prefs.a": 1 });
  });

  it("Undo while the other track's change is kept after this one's saves first; while that fails it does nothing and says why", async () => {
    // prefs exists first, so the two changes touch separate values
    file = file.replace('"tracks"', '"prefs": { "test.prefs.z": 0 },\n  "tracks"');
    h.gatePayload(payload(), (p) => store.useStore.getState().applyPayload(p));
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    failing = { key: "project.write.diskFull", code: "ENOSPC" };
    await h.applyBatch([set("test.prefs.b", 2)], { by: "agent:test" });
    const first = toasts()[0]?.id;
    await h.undo();
    expect(shownPrefs()).toEqual({ "test.prefs.z": 0, "test.prefs.a": 1, "test.prefs.b": 2 });
    expect(toasts()[0]?.id).not.toBe(first);
    failing = undefined;
    await h.undo();
    // the unsaved change was written, then this track's change undone
    expect(prefs()).toEqual({ "test.prefs.z": 0, "test.prefs.b": 2 });
    expect(h.unsavedCount()).toBe(0);
  });

  it("entries can't be undone one by one (the History's rows) while a change is kept, as Undo can't", async () => {
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    expect(h.canUndoEntries()).toBe(true);
    failing = { key: "project.write.diskFull", code: "ENOSPC" };
    await h.applyBatch([set("test.prefs.b", 2)], { by: "agent:test" });
    expect(h.canUndoEntries()).toBe(false);
    expect(h.canUndo("you")).toBe(false);
  });

  it("a change refused on Retry for itself (not the file) rolls back with its own toast", async () => {
    failing = { key: "project.write.diskFull", code: "ENOSPC" };
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    await h.applyBatch([set("test.prefs.b", 2)], { by: "you" });
    failing = undefined;
    const bridge = window.kinetic.project as unknown as { applyBatch: typeof main };
    let first = true;
    bridge.applyBatch = vi.fn(async (b: OperationCall[], m: ProjectBatchMeta) => {
      if (!first) return main(b, m);
      first = false;
      return { problem: { key: "project.write.refused" }, reason: "bad value" };
    }) as never;
    expect(await h.retrySave()).toBe(true);
    // that one is dropped; the next is still written
    expect(h.unsavedCount()).toBe(0);
    expect(prefs()).toEqual({ "test.prefs.b": 2 });
    expect(shownPrefs()).toEqual({ "test.prefs.b": 2 });
  });

  it.each([
    "project.write.hasErrors",
    "project.write.unreadable",
    "project.write.changedOutside",
    "project.write.prefsNotObject",
    "project.write.upgradeFailed",
    "project.write.backupFailed",
    "project.write.failed",
  ] as const)(
    "a refusal about the file on Retry (%s) keeps every change, with one toast",
    async (key) => {
      failing = { key: "project.write.diskFull", code: "ENOSPC" };
      await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
      await h.applyBatch([set("test.prefs.b", 2)], { by: "you" });
      const before = toasts().length;
      failing = undefined;
      const bridge = window.kinetic.project as unknown as { applyBatch: typeof main };
      const real = bridge.applyBatch;
      bridge.applyBatch = vi.fn(async () => ({ problem: { key }, reason: "the file" })) as never;
      expect(await h.retrySave()).toBe(false);
      expect(h.unsavedCount()).toBe(2);
      expect(shownPrefs()).toEqual({ "test.prefs.a": 1, "test.prefs.b": 2 });
      expect(toasts().length - before).toBeLessThanOrEqual(1);
      expect(toasts().at(-1)?.tone).toBe("bad");
      // the file fixed: both are written
      bridge.applyBatch = real;
      expect(await h.retrySave()).toBe(true);
      expect(prefs()).toEqual({ "test.prefs.a": 1, "test.prefs.b": 2 });
    },
  );

  it("a code-less failure on Retry is no dead end: kept, one toast, and the next Retry writes it and what waited behind it", async () => {
    failing = { key: "project.write.diskFull", code: "ENOSPC" };
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    failing = undefined;
    const bridge = window.kinetic.project as unknown as { applyBatch: typeof main };
    const real = bridge.applyBatch;
    bridge.applyBatch = vi.fn(async () => ({
      problem: { key: "project.write.failed" },
      reason: "odd",
    })) as never;
    const before = toasts().length;
    expect(await h.retrySave()).toBe(false);
    expect(toasts().length - before).toBe(1);
    expect(h.unsavedCount()).toBe(1);
    bridge.applyBatch = real;
    // a new edit waits behind it, untried (never a write per edit while one is kept)
    expect(await h.applyBatch([set("test.prefs.b", 2)], { by: "you" })).toBe(true);
    expect(h.unsavedCount()).toBe(2);
    expect(await h.retrySave()).toBe(true);
    expect(h.unsavedCount()).toBe(0);
    expect(prefs()).toEqual({ "test.prefs.a": 1, "test.prefs.b": 2 });
    expect(h.historyEntries()).toHaveLength(2);
  });

  it("an undo that hits a disk error is refused as before: nothing kept, the entry stays", async () => {
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    failing = { key: "project.write.diskFull", code: "ENOSPC" };
    await h.undo();
    expect(h.unsavedCount()).toBe(0);
    expect(shownPrefs()).toEqual({ "test.prefs.a": 1 });
    expect(h.canUndo()).toBe(true);
  });

  it("discardUnsaved shows the document as saved and empties the list", async () => {
    failing = { key: "project.write.diskFull", code: "ENOSPC" };
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    await h.discardUnsaved();
    expect(h.unsavedCount()).toBe(0);
    expect(shownPrefs()).toBeUndefined();
  });

  it("discardUnsaved waits for a Retry in flight: what it wrote is an entry, never dropped on screen", async () => {
    failing = { key: "project.write.diskFull", code: "ENOSPC" };
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    failing = undefined;
    const bridge = window.kinetic.project as unknown as { applyBatch: typeof main };
    let answer: () => void = () => {};
    bridge.applyBatch = vi.fn(
      (b: OperationCall[], m: ProjectBatchMeta) =>
        new Promise((r) => {
          answer = () => r(main(b, m));
        }),
    ) as never;
    const retry = h.retrySave();
    await vi.waitFor(() => expect(bridge.applyBatch).toHaveBeenCalled());
    // "Close Without Saving" while the Retry's write is on its way
    const discard = h.discardUnsaved();
    answer();
    expect(await retry).toBe(true);
    await discard;
    expect(prefs()).toEqual({ "test.prefs.a": 1 });
    expect(shownPrefs()).toEqual({ "test.prefs.a": 1 });
    expect(h.historyEntries()).toHaveLength(1);
  });

  it("the ending saves what is unsaved, and fails (naming the count and code) when it can't", async () => {
    failing = { key: "project.write.diskFull", code: "ENOSPC" };
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    await expect(h.saveUnsavedForEnding()).rejects.toThrow(/1 project change.*ENOSPC/);
    failing = undefined;
    await h.saveUnsavedForEnding();
    expect(prefs()).toEqual({ "test.prefs.a": 1 });
  });

  it("subscribers hear when the unsaved count changes; clearHistory forgets it", async () => {
    const heard = vi.fn();
    h.subscribeHistory(heard);
    failing = { key: "project.write.diskFull", code: "ENOSPC" };
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    expect(heard).toHaveBeenCalled();
    h.clearHistory();
    expect(h.unsavedCount()).toBe(0);
  });

  it("refusals that aren't disk errors don't keep the change", () => {
    for (const key of [
      "project.write.hasErrors",
      "project.write.refused",
      "project.write.failed",
      "project.write.changedOutside",
      "project.write.backupFailed",
      "project.readOnly.newer",
    ] as const)
      expect(keepsChange({ key } as ProjectWriteProblem)).toBe(false);
  });
});

describe("Retry Save (project.retrySave)", () => {
  it("is a File command, available only while changes are unsaved, and writes them", async () => {
    const { registerProjectCommands } = await import("../../src/ui/commands/project.js");
    const registry = await import("../../src/ui/commands/registry.js");
    const off = registerProjectCommands();
    try {
      const cmd = registry.getCommands().find((c) => c.id === "project.retrySave");
      expect(cmd).toMatchObject({ title: "Retry Save", category: "File" });
      expect(cmd && registry.isAvailable(cmd)).toBe(false);
      failing = { key: "project.write.diskFull", code: "ENOSPC" };
      await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
      expect(cmd && registry.isAvailable(cmd)).toBe(true);
      failing = undefined;
      await registry.runCommand("project.retrySave");
      expect(prefs()).toEqual({ "test.prefs.a": 1 });
      expect(cmd && registry.isAvailable(cmd)).toBe(false);
    } finally {
      off();
    }
  });
});

describe("kept changes and the history (Task 20 review, fix round 1)", () => {
  it("Redo while a change is kept: never written over it; the kept change is saved and redo ends", async () => {
    await h.applyBatch([set("test.prefs.x", 1)], { by: "you" });
    await h.undo();
    expect(h.canRedo()).toBe(true);
    failing = { key: "project.write.readOnly", code: "EACCES" };
    await h.applyBatch([set("test.prefs.x", 2)], { by: "you" });
    // a kept change on this track ends its redo, as a saved one would
    expect(h.canRedo()).toBe(false);
    failing = undefined;
    await h.redo();
    // nothing to redo: nothing written, the kept change stays
    expect(asked).toHaveLength(3);
    expect(prefs()).toBeUndefined();
    expect(shownPrefs()).toEqual({ "test.prefs.x": 2 });
    expect(h.unsavedCount()).toBe(1);
    expect(await h.retrySave()).toBe(true);
    expect(h.historyEntries().map((e) => e.calls)).toEqual([[set("test.prefs.x", 2)]]);
    await h.undo();
    expect(prefs()).toBeUndefined();
  });

  it("a kept change on the other track leaves this track's redo", async () => {
    await h.applyBatch([set("test.prefs.x", 1)], { by: "you" });
    await h.undo();
    failing = { key: "project.write.readOnly", code: "EACCES" };
    await h.applyBatch([set("test.prefs.y", 2)], { by: "agent:test" });
    expect(h.canRedo("you")).toBe(true);
    expect(h.canRedo("others")).toBe(false);
  });

  it("Retry of a change older than another program's save to the same value asks first", async () => {
    let asks = 0;
    const answer = false;
    h.setConflictChooser(async (c) => {
      asks++;
      expect(c.kind).toBe("retry");
      expect(c.others.map((e) => e.by)).toEqual(["outside"]);
      return answer;
    });
    failing = { key: "project.write.readOnly", code: "EACCES" };
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    // another program saves a=5 meanwhile (main tells it as one outside change)
    failing = undefined;
    file = file.replace('"tracks"', '"prefs": { "test.prefs.a": 5 },\n  "tracks"');
    writes++;
    h.recordOutside({
      write: writes,
      inverse: [{ type: "replaceDocument", payload: { document: DOC } }],
      touched: [{ path: ["prefs", "test.prefs.a"] }],
      exact: { before: "a".repeat(64), after: "b".repeat(64) },
    });
    // Keep theirs: the kept change is dropped, theirs stays
    expect(await h.retrySave()).toBe(true);
    expect(asks).toBe(1);
    expect(prefs()).toEqual({ "test.prefs.a": 5 });
    expect(h.unsavedCount()).toBe(0);
  });

  /** A kept change of `by` (a=1), then another program's save of a=5, told to the page. */
  async function keptUnderTheirs(by: "you" | "agent:test" = "you") {
    failing = { key: "project.write.readOnly", code: "EACCES" };
    await h.applyBatch([set("test.prefs.a", 1)], { by });
    failing = undefined;
    file = file.replace('"tracks"', '"prefs": { "test.prefs.a": 5 },\n  "tracks"');
    writes++;
    h.recordOutside({
      write: writes,
      inverse: [{ type: "replaceDocument", payload: { document: DOC } }],
      touched: [{ path: ["prefs", "test.prefs.a"] }],
      exact: { before: "a".repeat(64), after: "b".repeat(64) },
    });
  }

  it("closing the question (Escape, the X) keeps the change kept and unsaved; the next Retry asks again", async () => {
    let asks = 0;
    h.setConflictChooser(async () => {
      asks++;
      return "dismissed";
    });
    await keptUnderTheirs();
    expect(await h.retrySave()).toBe(false);
    expect(h.unsavedCount()).toBe(1);
    expect(shownPrefs()).toEqual({ "test.prefs.a": 1 });
    expect(prefs()).toEqual({ "test.prefs.a": 5 });
    expect(await h.retrySave()).toBe(false);
    expect(asks).toBe(2);
  });

  it("Keep Theirs drops the kept change as an Undo would: Redo puts it back, kept", async () => {
    h.setConflictChooser(async () => false);
    await keptUnderTheirs();
    expect(await h.retrySave()).toBe(true);
    expect(h.unsavedCount()).toBe(0);
    expect(prefs()).toEqual({ "test.prefs.a": 5 });
    expect(h.canRedo("you")).toBe(true);
    await h.redo("you");
    expect(h.unsavedCount()).toBe(1);
    expect(shownPrefs()).toEqual({ "test.prefs.a": 1 });
  });

  it("Keep Theirs with a later kept change of the track after it: no Redo that would land out of order", async () => {
    h.setConflictChooser(async () => false);
    await keptUnderTheirs();
    // a later change of the same track, kept behind it (the disk still fails)
    failing = { key: "project.write.readOnly", code: "EACCES" };
    await h.applyBatch([set("test.prefs.b", 2)], { by: "you" });
    failing = undefined;
    expect(await h.retrySave()).toBe(true);
    expect(prefs()).toEqual({ "test.prefs.a": 5, "test.prefs.b": 2 });
    // a=1 was older than b=2: putting it back now would put it after b
    expect(h.canRedo("you")).toBe(false);
  });

  it("…and saving mine writes it over theirs", async () => {
    h.setConflictChooser(async () => true);
    failing = { key: "project.write.readOnly", code: "EACCES" };
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    failing = undefined;
    file = file.replace('"tracks"', '"prefs": { "test.prefs.a": 5 },\n  "tracks"');
    writes++;
    h.recordOutside({
      write: writes,
      inverse: [{ type: "replaceDocument", payload: { document: DOC } }],
      touched: [{ path: ["prefs", "test.prefs.a"] }],
      exact: { before: "a".repeat(64), after: "b".repeat(64) },
    });
    expect(await h.retrySave()).toBe(true);
    expect(prefs()).toEqual({ "test.prefs.a": 1 });
  });

  it("the ending never writes a kept change over another program's save: it stays unsaved", async () => {
    let asks = 0;
    h.setConflictChooser(async () => {
      asks++;
      return true;
    });
    failing = { key: "project.write.readOnly", code: "EACCES" };
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    failing = undefined;
    file = file.replace('"tracks"', '"prefs": { "test.prefs.a": 5 },\n  "tracks"');
    writes++;
    h.recordOutside({
      write: writes,
      inverse: [{ type: "replaceDocument", payload: { document: DOC } }],
      touched: [{ path: ["prefs", "test.prefs.a"] }],
      exact: { before: "a".repeat(64), after: "b".repeat(64) },
    });
    await expect(h.saveUnsavedForEnding()).rejects.toThrow(/1 project change/);
    expect(asks).toBe(0);
    expect(prefs()).toEqual({ "test.prefs.a": 5 });
  });

  it("a Retry tells main it is one, so a save the page hasn't heard of is never written over", async () => {
    const bridge = window.kinetic.project as unknown as {
      applyBatch: ReturnType<typeof vi.fn>;
    };
    failing = { key: "project.write.readOnly", code: "EACCES" };
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    failing = undefined;
    await h.retrySave();
    const metas = bridge.applyBatch.mock.calls.map((c) => (c[1] as ProjectBatchMeta).retry);
    expect(metas).toEqual([undefined, true]);
  });

  it("every write tells main the last write number the page has heard", async () => {
    const bridge = window.kinetic.project as unknown as {
      applyBatch: ReturnType<typeof vi.fn>;
    };
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    h.recordOutside({
      write: 5,
      inverse: [{ type: "replaceDocument", payload: { document: DOC } }],
      touched: [{ path: ["settings", "fps"] }],
      exact: { before: "a".repeat(64), after: "b".repeat(64) },
    });
    // the save's undo would put the pref back, so Undo asks (#282 fix round 1): both, one write
    h.setConflictChooser(async () => true);
    await h.undo();
    const metas = bridge.applyBatch.mock.calls.map((c) => (c[1] as ProjectBatchMeta).heard);
    expect(metas).toEqual([0, 5]);
  });
});

describe("the asset a file was chosen for", () => {
  const logo = { id: "logo", type: "image", path: "old.png" } as const;
  const choice = { missing: false, version: "checked", seal: "proof" };
  const options = { by: "you", relink: { files: [logo], choice } } as const;
  const change = [{ type: "setAssetPath", payload: { asset: "logo", path: "picked.png" } }];
  function reload(path: string, type = "image") {
    file = JSON.stringify({ ...DOC, assets: [{ ...logo, path, type }] });
    h.gatePayload(payload(), (p) => store.useStore.getState().applyPayload(p));
  }
  function outside(path: string, type = "image") {
    h.recordOutside({
      write: ++writes,
      inverse: [{ type: "replaceDocument", payload: { doc: JSON.parse(file) } }],
      touched: [{ path: ["assets", "logo", "path"] }],
      exact: { before: "a".repeat(64), after: "b".repeat(64) },
    });
    reload(path, type);
  }
  const lastMeta = () => vi.mocked(window.kinetic.project.applyBatch).mock.calls.at(-1)?.[1];

  it("waits for the new path, even when the asset id stayed the same", async () => {
    reload(logo.path);
    expect(h.awaitedAssets()).toEqual([]);
    const old = payload();
    expect(await h.applyBatch(change, options)).toBe(true);
    const waiting = h.awaitedAssets();
    expect(waiting).toEqual(["logo"]);
    h.gatePayload(old, () => {
      throw new Error("An older read can't finish the wait");
    });
    expect(h.awaitedAssets()).toBe(waiting); // the same snapshot for the panel
    reload("picked.png");
    expect(h.awaitedAssets()).toEqual([]);
    await h.undo();
    expect(h.awaitedAssets()).toEqual(["logo"]);
    await h.redo();
    expect(h.awaitedAssets()).toEqual([]);
    await h.undo();
    h.gatePayload(payload({ load: null }), (p) => store.useStore.getState().applyPayload(p));
    expect(h.awaitedAssets()).toEqual([]);
  });

  it("a failed save leaves no file in flight until Retry Save writes it", async () => {
    reload(logo.path);
    failing = { key: "project.write.diskFull", code: "ENOSPC" };
    expect(await h.applyBatch(change, options)).toBe(true);
    expect(h.awaitedAssets()).toEqual([]);
    failing = undefined;
    expect(await h.retrySave()).toBe(true);
    expect(h.awaitedAssets()).toEqual(["logo"]);
    reload("picked.png");
    expect(h.awaitedAssets()).toEqual([]);
  });

  it("rolls back an unseen conflict on the first save without an Undo entry", async () => {
    reload(logo.path);
    vi.mocked(window.kinetic.project.applyBatch).mockResolvedValueOnce({
      problem: { key: "project.write.changedOutside", relink: "initial" },
    });
    expect(await h.applyBatch(change, options)).toBe(false);
    expect(store.useStore.getState().project?.load.project).toMatchObject({ assets: [logo] });
    expect(h.unsavedCount()).toBe(0);
    expect(h.historyEntries()).toHaveLength(0);
    expect(toasts().map((t) => t.text)).toEqual([
      expect.stringContaining("Choose the file again."),
    ]);
  });

  it("carries the original file through a reload and an unsaved Undo and Redo", async () => {
    reload(logo.path);
    failing = { key: "project.write.diskFull", code: "ENOSPC" };
    await h.applyBatch(change, options);
    expect(lastMeta()?.relink).toEqual(options.relink);
    reload("unreviewed.png");
    await h.undo();
    await h.redo();
    expect(h.unsavedCount()).toBe(1);
    vi.mocked(window.kinetic.project.applyBatch).mockResolvedValueOnce({
      problem: { key: "project.write.changedOutside", relink: "retry" },
    });
    expect(await h.retrySave()).toBe(false);
    expect(lastMeta()).toMatchObject({ retry: true, relink: options.relink });
    expect(h.unsavedCount()).toBe(1);
    expect(toasts().at(-1)?.text).toContain("Choose “Retry Save” or undo the unsaved change.");
    expect(JSON.parse(file).assets[0].path).toBe("unreviewed.png");
  });

  it("Replace approves the path from before the question, only for that attempt", async () => {
    const { conflictQuestion } = await import("../../src/ui/commands/defaults.js");
    reload(logo.path);
    failing = { key: "project.write.diskFull", code: "ENOSPC" };
    await h.applyBatch(change, options);
    outside("reviewed.png");
    h.setConflictChooser(async (c) => {
      expect(conflictQuestion(c, null).body).toContain("reviewed.png");
      outside("later.png");
      return true;
    });
    expect(await h.retrySave()).toBe(false);
    expect(lastMeta()?.relink).toEqual({ files: [{ ...logo, path: "reviewed.png" }], choice });
    expect(h.unsavedCount()).toBe(1);
    h.setConflictChooser(async () => true);
    failing = undefined;
    expect(await h.retrySave()).toBe(true);
    expect(lastMeta()?.relink).toEqual({ files: [{ ...logo, path: "later.png" }], choice });
    await h.undo();
    expect(lastMeta()?.relink).toBeUndefined();
    expect(JSON.parse(file).assets[0].path).toBe("later.png");
  });

  it("accepting a path conflict cannot approve a different kind of asset", async () => {
    reload(logo.path);
    failing = { key: "project.write.diskFull", code: "ENOSPC" };
    await h.applyBatch(change, options);
    outside("other.wav", "audio");
    h.setConflictChooser(async () => true);
    expect(await h.retrySave()).toBe(false);
    expect(lastMeta()?.relink).toEqual(options.relink);
    expect(h.unsavedCount()).toBe(1);
  });

  it("can confirm the new path even when replay has nothing left to change", async () => {
    reload(logo.path);
    failing = { key: "project.write.diskFull", code: "ENOSPC" };
    await h.applyBatch(change, options);
    failing = undefined;
    outside("picked.png");
    const replace = vi.fn(async () => true);
    h.setConflictChooser(replace);
    expect(await h.retrySave()).toBe(true);
    expect(replace).toHaveBeenCalledOnce();
    expect(lastMeta()?.relink).toEqual({ files: [{ ...logo, path: "picked.png" }], choice });
    expect(h.historyEntries().filter((e) => e.by === "you")).toHaveLength(0);
  });
});

describe("the conflict question's words", () => {
  /** A kept change of `by` to pref a, then another program's (or an agent's) save of a=5: the
      question Retry Save asks, as the dialog shows it. */
  async function retryQuestion(by: "you" | "agent:Claude", saver: "outside" | "agent:Claude") {
    const { conflictQuestion } = await import("../../src/ui/commands/defaults.js");
    let asked: ReturnType<typeof conflictQuestion> | undefined;
    h.setConflictChooser(async (c) => {
      asked = conflictQuestion(c, null);
      return "dismissed";
    });
    failing = { key: "project.write.readOnly", code: "EACCES" };
    await h.applyBatch([set("test.prefs.a", 1)], { by });
    failing = undefined;
    file = file.replace('"tracks"', '"prefs": { "test.prefs.a": 5 },\n  "tracks"');
    writes++;
    h.recordOutside({
      write: writes,
      inverse: [{ type: "replaceDocument", payload: { document: DOC } }],
      touched: [{ path: ["prefs", "test.prefs.a"] }],
      exact: { before: "a".repeat(64), after: "b".repeat(64) },
      ...(saver === "outside" ? {} : { by: saver }),
    });
    await h.retrySave();
    return asked;
  }

  it("Retry over another program's save names the kept change and the value it saved", async () => {
    expect(await retryQuestion("you", "outside")).toEqual({
      title: "Replace another program's save with “Change Project Setting”?",
      body: "“Change Project Setting” failed to save. Then another program saved Project Setting “test.prefs.a” to project.json.",
      action: "Replace",
      cancel: "Undo Unsaved Change",
    });
  });

  it("an agent's kept change reads the same: its name says what it is", async () => {
    const q = await retryQuestion("agent:Claude", "outside");
    expect(q?.title).toBe("Replace another program's save with “Change Project Setting”?");
    expect(q?.action).toBe("Replace");
  });
});

describe("a kept change's name is frozen when it is kept (fix 3: m1, S1)", () => {
  it("Retry names the removed clip as it was, and keeps only that clip's names", async () => {
    const doc = {
      ...DOC,
      tracks: [
        {
          id: "t1",
          name: "One",
          kind: "visual",
          clips: [
            { id: "c1", name: "Logo", component: "Rect", from: 0, duration: 5, props: { w: 1 } },
            { id: "c2", name: "Other", component: "Rect", from: 5, duration: 5, props: { w: 2 } },
          ],
        },
      ],
    };
    file = `${JSON.stringify(doc, null, 2)}\n`;
    h.gatePayload(payload({ reason: "reload" }), (p) => store.useStore.getState().applyPayload(p));
    const { conflictQuestion } = await import("../../src/ui/commands/defaults.js");
    let asked: ReturnType<typeof conflictQuestion> | undefined;
    let before: unknown;
    h.setConflictChooser(async (c) => {
      before = c.chosen[0]?.before;
      asked = conflictQuestion(c, store.useStore.getState().project?.load.project);
      return "dismissed";
    });
    failing = { key: "project.write.readOnly", code: "EACCES" };
    await h.applyBatch([{ type: "removeClip", payload: { clip: "c1" } }], { by: "you" });
    failing = undefined;
    // another program renames the clip meanwhile; its save is told, then the reload arrives
    const old = JSON.parse(file) as typeof doc;
    const renamed = structuredClone(old);
    renamed.tracks[0]!.clips[0]!.name = "Banner";
    const r = applyBatchToText(
      file,
      [{ type: "replaceDocument", payload: { doc: renamed } }],
      createOperationContext(),
    );
    if ("problem" in r) throw new Error(r.problem);
    file = r.text;
    writes++;
    h.recordOutside({
      write: writes,
      inverse: [{ type: "replaceDocument", payload: { doc: old } }],
      touched: r.touched,
      exact: { before: "a".repeat(64), after: "b".repeat(64) },
    });
    h.gatePayload(payload(), (p) => store.useStore.getState().applyPayload(p));
    await h.retrySave();
    expect(asked).toEqual({
      title: "Replace another program's save with “Remove Clip Logo”?",
      body: "“Remove Clip Logo” failed to save. Then another program saved Clip “Logo” to project.json.",
      action: "Replace",
      cancel: "Undo Unsaved Change",
    });
    expect(JSON.stringify(before)).toContain('"Logo"');
    expect(JSON.stringify(before)).not.toContain('"c2"');
  });
});

describe("a vanished project folder is one toast (Task 20 review)", () => {
  it("a write that finds it gone after the reload said so adds no second toast", async () => {
    h.gatePayload(payload({ reason: "gone", load: null }), (p) =>
      store.useStore.getState().applyPayload(p),
    );
    store.useStore
      .getState()
      .toast("Project folder is missing; showing it as last loaded" as never, "bad");
    failing = { key: "project.write.gone", code: "ENOENT" };
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    expect(h.unsavedCount()).toBe(1);
    expect(toasts()).toHaveLength(1);
    // Output still names the code
    expect(outputLines()).toContainEqual(expect.stringContaining("(ENOENT)"));
  });
});

describe("a kept length depends on its frame rate (#275)", () => {
  beforeEach(() => {
    file = JSON.stringify({ ...DOC, settings: { fps: 30, durationFrames: "fit" } });
    h.gatePayload(payload({ reason: "open" }), (p) => store.useStore.getState().applyPayload(p));
  });

  async function keepLength() {
    const count = h.unsavedCount();
    failing = { key: "project.write.readOnly", code: "EACCES" };
    await h.applyOp({ type: "updateSettings", payload: { durationFrames: 90 } }, "you");
    failing = undefined;
    expect(h.unsavedCount()).toBe(count + 1);
  }

  const rate = { type: "updateSettings", payload: { fps: 60 } };
  it.each([
    ["saved", "change"],
    ["saved", "undo"],
    ["unsaved", "change"],
    ["unsaved", "undo"],
  ])("blocks kept Redo after a %s rate %s", async (state, step) => {
    const error =
      state === "saved" ? undefined : { key: "project.write.readOnly" as const, code: "EACCES" };
    failing = error;
    if (step === "undo") await h.applyOp(rate, "agent:test");
    await keepLength();
    await h.undo();
    failing = error;
    if (step === "undo") await h.undo("others");
    else await h.applyOp(rate, "agent:test");
    const count = h.unsavedCount();
    expect(h.canRedo()).toBe(true);
    await h.redo();
    expect(h.unsavedCount()).toBe(count);
    expect(h.canRedo()).toBe(true);
    expect(toasts().at(-1)?.text).toContain(step === "undo" ? "60 fps" : "30 fps");
  });

  it("keeps a dependent length unsaved when Retry drops the rate change", async () => {
    failing = { key: "project.write.readOnly", code: "EACCES" };
    await h.applyOp({ type: "updateSettings", payload: { fps: 60, background: "#ffffff" } }, "you");
    await keepLength();
    const r = applyBatchToText(
      file,
      [{ type: "updateSettings", payload: { background: "#ff0000" } }],
      createOperationContext(),
    );
    if ("problem" in r) throw new Error(r.problem);
    file = r.text;
    h.recordOutside({
      write: ++writes,
      inverse: r.inverse,
      touched: r.touched,
      exact: { before: "a".repeat(64), after: "b".repeat(64) },
    });
    h.setConflictChooser(async () => false);
    expect(await h.retrySave()).toBe(false);
    expect(h.unsavedCount()).toBe(1);
    expect(file).toBe(r.text);
    await h.undo();
    expect(h.unsavedCount()).toBe(0);
  });

  it("does not retry an old length silently over an outside rate change", async () => {
    await keepLength();
    const r = applyBatchToText(file, [rate], createOperationContext());
    if ("problem" in r) throw new Error(r.problem);
    file = r.text;
    h.recordOutside({
      write: ++writes,
      inverse: r.inverse,
      touched: r.touched,
      exact: { before: "a".repeat(64), after: "b".repeat(64) },
    });
    await expect(h.saveUnsavedForEnding()).rejects.toThrow(/1 project change/);
    expect(file).toBe(r.text);
  });
});

describe("Undo of a kept change (controller ruling)", () => {
  it("the disk read-only: Undo takes it back with no write, Redo keeps it again, Retry writes it", async () => {
    failing = { key: "project.write.readOnly", code: "EACCES" };
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    const before = file;
    expect(h.unsavedCount()).toBe(1);
    await h.undo();
    // no write tried, the file as it was, the screen back, nothing unsaved (badge and title clear)
    expect(asked).toHaveLength(1);
    expect(file).toBe(before);
    expect(shownPrefs()).toBeUndefined();
    expect(h.unsavedCount()).toBe(0);
    expect(h.canUndo()).toBe(false);
    expect(h.canRedo()).toBe(true);
    await h.redo();
    expect(asked).toHaveLength(1);
    expect(shownPrefs()).toEqual({ "test.prefs.a": 1 });
    expect(h.unsavedCount()).toBe(1);
    expect(h.canRedo()).toBe(false);
    failing = undefined;
    expect(await h.retrySave()).toBe(true);
    expect(prefs()).toEqual({ "test.prefs.a": 1 });
    expect(h.unsavedCount()).toBe(0);
    expect(h.historyEntries().map((e) => e.calls)).toEqual([[set("test.prefs.a", 1)]]);
  });

  it("only the newest kept change, one at a time, in order; Redo puts them back in order", async () => {
    failing = { key: "project.write.readOnly", code: "EACCES" };
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    await h.applyBatch([set("test.prefs.b", 2)], { by: "you" });
    await h.undo();
    expect(shownPrefs()).toEqual({ "test.prefs.a": 1 });
    expect(h.unsavedCount()).toBe(1);
    await h.undo();
    expect(shownPrefs()).toBeUndefined();
    await h.redo();
    await h.redo();
    expect(shownPrefs()).toEqual({ "test.prefs.a": 1, "test.prefs.b": 2 });
    expect(h.unsavedCount()).toBe(2);
    failing = undefined;
    expect(await h.retrySave()).toBe(true);
    expect(asked.slice(-2)).toEqual([[set("test.prefs.a", 1)], [set("test.prefs.b", 2)]]);
  });

  it("a new change ends the redo of a kept change Undo took back", async () => {
    failing = { key: "project.write.readOnly", code: "EACCES" };
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    await h.undo();
    await h.applyBatch([set("test.prefs.b", 2)], { by: "you" });
    expect(h.canRedo()).toBe(false);
    await h.redo();
    expect(shownPrefs()).toEqual({ "test.prefs.b": 2 });
    expect(h.unsavedCount()).toBe(1);
  });

  it("Undo taking back the last kept change forgets its code: the ending names a later one's own", async () => {
    failing = { key: "project.write.readOnly", code: "EACCES" };
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    await h.undo();
    expect(h.unsavedCount()).toBe(0);
    // a later failure with no code of its own (a code-less refusal kept on Retry): never EACCES
    failing = { key: "project.write.ioFailed", code: "" };
    await h.applyBatch([set("test.prefs.b", 2)], { by: "you" });
    await expect(h.saveUnsavedForEnding()).rejects.toThrow("(disk error)");
  });

  it("Undo isn't offered when all it could do is try the failing save first", async () => {
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    failing = { key: "project.write.readOnly", code: "EACCES" };
    await h.applyBatch([set("test.prefs.b", 2)], { by: "agent:test" });
    // your a is written, but the agents' b is kept after it: Undo would save b first, which fails
    expect(h.canUndo("you")).toBe(false);
    // the agents' own kept change: taken back on the page, no save needed
    expect(h.canUndo("others")).toBe(true);
    failing = undefined;
    expect(await h.retrySave()).toBe(true);
    expect(h.canUndo("you")).toBe(true);
  });

  it("an undone entry and an undone kept change redo newest first", async () => {
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    failing = { key: "project.write.readOnly", code: "EACCES" };
    await h.applyBatch([set("test.prefs.b", 2)], { by: "you" });
    await h.undo(); // the kept b, on the page
    failing = undefined;
    await h.undo(); // the written a, through main
    expect(prefs()).toBeUndefined();
    await h.redo();
    expect(prefs()).toEqual({ "test.prefs.a": 1 });
    expect(h.unsavedCount()).toBe(0);
    await h.redo();
    expect(shownPrefs()).toEqual({ "test.prefs.a": 1, "test.prefs.b": 2 });
    expect(h.unsavedCount()).toBe(1);
  });

  it("the other track's kept change after it: Undo saves first, as before (the order on disk stays)", async () => {
    failing = { key: "project.write.readOnly", code: "EACCES" };
    await h.applyBatch([set("test.prefs.a", 1)], { by: "you" });
    await h.applyBatch([set("test.prefs.b", 2)], { by: "agent:test" });
    expect(h.canUndo("others")).toBe(true);
    await h.undo("you");
    expect(h.unsavedCount()).toBe(2);
    expect(shownPrefs()).toEqual({ "test.prefs.a": 1, "test.prefs.b": 2 });
  });
});
