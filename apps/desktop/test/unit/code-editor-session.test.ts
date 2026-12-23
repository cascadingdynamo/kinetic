/**
 * The Code Editor window's files (plan Task 48): its tabs, the dirty mark, saving through the
 * shared history (one entry per save, on your track), and what the shared history's Undo and
 * Redo change in a file it shows (`createEditorSession`, `ui/code-editor/session.ts`).
 */
import type { Sentence } from "@kinetic/engine";
import type { Refusal } from "@kinetic/project";
import { describe, expect, it, vi } from "vitest";
import type { CodeAnswer, CodeChange, CodeFile } from "../../src/shared/code-files.js";
import { mergeCode } from "../../src/ui/code/view/diff.js";
import { createEditorSession, type SessionDeps } from "../../src/ui/code-editor/session.js";

/** A disk of code files behind a fake `applyCodeChange` that checks `expect` as main does. */
function disk(files: Record<string, string>) {
  const hashOf = (text: string) => `h:${text}`;
  const applied = new Set<(c: CodeChange, restoredDraft?: string) => void>();
  const calls: CodeChange[] = [];
  /** Holds the next apply until released (a save in flight). */
  let gate: Promise<void> | undefined;
  let queued = false;
  let refuseNext: Refusal | undefined;
  /** Refuses every write of a file until cleared (a full disk, a lock that stays). */
  let refuseAll: Refusal | undefined;
  const refused = (code: string): { refusal: Refusal } => ({
    refusal: { code, message: code as Sentence },
  });
  const deps: SessionDeps = {
    read: async (file): Promise<CodeFile | { refusal: Refusal }> =>
      files[file] === undefined
        ? refused("code.missing")
        : { file, text: files[file] as string, hash: hashOf(files[file] as string) },
    apply: async (change, current): Promise<CodeAnswer> => {
      calls.push(change);
      if (gate && queued) await gate;
      if (current && !current()) return refused("code.changed");
      if (gate && !queued) await gate;
      if (refuseNext) {
        const r = refuseNext;
        refuseNext = undefined;
        return { refusal: r };
      }
      if (refuseAll && change.kind === "write") return { refusal: refuseAll };
      const now = files[change.file];
      if ("expect" in change && (now === undefined || hashOf(now) !== change.expect))
        return refused(now === undefined ? "code.missing" : "code.changed");
      let undo: CodeChange;
      let hash: string | undefined;
      if (change.kind === "write") {
        undo = {
          kind: "write",
          file: change.file,
          text: now as string,
          expect: hashOf(change.text),
        };
        files[change.file] = change.text;
        hash = hashOf(change.text);
      } else if (change.kind === "create") {
        if (now !== undefined) return refused("code.exists");
        files[change.file] = change.text;
        hash = hashOf(change.text);
        undo = { kind: "delete", file: change.file, expect: hash };
      } else if (change.kind === "rename") {
        if (files[change.to] !== undefined) return refused("code.exists");
        files[change.to] = now as string;
        delete files[change.file];
        hash = hashOf(now as string);
        undo = { kind: "rename", file: change.to, to: change.file, expect: hash };
      } else {
        delete files[change.file];
        undo = { kind: "create", file: change.file, text: now as string };
      }
      for (const fn of applied) fn(change);
      return { undo, touched: [{ file: change.file }], ...(hash ? { hash } : {}) };
    },
    onApplied: (fn) => {
      applied.add(fn);
      return () => applied.delete(fn);
    },
    say: vi.fn(),
  };
  /** Another writer (the shared history's Undo, another program through it). */
  const outside = (change: CodeChange, text?: string, restoredDraft?: string) => {
    if (change.kind === "write") files[change.file] = text ?? change.text;
    if (change.kind === "delete") delete files[change.file];
    if (change.kind === "create") files[change.file] = change.text;
    if (change.kind === "rename") {
      files[change.to] = files[change.file] as string;
      delete files[change.file];
    }
    for (const fn of applied) fn(change, restoredDraft);
  };
  return {
    files,
    deps,
    calls,
    outside,
    hold(stage: "queue" | "disk" = "disk") {
      queued = stage === "queue";
      let release = () => {};
      gate = new Promise((r) => {
        release = r;
      });
      return () => {
        gate = undefined;
        release();
      };
    },
    refuseNext(code: string) {
      refuseNext = { code, message: `${code} message` as Sentence };
    },
    refuseAll(code: string | null) {
      refuseAll = code === null ? undefined : { code, message: `${code} message` as Sentence };
    },
    /** Another program saves the file (no history entry, the session isn't told). */
    otherProgram(file: string, text: string) {
      files[file] = text;
    },
  };
}
const settle = () => new Promise((r) => setTimeout(r, 0));
const T = "components/Title.ts";
const L = "components/Logo.ts";

