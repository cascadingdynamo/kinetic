/**
 * Code entries in the history (plan Task 48A): each write, create, rename and delete of a code
 * file is one entry on its author's track, undone and redone through main's code files service,
 * in one order with the project's own entries. The bridge runs the real service
 * (`main/code-files.ts`) on a temp project folder; project changes run the real
 * `applyBatchToText` on an in-memory project.json, as history.test.ts does.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  applyBatchToText,
  createOperationContext,
  type OperationCall,
  seededContext,
} from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyCodeChange as mainApply, readCodeFile } from "../../src/main/code-files.js";
import type { ProjectBatchMeta } from "../../src/shared/bridge.js";
import type { CodeChange } from "../../src/shared/code-files.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

type History = typeof import("../../src/ui/history.js");
type Store = typeof import("../../src/ui/store.js");

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const START = '{\n  "schemaVersion": 2,\n  "settings": {}\n}\n';
let file: string;
let writes: number;
let dir: string;
let h: History;
let store: Store;
let output: string[];

const set = (value: unknown): OperationCall => ({
  type: "setProjectPref",
  payload: { id: "test.prefs.a", value },
});
const pref = () =>
  (JSON.parse(file) as { prefs?: Record<string, unknown> }).prefs?.["test.prefs.a"];
const code = (rel: string) => {
  const p = join(dir, ...rel.split("/"));
  return existsSync(p) ? readFileSync(p, "utf8") : undefined;
};
const write = (rel: string, from: string, text: string): CodeChange => ({
  kind: "write",
  file: rel,
  text,
  expect: hash(from),
});

async function main(batch: OperationCall[], meta: ProjectBatchMeta) {
  const r = applyBatchToText(
    file,
    batch,
    seededContext(createOperationContext(null), meta.ids ?? []),
  );
  if ("problem" in r) return { problem: { key: "project.write.refused" }, reason: r.problem };
  if (r.touched.length === 0) return { inverse: r.inverse, touched: [] };
  file = r.text;
  writes++;
  return { inverse: r.inverse, touched: r.touched, write: writes };
}

beforeEach(async () => {
  file = START;
  writes = 0;
  output = [];
  dir = realTempDir("kinetic-history-code-");
  mkdirSync(join(dir, "components"));
  writeFileSync(join(dir, "components", "A.ts"), "a1\n");
  vi.stubGlobal("window", {
    kinetic: {
      project: { applyBatch: vi.fn(main) },
      code: {
        read: vi.fn((file: string) => readCodeFile(dir, file)),
        apply: vi.fn((c: CodeChange) => mainApply(dir, c)),
      },
      output: {
        append: vi.fn(async (e: { text: string }) => {
          output.push(e.text);
        }),
      },
    },
  });
  vi.resetModules();
  h = await import("../../src/ui/history.js");
  store = await import("../../src/ui/store.js");
});
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

describe("outside code saves (Task 26B)", () => {
  const path = "components/A.ts";
  const current = () => true;
  function outside(text: string) {
    writeFileSync(join(dir, path), text);
    return { file: path, text, hash: hash(text) };
  }

  it("an immediate Undo waits for a code write and never falls through its refusal (#274)", async () => {
    outside("original");
    const saved = h.applyCodeChange(write(path, "original", "next"), { by: "you" });
    expect(h.canUndo()).toBe(true);
    await Promise.all([saved, h.undo()]);
    expect(code(path)).toBe("original");
    await h.applyOp(set(8), "you");
    const stale = h.applyCodeChange(write(path, "wrong", "changed"), { by: "you" });
    await Promise.all([stale, h.undo()]);
    expect(pref()).toBe(8);
  });

  it("records one observation without a write and undoes it on the others track", async () => {
    const disk = outside("other\r\n");
    for (let i = 0; i < 2; i++) expect(await h.recordOutsideCode(disk, "a1\n", current)).toBe(true);
    expect(window.kinetic.code.apply).not.toHaveBeenCalled();
    expect(h.undoAuthors()).toEqual(["outside"]);
    expect(h.canUndo()).toBe(false);
    await h.undo("others");
    expect(code(path)).toBe("a1\n");
    await h.redo("others");
    expect(code(path)).toBe(disk.text);
  });

  it("rejects stale observations, including a tab or project replaced during the read", async () => {
    const disk = outside("new");
    outside("newer");
    expect(await h.recordOutsideCode(disk, "old", current)).toBe(false);
    outside(disk.text);
    for (const clear of [false, true]) {
      const read = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      vi.mocked(window.kinetic.code.read).mockImplementationOnce(async () => {
        read.resolve();
        await release.promise;
        return disk;
      });
      let live = true;
      const result = h.recordOutsideCode(disk, "old", () => live);
      await read.promise;
      if (clear) h.clearHistory();
      else live = false;
      release.resolve();
      expect(await result).toBe(false);
    }
    expect(h.historyEntries()).toEqual([]);
  });

  it("checks a queued merge before asking main to write", async () => {
    let live = true;
    const result = h.applyCodeChange(write(path, "a1\n", "late"), {
      by: "you",
      current: () => live,
    });
    live = false;
    expect(await result).toHaveProperty("refusal");
    expect(window.kinetic.code.apply).not.toHaveBeenCalled();
    expect(code(path)).toBe("a1\n");
  });

  it("does not mistake a delayed watcher echo of our save for another program", async () => {
    await h.applyCodeChange(write(path, "a1\n", "mine"), { by: "you" });
    const disk = { file: path, text: "mine", hash: hash("mine") };
    expect(await h.recordOutsideCode(disk, "a1\n", current)).toBe(true);
    expect(h.undoAuthors()).toEqual(["you"]);
  });

  it("Undo To crosses a recovery and asks before changing its outside save", async () => {
    await h.applyCodeChange(write(path, "a1\n", "mine"), { by: "you" });
    await h.recordOutsideCode(outside("outside"), "mine", current, "draft");
    const [first, other] = h.historyEntries();
    const id = first?.id ?? -1;
    expect(h.undoToReach(id).others).toEqual(new Set([other?.id]));
    h.setConflictChooser(async () => true);
    await h.undoTo(id);
    expect(code(path)).toBe("a1\n");
    await h.redo();
    expect(code(path)).toBe("mine");
    await h.redo("others");
    expect(code(path)).toBe("draft");
    await h.redo();
    expect(code(path)).toBe("outside");
  });

  it("can recover successive overlapping drafts and redo the later recovery", async () => {
    await h.recordOutsideCode(outside("B"), "a1\n", current, "draftB");
    await h.recordOutsideCode(outside("C"), "B", current, "draftC");
    h.setConflictChooser(async () => true);
    await h.undo();
    expect(code(path)).toBe("draftC");
    await h.undo();
    expect(code(path)).toBe("draftB");
    await h.redo();
    expect(code(path)).toBe("B");
    await h.redo("others");
    expect(code(path)).toBe("draftC");
    await h.redo();
    expect(code(path)).toBe("C");
  });

  it.each([24, 1024])("Undo To recovers the earlier draft under a %i byte cap", async (cap) => {
    h.setCodeHistoryCap(cap);
    await h.recordOutsideCode(outside("B"), "a1\n", current, "draftB");
    await h.recordOutsideCode(outside("C"), "B", current, "draftC");
    const [, first, later] = h.historyEntries();
    const id = first?.id ?? -1;
    expect(h.undoToReach(id).others).toEqual(new Set([later?.id]));
    h.setConflictChooser(async () => true);
    await h.undoTo(id);
    expect(code(path)).toBe("draftB");
    await h.redo();
    expect(code(path)).toBe(cap === 24 ? "draftC" : "B");
    if (cap !== 24) await h.redo("others");
    await h.redo();
    expect(code(path)).toBe("C");
  });

  it.each([false, true])(
    "crosses a chain of capped saves with a trailing clean save %s",
    async (clean) => {
      h.setCodeHistoryCap(36);
      let previous = "a1\n";
      for (const text of ["B", "C", "D"]) {
        await h.recordOutsideCode(outside(text), previous, current, `draft${text}`);
        previous = text;
      }
      if (clean) await h.recordOutsideCode(outside("E"), previous, current);
      h.setConflictChooser(async () => true);
      await h.undoTo(h.historyEntries()[1]?.id ?? -1);
      expect(code(path)).toBe("draftB");
      for (const expected of ["draftC", "draftD", clean ? "E" : "D"]) {
        await h.redo();
        expect(code(path)).toBe(expected);
      }
      for (const expected of ["draftD", "draftC", "draftB"]) {
        await h.undo();
        expect(code(path)).toBe(expected);
      }
    },
  );

  it("keeps a draft one Undo away, separate from the next save, then redoes both", async () => {
    const disk = outside("outside");
    for (let i = 0; i < 2; i++)
      expect(await h.recordOutsideCode(disk, "a1\n", current, "draft")).toBe(true);
    expect(h.undoAuthors()).toEqual(["outside", "you"]);
    expect(window.kinetic.code.apply).not.toHaveBeenCalled();
    await h.applyCodeChange(write(path, disk.text, "more"), { by: "you" });
    expect(h.historyEntries()).toHaveLength(3);
    await h.undo();
    expect(code(path)).toBe(disk.text);
    await h.undo();
    expect(code(path)).toBe("draft");
    await h.redo();
    expect(code(path)).toBe(disk.text);
    await h.redo();
    expect(code(path)).toBe("more");
  });

  it("keeps a recovery on its own when the observed disk was our merge", async () => {
    const disk = outside("merged");
    expect(await h.recordOutsideCode(disk, disk.text, current, "new typing")).toBe(true);
    expect(h.undoAuthors()).toEqual(["you"]);
    await h.undo();
    expect(code(path)).toBe("new typing");
  });

  it("a draft follows its outside save's own Undo or Redo without a phantom conflict", async () => {
    for (const redo of [true, false]) {
      h.clearHistory();
      const disk = outside("other");
      const question = vi.fn(async () => false);
      h.setConflictChooser(question);
      await h.recordOutsideCode(disk, "a1\n", current, "mine");
      await h.undo("others");
      expect(code(path)).toBe("a1\n");
      if (redo) await h.redo("others");
      expect(code(path)).toBe(redo ? "other" : "a1\n");
      await h.undo();
      expect(question).not.toHaveBeenCalled();
      expect(code(path)).toBe("mine");
      await h.redo();
      expect(code(path)).toBe(redo ? "other" : "a1\n");
    }
  });

  it.each(["outside", "local"] as const)(
    "keeps draft recovery after undoing a later %s save and the original observation",
    async (author) => {
      await h.recordOutsideCode(outside("B"), "a1\n", current, "draft");
      if (author === "outside") {
        await h.recordOutsideCode(outside("C"), "B", current);
        await h.undo("others");
      } else {
        await h.applyCodeChange(write(path, "B", "C"), { by: "you" });
        await h.undo();
      }
      expect(code(path)).toBe("B");
      await h.undo("others");
      expect(code(path)).toBe("a1\n");
      outside("unseen");
      await h.undo();
      expect(code(path)).toBe("unseen");
      outside("a1\n");
      await h.undo();
      expect(code(path)).toBe("draft");
      await h.redo();
      expect(code(path)).toBe("a1\n");
    },
  );

  it("asks before recovering across a capped outside save and checks its bytes again", async () => {
    h.setCodeHistoryCap(14);
    await h.recordOutsideCode(outside("other"), "a1\n", current, "draft");
    await h.recordOutsideCode(outside("new"), "other", current);
    const question = vi.fn(async () => false);
    h.setConflictChooser(question);
    await h.undo();
    expect(question).toHaveBeenCalledTimes(1);
    expect(window.kinetic.code.apply).not.toHaveBeenCalled();
    expect(code(path)).toBe("new");
    h.setConflictChooser(async () => {
      outside("unseen");
      return true;
    });
    await h.undo();
    expect(code(path)).toBe("unseen");
    outside("new");
    h.setConflictChooser(async () => true);
    await h.undo();
    expect(code(path)).toBe("draft");
    await h.redo();
    expect(code(path)).toBe("new");
  });

  it("a changed file never loses the only copy of a draft, even under cap pressure", async () => {
    const disk = outside("other");
    h.setCodeHistoryCap(14);
    await h.recordOutsideCode(disk, "a1\n", current, "draft");
    writeFileSync(join(dir, "components", "B.ts"), "big file");
    await h.applyCodeChange(write("components/B.ts", "big file", "x"), { by: "agent:test" });
    outside("unseen");
    await h.undo();
    expect(code(path)).toBe("unseen");
    expect(h.canUndo()).toBe(true);
    outside("other");
    await h.undo();
    expect(code(path)).toBe("draft");
  });

  it("never applies a confirmed cross-track undo after reopening the project", async () => {
    await h.applyCodeChange(write(path, "a1\n", "mine"), { by: "you" });
    await h.recordOutsideCode(outside("other"), "mine", current);
    h.setConflictChooser(async () => {
      h.clearHistory();
      return true;
    });
    await h.undo();
    expect(code(path)).toBe("other");
    expect(h.historyEntries()).toEqual([]);
  });

  it("never promises a recovery that cannot be stored or written", async () => {
    const disk = outside("outside");
    h.setCodeHistoryCap(8);
    for (const text of ["too long", "\u0000", "\ud800"])
      expect(await h.recordOutsideCode(disk, "a1\n", current, text)).toBe(false);
    expect(h.historyEntries()).toEqual([]);
    expect(await h.recordOutsideCode(disk, "a1\n", current, "mine")).toBe(true);
    await h.undo();
    expect(code(path)).toBe("mine");
  });

  it("asks before undoing a later outside write, cancels cleanly and redoes in order", async () => {
    await h.applyCodeChange(write(path, "a1\n", "mine"), { by: "you" });
    const disk = outside("outside");
    await h.recordOutsideCode(disk, "mine", current);
    const [mine, theirs] = h.historyEntries();
    const choice = vi.fn(async () => false);
    h.setConflictChooser(choice);
    expect(h.undoToReach(mine?.id ?? -1).others).toEqual(new Set([theirs?.id]));
    await h.undo();
    expect(choice).toHaveBeenCalledWith(
      expect.objectContaining({ track: "you", others: [theirs], values: [{ file: path }] }),
    );
    expect(code(path)).toBe("outside");
    expect(h.canUndo()).toBe(true);
    choice.mockResolvedValue(true);
    await h.undo();
    expect(code(path)).toBe("a1\n");
    await h.redo();
    expect(code(path)).toBe("mine");
    await h.redo("others");
    expect(code(path)).toBe("outside");
  });

  it("Undo Others asks before taking a merged save back too; an unseen save wins", async () => {
    const disk = outside("other");
    await h.recordOutsideCode(disk, "a1\n", current);
    await h.applyCodeChange(write(path, disk.text, "merged"), { by: "you" });
    const choose = vi.fn(async () => {
      outside("third");
      return true;
    });
    h.setConflictChooser(choose);
    await h.undo("others");
    expect(choose).toHaveBeenCalledOnce();
    expect(code(path)).toBe("third");
    expect(h.canUndo("others")).toBe(true);
  });
});

describe("code entries", () => {
  it("a write is one entry on your track; Undo and Redo go through the code files", async () => {
    const r = await h.applyCodeChange(write("components/A.ts", "a1\n", "a2\n"), { by: "you" });
    expect(r).toMatchObject({ hash: hash("a2\n") });
    expect(code("components/A.ts")).toBe("a2\n");
    expect(h.historyEntries()).toHaveLength(1);
    expect(h.historyEntries()[0]).toMatchObject({
      by: "you",
      track: "you",
      target: { file: "components/A.ts" },
      touched: [{ file: "components/A.ts" }],
    });
    await h.undo();
    expect(code("components/A.ts")).toBe("a1\n");
    expect(h.canRedo()).toBe(true);
    await h.redo();
    expect(code("components/A.ts")).toBe("a2\n");
    expect(h.canUndo()).toBe(true);
  });

  it("create, rename and delete are one entry each, each undoable", async () => {
    await h.applyCodeChange(
      { kind: "create", file: "components/B.ts", text: "b\n" },
      { by: "you" },
    );
    await h.applyCodeChange(
      { kind: "rename", file: "components/B.ts", to: "components/C.ts", expect: hash("b\n") },
      { by: "you" },
    );
    await h.applyCodeChange(
      { kind: "delete", file: "components/A.ts", expect: hash("a1\n") },
      { by: "you" },
    );
    expect(h.historyEntries()).toHaveLength(3);
    expect([code("components/A.ts"), code("components/B.ts"), code("components/C.ts")]).toEqual([
      undefined,
      undefined,
      "b\n",
    ]);
    await h.undo(); // the delete
    expect(code("components/A.ts")).toBe("a1\n");
    await h.undo(); // the rename
    expect([code("components/B.ts"), code("components/C.ts")]).toEqual(["b\n", undefined]);
    await h.undo(); // the create
    expect(code("components/B.ts")).toBeUndefined();
    expect(h.canUndo()).toBe(false);
    await h.redo();
    await h.redo();
    await h.redo();
    expect([code("components/A.ts"), code("components/B.ts"), code("components/C.ts")]).toEqual([
      undefined,
      undefined,
      "b\n",
    ]);
  });

  it("a change that changes nothing, or is refused, makes no entry", async () => {
    expect(
      await h.applyCodeChange(write("components/A.ts", "a1\n", "a1\n"), { by: "you" }),
    ).toMatchObject({ touched: [] });
    const r = await h.applyCodeChange(write("components/A.ts", "stale\n", "x\n"), { by: "you" });
    expect(r).toMatchObject({ refusal: { code: "code.changed" } });
    expect(h.historyEntries()).toHaveLength(0);
  });

  it("an Undo over a file changed since is refused with one toast; the entry stays, stale", async () => {
    await h.applyCodeChange(write("components/A.ts", "a1\n", "a2\n"), { by: "you" });
    writeFileSync(join(dir, "components", "A.ts"), "theirs\n");
    await h.undo();
    expect(code("components/A.ts")).toBe("theirs\n");
    expect(store.useStore.getState().toasts.map((t) => t.tone)).toEqual(["bad"]);
    expect(output.some((l) => l.includes("changed on disk"))).toBe(true);
    // it can't be undone now: Undo goes past it (nothing else here)
    expect(h.historyEntries()).toHaveLength(1);
    expect(h.canUndo()).toBe(false);
    expect(h.canRedo()).toBe(false);
  });

  it("an agent's code change is on the others track: Ctrl+Z leaves it", async () => {
    await h.applyCodeChange(write("components/A.ts", "a1\n", "agent\n"), { by: "agent:helper" });
    expect(h.historyEntries()[0]).toMatchObject({ track: "others", by: "agent:helper" });
    expect(h.canUndo()).toBe(false);
    await h.undo();
    expect(code("components/A.ts")).toBe("agent\n");
    await h.undo("others");
    expect(code("components/A.ts")).toBe("a1\n");
  });

  it("code and project entries share one order for Undo and Redo", async () => {
    await h.applyOp(set(1), "you");
    await h.applyCodeChange(write("components/A.ts", "a1\n", "a2\n"), { by: "you" });
    await h.applyOp(set(2), "you");
    await h.applyCodeChange(write("components/A.ts", "a2\n", "a3\n"), { by: "you" });
    const state = () => [pref(), code("components/A.ts")];
    await h.undo();
    expect(state()).toEqual([2, "a2\n"]);
    await h.undo();
    expect(state()).toEqual([1, "a2\n"]);
    await h.undo();
    expect(state()).toEqual([1, "a1\n"]);
    // Redo walks back in the order undone: the code write first, then the pref
    await h.redo();
    expect(state()).toEqual([1, "a2\n"]);
    await h.redo();
    expect(state()).toEqual([2, "a2\n"]);
    await h.redo();
    expect(state()).toEqual([2, "a3\n"]);
  });

  it("both Undo To previews show a conflicting project edit when code is also selected", async () => {
    await h.applyOp(set(1), "you");
    await h.applyCodeChange(write("components/A.ts", "a1\n", "a2\n"), { by: "you" });
    await h.applyOp(set(2), "agent:test");
    const [first, saved, other] = h.historyEntries();
    if (!first || !saved || !other) throw new Error("missing history entries");
    const expected = { chosen: new Set([first.id, saved.id]), others: new Set([other.id]) };
    expect(h.undoToReach(first.id)).toEqual(expected);

    const ready = Promise.withResolvers<void>();
    const off = h.subscribeUndoPreview(ready.resolve);
    h.aimUndoPreview(first.id);
    await ready.promise;
    off();
    expect(h.undoToPreview(first.id)).toEqual(expected);
    h.aimUndoPreview(null);
  });

  it("Undo back to an entry takes code and project entries back, newest first", async () => {
    await h.applyOp(set(1), "you");
    await h.applyCodeChange(write("components/A.ts", "a1\n", "a2\n"), { by: "you" });
    await h.applyOp(set(2), "you");
    await h.applyCodeChange(
      { kind: "create", file: "components/B.ts", text: "b\n" },
      { by: "you" },
    );
    const second = h.historyEntries()[1];
    await h.undoTo(second?.id ?? -1);
    expect([pref(), code("components/A.ts"), code("components/B.ts")]).toEqual([
      1,
      "a1\n",
      undefined,
    ]);
    expect(h.historyEntries().filter((e) => e.undoneSeq === undefined)).toHaveLength(1);
  });

  it("tells listeners of each code change written: the change, its undo and its redo", async () => {
    const seen: string[] = [];
    h.onCodeApplied((c) => seen.push(`${c.kind} ${c.file}`));
    await h.applyCodeChange(
      { kind: "create", file: "components/B.ts", text: "b\n" },
      { by: "you" },
    );
    await h.undo();
    await h.redo();
    expect(seen).toEqual([
      "create components/B.ts",
      "delete components/B.ts",
      "create components/B.ts",
    ]);
  });

  it("a change answered after the project closed makes no entry", async () => {
    const asked = h.applyCodeChange(write("components/A.ts", "a1\n", "a2\n"), { by: "you" });
    h.clearHistory();
    await asked;
    expect(h.historyEntries()).toHaveLength(0);
  });

  it("a code Undo refused because the file changed since goes stale: the next Undo goes past it", async () => {
    await h.applyOp(set(1), "you");
    await h.applyCodeChange(write("components/A.ts", "a1\n", "a2\n"), { by: "you" });
    writeFileSync(join(dir, "components", "A.ts"), "theirs\n");
    await h.undo(); // refused: one toast
    expect(store.useStore.getState().toasts).toHaveLength(1);
    const codeEntry = h.historyEntries().find((e) => typeof e.target === "object");
    expect(codeEntry).toMatchObject({ stale: true });
    expect(codeEntry?.code).toBeUndefined();
    expect(h.canUndo()).toBe(true);
    await h.undo(); // the project entry below
    expect(pref()).toBeUndefined();
    expect(code("components/A.ts")).toBe("theirs\n");
    expect(store.useStore.getState().toasts).toHaveLength(1);
    expect(h.canUndo()).toBe(false);
  });

  it("Undo back past a stale code entry takes the project entries under it back", async () => {
    await h.applyOp(set(1), "you");
    await h.applyCodeChange(write("components/A.ts", "a1\n", "a2\n"), { by: "you" });
    await h.applyOp(set(2), "you");
    rmSync(join(dir, "components", "A.ts"));
    const first = h.historyEntries()[0];
    await h.undoTo(first?.id ?? -1);
    expect(pref()).toBeUndefined();
    expect(h.canUndo()).toBe(false);
  });

  it("saves of one file by one author join one entry while they keep coming", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(1_000_000);
      await h.applyCodeChange(write("components/A.ts", "a1\n", "a2\n"), { by: "you" });
      vi.setSystemTime(1_000_000 + h.CODE_MERGE_GAP_MS - 1);
      await h.applyCodeChange(write("components/A.ts", "a2\n", "a3\n"), { by: "you" });
      expect(h.historyEntries()).toHaveLength(1);
      // another author, or a change in between, starts a new entry
      await h.applyCodeChange(write("components/A.ts", "a3\n", "ag\n"), { by: "agent:x" });
      await h.applyCodeChange(write("components/A.ts", "ag\n", "a4\n"), { by: "you" });
      expect(h.historyEntries()).toHaveLength(3);
      // a pause longer than the gap starts a new one too
      vi.setSystemTime(Date.now() + h.CODE_MERGE_GAP_MS + 1);
      await h.applyCodeChange(write("components/A.ts", "a4\n", "a5\n"), { by: "you" });
      expect(h.historyEntries()).toHaveLength(4);
      await h.undo();
      expect(code("components/A.ts")).toBe("a4\n");
      await h.undo();
      expect(code("components/A.ts")).toBe("ag\n");
    } finally {
      vi.useRealTimers();
    }
  });

  it("one entry never spans more than its span, however steadily the saves come", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      let now = 2_000_000;
      vi.setSystemTime(now);
      let text = "a1\n";
      for (let i = 0; now - 2_000_000 <= h.CODE_MERGE_SPAN_MS + h.CODE_MERGE_GAP_MS; i++) {
        const next = `s${i}\n`;
        await h.applyCodeChange(write("components/A.ts", text, next), { by: "you" });
        text = next;
        now += h.CODE_MERGE_GAP_MS - 1;
        vi.setSystemTime(now);
      }
      expect(h.historyEntries().length).toBe(2);
      await h.undo();
      await h.undo();
      expect(code("components/A.ts")).toBe("a1\n");
    } finally {
      vi.useRealTimers();
    }
  });

  it("past the code history's size, the oldest code entries go stale (one Output line)", async () => {
    h.setCodeHistoryCap(40);
    const big = (c: string) => `${c.repeat(10)}\n`; // 11 characters: 22 bytes held
    writeFileSync(join(dir, "components", "A.ts"), big("a"));
    await h.applyCodeChange(write("components/A.ts", big("a"), "x\n"), { by: "you" });
    await h.applyOp(set(1), "you");
    await h.applyCodeChange(
      { kind: "create", file: "components/B.ts", text: big("c") },
      { by: "you" },
    );
    expect(h.historyEntries().filter((e) => e.stale)).toHaveLength(0);
    await h.applyCodeChange(write("components/B.ts", big("c"), big("d")), { by: "agent:x" });
    const stale = h.historyEntries().filter((e) => e.stale);
    expect(stale.map((e) => e.target)).toEqual([{ file: "components/A.ts" }]);
    expect(output.filter((l) => l.includes("can no longer be undone"))).toHaveLength(1);
    // Undo both B changes by choice, then the project entry past the stale A entry.
    h.setConflictChooser(async () => true);
    await h.undo();
    await h.undo();
    expect(pref()).toBeUndefined();
  });

  it("a save on bytes another program wrote is its own entry: Undo stops at their text (48A re-review N1)", async () => {
    await h.applyCodeChange(write("components/A.ts", "a1\n", "a2\n"), { by: "you" });
    writeFileSync(join(dir, "components", "A.ts"), "OUTSIDE\n");
    await h.applyCodeChange(write("components/A.ts", "OUTSIDE\n", "OUTSIDE me\n"), { by: "you" });
    expect(h.historyEntries()).toHaveLength(2);
    await h.undo();
    expect(code("components/A.ts")).toBe("OUTSIDE\n");
  });

  it("an Undo refused because the name is taken now goes stale too: Undo isn't pinned (48A re-review N2)", async () => {
    await h.applyOp(set(1), "you");
    await h.applyCodeChange(
      { kind: "rename", file: "components/A.ts", to: "components/B.ts", expect: hash("a1\n") },
      { by: "you" },
    );
    writeFileSync(join(dir, "components", "A.ts"), "racer\n");
    await h.undo(); // refused: A.ts exists
    expect(h.historyEntries().find((e) => typeof e.target === "object")).toMatchObject({
      stale: true,
    });
    await h.undo(); // the project entry below
    expect(pref()).toBeUndefined();
    expect(code("components/A.ts")).toBe("racer\n");
    expect(code("components/B.ts")).toBe("a1\n");
  });

  it.each([
    "code.diskFull",
    "code.readOnly",
    "code.unreadable",
    "code.busy",
    "code.ioFailed",
    "code.noProject",
    "code.unavailable",
  ])("an Undo refused for a passing cause (%s) keeps the entry, to try again", async (refused) => {
    await h.applyCodeChange(write("components/A.ts", "a1\n", "a2\n"), { by: "you" });
    const apply = window.kinetic.code.apply as ReturnType<typeof vi.fn>;
    apply.mockImplementationOnce(async () => ({ refusal: { code: refused, message: "no" } }));
    await h.undo();
    const e = h.historyEntries()[0];
    expect(e?.stale).toBeUndefined();
    expect(h.canUndo()).toBe(true);
    await h.undo();
    expect(code("components/A.ts")).toBe("a1\n");
  });

  /** A refused Undo's and Redo's toasts name the file and the cause (copy audit C1, C2). */
  const F = "“components/A.ts”";
  it.each([
    [
      "code.changed",
      `Can't undo: another program changed ${F} after the edit`,
      `Can't redo: another program changed ${F} after the undo`,
    ],
    ["code.missing", `Can't undo: ${F} no longer exists`, `Can't redo: ${F} no longer exists`],
    [
      "code.exists",
      `Can't undo: a file named ${F} already exists`,
      `Can't redo: a file named ${F} already exists`,
    ],
    [
      "code.linkMove",
      `Can't undo the edit to ${F}; see Output`,
      `Can't redo the edit to ${F}; see Output`,
    ],
    [
      "code.diskFull",
      `Couldn't undo the edit to ${F}: the disk is full`,
      `Couldn't redo the edit to ${F}: the disk is full`,
    ],
    [
      "code.readOnly",
      `Couldn't undo: ${F} or its folder is read-only`,
      `Couldn't redo: ${F} or its folder is read-only`,
    ],
    [
      "code.unreadable",
      `Couldn't undo: Kinetic isn't allowed to read ${F}`,
      `Couldn't redo: Kinetic isn't allowed to read ${F}`,
    ],
    [
      "code.busy",
      `Couldn't undo: another program has ${F} locked`,
      `Couldn't redo: another program has ${F} locked`,
    ],
    [
      "code.ioFailed",
      `Couldn't undo: disk error on ${F}; see Output`,
      `Couldn't redo: disk error on ${F}; see Output`,
    ],
    ["code.noProject", "Couldn't undo: no project is open", "Couldn't redo: no project is open"],
    [
      "code.unavailable",
      "Couldn't undo: components/ links to a missing folder",
      "Couldn't redo: components/ links to a missing folder",
    ],
  ])(
    "a refused code Undo or Redo (%s) names the file and the cause",
    async (refused, undoText, redoText) => {
      const apply = window.kinetic.code.apply as ReturnType<typeof vi.fn>;
      const toasts = () => store.useStore.getState().toasts.map((t) => t.text);
      await h.applyCodeChange(write("components/A.ts", "a1\n", "a2\n"), { by: "you" });
      apply.mockImplementationOnce(async () => ({ refusal: { code: refused, message: "no" } }));
      await h.undo();
      expect(toasts()).toEqual([undoText]);
      await h.applyCodeChange(write("components/A.ts", code("components/A.ts") as string, "a3\n"), {
        by: "you",
      });
      await h.undo(); // a3 back to the text before it
      apply.mockImplementationOnce(async () => ({ refusal: { code: refused, message: "no" } }));
      await h.redo();
      expect(toasts().at(-1)).toBe(redoText);
    },
  );

  it("an Undo of a rename refused because the old name is taken names that name (copy audit C1)", async () => {
    await h.applyCodeChange(
      { kind: "rename", file: "components/A.ts", to: "components/B.ts", expect: hash("a1\n") },
      { by: "you" },
    );
    writeFileSync(join(dir, "components", "A.ts"), "racer\n");
    await h.undo();
    expect(store.useStore.getState().toasts.map((t) => t.text)).toEqual([
      "Can't undo: a file named “components/A.ts” already exists",
    ]);
  });

  it("the cap's Output line says one change or several in real words (48A re-review N6)", async () => {
    h.setCodeHistoryCap(30);
    const big = (c: string) => `${c.repeat(10)}\n`; // 22 bytes held
    for (const f of ["A", "B", "C"]) writeFileSync(join(dir, "components", `${f}.ts`), big(f));
    await h.applyCodeChange(write("components/A.ts", big("A"), "x\n"), { by: "you" });
    await h.applyCodeChange(write("components/B.ts", big("B"), "x\n"), { by: "agent:x" });
    expect(output.at(-1)).toMatch(/^1 older code change can no longer be undone/);
    h.setCodeHistoryCap(1);
    await h.applyCodeChange(write("components/C.ts", big("C"), "x\n"), { by: "you" });
    expect(output.filter((l) => l.includes("(s)"))).toEqual([]);
    expect(output.some((l) => /^2 older code changes can no longer be undone/.test(l))).toBe(true);
  });
});

