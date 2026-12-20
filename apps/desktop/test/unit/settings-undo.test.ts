/**
 * Settings' own undo (plan Task 6; review I3): one list of what was changed in the Settings
 * window, an entry per action (a control's change, a reset, Reset All, an import). An undo writes
 * `before` back only where the setting still holds `after` (a change from elsewhere is kept, and
 * an entry left with nothing is dropped, the undo going on to the next); the footer's Undo is the
 * same undo. The list lives as long as the window; project entries go with the project.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { LaterOwn } from "../../src/ui/history.js";
import { onSettingReplacement } from "../../src/ui/settings/registry.js";
import {
  canRedoSetting,
  canUndoSetting,
  clearSettingsUndo,
  newestSettingEntry,
  recordAction,
  recordSettingChange,
  redoSetting,
  type SettingSnap,
  setSettingStore,
  undoSetting,
  undoSettingEntry,
} from "../../src/ui/settings/undo.js";

const writes: string[] = [];
/** What each setting holds (nothing stored: absent). */
const held = new Map<string, unknown>();
let off: () => void = () => {};
const fake = (o: { failSet?: boolean } = {}) => {
  off = setSettingStore({
    snap: (id): SettingSnap => (held.has(id) ? { value: held.get(id) } : undefined),
    set: async (id, v) => {
      if (o.failSet) throw new Error("disk");
      writes.push(`${id}=${JSON.stringify(v)}`);
      held.set(id, v);
    },
    reset: async (id) => {
      writes.push(`${id} reset`);
      held.delete(id);
    },
  });
};
afterEach(() => {
  writes.length = 0;
  held.clear();
  clearSettingsUndo();
  off();
});

