/**
 * A reload read before a write lands after it (the race behind a flaky app-project-prefs.test.ts):
 * main's watcher reads project.json, the user's Undo writes it and its answer reaches the page,
 * and only then does the watcher's payload arrive, carrying the value from before the Undo. Main
 * numbers its writes; each payload says how many had finished when its file was read
 * (`ProjectPayload.writes`), and each answer which write it was. A payload read before the latest
 * answered write must not put its older prefs back. The real history, settings runtime and
 * `connectProject` run against a faked bridge, so the ordering is set by hand, with no timing.
 */
import type { OperationCall } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectPayload } from "../../src/shared/bridge.js";

type Runtime = typeof import("../../src/ui/settings/registry.js");
type History = typeof import("../../src/ui/history.js");

const FLAG = "test.prefs.flag";
const load = {
  project: { settings: { fps: 30, durationFrames: 100 } },
  componentCode: "",
  assets: [],
};
const payload = (over: Partial<ProjectPayload>): ProjectPayload => ({
  dir: "/p",
  name: "p",
  load,
  problems: [],
  changed: ["project.json"],
  reason: "reload",
  ...over,
});
const set = (value?: unknown): OperationCall => ({
  type: "setProjectPref",
  payload: value === undefined ? { id: FLAG } : { id: FLAG, value },
});

let rt: Runtime;
let h: History;
let push: (p: ProjectPayload) => void;
let off: () => void;
/** The answers main gives, in order; each test lists them. */
let answers: ((call: OperationCall) => Promise<unknown>)[];

beforeEach(async () => {
  answers = [];
  vi.stubGlobal("window", {
    kinetic: {
      settings: {
        all: async () => ({ user: {}, machine: {} }),
        onChanged: () => () => {},
      },
      state: { get: async () => ({ recent: [] }) },
      window: { setTitle: async () => {} },
      output: { append: async () => {} },
      project: {
        onError: () => () => {},
        onOutside: () => () => {},
        onPayload: (cb: (p: ProjectPayload) => void) => {
          push = cb;
          return () => {};
        },
        localPrefs: async () => ({}),
        applyBatch: vi.fn(async (calls: OperationCall[]) => {
          const next = answers.shift();
          if (!next) throw new Error("no answer left for the test");
          return next(calls[0] as OperationCall);
        }),
      },
    },
  });
  vi.resetModules();
  rt = await import("../../src/ui/settings/registry.js");
  h = await import("../../src/ui/history.js");
  const project = await import("../../src/ui/project.js");
  await rt.loadSettings();
  rt.registerSetting({
    id: FLAG,
    section: "video",
    scope: "project",
    kind: { type: "boolean" },
    default: false,
    title: "settings.section.video",
    since: "0.7.0",
  });
  off = project.connectProject();
});
afterEach(() => {
  off();
  vi.unstubAllGlobals();
});

/** An answer main gives at once: the inverse, and the write's number. */
const wrote = (inverse: OperationCall, write: number) => async () => ({
  inverse: [inverse],
  touched: [{ path: ["prefs"] }],
  write,
});