describe("the Code Editor's tabs", () => {
  it("opens a file as the active tab, once however often it is asked", async () => {
    const d = disk({ [T]: "a", [L]: "b" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    await s.open(L);
    await s.open(T);
    expect(s.get().tabs.map((t) => t.file)).toEqual([T, L]);
    expect(s.get().active).toBe(T);
    expect(s.get().tabs[0]).toMatchObject({ file: T, text: "a", dirty: false, save: "saved" });
  });

  it("refuses a file it can't read, with main's refusal, and opens no tab", async () => {
    const d = disk({});
    const s = createEditorSession(d.deps);
    expect(await s.open(T)).toMatchObject({ refusal: { code: "code.missing" } });
    expect(s.get().tabs).toEqual([]);
  });

  it("closing the active tab makes its neighbour active (the next, else the one before)", async () => {
    const d = disk({ [T]: "a", [L]: "b", "components/c.ts": "c" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    await s.open(L);
    await s.open("components/c.ts");
    s.activate(L);
    await s.close(L);
    expect(s.get().active).toBe("components/c.ts");
    await s.close("components/c.ts");
    expect(s.get().active).toBe(T);
    await s.close(T);
    expect(s.get().active).toBeNull();
  });

  it("typing marks the tab dirty; saving the same text again clears it with no write", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    s.typed(T, "ab");
    expect(s.get().tabs[0]?.dirty).toBe(true);
    s.typed(T, "a");
    expect(s.get().tabs[0]?.dirty).toBe(false);
    await s.save(T, "a");
    expect(d.calls).toEqual([]);
  });
});

describe("saving", () => {
  it("a save is one write of the text, on the bytes it read, by you", async () => {
    const d = disk({ [T]: "a" });
    const apply = vi.spyOn(d.deps, "apply");
    const s = createEditorSession(d.deps);
    await s.open(T);
    s.typed(T, "ab");
    await s.save(T, "ab");
    expect(apply).toHaveBeenCalledWith(
      { kind: "write", file: T, text: "ab", expect: "h:a" },
      expect.any(Function),
    );
    expect(d.files[T]).toBe("ab");
    expect(s.get().tabs[0]).toMatchObject({ dirty: false, save: "saved" });
    // the next save goes on from the bytes this one wrote
    s.typed(T, "abc");
    await s.save(T, "abc");
    expect(d.files[T]).toBe("abc");
  });

  it("typing that comes while a save is in flight stays dirty, and saves go one at a time, the latest text last", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    const release = d.hold();
    s.typed(T, "ab");
    const first = s.save(T, "ab");
    await settle();
    expect(s.get().tabs[0]?.save).toBe("saving");
    s.typed(T, "abc");
    const second = s.save(T, "abc");
    s.typed(T, "abcd");
    const third = s.save(T, "abcd");
    expect(d.calls).toHaveLength(1);
    release();
    await Promise.all([first, second, third]);
    // the middle text was never written: the latest one took its place
    expect(d.calls.map((c) => (c.kind === "write" ? c.text : ""))).toEqual(["ab", "abcd"]);
    expect(d.files[T]).toBe("abcd");
    expect(s.get().tabs[0]).toMatchObject({ dirty: false, save: "saved" });
  });

  it("a refused save keeps the typing (dirty, failed), says so once, and the next pause tries again", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    s.typed(T, "ab");
    d.refuseNext("code.diskFull");
    await s.save(T, "ab");
    expect(s.get().tabs[0]).toMatchObject({ dirty: true, save: "failed", text: "ab" });
    expect(d.deps.say).toHaveBeenCalledTimes(1);
    expect(d.deps.say).toHaveBeenCalledWith(T, expect.objectContaining({ code: "code.diskFull" }));
    // a second failure in a row says nothing more: the badge holds the state
    d.refuseNext("code.diskFull");
    await s.save(T, "ab");
    expect(d.deps.say).toHaveBeenCalledTimes(1);
    await s.save(T, "ab");
    expect(d.files[T]).toBe("ab");
    expect(s.get().tabs[0]).toMatchObject({ dirty: false, save: "saved" });
  });

  it("settled() waits for every save in flight and answers whether all typing is saved", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    const release = d.hold();
    s.typed(T, "ab");
    void s.save(T, "ab");
    let done: boolean | undefined;
    void s.settled().then((ok) => {
      done = ok;
    });
    await settle();
    expect(done).toBeUndefined();
    release();
    await settle();
    await settle();
    expect(done).toBe(true);
    s.typed(T, "abc");
    d.refuseAll("code.ioFailed");
    await s.save(T, "abc");
    expect(await s.settled()).toBe(false);
  });

  it("settled() first asks the mounted view to hand over its typing (flush)", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    s.setFlusher(() => {
      s.typed(T, "a!");
      void s.save(T, "a!");
    });
    expect(await s.settled()).toBe(true);
    expect(d.files[T]).toBe("a!");
  });
});