describe("Settings' undo", () => {
  it("a new edit while Undo writes the first row supersedes the second and keeps its entry", async () => {
    const first = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    off = setSettingStore({
      snap: (id) => ({ value: held.get(id) }),
      set: async (id, value) => {
        held.set(id, value);
        first.resolve();
        await release.promise;
      },
      reset: async () => {},
    });
    held.set("a", 2);
    held.set("b", 2);
    recordSettingChange(
      ["a", "b"].map((id) => ({ id, before: { value: 1 }, after: { value: 2 } })),
    );
    const undo = undoSetting();
    await first.promise;
    held.set("b", 3);
    const later = recordSettingChange({ id: "b", before: { value: 2 }, after: { value: 3 } });
    release.resolve();
    expect((await undo).skipped).toEqual(["b"]);
    expect(held.get("b")).toBe(3);
    expect(newestSettingEntry()).toBe(later);
  });

  it("Undo and Redo replace a retained draft only when their write succeeds", async () => {
    const id = "kinetic.editing.editorCommand";
    const saved: boolean[] = [];
    const stop = onSettingReplacement(id, () => (ok) => saved.push(ok));
    try {
      held.set(id, "first {file}");
      recordSettingChange({
        id,
        before: { value: "code {file}" },
        after: { value: "first {file}" },
      });
      fake({ failSet: true });
      await expect(undoSetting()).rejects.toThrow("disk");
      fake();
      await undoSetting();
      await redoSetting();
      expect(saved).toEqual([false, true, true]);
    } finally {
      stop();
    }
  });

  it("undo writes `before` back and redo `after`, for user, machine and project settings", async () => {
    fake();
    held.set("kinetic.a.user", 2);
    held.set("kinetic.a.machine", "x");
    recordSettingChange({ id: "kinetic.a.user", before: { value: 1 }, after: { value: 2 } });
    recordSettingChange({ id: "kinetic.a.machine", before: undefined, after: { value: "x" } });
    recordSettingChange({ id: "kinetic.a.project", before: { value: true }, after: undefined });
    expect(canUndoSetting()).toBe(true);
    expect(canRedoSetting()).toBe(false);
    await undoSetting();
    await undoSetting();
    await undoSetting();
    // an undo of a reset restores the old value; an undo of a first change resets
    expect(writes).toEqual([
      "kinetic.a.project=true",
      "kinetic.a.machine reset",
      "kinetic.a.user=1",
    ]);
    expect(canUndoSetting()).toBe(false);
    writes.length = 0;
    await redoSetting();
    await redoSetting();
    expect(writes).toEqual(["kinetic.a.user=2", 'kinetic.a.machine="x"']);
  });

  it("a new change after an undo drops what could be redone; nothing to undo does nothing", async () => {
    fake();
    await undoSetting();
    expect(writes).toEqual([]);
    held.set("a", 2);
    recordSettingChange({ id: "a", before: { value: 1 }, after: { value: 2 } });
    await undoSetting();
    expect(canRedoSetting()).toBe(true);
    held.set("b", 3);
    recordSettingChange({ id: "b", before: { value: 1 }, after: { value: 3 } });
    expect(canRedoSetting()).toBe(false);
    await redoSetting();
    expect(writes).toEqual(["a=1"]);
  });

  it("a write that fails keeps the change where it was", async () => {
    fake({ failSet: true });
    held.set("a", 2);
    recordSettingChange({ id: "a", before: { value: 1 }, after: { value: 2 } });
    await expect(undoSetting()).rejects.toThrow("disk");
    expect(canUndoSetting()).toBe(true);
    expect(canRedoSetting()).toBe(false);
  });

  it("a choice made over a value that can't be used isn't undone: the default was never chosen", async () => {
    off = setSettingStore({
      snap: (id): SettingSnap =>
        held.get(id) === "nonsense"
          ? { value: "allowed", bad: true }
          : held.has(id)
            ? { value: held.get(id) }
            : undefined,
      set: async (id, v) => void held.set(id, v),
      reset: async (id) => void held.delete(id),
    });
    held.set("a", "nonsense");
    held.set("b", 1);
    await recordAction(["a"], async () => held.set("a", "blocked"));
    expect(canUndoSetting()).toBe(false);
    // beside another setting only that one goes back
    held.set("a", "nonsense");
    await recordAction(["a", "b"], async () => {
      held.delete("a");
      held.delete("b");
    });
    await undoSetting();
    expect([...held]).toEqual([["b", 1]]);
  });

  it("an action of many settings (Reset All) is one entry: one Ctrl+Z puts them all back", async () => {
    fake();
    held.set("a", 2);
    held.set("b", true);
    await recordAction(["a", "b"], async () => {
      held.delete("a");
      held.delete("b");
    });
    await undoSetting();
    expect(writes).toEqual(["a=2", "b=true"]);
    expect(canUndoSetting()).toBe(false);
  });

  it("a setting changed elsewhere since keeps its value; an entry left with nothing is dropped and the next is undone", async () => {
    fake();
    held.set("runs", 20);
    recordSettingChange({ id: "include", before: { value: true }, after: { value: false } });
    held.set("include", false);
    recordSettingChange({ id: "runs", before: undefined, after: { value: 20 } });
    // an agent (or main) changes Runs Kept again
    held.set("runs", 30);
    const { skipped } = await undoSetting();
    expect(skipped).toEqual(["runs"]);
    expect(held.get("runs")).toBe(30);
    // the same Ctrl+Z went on to the change before it
    expect(writes).toEqual(["include=true"]);
    expect(canUndoSetting()).toBe(false);
  });

  it("a project setting undone in main leaves no phantom: Settings' Ctrl+Z skips it", async () => {
    fake();
    held.set("flag", true);
    recordSettingChange({ id: "flag", before: { value: false }, after: { value: true } });
    // main's Ctrl+Z undid the project edit
    held.set("flag", false);
    const { skipped } = await undoSetting();
    expect(skipped).toEqual(["flag"]);
    expect(writes).toEqual([]);
    expect(canUndoSetting()).toBe(false);
  });

  it("the footer's Undo is the same undo: it undoes its entry while it is the newest, once", async () => {
    fake();
    held.set("a", 2);
    const entry = recordSettingChange({ id: "a", before: { value: 1 }, after: { value: 2 } });
    expect(newestSettingEntry()).toBe(entry);
    await undoSettingEntry(entry);
    expect(writes).toEqual(["a=1"]);
    // Ctrl+Z after it has nothing left of that entry
    await undoSetting();
    expect(writes).toEqual(["a=1"]);
    // an entry that is no longer the newest is not undone by its old offer
    held.set("b", 2);
    const older = recordSettingChange({ id: "b", before: { value: 1 }, after: { value: 2 } });
    held.set("c", 2);
    recordSettingChange({ id: "c", before: { value: 1 }, after: { value: 2 } });
    await undoSettingEntry(older);
    expect(writes).toEqual(["a=1"]);
  });

  it("Ctrl+Z right after a change, its write still landing, undoes that change (it waits for it)", async () => {
    fake();
    held.set("a", 2);
    recordSettingChange({ id: "a", before: { value: 1 }, after: { value: 2 } });
    let land!: () => void;
    const landed = new Promise<void>((r) => {
      land = r;
    });
    const write = recordAction(["b"], async () => {
      await landed;
      held.set("b", 5);
    });
    const undo = undoSetting();
    land();
    await write;
    await undo;
    expect(writes).toEqual(["b reset"]);
    expect(held.get("a")).toBe(2);
  });

  it.each(["refused", "threw", "unchanged", "closed"])(
    "queued Undo leaves unrelated settings alone when the write is %s (#274)",
    async (answer) => {
      fake();
      held.set("a", 2);
      recordSettingChange({ id: "a", before: { value: 1 }, after: { value: 2 } });
      const release = Promise.withResolvers<void>();
      const write = recordAction(
        ["b"],
        async () => {
          await release.promise;
          if (answer === "threw") throw new Error("refused");
          return answer !== "refused";
        },
        { ok: (ok) => ok },
      );
      const undo = undoSetting();
      if (answer === "closed") {
        clearSettingsUndo();
        recordSettingChange({ id: "a", before: { value: 1 }, after: { value: 2 } });
      }
      release.resolve();
      await Promise.allSettled([write, undo]);
      expect(writes).toEqual([]);
      expect(canUndoSetting()).toBe(true);
    },
  );

  it.each([true, false])(
    "two presses reserve a newer landed and an older pending change (accepted=%s, #274)",
    async (accepted) => {
      fake();
      held.set("prior", 2);
      recordSettingChange({ id: "prior", before: { value: 1 }, after: { value: 2 } });
      const release = Promise.withResolvers<boolean>();
      const write = recordAction(
        ["a"],
        () => {
          held.set("a", 2);
          return release.promise;
        },
        { ok: (x) => x },
      );
      held.set("b", 2);
      recordSettingChange({ id: "b", before: { value: 1 }, after: { value: 2 } });
      const first = undoSetting();
      const second = undoSetting();
      release.resolve(accepted);
      await Promise.all([write, first, second]);
      expect(writes).toEqual(accepted ? ["b=1", "a reset"] : ["b=1"]);
      expect(canUndoSetting()).toBe(true);
    },
  );

  it("an older in-flight action cannot claim Undo of the newer landed action (#274)", async () => {
    fake();
    const release = Promise.withResolvers<boolean>();
    const write = recordAction(["a"], () => release.promise, { ok: (x) => x });
    held.set("b", 2);
    recordSettingChange({ id: "b", before: { value: 1 }, after: { value: 2 } });
    const undo = undoSetting();
    release.resolve(false);
    await Promise.all([write, undo]);
    expect(writes).toEqual(["b=1"]);
  });

  it("Ctrl+Z can run while the window's first change still lands: its value shows before main has it", async () => {
    fake();
    let land!: () => void;
    const landed = new Promise<void>((r) => {
      land = r;
    });
    const write = recordAction(["a"], async () => {
      await landed;
      held.set("a", 5);
    });
    // nothing recorded yet, but the key must not be dropped (settings.undo's `when`)
    expect(canUndoSetting()).toBe(true);
    const undo = undoSetting();
    land();
    await write;
    await undo;
    expect(writes).toEqual(["a reset"]);
  });

  it("Ctrl+Shift+Z right after Ctrl+Z, the undo still writing, redoes it; undos run one at a time", async () => {
    let free!: () => void;
    let gate: Promise<void> | undefined = new Promise<void>((r) => {
      free = r;
    });
    off = setSettingStore({
      snap: (id): SettingSnap => (held.has(id) ? { value: held.get(id) } : undefined),
      set: async (id, v) => {
        const g = gate;
        gate = undefined;
        if (g) await g;
        writes.push(`${id}=${JSON.stringify(v)}`);
        held.set(id, v);
      },
      reset: async (id) => {
        writes.push(`${id} reset`);
        held.delete(id);
      },
    });
    held.set("a", 2);
    held.set("b", 4);
    recordSettingChange({ id: "a", before: { value: 1 }, after: { value: 2 } });
    recordSettingChange({ id: "b", before: { value: 3 }, after: { value: 4 } });
    const first = undoSetting(); // b=3, held at the gate
    const second = undoSetting(); // then a=1, never b twice
    const redo = undoSetting().then(() => redoSetting());
    expect(canRedoSetting()).toBe(true);
    free();
    await Promise.all([first, second, redo]);
    expect(writes).toEqual(["b=3", "a=1", "a=2"]);
  });

  it("a write still in flight when the window closes is not recorded", async () => {
    fake();
    let land!: () => void;
    const landed = new Promise<void>((r) => {
      land = r;
    });
    const write = recordAction(["a"], async () => {
      await landed;
      held.set("a", 5);
    });
    clearSettingsUndo(); // the window closed
    land();
    await write;
    expect(canUndoSetting()).toBe(false);
  });

  it("an entry with its own way back (an import) uses it and can't be redone", async () => {
    fake();
    held.set("a", 2);
    const ways: string[] = [];
    recordSettingChange({ id: "a", before: { value: 1 }, after: { value: 2 } }, async () => {
      ways.push("restore");
      held.set("a", 1);
    });
    await undoSetting();
    expect(ways).toEqual(["restore"]);
    expect(writes).toEqual([]);
    await redoSetting();
    expect(writes).toEqual([]);
    expect(canRedoSetting()).toBe(false);
  });
});

