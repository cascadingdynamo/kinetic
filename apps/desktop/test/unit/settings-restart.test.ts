/**
 * Which settings wait for a restart (`restartPending` in `ui/settings/registry.ts`): a setting
 * that applies after a restart whose value in use differs from the one this run started with
 * (main's values at its start, `settings.atStart`). Never "differs from its default".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineSetting } from "../../src/shared/settings/define.js";

// the question is the kit's (a real window asks it: app-restart integration test)
const asked: Record<string, unknown>[] = [];
vi.mock("../../src/ui/look/kit/confirm.js", () => ({
  confirm: async (o: Record<string, unknown>) => {
    asked.push(o);
    return false;
  },
}));
const toasts: unknown[][] = [];
vi.mock("../../src/ui/store.js", () => ({
  useStore: { getState: () => ({ project: null, toast: (...a: unknown[]) => toasts.push(a) }) },
}));

type Scope = "user" | "machine";
type Files = Record<Scope, Record<string, unknown>>;
type Runtime = typeof import("../../src/ui/settings/registry.js");

const RUNS = "kinetic.output.runsKept";
const SIZE = "kinetic.output.runSizeMb";
const SCALE = "kinetic.appearance.uiScale"; // applies live

function fakeBridge(
  initial: Partial<Files> = {},
  opts: { atStart?: "fails"; mainStart?: Partial<Files> } = {},
) {
  const files: Files = { user: { ...initial.user }, machine: { ...initial.machine } };
  const start: Files = opts.mainStart
    ? { user: { ...opts.mainStart.user }, machine: { ...opts.mainStart.machine } }
    : structuredClone(files);
  const listeners = new Set<(scope: Scope, id: string) => void>();
  const emit = (scope: Scope, id: string) => {
    for (const l of listeners) l(scope, id);
  };
  return {
    files,
    settings: {
      all: vi.fn(async () => structuredClone(files)),
      atStart: vi.fn(async () => {
        if (opts.atStart === "fails") throw new Error("no answer");
        return structuredClone(start);
      }),
      set: vi.fn(async (scope: Scope, id: string, value: unknown) => {
        files[scope][id] = structuredClone(value);
        emit(scope, id);
      }),
      reset: vi.fn(async (scope: Scope, id: string) => {
        delete files[scope][id];
        emit(scope, id);
      }),
      onChanged: vi.fn((cb: (scope: Scope, id: string) => void) => {
        listeners.add(cb);
        return () => listeners.delete(cb);
      }),
    },
  };
}

let rt: Runtime;
let bridge: ReturnType<typeof fakeBridge>;

async function start(
  initial?: Partial<Files>,
  opts?: { atStart?: "fails"; mainStart?: Partial<Files> },
) {
  bridge = fakeBridge(initial, opts);
  vi.stubGlobal("window", { kinetic: { settings: bridge.settings }, addEventListener() {} });
  vi.resetModules();
  rt = await import("../../src/ui/settings/registry.js");
  await rt.loadSettings();
}

const pending = () => rt.restartPending().map((d) => d.id);
/** Lets the re-read after a change land. */
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => start({ user: { [RUNS]: 20 } }));
afterEach(() => vi.unstubAllGlobals());