describe("what the shared history changes", () => {
  it("an Undo of a file a tab shows puts the file's text there in place (shown is told)", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    const shown = vi.fn();
    s.onShown(shown);
    await s.open(T);
    d.outside({ kind: "write", file: T, text: "old", expect: "x" });
    await settle();
    await settle();
    expect(s.get().tabs[0]).toMatchObject({ text: "old", dirty: false });
    expect(shown).toHaveBeenCalledWith(T, "old");
    // the next save goes on from those bytes
    s.typed(T, "old!");
    await s.save(T, "old!");
    expect(d.files[T]).toBe("old!");
  });

  it("its own saves are not read back (typing after a save in flight is never replaced)", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    const shown = vi.fn();
    s.onShown(shown);
    const read = vi.spyOn(d.deps, "read");
    await s.open(T);
    s.typed(T, "ab");
    await s.save(T, "ab");
    await settle();
    expect(read).toHaveBeenCalledTimes(1);
    expect(shown).not.toHaveBeenCalled();
  });

  it("a file deleted under a tab marks it gone; brought back, it shows again", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    d.outside({ kind: "delete", file: T, expect: "h:a" });
    await settle();
    await settle();
    expect(s.get().tabs[0]?.gone).toBe(true);
    d.outside({ kind: "create", file: T, text: "back" });
    await settle();
    await settle();
    expect(s.get().tabs[0]).toMatchObject({ gone: false, text: "back" });
  });

  it("a rename moves the tab to the new name (an Undo of a rename too)", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    d.outside({ kind: "rename", file: T, to: L, expect: "h:a" });
    await settle();
    await settle();
    expect(s.get().tabs.map((t) => t.file)).toEqual([L]);
    expect(s.get().active).toBe(L);
  });

  it("a tab keeps its id across a rename (the view goes on showing it in place)", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    const id = s.get().tabs[0]?.id;
    d.outside({ kind: "rename", file: T, to: L, expect: "h:a" });
    await settle();
    expect(s.get().tabs[0]?.id).toBe(id);
  });
});

