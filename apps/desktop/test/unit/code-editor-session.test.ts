/**
 * The Code Editor window's files (plan Task 48): its tabs, the dirty mark, saving through the
 * shared history (one entry per save, on your track), and what the shared history's Undo and
 * Redo change in a file it shows (`createEditorSession`, `ui/code-editor/session.ts`).
 */
import type { Refusal } from "@kinetic/project";
import { describe, expect, it, vi } from "vitest";
import type { CodeAnswer, CodeChange, CodeFile } from "../../src/shared/code-files.js";
import { createEditorSession, type SessionDeps } from "../../src/ui/code-editor/session.js";

/** A disk of code files behind a fake `applyCodeChange` that checks `expect` as main does. */
function disk(files: Record<string, string>) {
  const hashOf = (text: string) => `h:${text}`;
  const applied = new Set<(c: CodeChange) => void>();
  const calls: CodeChange[] = [];
  /** Holds the next apply until released (a save in flight). */
  let gate: Promise<void> | undefined;
  let refuseNext: Refusal | undefined;
  /** Refuses every write of a file until cleared (a full disk, a lock that stays). */
  let refuseAll: Refusal | undefined;
  const refused = (code: string): { refusal: Refusal } => ({ refusal: { code, message: code } });
  const deps: SessionDeps = {
    read: async (file): Promise<CodeFile | { refusal: Refusal }> =>
      files[file] === undefined
        ? refused("code.missing")
        : { file, text: files[file] as string, hash: hashOf(files[file] as string) },
    apply: async (change): Promise<CodeAnswer> => {
      calls.push(change);
      if (gate) await gate;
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
  const outside = (change: CodeChange, text?: string) => {
    if (change.kind === "write") files[change.file] = text ?? change.text;
    if (change.kind === "delete") delete files[change.file];
    if (change.kind === "create") files[change.file] = change.text;
    if (change.kind === "rename") {
      files[change.to] = files[change.file] as string;
      delete files[change.file];
    }
    for (const fn of applied) fn(change);
  };
  return {
    files,
    deps,
    calls,
    outside,
    hold() {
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
      refuseNext = { code, message: `${code} message` };
    },
    refuseAll(code: string | null) {
      refuseAll = code === null ? undefined : { code, message: `${code} message` };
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
    expect(apply).toHaveBeenCalledWith({ kind: "write", file: T, text: "ab", expect: "h:a" });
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
    // the user chose to quit without it: no longer counted (the ending still tries once more)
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