describe("restartPending", () => {
  it("is empty at start, even with values that differ from their defaults", () => {
    expect(rt.getValue(RUNS)).toBe(20);
    expect(pending()).toEqual([]);
  });

  it("lists a restart setting once its value differs from the one this run started with", async () => {
    await rt.setValue(SIZE, 5);
    expect(pending()).toEqual([SIZE]);
  });

  it("drops it again when it is set back", async () => {
    await rt.setValue(RUNS, 30);
    expect(pending()).toEqual([RUNS]);
    await rt.setValue(RUNS, 20);
    expect(pending()).toEqual([]);
  });

  it("a reset to the default is a change when the run started with another value", async () => {
    await rt.resetValue(RUNS);
    expect(rt.getValue(RUNS)).toBe(10);
    expect(pending()).toEqual([RUNS]);
  });

  it("never lists a setting that applies live", async () => {
    await rt.setValue(SCALE, 1.5);
    expect(pending()).toEqual([]);
  });

  it("lists several in registration order", async () => {
    await rt.setValue(SIZE, 5);
    await rt.setValue(RUNS, 30);
    expect(pending()).toEqual([RUNS, SIZE]);
  });

  it("counts an extension's setting that applies after a restart, with no code of its own", async () => {
    await start({ user: { "acme.a.mode": 1 } });
    rt.registerSetting(
      defineSetting({
        id: "acme.a.mode",
        section: "acme",
        scope: "user",
        kind: { type: "number", min: 0, max: 10, step: 1 },
        default: 0,
        title: "acme.a.mode.title",
        applies: "restart",
        since: "1.0.0",
      }),
    );
    expect(pending()).toEqual([]);
    await rt.setValue("acme.a.mode", 4);
    expect(pending()).toEqual(["acme.a.mode"]);
  });

  it("follows a change made elsewhere (another window, an agent, an import)", async () => {
    bridge.files.user[SIZE] = 7;
    bridge.settings.onChanged.mock.calls[0]?.[0]("user", SIZE);
    await flush();
    expect(pending()).toEqual([SIZE]);
  });

  it("compares the values in use: a stored value the setting can't use is the default", async () => {
    await start({ user: { [SIZE]: "huge" } });
    await rt.setValue(SIZE, 2); // the default, which was in use
    expect(pending()).toEqual([]);
  });

  it("keeps the same list object until the list changes", async () => {
    const before = rt.restartPending();
    await rt.setValue(SCALE, 1.25);
    expect(rt.restartPending()).toBe(before);
  });

  it("without main's start values, the first values the page read stand in for them", async () => {
    await start({ user: { [RUNS]: 20 } }, { atStart: "fails" });
    expect(pending()).toEqual([]);
    await rt.setValue(RUNS, 30);
    expect(pending()).toEqual([RUNS]);
  });

  it("a project setting starts from the open project's value, and a newly opened project starts again", async () => {
    rt.registerSetting(
      defineSetting({
        id: "acme.p.mode",
        section: "acme",
        scope: "project",
        kind: { type: "number", min: 0, max: 10, step: 1 },
        default: 0,
        title: "acme.p.mode.title",
        applies: "restart",
        since: "1.0.0",
      }),
    );
    const open = (prefs: Record<string, unknown>) => {
      rt.clearProjectValues();
      rt.markProjectOpen(prefs);
      rt.setProjectValues(prefs);
    };
    open({ "acme.p.mode": 3 });
    expect(pending()).toEqual([]);
    // what a project write brings back (main's reload after the operation)
    rt.setProjectValues({ "acme.p.mode": 5 });
    expect(pending()).toEqual(["acme.p.mode"]);
    open({ "acme.p.mode": 5 });
    expect(pending()).toEqual([]);
    rt.clearProjectValues();
    expect(pending()).toEqual([]);
  });

  it("after a page reload: a setting main reads still waits, one the page reads has applied", async () => {
    // main started with 10 and "a"; this page (reloaded since) first read 20 and "b"
    await start(
      { user: { [RUNS]: 20, "acme.a.word": "b" } },
      { mainStart: { user: { [RUNS]: 10, "acme.a.word": "a" } } },
    );
    rt.registerSetting(
      defineSetting({
        id: "acme.a.word",
        section: "acme",
        scope: "user",
        kind: { type: "string", maxLength: 10 },
        default: "",
        title: "acme.a.word.title",
        applies: "restart", // read by the page (every extension setting is)
        since: "1.0.0",
      }),
    );
    expect(pending()).toEqual([RUNS]);
  });

  it("a project opened without its local prefs takes them as its start values when they arrive", async () => {
    rt.registerSetting(
      defineSetting({
        id: "acme.l.mode",
        section: "acme",
        scope: "project-local",
        kind: { type: "number", min: 0, max: 10, step: 1 },
        default: 0,
        title: "acme.l.mode.title",
        applies: "restart",
        since: "1.0.0",
      }),
    );
    rt.clearProjectValues();
    rt.markProjectOpen({});
    rt.setLocalValues({ "acme.l.mode": 6 });
    expect(pending()).toEqual([]);
    rt.setLocalValues({ "acme.l.mode": 7 });
    expect(pending()).toEqual(["acme.l.mode"]);
  });
});