describe("create, rename and delete", () => {
  it("create makes the file and opens it; a taken name is refused and opens nothing new", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    expect(await s.create(L)).toEqual({ ok: true });
    expect(d.files[L]).toBe("");
    expect(s.get().active).toBe(L);
    expect(await s.create(T)).toMatchObject({ refusal: { code: "code.exists" } });
    expect(s.get().tabs.map((t) => t.file)).toEqual([L]);
  });

  it.each([false, true])("an open missing target still owns its name (draft %s)", async (dirty) => {
    const d = disk({ [T]: "a", [L]: "b" });
    const s = createEditorSession(d.deps);
    await s.open(L);
    await s.open(T);
    d.outside({ kind: "delete", file: L, expect: "h:b" });
    await settle();
    if (dirty) {
      s.typed(L, "draft");
      await s.save(L, "draft");
    }
    expect(await s.rename(T, L)).toMatchObject({ refusal: { code: "code.exists" } });
    expect(await s.create(L)).toMatchObject({ refusal: { code: "code.exists" } });
    expect(d.files).toEqual({ [T]: "a" });
    expect(s.get().tabs).toMatchObject([{ file: L, text: dirty ? "draft" : "b" }, { file: T }]);
  });

  it("a delayed open cannot shadow the renamed tab while the move reaches disk", async () => {
    const d = disk({ [T]: "a", [L]: "old" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    const read = d.deps.read;
    const gate = Promise.withResolvers<void>();
    d.deps.read = async (file) => {
      const result = read(file);
      await gate.promise;
      return result;
    };
    const opening = s.open(L);
    delete d.files[L];
    const release = d.hold();
    const rename = s.rename(T, L);
    await settle();
    gate.resolve();
    await settle();
    release();
    await Promise.all([opening, rename]);
    expect(s.get().tabs).toMatchObject([{ file: L, text: "a" }]);
  });

  it.each(["rename", "history write", "outside reload", "typing elsewhere"] as const)(
    "a delayed open uses current disk bytes after %s",
    async (change) => {
      const d = disk({ [T]: "a", [L]: "logo" });
      const s = createEditorSession(d.deps);
      if (change === "typing elsewhere") await s.open(L);
      const read = d.deps.read;
      const gate = Promise.withResolvers<void>();
      const reads = vi.spyOn(d.deps, "read").mockImplementationOnce(async (file) => {
        const result = read(file);
        await gate.promise;
        return result;
      });
      const opening = s.open(T);
      switch (change) {
        case "rename":
          await s.rename(T, "components/Other.ts");
          break;
        case "history write":
          d.outside({ kind: "write", file: T, text: "restored", expect: "h:a" });
          break;
        case "outside reload":
          d.otherProgram(T, "restored");
          await s.reload();
          break;
        case "typing elsewhere":
          s.typed(L, "new logo");
          await s.save(L, "new logo");
          break;
      }
      gate.resolve();
      if (change === "rename") {
        expect(await opening).toMatchObject({ refusal: { code: "code.missing" } });
        expect(s.get().tabs).toEqual([]);
        return;
      }
      expect(await opening).toEqual({ ok: true });
      expect(s.get().tabs.find((tab) => tab.file === T)).toMatchObject({
        text: d.files[T],
        dirty: false,
        save: "saved",
      });
      if (change === "typing elsewhere") expect(reads).toHaveBeenCalledTimes(1);
    },
  );

  it("a completed rename cannot move a new project's tab", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    const release = d.hold();
    const rename = s.rename(T, L);
    await settle();
    expect(d.calls).toHaveLength(1);
    s.reset();
    await s.open(T);
    release();
    await rename;
    expect(s.get().tabs).toMatchObject([{ file: T }]);
  });

  it("waiting for a rename must not flush the next project's draft", async () => {
    const d = disk({ [T]: "a", [L]: "b" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    const release = d.hold();
    s.typed(T, "pending");
    const rename = s.rename(T, L);
    s.reset();
    await s.open(L);
    s.typed(L, "other project");
    release();
    await rename;
    expect(d.files[L]).toBe("b");
    expect(s.get().tabs).toMatchObject([{ file: L, dirty: true, text: "other project" }]);
  });

  it("a rename waiting for saves cannot move a new project's file", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    const rename = s.rename(T, L);
    s.reset();
    d.files[T] = "other";
    await rename;
    expect(d.files).toEqual({ [T]: "other" });
    expect(d.calls).toEqual([]);
  });

  it.each(["create", "rename", "remove"] as const)(
    "a queued %s cannot cross a reset",
    async (kind) => {
      const d = disk({ [T]: "a" });
      const s = createEditorSession(d.deps);
      await s.open(T);
      const release = d.hold("queue");
      const operation =
        kind === "create" ? s.create(L) : kind === "rename" ? s.rename(T, L) : s.remove(T);
      await settle();
      expect(d.calls).toHaveLength(1);
      s.reset();
      await s.open(T);
      release();
      await operation;
      expect(s.get().tabs).toMatchObject([{ file: T }]);
      expect(d.files).toEqual({ [T]: "a" });
    },
  );

  it("a completed create cannot reopen a tab after reset", async () => {
    const d = disk({});
    const s = createEditorSession(d.deps);
    const create = s.create(T);
    s.reset();
    await create;
    expect(s.get().tabs).toEqual([]);
  });

  it("an outside rename keeps both drafts visible and available to copy", async () => {
    const d = disk({ [T]: "a", [L]: "b" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    await s.open(L);
    s.typed(T, "mine");
    s.typed(L, "theirs");
    delete d.files[L];
    d.outside({ kind: "rename", file: T, to: L, expect: "h:a" });
    await settle();
    expect(s.get().tabs).toMatchObject([
      { file: T, gone: false, text: "mine" },
      { file: L, text: "theirs" },
    ]);
    expect(s.unsavedFiles()).toEqual([T, L]);
  });

  it("rename saves the typing first, then renames the file and its tab", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    s.setFlusher(() => {
      s.typed(T, "typed");
      void s.save(T, "typed");
    });
    expect(await s.rename(T, L)).toEqual({ ok: true });
    expect(d.files).toEqual({ [L]: "typed" });
    expect(s.get().tabs.map((t) => t.file)).toEqual([L]);
    expect(s.get().active).toBe(L);
  });

  it("rename and delete act on a file with no tab too (its hash read from the disk)", async () => {
    const d = disk({ [T]: "a", [L]: "b" });
    const s = createEditorSession(d.deps);
    const M = "components/Moved.ts";
    expect(await s.rename(T, M)).toEqual({ ok: true });
    expect(await s.remove(L)).toEqual({ ok: true });
    expect(d.files).toEqual({ [M]: "a" });
    expect(await s.remove("components/None.ts")).toMatchObject({
      refusal: { code: "code.missing" },
    });
  });

  it("delete removes the file and closes its tab", async () => {
    const d = disk({ [T]: "a", [L]: "b" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    await s.open(L);
    expect(await s.remove(L)).toEqual({ ok: true });
    expect(d.files[L]).toBeUndefined();
    expect(s.get().tabs.map((t) => t.file)).toEqual([T]);
    expect(s.get().active).toBe(T);
  });

  it("reset closes every tab (another project, the window closed)", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    s.reset();
    expect(s.get()).toEqual({ tabs: [], active: null });
  });
});

describe("a refused save is tried again before it counts as lost (review 48B I1)", () => {
  it("settled() saves each tab whose save was refused once more: a lock that cleared saves it", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    s.typed(T, "ab");
    d.refuseNext("code.busy");
    await s.save(T, "ab");
    expect(s.get().tabs[0]?.save).toBe("failed");
    expect(await s.settled()).toBe(true);
    expect(d.files[T]).toBe("ab");
    expect(s.get().tabs[0]).toMatchObject({ dirty: false, save: "saved" });
  });

  it("one retry only: a refusal that stays answers false, after one more write", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    s.typed(T, "ab");
    d.refuseAll("code.diskFull");
    await s.save(T, "ab");
    const writes = d.calls.length;
    expect(await s.settled()).toBe(false);
    expect(d.calls.length).toBe(writes + 1);
    // the retry says nothing new: the first refusal was said
    expect(d.deps.say).toHaveBeenCalledTimes(1);
  });

  it("keeps a refused tab in the quit question while retrying until saved or discarded", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    s.typed(T, "ab");
    d.refuseAll("code.diskFull");
    await s.save(T, "ab");
    s.typed(T, "abc");
    const release = d.hold();
    const retry = s.save(T, "abc");
    expect(s.get().tabs[0]?.save).toBe("saving");
    expect(s.unsavedFiles()).toEqual([T]);
    s.acceptLoss();
    expect(s.unsavedFiles()).toEqual([]);
    release();
    await retry;
    expect(s.unsavedFiles()).toEqual([T]);
    d.refuseAll(null);
    await s.save(T, "abc");
    expect(s.unsavedFiles()).toEqual([]);
    expect(d.files[T]).toBe("abc");
  });

  it("unsavedFiles() lists the tabs whose typing a refused save holds", async () => {
    const d = disk({ [T]: "a", [L]: "b" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    await s.open(L);
    expect(s.unsavedFiles()).toEqual([]);
    s.typed(T, "a!");
    d.refuseAll("code.readOnly");
    await s.save(T, "a!");
    expect(s.unsavedFiles()).toEqual([T]);
    // the user chose to quit without it: no longer counted, nor written
    s.acceptLoss();
    expect(s.unsavedFiles()).toEqual([]);
    // a new refusal counts again
    s.typed(T, "a!!");
    await s.save(T, "a!!");
    expect(s.unsavedFiles()).toEqual([T]);
  });
});

describe("closing or deleting a tab whose typing isn't saved (review 48B C1)", () => {
  it("close keeps a tab whose save stays refused and answers unsaved; with drop it closes", async () => {
    const d = disk({ [T]: "a", [L]: "b" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    await s.open(L);
    s.activate(T);
    s.typed(T, "typed");
    d.refuseAll("code.readOnly");
    await s.save(T, "typed");
    expect(await s.close(T)).toEqual({ unsaved: true });
    expect(s.get().tabs.map((t) => t.file)).toEqual([T, L]);
    expect(s.get().tabs[0]?.text).toBe("typed");
    expect(await s.close(T, { drop: true })).toEqual({ closed: true });
    expect(s.get().tabs.map((t) => t.file)).toEqual([L]);
    expect(d.files[T]).toBe("a");
  });

  it("close of a refused tab tries once more first: a lock that cleared saves it and it closes", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    s.typed(T, "typed");
    d.refuseNext("code.busy");
    await s.save(T, "typed");
    expect(await s.close(T)).toEqual({ closed: true });
    expect(d.files[T]).toBe("typed");
  });

  it("delete of a tab whose save stays refused deletes nothing and answers unsaved; with drop it deletes", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    s.typed(T, "typed");
    d.refuseAll("code.busy");
    await s.save(T, "typed");
    expect(await s.remove(T)).toEqual({ unsaved: true });
    expect(d.files[T]).toBe("a");
    expect(s.get().tabs).toHaveLength(1);
    expect(await s.remove(T, { drop: true })).toEqual({ ok: true });
    expect(d.files[T]).toBeUndefined();
    expect(s.get().tabs).toHaveLength(0);
  });

  it("delete with drop of a file another program changed deletes what is on the disk now", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    d.otherProgram(T, "theirs");
    s.typed(T, "mine");
    await s.save(T, "mine");
    expect(await s.remove(T)).toEqual({ unsaved: true });
    expect(await s.remove(T, { drop: true })).toEqual({ ok: true });
    expect(d.files[T]).toBeUndefined();
  });
});

describe("another program changed the file (review 48B I2, M4)", () => {
  it("a refused save says which: the tab's refusal is code.changed", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    d.otherProgram(T, "theirs");
    s.typed(T, "mine");
    await s.save(T, "mine");
    expect(s.get().tabs[0]).toMatchObject({ save: "failed", refusal: "code.changed" });
  });

  it("keepMine clears the conflict without a write when the disk already matches", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    d.otherProgram(T, "same");
    s.typed(T, "same");
    await s.save(T, "same");
    expect(s.unsavedFiles()).toEqual([T]);
    const writes = d.calls.length;
    expect(await s.keepMine(T)).toEqual({ ok: true });
    expect(d.calls).toHaveLength(writes);
    expect(s.unsavedFiles()).toEqual([]);
    expect(s.get().tabs[0]).toMatchObject({
      save: "saved",
      dirty: false,
      refusal: null,
      text: "same",
    });
    // A fresh refusal gets its own notice, and the next write uses the confirmed hash.
    d.refuseNext("code.diskFull");
    s.typed(T, "another");
    await s.save(T, "another");
    expect(d.deps.say).toHaveBeenCalledTimes(2);
    await s.save(T, "another");
    expect(d.calls.at(-1)).toMatchObject({ expect: "h:same" });
    expect(d.files[T]).toBe("another");
  });

  it("keepMine writes the typing over the file now on the disk, as one write", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    d.otherProgram(T, "theirs");
    s.typed(T, "mine");
    await s.save(T, "mine");
    const writes = d.calls.length;
    expect(await s.keepMine(T)).toEqual({ ok: true });
    expect(d.files[T]).toBe("mine");
    expect(d.calls.length).toBe(writes + 1);
    expect(s.get().tabs[0]).toMatchObject({
      dirty: false,
      save: "saved",
      refusal: null,
      text: "mine",
    });
    // later saves go on from those bytes
    s.typed(T, "mine!");
    await s.save(T, "mine!");
    expect(d.files[T]).toBe("mine!");
  });

  it("takeDisk drops the typing and shows the file on the disk (the view is told)", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    const shown = vi.fn();
    s.onShown(shown);
    await s.open(T);
    d.otherProgram(T, "theirs");
    s.typed(T, "mine");
    await s.save(T, "mine");
    expect(await s.takeDisk(T)).toEqual({ ok: true });
    expect(s.get().tabs[0]).toMatchObject({
      text: "theirs",
      dirty: false,
      save: "saved",
      refusal: null,
    });
    expect(shown).toHaveBeenCalledWith(T, "theirs");
    expect(d.files[T]).toBe("theirs");
    s.typed(T, "theirs!");
    await s.save(T, "theirs!");
    expect(d.files[T]).toBe("theirs!");
  });

  it("a tab with typing not saved keeps its hash when the history changes the file: the next save is refused, not written over it (M4)", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    s.typed(T, "typed");
    d.outside({ kind: "write", file: T, text: "undone", expect: "x" });
    await settle();
    await settle();
    expect(s.get().tabs[0]).toMatchObject({ text: "typed", dirty: true });
    await s.save(T, "typed");
    expect(d.files[T]).toBe("undone");
    expect(s.get().tabs[0]).toMatchObject({ save: "failed", refusal: "code.changed" });
  });
});

