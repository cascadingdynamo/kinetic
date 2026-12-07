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
import { applyCodeChange as mainApply } from "../../src/main/code-files.js";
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
      code: { apply: vi.fn((c: CodeChange) => mainApply(dir, c)) },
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
    // Undo: B's create is refused (the agent changed B since) and goes stale; then the project
    // entry, past the stale A entry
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
      `Can't undo the edit to ${F}; Output says why`,
      `Can't redo the edit to ${F}; Output says why`,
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
      `Couldn't undo: disk error on ${F}; Output says why`,
      `Couldn't redo: disk error on ${F}; Output says why`,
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