describe("an entry's own way back and forward (re-review I5, I6, minor 1)", () => {
  it("an own-way undo that did nothing (Keep Both, a refused write) keeps its entry, to try again", async () => {
    fake();
    held.set("a", 2);
    held.set("b", 2);
    recordSettingChange({ id: "b", before: { value: 1 }, after: { value: 2 } });
    let answer: "kept" | "done" = "kept";
    const tries: string[] = [];
    const entry = recordSettingChange(
      { id: "a", before: { value: 1 }, after: { value: 2 } },
      async () => {
        tries.push(answer);
        if (answer === "done") held.set("a", 1);
        return answer;
      },
    );
    expect(await undoSetting()).toEqual({ skipped: [] });
    // nothing changed, and the change before it is not undone in its place
    expect(held.get("a")).toBe(2);
    expect(held.get("b")).toBe(2);
    expect(newestSettingEntry()).toBe(entry);
    expect(canRedoSetting()).toBe(false);
    answer = "done";
    await undoSetting();
    expect(tries).toEqual(["kept", "done"]);
    expect(held.get("a")).toBe(1);
    expect(held.get("b")).toBe(2);
  });

  it("gone: left as a setting changed elsewhere is, and the undo goes on to the next", async () => {
    fake();
    held.set("a", 2);
    held.set("b", 2);
    recordSettingChange({ id: "b", before: { value: 1 }, after: { value: 2 } });
    recordSettingChange({ id: "a", before: { value: 1 }, after: { value: 2 } }, async () => "gone");
    expect((await undoSetting()).skipped).toEqual(["a"]);
    expect(held.get("b")).toBe(1);
    expect(canUndoSetting()).toBe(false);
  });

  it("laterOwn: the value and the entry stay, nothing older is undone, and the change is answered", async () => {
    fake();
    held.set("a", 2);
    held.set("b", 2);
    recordSettingChange({ id: "b", before: { value: 1 }, after: { value: 2 } });
    const later: LaterOwn = { by: "you", touched: [{ path: ["settings", "durationFrames"] }] };
    recordSettingChange({ id: "a", before: { value: 1 }, after: { value: 2 } }, async () => ({
      laterOwn: later,
    }));
    const r = await undoSetting();
    expect(r.skipped).toEqual(["a"]);
    expect(r.laterOwn?.get("a")).toEqual(later);
    expect(held.get("a")).toBe(2);
    expect(held.get("b")).toBe(2);
    expect(canUndoSetting()).toBe(true);
  });

  it("redo stops at an entry that can't be redone (an import): Ctrl+Shift+Z is off there, never skipping it", async () => {
    fake();
    held.set("a", 2);
    held.set("b", 2);
    recordSettingChange({ id: "a", before: { value: 1 }, after: { value: 2 } }, async () => {
      held.set("a", 1);
    });
    recordSettingChange({ id: "b", before: { value: 1 }, after: { value: 2 } });
    await undoSetting();
    await undoSetting();
    expect(canRedoSetting()).toBe(false);
    writes.length = 0;
    await redoSetting();
    expect(writes).toEqual([]);
    expect(held.get("b")).toBe(1);
  });

  it("an entry with its own way forward is redone by it, while it can be", async () => {
    fake();
    let can = true;
    const ways: string[] = [];
    await recordAction(["a"], async () => held.set("a", 2), {
      undo: async () => {
        ways.push("undo");
        held.delete("a");
        return "done";
      },
      redo: async () => {
        ways.push("redo");
        held.set("a", 2);
        return "done";
      },
      canRedo: () => can,
    });
    await undoSetting();
    can = false;
    expect(canRedoSetting()).toBe(false);
    can = true;
    expect(canRedoSetting()).toBe(true);
    await redoSetting();
    expect(ways).toEqual(["undo", "redo"]);
    expect(held.get("a")).toBe(2);
    expect(canUndoSetting()).toBe(true);
  });
});