describe("a reload read before a write never puts an older value back", () => {
  it("set, Undo, then the set's late reload: the value stays as Undo left it", async () => {
    push(payload({ reason: "open", prefs: {}, writes: 0 }));
    answers.push(wrote(set(), 1));
    await rt.setValue(FLAG, true);
    expect(rt.getValue(FLAG)).toBe(true);
    // the watcher read project.json after the set (1 write finished), before the Undo
    const late = payload({ prefs: { [FLAG]: true }, writes: 1 });

    answers.push(wrote(set(true), 2));
    await h.undo();
    expect(rt.getValue(FLAG)).toBe(false);
    push(late);
    expect(rt.getValue(FLAG)).toBe(false);

    // the reload after the Undo is current, and so is a later one after Redo
    push(payload({ prefs: {}, writes: 2 }));
    expect(rt.getValue(FLAG)).toBe(false);
    answers.push(wrote(set(), 3));
    await h.redo();
    expect(rt.getValue(FLAG)).toBe(true);
    push(payload({ prefs: {}, writes: 2 })); // read before the Redo
    expect(rt.getValue(FLAG)).toBe(true);
    push(payload({ prefs: { [FLAG]: true }, writes: 3 }));
    expect(rt.getValue(FLAG)).toBe(true);
  });

  it("an Undo that is a restorePref shows its value at once too (#261)", async () => {
    push(payload({ reason: "open", prefs: { [FLAG]: true }, writes: 0 }));
    const restore: OperationCall = {
      type: "restorePref",
      payload: { id: FLAG, value: true, index: 0 },
    };
    answers.push(wrote(restore, 1));
    await rt.setValue(FLAG, false);
    expect(rt.getValue(FLAG)).toBe(false);
    answers.push(wrote(set(false), 2));
    await h.undo();
    expect(rt.getValue(FLAG)).toBe(true);
  });

  it("a plain write, then a reload read before it: the written value stays", async () => {
    push(payload({ reason: "open", prefs: {}, writes: 4 }));
    // an outside edit's reload, read before the set
    const late = payload({ prefs: { other: 1 }, writes: 4 });
    answers.push(wrote(set(), 5));
    await rt.setValue(FLAG, true);
    push(late);
    expect(rt.getValue(FLAG)).toBe(true);
    // the next reload brings the outside edit and the set together
    push(payload({ prefs: { other: 1, [FLAG]: true }, writes: 5 }));
    expect(rt.getValue(FLAG)).toBe(true);
  });

  it("an outside edit read after every write is applied", async () => {
    push(payload({ reason: "open", prefs: {}, writes: 0 }));
    answers.push(wrote(set(), 1));
    await rt.setValue(FLAG, true);
    push(payload({ prefs: {}, writes: 1 })); // the user removed it by hand after the set
    expect(rt.getValue(FLAG)).toBe(false);
  });

  it("a newly opened project starts its count again; an older project's late answer counts for nothing", async () => {
    push(payload({ reason: "open", prefs: {}, writes: 0 }));
    let answer: (v: unknown) => void = () => {};
    answers.push(() => new Promise((r) => (answer = r)));
    const p = rt.setValue(FLAG, true).catch(() => {});
    await Promise.resolve();
    // project B opens (its main session counts from 0), then A's answer arrives as write 9
    push(payload({ dir: "/b", name: "b", reason: "open", prefs: {}, writes: 0 }));
    answer({ inverse: [set()], touched: [{ path: ["prefs"] }], write: 9 });
    await p;
    expect(rt.getValue(FLAG)).toBe(false); // A's change is not shown in B
    push(payload({ dir: "/b", name: "b", prefs: { [FLAG]: true }, writes: 0 }));
    expect(rt.getValue(FLAG)).toBe(true);
  });
});

describe("an open payload brings the project-local prefs with it (Task 18 review, M1)", () => {
  const LOCAL = "test.prefs.local";
  it("they are in use before the store shows the project, and main isn't asked again", async () => {
    rt.registerSetting({
      id: LOCAL,
      section: "video",
      scope: "project-local",
      kind: { type: "string", maxLength: 40 },
      default: "",
      title: "settings.section.video",
      since: "0.7.0",
    });
    const { useStore } = await import("../../src/ui/store.js");
    const seen: unknown[] = [];
    const offStore = useStore.subscribe((now, before) => {
      if (now.project !== before.project) seen.push(rt.getValue(LOCAL));
    });
    const asked = vi.fn(async () => ({}));
    (
      window as unknown as { kinetic: { project: { localPrefs: unknown } } }
    ).kinetic.project.localPrefs = asked;
    push(
      payload({
        reason: "open",
        prefs: {},
        writes: 0,
        localPrefs: { [LOCAL]: "reels" },
      }),
    );
    offStore();
    expect(seen).toEqual(["reels"]);
    expect(asked).not.toHaveBeenCalled();
  });
});

describe("Settings' undo of a project setting changed twice before main answers (review N1)", () => {
  // checked apart from the fake store's tests (settings-undo.test.ts): a project write queues in
  // the history, and each answer puts its own value back in place as it lands
  it("each change is recorded with the value it put in place: two undos give the first value back", async () => {
    push(payload({ reason: "open", prefs: {}, writes: 0 }));
    const u = await import("../../src/ui/settings/undo.js");
    let landA: (() => void) | undefined;
    let landB: (() => void) | undefined;
    answers.push(
      () =>
        new Promise((r) => {
          landA = () => r({ inverse: [set()], touched: [{ path: ["prefs"] }], write: 1 });
        }),
    );
    answers.push(
      () =>
        new Promise((r) => {
          landB = () => r({ inverse: [set(true)], touched: [{ path: ["prefs"] }], write: 2 });
        }),
    );
    const a = u.recordAction([FLAG], () => rt.setValue(FLAG, true));
    const b = u.recordAction([FLAG], () => rt.setValue(FLAG, false));
    // both values were put in place at once, before main answered either
    expect(rt.getValue(FLAG)).toBe(false);
    await vi.waitFor(() => expect(landA).toBeDefined());
    landA?.();
    await vi.waitFor(() => expect(landB).toBeDefined());
    landB?.();
    await Promise.all([a, b]);
    answers.push(wrote(set(false), 3));
    expect((await u.undoSetting()).skipped).toEqual([]);
    expect(rt.getValue(FLAG)).toBe(true);
    answers.push(wrote(set(true), 4));
    expect((await u.undoSetting()).skipped).toEqual([]);
    expect(rt.getValue(FLAG)).toBe(false);
    u.clearSettingsUndo();
  });
});