describe("restartKinetic", () => {
  it("asks main, which runs the one ending; the page's part doesn't wait for main's answer to a settings write (main's writes step does)", async () => {
    bridge.settings.set.mockImplementationOnce(() => new Promise<void>(() => {}));
    const restart = vi.fn(async () => {});
    (window as unknown as { kinetic: Record<string, unknown> }).kinetic.app = { restart };
    const r = await import("../../src/ui/settings/restart.js");
    const ending = await import("../../src/ui/shell/app-ending.js");
    void rt.setValue(RUNS, 30);
    await r.restartKinetic();
    expect(restart).toHaveBeenCalledTimes(1);
    // the write's request is main's already: the page answers with main's write still running
    expect(bridge.settings.set).toHaveBeenCalledTimes(1);
    expect(await ending.saveForEnding()).toBe(true);
  });

  it("settles pending input first, so a value typed in Settings is sent before main refuses writes (Task 7)", async () => {
    const said: string[] = [];
    const restart = vi.fn(async () => {
      said.push("restart");
    });
    (window as unknown as { kinetic: Record<string, unknown> }).kinetic.app = { restart };
    const r = await import("../../src/ui/settings/restart.js");
    const ending = await import("../../src/ui/shell/app-ending.js");
    // a field that commits on blur, as the window layer's step blurs it
    const off = ending.onEndingInput(() => {
      said.push("blur");
      void rt.setValue(RUNS, 30);
    });
    bridge.settings.set.mockImplementationOnce(async (scope: Scope, id: string, value: unknown) => {
      said.push(`set ${id}=${JSON.stringify(value)}`);
      bridge.files[scope][id] = value;
    });
    try {
      await r.restartKinetic();
    } finally {
      off();
    }
    expect(said).toEqual(["blur", `set ${RUNS}=30`, "restart"]);
  });

  it("stops a restart at an invalid field and allows it after correction (#286)", async () => {
    const restart = vi.fn(async () => {});
    Object.assign(window.kinetic, { app: { restart } });
    const r = await import("../../src/ui/settings/restart.js");
    const { holdEndingInput } = await import("../../src/ui/shell/unsaved-ending.js");
    const focus = vi.fn();
    const corrected = holdEndingInput("settings", focus);
    await expect(r.restartKinetic()).resolves.toBe("cancelled");
    expect(restart).not.toHaveBeenCalled();
    expect(focus).toHaveBeenCalledOnce();
    corrected();
    await r.restartKinetic();
    expect(restart).toHaveBeenCalledOnce();
  });

  it("doesn't restart while an export runs, and says so", async () => {
    const restart = vi.fn(async () => {});
    let hear = (_: unknown) => {};
    const onState = (cb: typeof hear) => {
      hear = cb;
      return () => {};
    };
    const exports = { state: async () => null, onState };
    Object.assign(window.kinetic, { app: { restart }, exports });
    const { connectExports } = await import("../../src/ui/export-job.js");
    const { restartKinetic } = await import("../../src/ui/settings/restart.js");
    connectExports();
    const of = { id: 1, name: "a.mp4", project: "a" };
    hear({ ...of, state: "running", step: "drawing", done: 0, total: 9 });
    await expect(restartKinetic()).resolves.toBe("cancelled");
    expect(restart).not.toHaveBeenCalled();
    expect(toasts.splice(0).map(([text]) => text)).toEqual(["Restart once the export is done"]);
    hear({
      ...of,
      state: "done",
      warnings: [],
      notes: [],
      failedClips: 0,
      unlikeFrames: null,
      soundsLeftOut: 0,
    });
    expect(toasts.splice(0).map(([text]) => text)).toEqual(["Exported a.mp4"]);
    await restartKinetic();
    expect(restart).toHaveBeenCalledOnce();
  });

  it("blocks direct interaction only after settling input and never holds an OS quit", async () => {
    const guard = await import("../../src/ui/look/kit/close-guard.js");
    const { restartKinetic } = await import("../../src/ui/settings/restart.js");
    const { onEndingInput } = await import("../../src/ui/shell/app-ending.js");
    const native = vi.fn();
    const off = guard.onHeldChange(native);
    const seen = vi.fn();
    const stop = onEndingInput(() => seen(guard.heldIn()));
    const waiting = Promise.withResolvers<"cancelled">();
    Object.assign(window.kinetic, { app: { restart: () => waiting.promise } });
    try {
      const result = restartKinetic();
      expect(seen).toHaveBeenCalledWith(undefined);
      expect(guard.heldIn()).toBe("main");
      waiting.resolve("cancelled");
      await expect(result).resolves.toBe("cancelled");
      expect(guard.modalOpen()).toBe(false);
      expect(native).not.toHaveBeenCalled();
    } finally {
      stop();
      off();
    }
  });

  it("refuses a strict save if input became invalid while main prepared the restart", async () => {
    const waiting = Promise.withResolvers<undefined>();
    Object.assign(window.kinetic, { app: { restart: () => waiting.promise } });
    const { restartKinetic } = await import("../../src/ui/settings/restart.js");
    const { saveForEnding } = await import("../../src/ui/shell/app-ending.js");
    const { holdEndingInput } = await import("../../src/ui/shell/unsaved-ending.js");
    const started = restartKinetic();
    const focus = vi.fn();
    const corrected = holdEndingInput("settings", focus);
    expect(await saveForEnding()).toBe(false);
    expect(focus).not.toHaveBeenCalled();
    waiting.reject(new Error("Page did not save"));
    await expect(started).rejects.toThrow("Page did not save");
    expect(focus).toHaveBeenCalledOnce();
    // A forced quit still takes its normal save path.
    expect(await saveForEnding()).toBe(true);
    corrected();
    const retry = vi.fn(async () => {});
    Object.assign(window.kinetic, { app: { restart: retry } });
    await restartKinetic();
    expect(retry).toHaveBeenCalledOnce();
  });

  it("a restart whose save fails can be asked again: nothing of the first one is left", async () => {
    const guard = await import("../../src/ui/look/kit/close-guard.js");
    const restart = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("Couldn't save state.json"))
      .mockResolvedValueOnce(undefined);
    (window as unknown as { kinetic: Record<string, unknown> }).kinetic.app = { restart };
    const r = await import("../../src/ui/settings/restart.js");
    await expect(r.restartKinetic()).rejects.toThrow("Couldn't save state.json");
    expect(guard.modalOpen()).toBe(false);
    await r.restartKinetic();
    expect(guard.modalOpen()).toBe(false);
    expect(restart).toHaveBeenCalledTimes(2);
  });
});