describe("typing during a slow transition (#345)", () => {
  it("saves newer typing before settled lets the project leave", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    s.typed(T, "first");
    const release = d.hold();
    const leaving = s.settled();
    expect(d.calls).toHaveLength(1);
    s.typed(T, "later");
    release();
    expect(await leaving).toBe(true);
    expect(d.files[T]).toBe("later");
    expect(d.calls).toHaveLength(2);
  });

  it("keeps typing received after the delete reached the disk", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    const release = d.hold();
    const deleting = s.remove(T);
    await settle();
    expect(d.calls[0]?.kind).toBe("delete");
    s.typed(T, "after");
    release();
    await deleting;
    expect(d.files[T]).toBeUndefined();
    expect(s.get().tabs[0]).toMatchObject({ text: "after", dirty: true, gone: false });
    expect(await s.settled()).toBe(false);
    expect(s.unsavedFiles()).toEqual([T]);
  });

  it("does not let an old delete remove a newly reopened tab", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    const release = d.hold();
    const deleting = s.remove(T);
    await settle();
    s.reset();
    await s.open(T);
    s.typed(T, "another project");
    release();
    await deleting;
    expect(s.get().tabs[0]?.text).toBe("another project");
  });

  it("does not replace text typed while Use the File on Disk is reading", async () => {
    const d = disk({ [T]: "a" });
    const s = createEditorSession(d.deps);
    await s.open(T);
    d.otherProgram(T, "theirs");
    s.typed(T, "mine");
    await s.save(T, "mine");
    const original = d.deps.read;
    const read = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    d.deps.read = async (file) => {
      read.resolve();
      await release.promise;
      return original(file);
    };
    const take = s.takeDisk(T);
    await read.promise;
    s.typed(T, "after confirmation");
    release.resolve();
    await take;
    expect(s.get().tabs[0]).toMatchObject({
      text: "after confirmation",
      dirty: true,
      refusal: "code.changed",
    });
    expect(s.unsavedFiles()).toEqual([T]);
  });
});

