/**
 * Which settings wait for a restart (`restartPending` in `ui/settings/registry.ts`): a setting
 * that applies after a restart whose value in use differs from the one this run started with
 * (main's values at its start, `settings.atStart`). Never "differs from its default".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineSetting } from "../../src/shared/settings/define.js";

type Scope = "user" | "machine";
type Files = Record<Scope, Record<string, unknown>>;
type Runtime = typeof import("../../src/ui/settings/registry.js");

const RUNS = "kinetic.output.runsKept";
const SIZE = "kinetic.output.runSizeMb";
const SCALE = "kinetic.appearance.uiScale"; // applies live

function fakeBridge(initial: Partial<Files> = {}, opts: { atStart?: "fails" } = {}) {
  const files: Files = { user: { ...initial.user }, machine: { ...initial.machine } };
  const start = structuredClone(files);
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

async function start(initial?: Partial<Files>, opts?: { atStart?: "fails" }) {
  bridge = fakeBridge(initial, opts);
  vi.stubGlobal("window", { kinetic: { settings: bridge.settings } });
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
      rt.markProjectOpen();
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
});