describe("snapshot history (Task 42)", () => {
  const A = "components/A.ts";
  const saved = '{"schemaVersion":2,"settings":{},"prefs":{"test.prefs.a":42}}\r\n';
  const restore = () => {
    let next = { project: saved, text: "a2\r\n" };
    let token = "preview";
    const apply = vi.fn(async (request: { token: string }) => {
      if (request.token !== token) throw Error("wrong token");
      const before = { project: file, text: code(A) ?? "" };
      const change = write(A, before.text, next.text);
      file = next.project;
      writeFileSync(join(dir, A), next.text);
      next = before;
      token += "-flip";
      return {
        ok: true as const,
        undo: token,
        write: ++writes,
        doc: JSON.parse(file),
        changes: [change],
        touched: [{ file: A }, { path: [] }],
      };
    });
    Object.assign(window.kinetic.project, { restoreSnapshot: apply });
    return apply;
  };

  it("flips project and code together and updates the open editor before releasing a held reload", async () => {
    const apply = restore();
    const heard: string[] = [];
    h.onCodeApplied((c) => heard.push(c.file));
    h.gatePayload(
      { dir, name: "test", load: null, changed: [], problems: [], reason: "reload", writes: 1 },
      () => heard.push("reload"),
    );
    await h.restoreSnapshot("preview");
    expect(heard).toEqual([A, "reload"]);
    expect(h.historyEntries()).toMatchObject([
      { target: "project", by: "you", label: "history.snapshot.restore" },
    ]);
    expect([file, code(A)]).toEqual([saved, "a2\r\n"]);
    await h.undo();
    expect([file, code(A)]).toEqual([START, "a1\n"]);
    await h.redo();
    expect([file, code(A)]).toEqual([saved, "a2\r\n"]);
    expect(h.historyEntries()).toHaveLength(1);
    expect(apply).toHaveBeenCalledTimes(3);
  });

  it("Undo To crosses a snapshot in order with ordinary project and code edits", async () => {
    restore();
    await h.applyOp(set(7), "you");
    const id = h.historyEntries()[0]?.id as number;
    await h.restoreSnapshot("preview");
    await h.applyCodeChange(write(A, "a2\r\n", "a3"), { by: "you" });
    await h.applyOp(set(9), "you");
    await h.undoTo(id);
    expect(pref()).toBeUndefined();
    expect(code(A)).toBe("a1\n");
    expect(h.canUndo()).toBe(false);
    for (let i = 0; i < 4; i++) await h.redo();
    expect(pref()).toBe(9);
    expect(code(A)).toBe("a3");
  });

  it("asks before crossing later edits on the other track and respects Cancel", async () => {
    const apply = restore();
    await h.restoreSnapshot("preview");
    await h.applyOp(set(5), "agent:test");
    const [snapshot, agent] = h.historyEntries();
    expect(h.undoToReach(snapshot?.id as number).others).toEqual(new Set([agent?.id]));
    const ask = vi.fn(async () => false);
    h.setConflictChooser(ask);
    await h.undo();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(pref()).toBe(5);
    ask.mockResolvedValueOnce(true);
    await h.undo();
    expect([file, code(A)]).toEqual([START, "a1\n"]);
  });

  it("protects pending editor drafts and keeps a refused undo retryable", async () => {
    const apply = restore();
    await h.restoreSnapshot("preview");
    const release = h.setSnapshotGuard(() => false);
    await h.undo();
    expect(apply).toHaveBeenCalledTimes(1);
    release();
    const regular = window.kinetic.project.restoreSnapshot;
    window.kinetic.project.restoreSnapshot = async () => ({
      refusal: { code: "snapshot.changed", message: "changed" },
    });
    await h.undo();
    expect(h.canUndo()).toBe(true);
    expect(h.canRedo()).toBe(false);
    window.kinetic.project.restoreSnapshot = regular;
    await h.undo();
    expect([file, code(A)]).toEqual([START, "a1\n"]);
  });

  it("a blocked restore protects later entries during Undo To as well", async () => {
    restore();
    await h.restoreSnapshot("preview");
    const id = h.historyEntries()[0]?.id as number;
    await h.applyOp(set(9), "you");
    const release = h.setSnapshotGuard(() => false);
    await h.undoTo(id);
    expect(pref()).toBe(9);
    release();
    await h.undoTo(id);
    expect([file, code(A)]).toEqual([START, "a1\n"]);
  });

  it("refuses redo into another document, then allows it after returning to the original", async () => {
    restore();
    await h.applyOp(set(5), "agent:test");
    await h.undo("others");
    await h.restoreSnapshot("preview");
    await h.redo("others");
    expect(pref()).toBe(42);
    await h.undo();
    await h.redo("others");
    expect(pref()).toBe(5);
  });

  it("never applies an older document's inverse after its snapshot token expired", async () => {
    restore();
    await h.applyOp(set(5), "you");
    await h.restoreSnapshot("preview");
    window.kinetic.project.restoreSnapshot = async () => ({
      refusal: { code: "snapshot.expired", message: "expired" },
    });
    await h.undo();
    expect(h.canUndo()).toBe(false);
    await h.undo();
    expect(pref()).toBe(42);
  });

  it("refuses an expired entry by ID even after another edit on the active document", async () => {
    restore();
    await h.applyOp(set(5), "you");
    const first = h.historyEntries()[0]?.id as number;
    await h.restoreSnapshot("preview");
    window.kinetic.project.restoreSnapshot = async () => ({
      refusal: { code: "snapshot.expired", message: "expired" },
    });
    await h.undo();
    expect(await h.undoEntry(first)).toBe("gone");
    await h.applyOp(set(7), "you");
    expect(h.undoToReach(first).chosen.size).toBe(0);
    await h.undoTo(first);
    expect(pref()).toBe(7);
  });

  // Only the boundaries matter here. Main owns both byte trees.
  function sequence(...answers: { undo: string; expired?: string[] }[]) {
    const run = vi.fn(async ({ token }: { token: string }) => {
      const next = answers.shift();
      if (!next) throw Error(`unexpected restore ${token}`);
      return { ok: true as const, ...next, write: ++writes, touched: [{ path: [] }] };
    });
    window.kinetic.project.restoreSnapshot = run;
    return run;
  }

  it("eviction on restore closes the old boundary before Undo To can change any newer entry", async () => {
    const run = sequence({ undo: "backA" }, { undo: "backB", expired: ["backA"] });
    await h.restoreSnapshot("B");
    const first = h.historyEntries()[0]?.id as number;
    await h.restoreSnapshot("C");
    await h.applyOp(set(8), "you");
    await h.undoTo(first);
    expect(pref()).toBe(8);
    expect(run).toHaveBeenCalledTimes(2);
    expect(await h.undoEntry(first)).toBe("gone");
  });

  it("an Undo that evicts an earlier restore keeps its own Redo and stops at the eviction", async () => {
    const run = sequence(
      { undo: "backA" },
      { undo: "backB" },
      { undo: "forwardC", expired: ["backA", "backB"] },
      { undo: "backAgain" },
    );
    await h.restoreSnapshot("B");
    const first = h.historyEntries()[0]?.id as number;
    await h.restoreSnapshot("C");
    await h.undoTo(first);
    expect(h.canUndo()).toBe(false);
    expect(h.canRedo()).toBe(true);
    await h.redo();
    expect(run.mock.calls.map(([r]) => r.token)).toEqual(["B", "C", "backB", "forwardC"]);
    expect(h.canUndo()).toBe(true);
  });

  it("Redos beyond a pruned token are unavailable, but the current document's edits survive", async () => {
    const run = sequence(
      { undo: "backA" },
      { undo: "backB" },
      { undo: "forwardC" },
      { undo: "forwardB", expired: ["forwardC"] },
      { undo: "backAgain" },
    );
    await h.restoreSnapshot("B");
    await h.applyOp(set(1), "you");
    await h.restoreSnapshot("C");
    await h.applyOp(set(2), "you");
    const id = h.historyEntries()[0]?.id as number;
    await h.undoTo(id);
    await h.redo();
    await h.redo();
    expect(pref()).toBe(1);
    expect(h.canRedo()).toBe(false);
    expect(run).toHaveBeenCalledTimes(5);
  });

  it("eviction on Redo disables prior snapshots without losing the new Undo", async () => {
    sequence(
      { undo: "backA" },
      { undo: "backB" },
      { undo: "forwardC" },
      { undo: "backAgain", expired: ["backA", "forwardC"] },
      { undo: "forwardAgain" },
    );
    await h.restoreSnapshot("B");
    await h.restoreSnapshot("C");
    await h.undo();
    await h.redo();
    expect(h.canUndo()).toBe(true);
    await h.undo();
    expect(h.canUndo()).toBe(false);
  });

  it("a code-only snapshot takes its own step between document saves without advancing the payload counter", async () => {
    let text = "a2";
    window.kinetic.project.restoreSnapshot = async () => {
      const before = code(A) ?? "";
      const change = write(A, before, text);
      writeFileSync(join(dir, A), text);
      text = before;
      return { ok: true, undo: "flip", changes: [change], touched: [{ file: A }] };
    };
    await h.applyOp(set(3), "you");
    await h.restoreSnapshot("preview");
    expect(h.readBeforeLatestWrite(1)).toBe(false);
    await h.applyOp(set(7), "you");
    await h.undo();
    expect([pref(), code(A)]).toEqual([3, "a2"]);
    await h.undo();
    expect([pref(), code(A)]).toEqual([3, "a1\n"]);
  });

  it("ignores a no-op and a response after a project switch", async () => {
    window.kinetic.project.restoreSnapshot = async () => ({ ok: true, touched: [] });
    await h.restoreSnapshot("same");
    expect(h.historyEntries()).toEqual([]);
    window.kinetic.project.restoreSnapshot = async () => {
      h.clearHistory();
      return { ok: true, undo: "old", write: 42, touched: [{ file: A }] };
    };
    await h.restoreSnapshot("old");
    expect(h.historyEntries()).toEqual([]);
    expect(h.readBeforeLatestWrite(0)).toBe(false);
  });
});
