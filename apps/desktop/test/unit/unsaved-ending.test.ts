/**
 * Quitting or closing with unsaved changes (plan Task 20): the changes a disk error kept are never
 * dropped silently. The window's close is held while any are unsaved; a held close (or Close
 * Project, or opening another project) asks first. "Quit Without Saving" drops them and quits;
 * Cancel keeps everything. With nothing unsaved nothing is asked.
 */
import { say } from "@kinetic/engine";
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
let unsaved: typeof import("../../src/ui/unsaved-sources.js");
let held: boolean[];
/** The unsaved counts told with each hold. */
let counts: (number | undefined)[];
let closed: number;
const resumed = new Set<() => void>();

beforeEach(async () => {
  answer = false;
  asked.length = 0;
  held = [];
  counts = [];
  closed = 0;
  resumed.clear();
  vi.stubGlobal("window", {
    addEventListener() {},
    kinetic: {
      app: {
        onRunsOn(fn: () => void) {
          resumed.add(fn);
          return () => resumed.delete(fn);
        },
      },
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
        close: async () => void closed++,
      },
    },
    // the page's own close would skip main's close event, and with it the quit
    close: () => expect.unreachable(),
  });
  vi.resetModules();
  h = await import("../../src/ui/history.js");
  ending = await import("../../src/ui/shell/unsaved-ending.js");
  unsaved = await import("../../src/ui/unsaved-sources.js");
  const store = await import("../../src/ui/store.js");
  h.gatePayload(
    {
      dir: "/p",
      name: "p",
      load: {
        project: { settings: { fps: 30, durationFrames: 10 }, tracks: [], assets: [] },
        componentCode: "",
        assets: [],
      },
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

  it("a change still on its way is waited for: one the disk then refuses is asked about (#283)", async () => {
    const refusal = Promise.withResolvers<unknown>();
    vi.mocked(window.kinetic.project.applyBatch).mockReturnValueOnce(refusal.promise as never);
    const change = keepOne();
    const closing = ending.confirmLoseUnsaved("close");
    await new Promise((r) => setTimeout(r));
    refusal.resolve({ problem: { key: "project.write.diskFull" }, code: "ENOSPC" });
    await change;
    expect(await closing).toBe(false);
    expect(asked).toHaveLength(1);
  });

  it("a change main doesn't answer in time keeps the project open, and says so (#283)", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(window.kinetic.project.applyBatch).mockReturnValueOnce(new Promise(() => {}));
      void keepOne();
      const closing = ending.confirmLoseUnsaved("close");
      await vi.advanceTimersByTimeAsync(h.ANSWER_WAIT_MS);
      expect(await closing).toBe(false);
      const { useStore } = await import("../../src/ui/store.js");
      expect(useStore.getState().toasts).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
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

describe("a running export at the end", () => {
  let tell: (state: string) => void;
  const EXPORT = {
    ...{ id: 1, name: "a.mp4", project: "a", step: "drawing", done: 0, total: 9 },
    ...{
      warnings: [],
      notes: [],
      failedClips: 0,
      unlikeFrames: null,
      soundsLeftOut: 0,
      by: "ending",
    },
  };
  const start = vi.fn(async () => ({ ok: true, id: 1 }));
  /** The page connected to an export that runs. */
  async function exporting(before: unknown = null) {
    let hear = (_: unknown) => {};
    Object.assign(window.kinetic, {
      exports: {
        state: async () => before,
        onState: (cb: (s: unknown) => void) => {
          hear = cb;
          return () => {};
        },
        start,
      },
    });
    // no control has the keyboard: nothing to follow when the status bar's export goes
    vi.stubGlobal("document", { activeElement: null, body: null });
    tell = (state) => hear({ ...EXPORT, state });
    const job = await import("../../src/ui/export-job.js");
    job.connectExports();
    ending.holdCloseWhileUnsaved();
    if (!before) tell("running");
    await vi.waitFor(() => expect(job.exportRunning()).toBe(true));
    return job;
  }

  it("holds the close, and quits only on Stop and Quit", async () => {
    await exporting();
    expect(held.at(-1)).toBe(true);
    await ending.closeBlocked();
    expect(asked).toMatchObject([
      { title: "Stop the export and quit?", action: "Stop and Quit", cancel: "Keep Exporting" },
    ]);
    expect([closed, held.at(-1)]).toEqual([0, true]);
    answer = true;
    await ending.closeBlocked();
    expect([closed, held.at(-1)]).toEqual([1, false]);
    // the quit was turned back: the next export is asked about again
    for (const fn of resumed) fn();
    tell("cancelled");
    tell("running");
    expect(held.at(-1)).toBe(true);
  });

  it("lets go by itself once the export is over", async () => {
    await exporting();
    tell("done");
    expect(held.at(-1)).toBe(false);
    await ending.closeBlocked();
    expect([asked.length, closed]).toEqual([0, 1]);
  });

  it("holds it for a page that was reloaded meanwhile", async () => {
    await exporting({ ...EXPORT, state: "running" });
    expect(held.at(-1)).toBe(true);
  });

  it("asks about unsaved changes too, and either no keeps the export", async () => {
    await exporting();
    await keepOne();
    const { confirm } = await import("../../src/ui/look/kit/confirm.js");
    vi.mocked(confirm).mockResolvedValueOnce(true);
    await ending.closeBlocked();
    expect(
      vi
        .mocked(confirm)
        .mock.calls.slice(-2)
        .map(([o]) => o.title),
    ).toEqual(["Stop the export and quit?", "Quit without saving changes?"]);
    expect([closed, held.at(-1), h.unsavedCount()]).toEqual([0, true, 1]);
    await h.discardUnsaved();
    expect(held.at(-1)).toBe(true);
  });

  it("Stop and Quit alone doesn't give up unsaved typing: its own question does", async () => {
    await exporting();
    const discard = vi.fn(() => () => {});
    const off = unsaved.registerUnsavedSource({
      files: () => (discard.mock.calls.length ? [] : ["components/Title.ts"]),
      subscribe: () => () => {},
      discard,
    });
    const { confirm } = await import("../../src/ui/look/kit/confirm.js");
    vi.mocked(confirm).mockResolvedValueOnce(true);
    await ending.closeBlocked();
    expect([closed, discard.mock.calls.length]).toEqual([0, 0]);
    answer = true;
    await ending.closeBlocked();
    expect([closed, discard.mock.calls.length]).toEqual([1, 1]);
    off();
  });

  it("holds the close again when the quit is turned back while the export still runs", async () => {
    await exporting();
    answer = true;
    await ending.closeBlocked();
    expect(held.at(-1)).toBe(false);
    for (const fn of resumed) fn();
    expect(held.at(-1)).toBe(true);
  });

  it("asks in the main window, which the quit brings forward, whichever window had the focus last", async () => {
    await exporting();
    await keepOne();
    const { setWindowScope, uiWindowKey } = await import("../../src/ui/window-scope.js");
    const off = setWindowScope({
      current: () => "code-editor",
      kindOf: (key) => key,
      documentOf: () => undefined,
      drawsUi: () => true,
      focus: () => {},
    });
    const { confirm } = await import("../../src/ui/look/kit/confirm.js");
    const at: string[] = [];
    const ask = async () => {
      at.push(uiWindowKey());
      return true;
    };
    vi.mocked(confirm).mockImplementationOnce(ask).mockImplementationOnce(ask);
    await ending.closeBlocked();
    expect(at).toEqual(["main", "main"]);
    off();
  });

  it("doesn't touch closing the project, and refuses to start with changes unsaved", async () => {
    const job = await exporting();
    expect(await ending.confirmLoseUnsaved("close")).toBe(true);
    const ask = { sessionId: 1, name: "a" };
    expect(await job.startExport(ask)).toEqual({ ok: true, id: 1 });
    await keepOne();
    start.mockClear();
    expect(await job.startExport(ask)).toMatchObject({ problem: { code: "export.notSaved" } });
    expect(start).not.toHaveBeenCalled();
  });
});

describe("invalid input at the end (#286)", () => {
  it("holds a user's quit before any ending step, then allows a retry after correction", async () => {
    const { holdQuitForWrites } = await import("../../src/main/end-run.js");
    const { closeHeld, holdWindowClose, setCloseHeld } = await import(
      "../../src/main/close-hold.js"
    );
    const focus = vi.fn();
    let blocked: Promise<void> | undefined;
    const wc = {
      on: vi.fn(),
      isDestroyed: () => false,
      send: (_channel: string, key: string, question: boolean) => {
        blocked = ending.closeBlocked(key, question);
      },
    };
    vi.mocked(window.kinetic.window.setCloseHeld).mockImplementation(async (on, n, question) =>
      setCloseHeld(wc as never, on, n, question),
    );
    type Listener = (event: { preventDefault(): void }) => void;
    let close: Listener | undefined;
    const win = {
      webContents: wc,
      isDestroyed: () => false,
      isMinimized: () => false,
      show: vi.fn(),
      focus: vi.fn(),
      on: (event: string, listener: Listener) => {
        if (event === "close") close = listener;
      },
    };
    holdWindowClose(win as never);
    let before: Listener | undefined;
    const exited = vi.fn();
    const app = {
      on: (_event: "before-quit", listener: Listener) => {
        before = listener;
      },
      quit() {
        const event = { preventDefault: vi.fn() };
        before?.(event);
        if (!event.preventDefault.mock.calls.length) close?.(event);
        if (!event.preventDefault.mock.calls.length) exited();
      },
    };
    const finish = vi.fn(async () => {});
    holdQuitForWrites(app, finish, { closeHeld: () => closeHeld(win as never) });
    const off = ending.holdCloseWhileUnsaved();
    const corrected = ending.holdEndingInput("settings", focus);
    app.quit();
    await blocked;
    expect(focus).toHaveBeenCalledOnce();
    expect(finish).not.toHaveBeenCalled();
    expect(exited).not.toHaveBeenCalled();
    corrected();
    app.quit();
    await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce());
    expect(finish).toHaveBeenCalledOnce();
    off();
  });

  it("keeps Settings open if the quit also asks it to close, leaving unrelated windows alone", async () => {
    closeRequests.length = 0;
    const focus = vi.fn();
    const corrected = ending.holdEndingInput("settings", focus);
    await ending.closeBlocked("settings");
    await ending.closeBlocked("preview");
    expect(closeRequests).toEqual(["preview"]);
    expect(focus).toHaveBeenCalledOnce();
    corrected();
  });

  it("shows the field before offering to discard project edits and never counts it as one", async () => {
    const off = ending.holdCloseWhileUnsaved();
    const focus = vi.fn();
    const corrected = ending.holdEndingInput("settings", focus);
    expect(window.kinetic.window.setCloseHeld).toHaveBeenLastCalledWith(true, 0, false);
    expect(unsaved.unsavedTotal()).toBe(0);
    await keepOne();
    await ending.closeBlocked();
    expect(focus).toHaveBeenCalledOnce();
    expect(asked).toEqual([]);
    expect(closed).toBe(0);
    corrected();
    expect(held.at(-1)).toBe(true);
    await ending.closeBlocked();
    expect(asked[0]?.title).toBe("Quit without saving changes?");
    expect(h.unsavedCount()).toBe(1);
    expect(closed).toBe(0);
    off();
  });
});

describe("unsaved work in editors joins the one question (review 48B C2)", () => {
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
        const previous = held;
        held = [];
        for (const fn of fns) fn();
        return () => {
          held = previous;
          for (const fn of fns) fn();
        };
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
    const offSrc = unsaved.registerUnsavedSource(s.src);
    expect(held.at(-1)).toBe(false);
    s.set(["components/Title.ts"]);
    expect(held.at(-1)).toBe(true);
    expect(counts.at(-1)).toBe(1);
    offSrc();
    expect(held.at(-1)).toBe(false);
    off();
  });

  it.each([
    ["components/Title.ts", "Title.ts"],
    ["library\\kit.json", "kit.json"],
    ["Safe Zones", "Safe Zones"],
  ])("quit names %s without the path and waits for Quit Without Saving", async (file, name) => {
    const off = ending.holdCloseWhileUnsaved();
    const s = source([file]);
    const offSrc = unsaved.registerUnsavedSource(s.src);
    await ending.closeBlocked();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      title: "Quit without saving changes?",
      body: `You have unsaved changes in ${name}.`,
    });
    expect(closed).toBe(0);
    answer = true;
    await ending.closeBlocked();
    expect(s.src.discard).toHaveBeenCalledTimes(1);
    expect(closed).toBe(1);
    offSrc();
    off();
  });

  it("counts a new Safe Zones set alongside a code file and keeps both on Cancel", async () => {
    const offCode = unsaved.registerUnsavedSource(source(["components/Title.ts"]).src);
    const offZones = unsaved.registerUnsavedSource(source(["Safe Zones"]).src);
    expect(await ending.confirmLoseUnsaved("quit")).toBe(false);
    expect(asked).toMatchObject([{ body: "You have unsaved changes in 2 places." }]);
    expect(unsaved.unsavedTotal()).toBe(2);
    offCode();
    offZones();
  });

  it.each([
    [["Safe Zones"], "Safe Zones"],
    [["components/Title.ts", "components/Logo.ts"], "2 other places"],
  ] as const)("with project changes too, one question names both (%s)", async (files, names) => {
    await keepOne();
    const s = source([...files]);
    const offSrc = unsaved.registerUnsavedSource(s.src);
    expect(await ending.confirmLoseUnsaved("close")).toBe(false);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      title: "Close without saving changes?",
      body: `1 change isn't in project.json. You have unsaved changes in ${names}.`,
    });
    offSrc();
  });

  it("a quit waits for a project change still on its way, and its question names both", async () => {
    const offSrc = unsaved.registerUnsavedSource(source(["components/Title.ts"]).src);
    const refusal = Promise.withResolvers<unknown>();
    vi.mocked(window.kinetic.project.applyBatch).mockReturnValueOnce(refusal.promise as never);
    const change = keepOne();
    const closing = ending.closeBlocked();
    await new Promise((r) => setTimeout(r));
    expect(asked).toEqual([]);
    refusal.resolve({ problem: { key: "project.write.diskFull" }, code: "ENOSPC" });
    await Promise.all([change, closing]);
    expect(asked).toMatchObject([
      { body: "1 change isn't in project.json. You have unsaved changes in Title.ts." },
    ]);
    expect([closed, h.unsavedCount()]).toEqual([0, 1]);
    offSrc();
  });

  it("writes that never answer don't hold a quit for ever: it asks, then quits", async () => {
    await keepOne();
    const s = source(["components/Title.ts"]);
    // the editor's save waits behind the project's write
    const offSrc = unsaved.registerUnsavedSource({ ...s.src, flush: h.changesAnswered });
    vi.useFakeTimers();
    try {
      vi.mocked(window.kinetic.project.applyBatch).mockReturnValueOnce(new Promise(() => {}));
      void h.retrySave();
      answer = true;
      void ending.closeBlocked();
      await vi.advanceTimersByTimeAsync(2 * h.ANSWER_WAIT_MS);
      expect(asked).toHaveLength(1);
      expect([closed, h.unsavedCount()]).toEqual([1, 0]);
    } finally {
      vi.useRealTimers();
      offSrc();
    }
  });
});