describe("Settings' undo and the open project", () => {
  it.each(["pending", "landed"])(
    "a project switch drops a %s project change without redirecting its Undo (#274)",
    async (state) => {
      const { useStore } = await import("../../src/ui/store.js");
      const { listSettings } = await import("../../src/ui/settings/registry.js");
      const { watchProjectForSettingsUndo } = await import("../../src/ui/settings/undo.js");
      const local = listSettings().find((d) => d.scope === "project-local");
      if (!local) throw new Error("Missing project-local setting");
      fake();
      const stop = watchProjectForSettingsUndo();
      const project = (dir: string) => ({ dir, name: dir, load: {}, fps: 30, durationFrames: 1 });
      useStore.setState({ project: project("/a") as never });
      try {
        const release = Promise.withResolvers<void>();
        held.set("user", 1);
        const user = recordAction(["user"], () => {
          held.set("user", 2);
          return state === "landed" ? release.promise : Promise.resolve();
        });
        if (state === "pending") await user;
        const write = recordAction([local.id], () => {
          held.set(local.id, "x");
          return state === "pending" ? release.promise : Promise.resolve();
        });
        if (state === "landed") await write;
        const undo = undoSetting();
        useStore.setState({ project: project("/b") as never });
        release.resolve();
        await Promise.all([user, write, undo]);
        expect(writes).toEqual([]);
        // only the app setting's change is left: undoing the other would change project /b
        await undoSetting();
        expect(writes).toEqual(["user=1"]);
        expect(canUndoSetting()).toBe(false);
      } finally {
        stop();
        useStore.setState({ project: null });
      }
    },
  );
});