describe("outside saves in open tabs", () => {
  const base = "a\nb";
  const draft = "A\nb";
  const diskText = "a\nB";
  async function open() {
    const d = disk({ [T]: base });
    const outside = vi.fn<NonNullable<SessionDeps["outside"]>>(async (_disk, _before, current) =>
      current(),
    );
    const merge = vi.fn(async (...args: Parameters<typeof mergeCode>) => mergeCode(...args));
    const notice = vi.fn();
    const shown = vi.fn();
    const deps = { ...d.deps, outside, merge, notice };
    const s = createEditorSession(deps);
    s.onShown(shown);
    await s.open(T);
    return { d, s, outside, merge, notice, shown, deps };
  }

  it("records clean reloads once and ignores echoes of both other and local saves", async () => {
    const { d, s, outside, shown, notice } = await open();
    d.otherProgram(T, diskText);
    await Promise.all([s.reload(), s.reload()]);
    expect(shown).toHaveBeenCalledExactlyOnceWith(T, diskText);
    s.typed(T, draft);
    await Promise.all([s.save(T, draft), s.reload()]);
    expect(outside).toHaveBeenCalledTimes(1);
    expect(outside.mock.calls[0]?.[1]).toBe(base);
    expect(notice).not.toHaveBeenCalled();
    expect(d.files[T]).toBe(draft);
  });

  it("resolves a changed-hash refusal by saving both edits against the observed bytes", async () => {
    const { d, s, outside, shown } = await open();
    s.typed(T, draft);
    d.otherProgram(T, diskText);
    await s.save(T, draft);
    expect(d.calls.at(-1)).toEqual({
      kind: "write",
      file: T,
      text: "A\nB",
      expect: `h:${diskText}`,
    });
    expect(outside).toHaveBeenCalledTimes(1);
    expect(d.deps.say).not.toHaveBeenCalled();
    expect(shown).toHaveBeenCalledExactlyOnceWith(T, "A\nB");
    expect(s.unsavedFiles()).toEqual([]);
  });

  it("keeps the disk version only after recording one recovery of the latest draft", async () => {
    const { d, s, outside, shown, notice, merge } = await open();
    s.typed(T, draft);
    d.otherProgram(T, "X\nb");
    merge.mockImplementationOnce(async () => {
      s.typed(T, "new");
      void s.save(T, "new");
      return null;
    });
    await s.reload();
    await s.reload();
    expect(outside).toHaveBeenCalledExactlyOnceWith(
      { file: T, text: "X\nb", hash: "h:X\nb" },
      base,
      expect.any(Function),
      "new",
    );
    expect(d.calls).toEqual([]);
    expect(shown).toHaveBeenCalledExactlyOnceWith(T, "X\nb", true);
    expect(notice).toHaveBeenCalledExactlyOnceWith(T);
  });

  it("does not create a recovery or notice for matching edits", async () => {
    const { d, s, outside, notice } = await open();
    s.typed(T, draft);
    d.otherProgram(T, draft);
    await s.reload();
    expect(outside).toHaveBeenCalledTimes(1);
    expect(outside.mock.calls[0]?.[3]).toBeUndefined();
    expect(notice).not.toHaveBeenCalled();
    expect(d.calls).toEqual([]);
    expect(s.unsavedFiles()).toEqual([]);
  });

  it("parks a pending reload through composition and waits for committed text", async () => {
    const { d, s, outside, notice } = await open();
    s.typed(T, draft);
    d.otherProgram(T, "X\nb");
    outside.mockImplementationOnce(async (_disk, _previous, current) => {
      s.composing(T, true);
      expect(current()).toBe(false);
      return false;
    });
    await s.reload();
    expect(await s.settled()).toBe(false);
    expect(d.calls).toEqual([]);
    expect(notice).not.toHaveBeenCalled();
    s.typed(T, "final");
    s.composing(T, false);
    expect(await s.settled()).toBe(true);
    expect(outside.mock.calls.at(-1)?.[3]).toBe("final");
    expect(notice).toHaveBeenCalledTimes(1);
  });

  it("drops a late merge from the previous project even for the same file and bytes", async () => {
    const { d, s, outside, merge, shown } = await open();
    s.typed(T, draft);
    d.otherProgram(T, diskText);
    merge.mockImplementationOnce(async () => {
      s.reset();
      d.otherProgram(T, base);
      await s.open(T);
      return "stale";
    });
    await s.reload();
    expect(outside).not.toHaveBeenCalled();
    expect(d.calls).toEqual([]);
    expect(shown).not.toHaveBeenCalled();
    expect(s.get().tabs[0]?.text).toBe(base);
  });

  it.each(["missing", "history", "write"])(
    "retains dirty typing after a %s failure",
    async (failure) => {
      const { d, s, outside, shown, notice } = await open();
      s.typed(T, draft);
      d.otherProgram(T, diskText);
      if (failure === "missing") delete d.files[T];
      if (failure === "history") outside.mockResolvedValue(false);
      if (failure === "write") d.refuseAll("code.io");
      await s.reload();
      expect(s.get().tabs[0]).toMatchObject({ text: draft, dirty: true });
      expect(shown).not.toHaveBeenCalled();
      expect(notice).not.toHaveBeenCalled();
      expect(d.files[T]).toBe(failure === "missing" ? undefined : diskText);
    },
  );

  it("keeps typing that arrived after a merge write was dispatched without losing the disk edit", async () => {
    const { d, s, outside } = await open();
    s.typed(T, draft);
    d.otherProgram(T, diskText);
    const release = d.hold();
    const job = s.reload();
    await settle();
    expect(d.calls).toHaveLength(1);
    s.typed(T, "AA\nb");
    void s.save(T, "AA\nb");
    release();
    await job;
    expect(await s.settled()).toBe(true);
    expect(d.files[T]).toBe("AA\nB");
    expect(outside).toHaveBeenCalledTimes(1);
  });
});