describe("Code Editor transitions with real tab state (#345)", () => {
  async function setup(refuse: boolean) {
    const { createEditorSession } = await import("../../src/ui/code-editor/session.js");
    const { registerEditorSaves } = await import("../../src/ui/code-editor/leaving.js");
    const release = Promise.withResolvers<void>();
    const start = Promise.withResolvers<void>();
    const writes: string[] = [];
    let full = refuse;
    const session = createEditorSession({
      read: async (file) => ({ file, text: "old", hash: "h" }),
      say: vi.fn(),
      onApplied: () => () => {},
      apply: async (change) => {
        if (change.kind !== "write") throw Error("unexpected operation");
        writes.push(change.text);
        start.resolve();
        await release.promise;
        return full
          ? { refusal: { code: "code.diskFull", message: say`full` } }
          : {
              undo: { ...change, text: "old" },
              touched: [{ file: change.file }],
              hash: change.text,
            };
      },
    });
    const file = "components/Title.ts";
    await session.open(file);
    const off = registerEditorSaves(session);
    const stop = ending.holdCloseWhileUnsaved();
    session.typed(file, "first");
    return {
      writes,
      session,
      file,
      release,
      start,
      /** The disk takes writes from now on. */
      accept() {
        full = false;
      },
      cleanup() {
        off();
        stop();
      },
    };
  }
  /** Asks for an export; `start` is main's part of it. */
  async function exportNow() {
    const start = vi.fn(async () => ({ ok: true, id: 1 }));
    Object.assign(window.kinetic, { exports: { start } });
    const { startExport } = await import("../../src/ui/export-job.js");
    return { answer: await startExport({ sessionId: 1, name: "a" }), start };
  }
  it("an export saves typing first, and starts", async () => {
    const d = await setup(false);
    try {
      d.release.resolve();
      expect((await exportNow()).answer).toEqual({ ok: true, id: 1 });
      expect(d.writes).toEqual(["first"]);
    } finally {
      d.cleanup();
    }
  });
  it("an export is refused while a code save is, and starts once the disk takes it", async () => {
    const d = await setup(true);
    try {
      d.release.resolve();
      await d.session.settled();
      const refused = await exportNow();
      expect(refused.answer).toMatchObject({ problem: { code: "export.codeNotSaved" } });
      expect(refused.start).not.toHaveBeenCalled();
      d.accept();
      expect((await exportNow()).answer).toEqual({ ok: true, id: 1 });
      expect(d.writes.at(-1)).toBe("first");
    } finally {
      d.cleanup();
    }
  });
  it("an export doesn't wait for work that isn't in the video: old typing kept for Undo, a Safe Zones draft", async () => {
    const { createEditorSession } = await import("../../src/ui/code-editor/session.js");
    const { registerEditorSaves } = await import("../../src/ui/code-editor/leaving.js");
    const file = "components/Title.ts";
    let applied: Parameters<Parameters<typeof createEditorSession>[0]["onApplied"]>[0] = () => {};
    const session = createEditorSession({
      read: async () => ({ file, text: "disk", hash: "h" }),
      say: vi.fn(),
      onApplied: (fn) => {
        applied = fn;
        return () => {};
      },
      apply: async () => expect.unreachable(),
    });
    const offs = [
      registerEditorSaves(session),
      unsaved.registerUnsavedSource({
        files: () => ["Safe Zones"],
        subscribe: () => () => {},
        discard: () => () => {},
      }),
    ];
    applied({ kind: "write", file, text: "disk", expect: "h" }, "mine");
    expect(unsaved.unsavedTotal()).toBe(2);
    expect((await exportNow()).answer).toEqual({ ok: true, id: 1 });
    for (const off of offs) off();
  });
  it("holds a user's quit through pending typing and asks once on refusal", async () => {
    const d = await setup(true);
    try {
      expect(held.at(-1)).toBe(true);
      const closing = ending.closeBlocked();
      await d.start.promise;
      d.session.typed(d.file, "later");
      const repeated = ending.closeBlocked();
      d.release.resolve();
      await Promise.all([closing, repeated]);
      expect(asked).toHaveLength(1);
      expect(asked[0]?.title).toBe("Quit without saving changes?");
      expect(closed).toBe(0);
      expect(d.session.get().tabs[0]?.text).toBe("later");
      answer = true;
      await ending.closeBlocked();
      expect(asked).toHaveLength(2);
      expect(closed).toBe(1);
    } finally {
      d.cleanup();
    }
  });
  /** Main's real close hold, quit and ending around this page, as window-app.ts joins them. */
  async function mainAround() {
    const endRun = await import("../../src/main/end-run.js");
    const hold = await import("../../src/main/close-hold.js");
    const { endingPage, savePage } = await import("../../src/main/page-ending.js");
    const { onEnding, saveForEnding } = await import("../../src/ui/shell/app-ending.js");
    onEnding(h.saveUnsavedForEnding);
    type Listener = (event: { preventDefault(): void }) => void;
    const on: Record<string, Listener> = {};
    const answers = new Set<(e: { sender: unknown }, ...args: unknown[]) => void>();
    const over = Promise.withResolvers<string>();
    let gone = false;
    let quitting = false;
    let saved: boolean | undefined;
    const wc = {
      on: vi.fn(),
      once: vi.fn(),
      off: vi.fn(),
      isDestroyed: () => gone,
      isCrashed: () => false,
      isLoadingMainFrame: () => false,
      send(channel: string, ...args: unknown[]) {
        if (channel === "window:closeBlocked") void ending.closeBlocked(...(args as [string]));
        if (channel === "app:ending")
          void saveForEnding().then((ok) => {
            for (const fn of answers) fn({ sender: wc }, args[0], ok);
          });
      },
    };
    const win = {
      webContents: wc,
      isDestroyed: () => gone,
      isMinimized: () => false,
      show: vi.fn(),
      focus: vi.fn(),
      on: (event: string, fn: Listener) => {
        on[event] = fn;
      },
    };
    const fire = (event: string) => {
      const e = { preventDefault: vi.fn() };
      on[event]?.(e);
      return e.preventDefault.mock.calls.length === 0;
    };
    const app = {
      on: (event: string, fn: Listener) => {
        on[event] = fn;
      },
      quit() {
        if (fire("before-quit") && (gone || fire("close"))) over.resolve("quit");
      },
    };
    endRun.holdQuitForWrites(
      app,
      endRun.makeEndRun({
        boundMs: 10_000,
        stopAgents: async () => {},
        savePage: async (boundMs) => {
          const page = endingPage(win as never, {
            on: (_channel, fn) => answers.add(fn),
            off: (_channel, fn) => answers.delete(fn),
          });
          saved = await savePage(page, { boundMs, log: () => {} });
          return saved;
        },
        finishWrites: async () => true,
        flushLog: async () => {},
        markClean: () => {},
      }),
      {
        closeHeld: () => hold.closeHeld(win as never),
        lettingGo: () => {
          quitting = true;
        },
        resumed: () => {
          for (const fn of [...resumed]) fn();
          over.resolve("runs on");
        },
      },
    );
    hold.holdWindowClose(win as never, {
      quitFirst: { quitting: () => quitting, quit: () => app.quit() },
    });
    vi.mocked(window.kinetic.window.setCloseHeld).mockImplementation(async (...args) =>
      hold.setCloseHeld(wc as never, ...args),
    );
    window.kinetic.window.close = async () => void fire("close");
    // the page's own close: no close event, and no page left for the ending
    window.close = () => {
      gone = true;
      app.quit();
    };
    return {
      quit: () => app.quit(),
      x: () => fire("close"),
      over: over.promise,
      saved: () => saved,
    };
  }

  it.each(["x", "quit"] as const)(
    "after Quit Without Saving (%s) the ending writes nothing, though the disk takes it again",
    async (way) => {
      const main = await mainAround();
      const d = await setup(true);
      try {
        d.release.resolve();
        await d.session.settled();
        await keepOne();
        const { applyBatch } = window.kinetic.project;
        const { confirm } = await import("../../src/ui/look/kit/confirm.js");
        let asks = 0;
        vi.mocked(confirm).mockImplementationOnce(async () => {
          asks++;
          // the disk works again while the question is open
          d.accept();
          d.writes.length = 0;
          vi.mocked(applyBatch).mockClear();
          return true;
        });
        main[way]();
        expect(await main.over).toBe("quit");
        expect(d.writes).toEqual([]);
        // the code view's own blur or pause saves this way too, and so does another program's save
        await d.session.save(d.file, "first");
        await d.session.reload();
        expect(asks).toBe(1);
        expect(d.writes).toEqual([]);
        expect(applyBatch).not.toHaveBeenCalled();
        // text the user gave up is no failed save
        expect(main.saved()).not.toBe(false);
      } finally {
        d.cleanup();
      }
    },
  );

  it("a quit the user didn't answer for (logout) still tries refused typing once more", async () => {
    const { saveForEnding } = await import("../../src/ui/shell/app-ending.js");
    const d = await setup(true);
    try {
      d.release.resolve();
      await d.session.settled();
      expect(await saveForEnding()).toBe(false);
      d.accept();
      expect(await saveForEnding()).toBe(true);
      expect(d.writes).toEqual(["first", "first", "first"]);
    } finally {
      d.cleanup();
    }
  });

  it("forgets the answer when a question stops the quit after it: the typing is saved again", async () => {
    const d = await setup(true);
    try {
      d.release.resolve();
      answer = true;
      await ending.closeBlocked();
      expect(closed).toBe(1);
      expect(d.session.unsavedFiles()).toEqual([]);
      d.accept();
      await d.session.save(d.file, "first");
      expect(d.writes).toEqual(["first"]);
      // a question opened before that close reached main, which held it for the question
      await ending.closeBlocked("main", true);
      await vi.waitFor(() => expect(d.writes).toEqual(["first", "first"]));
      expect(d.session.unsavedFiles()).toEqual([]);
    } finally {
      d.cleanup();
    }
  });

  it("a launch that turns back quit protects the refused draft before opening its folder", async () => {
    const d = await setup(true);
    try {
      answer = true;
      d.release.resolve();
      await ending.closeBlocked();
      expect(closed).toBe(1);
      expect(await d.session.settled()).toBe(false);
      expect(held.at(-1)).toBe(false);
      // Main sends app:runsOn before project:openRequested for the parked launch.
      for (const run of resumed) run();
      expect(d.session.unsavedFiles()).toEqual([d.file]);
      expect(held.at(-1)).toBe(true);
      answer = false;
      const { leaveProject } = await import("../../src/ui/project.js");
      expect(await leaveProject()).toBe(false);
      expect(asked.at(-1)?.title).toBe("Close without saving changes?");
    } finally {
      d.cleanup();
    }
  });

  it("new typing on another tab while main acknowledges the release protects both drafts", async () => {
    const d = await setup(true);
    const ack = Promise.withResolvers<void>();
    const sent = Promise.withResolvers<void>();
    try {
      const other = "components/Other.ts";
      await d.session.open(other);
      vi.mocked(window.kinetic.window.setCloseHeld).mockImplementationOnce(() => {
        sent.resolve();
        return ack.promise;
      });
      d.release.resolve();
      answer = true;
      const closing = ending.closeBlocked();
      await sent.promise;
      d.session.typed(other, "new");
      ack.resolve();
      await closing;
      expect(closed).toBe(0);
      expect(d.session.unsavedFiles()).toEqual([d.file, other]);
      expect(counts.at(-1)).toBe(2);
    } finally {
      ack.resolve();
      d.cleanup();
    }
  });

  it("continues a held quit when the pending save already finished before delivery", async () => {
    const d = await setup(false);
    try {
      d.release.resolve();
      await d.session.settled();
      await ending.closeBlocked("main", false);
      expect(closed).toBe(1);
      expect(asked).toHaveLength(0);
    } finally {
      d.cleanup();
    }
  });
  it("waits for main to acknowledge the last hold release before closing again", async () => {
    const d = await setup(false);
    const ack = Promise.withResolvers<void>();
    try {
      vi.mocked(window.kinetic.window.setCloseHeld).mockImplementationOnce(() => ack.promise);
      d.release.resolve();
      await d.session.settled();
      const closing = ending.closeBlocked("main", false);
      await new Promise<void>((done) => setImmediate(done));
      expect(closed).toBe(0);
      ack.resolve();
      await closing;
      expect(closed).toBe(1);
    } finally {
      ack.resolve();
      d.cleanup();
    }
  });
  it("never replays a close meant for a question that just ended", async () => {
    const d = await setup(true);
    try {
      d.release.resolve();
      ending.questionHeld(true);
      expect(window.kinetic.window.setCloseHeld).toHaveBeenLastCalledWith(true, 1, true);
      ending.questionHeld(false);
      await ending.closeBlocked("main", true);
      expect(asked).toHaveLength(0);
      expect(closed).toBe(0);
      expect(d.writes).toEqual([]);
    } finally {
      d.cleanup();
    }
  });
  it("keeps the original draft protected if opening the next project fails", async () => {
    const d = await setup(true);
    try {
      d.release.resolve();
      answer = true;
      const { createProject } = await import("../../src/ui/project.js");
      Object.assign(window.kinetic.project, {
        create: async () => {
          throw Error("unavailable");
        },
      });
      await expect(createProject({} as never)).rejects.toThrow("unavailable");
      expect(asked).toHaveLength(1);
      expect(d.session.unsavedFiles()).toEqual([d.file]);
      expect(held.at(-1)).toBe(true);
    } finally {
      d.cleanup();
    }
  });
  it("stops when Settings input becomes invalid while a Code Editor save is in flight", async () => {
    const d = await setup(false);
    const closing = ending.closeBlocked();
    try {
      await d.start.promise;
      const focus = vi.fn();
      const corrected = ending.holdEndingInput("settings", focus);
      d.release.resolve();
      await closing;
      expect(focus).toHaveBeenCalledOnce();
      expect(closed).toBe(0);
      expect(held.at(-1)).toBe(true);
      corrected();
      expect(held.at(-1)).toBe(false);
    } finally {
      d.release.resolve();
      await closing;
      d.cleanup();
    }
  });

  it("saves all pending typing before a clean quit without asking", async () => {
    const d = await setup(false);
    try {
      const closing = ending.closeBlocked();
      await d.start.promise;
      d.session.typed(d.file, "later");
      d.release.resolve();
      await closing;
      expect(d.writes).toEqual(["first", "later"]);
      expect(asked).toHaveLength(0);
      expect(closed).toBe(1);
    } finally {
      d.cleanup();
    }
  });
  it("the project gate saves the later text too, with no discard question", async () => {
    const { leaveProject } = await import("../../src/ui/project.js");
    const d = await setup(false);
    try {
      const leaving = leaveProject();
      await d.start.promise;
      d.session.typed(d.file, "later");
      d.release.resolve();
      expect(await leaving).toBe(true);
      expect(d.writes).toEqual(["first", "later"]);
      expect(asked).toHaveLength(0);
    } finally {
      d.cleanup();
    }
  });
});