describe("overlapping changes to one setting (review N1)", () => {
  /** A write that puts its value in place at once (the registry's optimistic write) and lands
      when `land()` is called (main's answer). */
  const pendingWrite = (id: string, v: unknown) => {
    let land: () => void = () => {};
    const landed = new Promise<boolean>((r) => {
      land = () => r(true);
    });
    const write = () => {
      held.set(id, v);
      return landed;
    };
    return { write, land };
  };

  it("x 1→2 then 2→3 before the first lands: two undos give 1, nothing said changed elsewhere", async () => {
    fake();
    held.set("x", 1);
    const a = pendingWrite("x", 2);
    const b = pendingWrite("x", 3);
    const ra = recordAction(["x"], a.write, { ok: (ok) => ok });
    const rb = recordAction(["x"], b.write, { ok: (ok) => ok });
    a.land();
    b.land();
    await Promise.all([ra, rb]);
    expect((await undoSetting()).skipped).toEqual([]);
    expect(held.get("x")).toBe(2);
    expect((await undoSetting()).skipped).toEqual([]);
    expect(held.get("x")).toBe(1);
  });

  it("the second lands first: still undone newest first", async () => {
    fake();
    held.set("x", 1);
    const a = pendingWrite("x", 2);
    const b = pendingWrite("x", 3);
    const ra = recordAction(["x"], a.write, { ok: (ok) => ok });
    const rb = recordAction(["x"], b.write, { ok: (ok) => ok });
    b.land();
    await rb;
    a.land();
    await ra;
    await undoSetting();
    expect(held.get("x")).toBe(2);
    await undoSetting();
    expect(held.get("x")).toBe(1);
  });

  it("a fast double toggle keeps both changes: two undos give the first value back", async () => {
    fake();
    held.set("t", false);
    const a = pendingWrite("t", true);
    const b = pendingWrite("t", false);
    const ra = recordAction(["t"], a.write, { ok: (ok) => ok });
    const rb = recordAction(["t"], b.write, { ok: (ok) => ok });
    a.land();
    b.land();
    await Promise.all([ra, rb]);
    await undoSetting();
    expect(held.get("t")).toBe(true);
    await undoSetting();
    expect(held.get("t")).toBe(false);
  });

  /** A write that puts its value in place at once and then fails (main refused it). Like the
      registry, it is not rolled back: a newer write to the setting already shows. */
  const failingWrite = (id: string, v: unknown) => {
    let fail: () => void = () => {};
    const landed = new Promise<boolean>((r) => {
      fail = () => r(false);
    });
    const write = () => {
      held.set(id, v);
      return landed;
    };
    return { write, fail };
  };

  it("a failed write that was not the newest hands its `before` on: undos reach the first value (review-t7 minor 1)", async () => {
    fake();
    held.set("x", 1);
    const a = pendingWrite("x", 2);
    const b = failingWrite("x", 3);
    const c = pendingWrite("x", 4);
    const ra = recordAction(["x"], a.write, { ok: (ok) => ok });
    const rb = recordAction(["x"], b.write, { ok: (ok) => ok });
    const rc = recordAction(["x"], c.write, { ok: (ok) => ok });
    a.land();
    b.fail();
    c.land();
    await Promise.all([ra, rb, rc]);
    expect((await undoSetting()).skipped).toEqual([]);
    expect(held.get("x")).toBe(2);
    expect((await undoSetting()).skipped).toEqual([]);
    expect(held.get("x")).toBe(1);
  });

  it("the first of three fails, the later ones landed already: undos still reach the first value", async () => {
    fake();
    held.set("x", 1);
    const a = failingWrite("x", 2);
    const b = pendingWrite("x", 3);
    const c = pendingWrite("x", 4);
    const ra = recordAction(["x"], a.write, { ok: (ok) => ok });
    const rb = recordAction(["x"], b.write, { ok: (ok) => ok });
    const rc = recordAction(["x"], c.write, { ok: (ok) => ok });
    b.land();
    c.land();
    await Promise.all([rb, rc]);
    a.fail();
    await ra;
    await undoSetting();
    expect(held.get("x")).toBe(3);
    await undoSetting();
    expect(held.get("x")).toBe(1);
    expect(canUndoSetting()).toBe(false);
  });

  it("a write that throws hands its `before` on the same way", async () => {
    fake();
    held.set("x", 1);
    let reject: (e: Error) => void = () => {};
    const ra = recordAction(["x"], () => {
      held.set("x", 2);
      return new Promise<boolean>((_, r) => {
        reject = r;
      });
    });
    const b = pendingWrite("x", 3);
    const rb = recordAction(["x"], b.write, { ok: (ok) => ok });
    reject(new Error("disk"));
    await expect(ra).rejects.toThrow("disk");
    b.land();
    await rb;
    await undoSetting();
    expect(held.get("x")).toBe(1);
  });

  it("a failed write hands nothing on past a value someone else wrote in between (review minor 1)", async () => {
    fake();
    held.set("x", 1);
    const a = failingWrite("x", 2);
    const ra = recordAction(["x"], a.write, { ok: (ok) => ok });
    // an agent's write lands while A is in flight; B starts from it
    held.set("x", 5);
    const b = pendingWrite("x", 6);
    const rb = recordAction(["x"], b.write, { ok: (ok) => ok });
    a.fail();
    await ra;
    b.land();
    await rb;
    expect((await undoSetting()).skipped).toEqual([]);
    expect(held.get("x")).toBe(5);
  });

  it("an action whose values arrive only when it lands (an import) is recorded with them", async () => {
    fake();
    held.set("y", 1);
    let land: () => void = () => {};
    const write = () =>
      new Promise<boolean>((r) => {
        land = () => {
          held.set("y", 5);
          r(true);
        };
      });
    const r = recordAction(["y"], write, { ok: (ok) => ok });
    land();
    await r;
    await undoSetting();
    expect(held.get("y")).toBe(1);
  });
});