describe("the restart question and the Restart Kinetic Afterwards box", () => {
  const LANGUAGE = "kinetic.appearance.language";
  type Restart = typeof import("../../src/ui/settings/restart.js");
  let r: Restart;
  let appRestart: ReturnType<typeof vi.fn>;
  beforeEach(async () => {
    asked.length = 0;
    appRestart = vi.fn(async () => {});
    (window as unknown as { kinetic: Record<string, unknown> }).kinetic.app = {
      restart: appRestart,
    };
    r = await import("../../src/ui/settings/restart.js");
  });

  it("offers no box for a change with no setting that applies after a restart", () => {
    expect(r.restartAfterwards([SCALE])).toBeUndefined();
    expect(r.restartAfterwards([])).toBeUndefined();
  });

  it("offers the box, unticked words and all, when one of them applies after a restart", () => {
    const offer = r.restartAfterwards([SCALE, LANGUAGE]);
    expect(offer?.label).toBe("Restart Kinetic Afterwards");
    expect(offer?.busy).toBe("Saving…");
  });

  it("ticked, it restarts through the app's ending; a failed save is said, never thrown", async () => {
    await rt.setValue(RUNS, 30);
    const offer = r.restartAfterwards([RUNS]);
    let settled = false;
    // the question's work mark ends once the restart is sent (main's work from then on)
    const handedOff = vi.fn(() => expect(appRestart).toHaveBeenCalledTimes(1));
    void offer?.run(handedOff).then(() => {
      settled = true;
    });
    await flush();
    expect(appRestart).toHaveBeenCalledTimes(1);
    expect(handedOff).toHaveBeenCalledOnce();
    // main exits once it has saved: until then the question stays busy (it never resolves)
    expect(settled).toBe(false);
    appRestart.mockRejectedValueOnce(new Error("Couldn't save state.json"));
    // the failure is said once the question has closed: the kit calls what it resolves with
    const say = await offer?.run(() => {});
    expect(toasts).toEqual([]);
    say?.();
    expect(toasts.map((a) => a.slice(0, 2))).toContainEqual([
      "Couldn't finish saving, so Kinetic didn't restart",
      "warn",
    ]);
  });

  it("an invalid field regains focus only after the confirmation stops blocking it", async () => {
    await rt.setValue(RUNS, 30);
    const { holdEndingInput } = await import("../../src/ui/shell/unsaved-ending.js");
    const focus = vi.fn();
    const corrected = holdEndingInput("settings", focus);
    const say = await r.restartAfterwards([RUNS])?.run(() => {});
    expect(appRestart).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
    say?.();
    expect(focus).toHaveBeenCalledOnce();
    corrected();
  });

  it("a restart a launch turned back (#147) closes the question quietly: nothing said, nothing failed", async () => {
    toasts.length = 0;
    await rt.setValue(RUNS, 30);
    appRestart.mockResolvedValueOnce("cancelled");
    const say = await r.restartAfterwards([RUNS])?.run(() => {});
    expect(say).toBeUndefined();
    expect(toasts).toEqual([]);
    // the Restart Now question's run resolves too (false: nothing done), so the question closes
    appRestart.mockResolvedValueOnce("cancelled");
    r.showRestartPrompt();
    const run = (asked.at(-1) as { run: (h: () => void) => Promise<unknown> }).run;
    const guard = await import("../../src/ui/look/kit/close-guard.js");
    const changed = vi.fn();
    const off = guard.subscribeHolds(changed);
    try {
      await expect(run(() => {})).resolves.toBe(false);
      // The question already blocks interaction, including when it is in Settings itself.
      expect(changed).not.toHaveBeenCalled();
    } finally {
      off();
    }
    expect(toasts).toEqual([]);
  });

  it("closing Settings asks once about what now waits, in one question", async () => {
    await rt.setValue(RUNS, 30);
    r.promptAfterSettings([]);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      title: "Restart Kinetic?",
      action: "Restart Now",
      cancel: "Later",
      busy: "Saving…",
      body: "Runs Kept applies after a restart. Kinetic saves your settings, then closes and opens again.",
    });
  });

  it("unticked, closing Settings doesn't ask about that change again; a later change asks", async () => {
    await rt.setValue(RUNS, 30);
    r.restartAfterwards([RUNS])?.declined?.();
    r.promptAfterSettings([]);
    expect(asked).toHaveLength(0);
    await rt.setValue(RUNS, 40);
    r.promptAfterSettings([]);
    expect(asked).toHaveLength(1);
  });

  it("no box when the action would leave nothing waiting: a reset to the value this run started with", async () => {
    await start({}); // Runs Kept started at its default
    r = await import("../../src/ui/settings/restart.js");
    await rt.setValue(RUNS, 30);
    expect(r.restartAfterwards([RUNS], (d) => d.default)).toBeUndefined();
    // a value this run didn't start with does wait
    expect(r.restartAfterwards([RUNS], () => 40)).toBeDefined();
  });

  it("ticked, but nothing waits once the action is done: no restart", async () => {
    const offer = r.restartAfterwards([RUNS]);
    await expect(offer?.run(() => {})).resolves.toBeUndefined();
    expect(appRestart).not.toHaveBeenCalled();
  });

  it("unticked, only the settings this action changed count as declined", async () => {
    await rt.setValue(SIZE, 5); // changed by hand: never turned down
    await rt.setValue(RUNS, 30); // changed by the action
    r.restartAfterwards([RUNS])?.declined?.();
    r.promptAfterSettings([]);
    expect(asked).toHaveLength(1);
  });
});