describe("history and watcher handoff", () => {
  it("recognizes undo and redo during composition as history, even when the watcher echoes", async () => {
    const d = disk({ [T]: "a" });
    const outside = vi.fn(async () => true);
    const s = createEditorSession({ ...d.deps, outside, merge: async () => null });
    await s.open(T);
    s.composing(T, true);
    d.outside({ kind: "write", file: T, text: "old", expect: "h:a" });
    await s.reload();
    expect(s.get().tabs[0]?.text).toBe("a");
    s.composing(T, false);
    await s.settled();
    expect(s.get().tabs[0]?.text).toBe("old");
    d.outside({ kind: "write", file: T, text: "a", expect: "h:old" });
    await s.reload();
    expect(s.get().tabs[0]?.text).toBe("a");
    expect(outside).not.toHaveBeenCalled();
  });

  it("a later outside save is recorded from the history write even if it beats the echo", async () => {
    const d = disk({ [T]: "a" });
    const outside = vi.fn<NonNullable<SessionDeps["outside"]>>(async () => true);
    const s = createEditorSession({ ...d.deps, outside, merge: async () => null });
    await s.open(T);
    d.outside({ kind: "write", file: T, text: "old", expect: "h:a" });
    d.otherProgram(T, "newest");
    await s.reload();
    expect(s.get().tabs[0]?.text).toBe("newest");
    expect(outside.mock.calls[0]?.[1]).toBe("old");
  });
});