describe("undo steps that fail or race (review m1, m2)", () => {
  it("a write failing partway through an undo of many settings keeps the entry whole: the next undo finishes it, nothing called changed elsewhere", async () => {
    let failB = true;
    off = setSettingStore({
      snap: (id): SettingSnap => (held.has(id) ? { value: held.get(id) } : undefined),
      set: async (id, v) => {
        if (id === "b" && failB) throw new Error("disk");
        writes.push(`${id}=${JSON.stringify(v)}`);
        held.set(id, v);
      },
      reset: async (id) => {
        held.delete(id);
      },
    });
    held.set("a", 2);
    held.set("b", 2);
    held.set("c", 2);
    recordSettingChange([
      { id: "a", before: { value: 1 }, after: { value: 2 } },
      { id: "b", before: { value: 1 }, after: { value: 2 } },
      { id: "c", before: { value: 1 }, after: { value: 2 } },
    ]);
    await expect(undoSetting()).rejects.toThrow("disk");
    expect(held.get("a")).toBe(1);
    failB = false;
    const r = await undoSetting();
    expect(r.skipped).toEqual([]);
    expect([held.get("a"), held.get("b"), held.get("c")]).toEqual([1, 1, 1]);
    // the whole action is one redo again
    await redoSetting();
    expect([held.get("a"), held.get("b"), held.get("c")]).toEqual([2, 2, 2]);
  });

  it("the footer's Undo of an entry asked while a newer action still lands undoes nothing (the entry is no longer the newest)", async () => {
    fake();
    held.set("a", 2);
    const older = recordSettingChange({ id: "a", before: { value: 1 }, after: { value: 2 } });
    held.set("t", false);
    let land: () => void = () => {};
    const toggle = recordAction(
      ["t"],
      () => {
        held.set("t", true);
        return new Promise<boolean>((r) => {
          land = () => r(true);
        });
      },
      { ok: (ok) => ok },
    );
    const footer = undoSettingEntry(older);
    land();
    await toggle;
    await footer;
    expect(held.get("a")).toBe(2);
    expect(held.get("t")).toBe(true);
  });

  it("the footer's Undo after a partial failure finishes its entry (review-t7 minor 2)", async () => {
    let failB = true;
    off = setSettingStore({
      snap: (id): SettingSnap => (held.has(id) ? { value: held.get(id) } : undefined),
      set: async (id, v) => {
        if (id === "b" && failB) throw new Error("disk");
        held.set(id, v);
      },
      reset: async (id) => {
        held.delete(id);
      },
    });
    held.set("a", 2);
    held.set("b", 2);
    const entry = recordSettingChange([
      { id: "a", before: { value: 1 }, after: { value: 2 } },
      { id: "b", before: { value: 1 }, after: { value: 2 } },
    ]);
    await expect(undoSettingEntry(entry)).rejects.toThrow("disk");
    failB = false;
    const r = await undoSettingEntry(entry);
    expect(r.skipped).toEqual([]);
    expect([held.get("a"), held.get("b")]).toEqual([1, 1]);
    expect(canUndoSetting()).toBe(false);
  });

  it("the footer's Undo of an entry whose settings all changed since stops there: the older entry stays", async () => {
    fake();
    held.set("b", 2);
    recordSettingChange({ id: "b", before: { value: 1 }, after: { value: 2 } });
    held.set("a", 2);
    const entry = recordSettingChange({ id: "a", before: { value: 1 }, after: { value: 2 } });
    held.set("a", 9);
    const r = await undoSettingEntry(entry);
    expect(r.skipped).toEqual(["a"]);
    expect(held.get("b")).toBe(2);
    expect(writes).toEqual([]);
    // Ctrl+Z still undoes the older one
    await undoSetting();
    expect(held.get("b")).toBe(1);
  });
});