it("preserves the chain of outside saves even when a newer save beats the queued merge", async () => {
  const d = disk({ [T]: "a\nb" });
  const outside = vi.fn<NonNullable<SessionDeps["outside"]>>(async () => true);
  const s = createEditorSession({
    ...d.deps,
    outside,
    merge: async (...args) => mergeCode(...args),
  });
  await s.open(T);
  s.typed(T, "A\nb");
  d.otherProgram(T, "a\nB");
  const release = d.hold();
  const job = s.reload();
  await settle();
  d.otherProgram(T, "a\nC");
  void s.reload();
  release();
  await job;
  expect(outside.mock.calls.map(([disk, previous]) => [previous, disk.text])).toEqual([
    ["a\nb", "a\nB"],
    ["a\nB", "a\nC"],
  ]);
  expect(d.files[T]).toBe("A\nC");
});

describe("project exit with typing held only by Undo", () => {
  async function editor() {
    const d = disk({ [T]: "base" });
    const s = createEditorSession({
      ...d.deps,
      outside: async () => true,
      merge: async () => null,
    });
    await s.open(T);
    s.typed(T, "draft");
    d.otherProgram(T, "outside");
    return { d, s };
  }

  it("holds quit when the leave flush itself discovers an overlap, even after the tab or window closes", async () => {
    const { s, d } = await editor();
    expect(await s.settled()).toBe(true);
    expect(s.get().tabs[0]).toMatchObject({ dirty: false, text: "outside" });
    expect(s.unsavedFiles()).toEqual([T]);
    expect(await s.close(T)).toEqual({ closed: true });
    expect(s.unsavedFiles()).toEqual([T]);
    s.reset({ keepRecoveries: true });
    expect(s.unsavedFiles()).toEqual([T]);
    const cancelled = s.acceptLoss();
    expect(s.unsavedFiles()).toEqual([]);
    cancelled();
    expect(s.unsavedFiles()).toEqual([T]);
    d.outside({ kind: "write", file: T, text: "draft", expect: "h:outside" });
    expect(s.unsavedFiles()).toEqual([]);
    d.outside({ kind: "write", file: T, text: "outside", expect: "h:draft" }, undefined, "draft");
    expect(s.unsavedFiles()).toEqual([T]);
  });

  it("keeps the hold through outside writes, rename and a failed save until a new edit is saved", async () => {
    const { s, d } = await editor();
    await s.reload();
    d.otherProgram(T, "later");
    await s.reload();
    await s.rename(T, L);
    expect(s.unsavedFiles()).toEqual([L]);
    s.typed(L, "edit");
    d.refuseNext("code.diskFull");
    await s.save(L, "edit");
    expect(s.unsavedFiles()).toEqual([L]);
    await s.save(L, "edit");
    expect(s.unsavedFiles()).toEqual([]);
  });

  it("respects a discard in the ending's retry, and keeps the typing again if the quit stops", async () => {
    const { s, d } = await editor();
    const resume = s.acceptLoss();
    await s.settled();
    await s.reload();
    expect(s.unsavedFiles()).toEqual([]);
    expect([d.files[T], s.get().tabs[0]?.text]).toEqual(["outside", "draft"]);
    resume();
    await s.settled();
    expect(s.unsavedFiles()).toEqual([T]);
    s.reset();
    expect(s.unsavedFiles()).toEqual([]);
  });

  it("a merge under way when the typing is given up isn't written, until the quit stops", async () => {
    const d = disk({ [T]: "old" });
    const merged = Promise.withResolvers<string>();
    const asked = Promise.withResolvers<void>();
    const s = createEditorSession({
      ...d.deps,
      outside: async () => true,
      merge: () => {
        asked.resolve();
        return merged.promise;
      },
    });
    await s.open(T);
    s.typed(T, "draft");
    d.otherProgram(T, "outside");
    const reload = s.reload();
    await asked.promise;
    const resume = s.acceptLoss();
    merged.resolve("both");
    await reload;
    expect(d.files[T]).toBe("outside");
    resume();
    await s.settled();
    expect(d.files[T]).toBe("both");
  });

  it("never extends a discard to typing made after confirmation", async () => {
    const { s, d } = await editor();
    await s.reload();
    const resume = s.acceptLoss();
    s.typed(T, "another");
    d.otherProgram(T, "later");
    await s.reload();
    expect(s.unsavedFiles()).toEqual([T]);
    resume();
    expect(s.unsavedFiles()).toEqual([T]);
  });
});
