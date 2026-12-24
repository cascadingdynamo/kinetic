/**
 * The UI's history (`ui/history.ts`, plan Tasks 10 and 18): each change is a batch the page runs
 * on its own copy at once and main writes, with its undo calls kept on one of two tracks. The
 * bridge is faked by running the real `applyBatchToText` on an in-memory project.json, with the
 * ids the page sent (`seededContext`), as main does.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineComponent, p, say } from "@kinetic/engine";
import {
  applyBatchToText,
  createOperationContext,
  lockedTrackOfRefusal,
  type OperationCall,
  type Problem,
  seededContext,
} from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { outsideChangeOf } from "../../src/main/project-write.js";
import { PreviewRecovery, RenderRecovery } from "../../src/main/render-recovery.js";
import type { ProjectBatchMeta, ProjectPayload } from "../../src/shared/bridge.js";
import type { RenderState } from "../../src/shared/render-recovery.js";

type History = typeof import("../../src/ui/history.js");
type Store = typeof import("../../src/ui/store.js");

const START = '{\n  "schemaVersion": 1,\n  "settings": {}\n}\n';
let file: string;
let calls: OperationCall[];
let metas: ProjectBatchMeta[];
let refuseNext: { key: string } | undefined;
let writes: number;
/** The project's component table, main's and the page's alike (null: built-ins only). */
let table: Map<string, ReturnType<typeof defineComponent>> | null;
let h: History;
let store: Store;

const set = (id: string, value?: unknown): OperationCall => ({
  type: "setProjectPref",
  payload: value === undefined ? { id } : { id, value },
});
const prefs = () => (JSON.parse(file) as { prefs?: Record<string, unknown> }).prefs;

/** Main's side: the batch on the file's text, with the page's ids. */
async function main(batch: OperationCall[], meta: ProjectBatchMeta) {
  calls.push(...batch);
  metas.push(meta);
  if (refuseNext) {
    const problem = refuseNext;
    refuseNext = undefined;
    return { problem, reason: "refused for the test" };
  }
  const r = applyBatchToText(
    file,
    batch,
    seededContext(createOperationContext(table), meta.ids ?? []),
    { step: meta.step ?? "change" },
  );
  if ("problem" in r) {
    // as main answers a lock's refusal (`changeOf`): the track and its name
    const locked = lockedTrackOfRefusal(r.refusal);
    const t = (JSON.parse(file) as { tracks?: { id: string; name?: string }[] }).tracks?.find(
      (x) => x.id === locked,
    );
    const problem =
      locked === undefined
        ? { key: "project.write.refused" }
        : { key: "project.write.trackLocked", track: locked, name: t?.name ?? locked };
    return { problem, reason: r.problem, refusal: r.refusal };
  }
  if (r.touched.length === 0) return { inverse: r.inverse, touched: [] };
  file = r.text;
  writes++;
  return {
    inverse: r.inverse,
    touched: r.touched,
    write: writes,
    exact: { before: `h${writes - 1}`, after: `h${writes}` },
  };
}

beforeEach(async () => {
  file = START;
  table = null;
  calls = [];
  metas = [];
  refuseNext = undefined;
  writes = 0;
  vi.stubGlobal("window", {
    kinetic: {
      project: { applyBatch: vi.fn(main) },
      output: { append: vi.fn(async () => {}) },
    },
  });
  vi.resetModules();
  h = await import("../../src/ui/history.js");
  store = await import("../../src/ui/store.js");
});
afterEach(() => vi.unstubAllGlobals());

describe("exact undo bytes (I2)", () => {
  it("Undo and Redo hand main the bytes' hashes its answer gave, each for its own step", async () => {
    await h.applyOp(set("test.prefs.flag", true), "you");
    await h.undo();
    await h.redo();
    expect(metas.map((m) => [m.step, m.exact])).toEqual([
      ["change", undefined],
      ["undo", { before: "h0", after: "h1" }],
      ["redo", { before: "h1", after: "h2" }],
    ]);
  });
});

describe("lastChangeAt (#663)", () => {
  it("a change of yours asked before the draft began, written after it, isn't someone's write", async () => {
    const at = [{ path: ["prefs", "test.prefs.flag"] }];
    const pending = h.applyOp(set("test.prefs.flag", true), "you");
    const since = h.historyClock();
    const asked = Date.now();
    await pending;
    expect(h.lastChangeAt(at, since)).toEqual({ by: "you", undone: false });
    expect(h.lastChangeAt(at, since, asked)).toBeUndefined();
    // an undo of it after the draft began still counts
    await h.undo();
    expect(h.lastChangeAt(at, since, asked)).toEqual({ by: "you", undone: true });
    // and so does a later write
    await h.applyOp(set("test.prefs.flag", false), "agent:Helper");
    expect(h.lastChangeAt(at, since, asked)).toEqual({ by: "agent:Helper", undone: false });
  });
});

describe("history", () => {
  it("apply, undo, redo: a round trip", async () => {
    expect(h.canUndo()).toBe(false);
    expect(await h.applyOp(set("test.prefs.flag", true), "you")).toBe(true);
    expect(prefs()).toEqual({ "test.prefs.flag": true });
    expect(h.canUndo()).toBe(true);
    expect(h.canRedo()).toBe(false);

    await h.undo();
    expect(file).toBe(START);
    expect(h.canUndo()).toBe(false);
    expect(h.canRedo()).toBe(true);

    await h.redo();
    expect(prefs()).toEqual({ "test.prefs.flag": true });
    expect(h.canUndo()).toBe(true);
    expect(h.canRedo()).toBe(false);
  });

  it("a new change clears Redo", async () => {
    await h.applyOp(set("test.prefs.a", 1), "you");
    await h.undo();
    expect(h.canRedo()).toBe(true);
    await h.applyOp(set("test.prefs.b", 2), "you");
    expect(h.canRedo()).toBe(false);
  });

  it("undo after an outside edit of the same pref sets the value from before Kinetic's change", async () => {
    await h.applyOp(set("test.prefs.n", 1), "you");
    await h.applyOp(set("test.prefs.n", 2), "you");
    // the user edits the file by hand: n becomes 7, and another member changes too
    file = file
      .replace('"test.prefs.n": 2', '"test.prefs.n": 7')
      .replace('"settings": {}', '"settings": {"x": 1}');
    await h.undo();
    expect(prefs()).toEqual({ "test.prefs.n": 1 });
    expect(JSON.parse(file).settings).toEqual({ x: 1 });
    // redo takes back exactly what the undo did: the hand-written 7 returns, never lost
    await h.redo();
    expect(prefs()).toEqual({ "test.prefs.n": 7 });
    expect(JSON.parse(file).settings).toEqual({ x: 1 });
  });

  it("a refused change shows a bad toast with its problem and adds nothing to history", async () => {
    refuseNext = { key: "project.write.hasErrors" };
    expect(await h.applyOp(set("test.prefs.flag", true), "you")).toBe(false);
    expect(h.canUndo()).toBe(false);
    const toasts = store.useStore.getState().toasts;
    expect(toasts).toHaveLength(1);
    expect(toasts[0]?.tone).toBe("bad");
    expect(toasts[0]?.text).toBe(
      "Couldn't save “Change Project Setting” to project.json. Fix its errors, then try again.",
    );
  });

  it("the undo-impossible refusal names the pref, with no confirmation", async () => {
    refuseNext = { key: "project.write.undoImpossible", id: "test.prefs.big" } as never;
    await h.applyOp(set("test.prefs.big"), "you");
    expect(store.useStore.getState().toasts[0]?.text).toBe(
      "Couldn't change “test.prefs.big”: undo can't put its current value back. Fix its value in project.json, then try again.",
    );
    expect(store.useStore.getState().toasts[0]?.actions).toBeUndefined();
  });

  it("a refused undo keeps the entry, so Undo can be tried again", async () => {
    await h.applyOp(set("test.prefs.flag", true), "you");
    refuseNext = { key: "project.write.readOnly" };
    await h.undo();
    expect(h.canUndo()).toBe(true);
    expect(h.canRedo()).toBe(false);
    expect(prefs()).toEqual({ "test.prefs.flag": true });
    await h.undo();
    expect(file).toBe(START);
  });

  it("changes run one at a time, in order", async () => {
    const a = h.applyOp(set("test.prefs.n", 1), "you");
    const u = h.undo();
    const b = h.applyOp(set("test.prefs.n", 2), "you");
    await Promise.all([a, u, b]);
    expect(calls.map((c) => (c.payload as { value?: unknown }).value)).toEqual([1, undefined, 2]);
    expect(prefs()).toEqual({ "test.prefs.n": 2 });
    expect(h.canRedo()).toBe(false);
  });

  it("clearHistory empties both stacks and tells subscribers", async () => {
    const heard = vi.fn();
    h.subscribeHistory(heard);
    await h.applyOp(set("test.prefs.a", 1), "you");
    await h.undo();
    heard.mockClear();
    h.clearHistory();
    expect(h.canUndo()).toBe(false);
    expect(h.canRedo()).toBe(false);
    expect(heard).toHaveBeenCalled();
  });

  it("tells operation listeners what each applied call did", async () => {
    const seen: OperationCall[] = [];
    h.onOperationApplied((c) => seen.push(c));
    await h.applyOp(set("test.prefs.a", 1), "you");
    await h.undo();
    expect(seen).toEqual([set("test.prefs.a", 1), set("test.prefs.a")]);
  });
});

// ---- history v2 (plan Task 18) ----

const DOC = {
  schemaVersion: 2,
  settings: { width: 100, height: 100, fps: 30, durationFrames: 300, background: "#000000" },
  tracks: [
    {
      id: "t1",
      name: "One",
      kind: "visual",
      clips: [
        { id: "c1", component: "Rect", from: 0, duration: 10, props: { w: 1, h: 1 } },
        { id: "c2", component: "Rect", from: 20, duration: 10, props: { w: 2, h: 2 } },
      ],
    },
  ],
};
type Doc = typeof DOC;
const disk = () => JSON.parse(file) as Doc;
const shown = () => store.useStore.getState().project?.load.project as Doc;
const clip = (d: Doc, id: string) =>
  d.tracks.flatMap((t) => t.clips).find((c) => c.id === id) as Doc["tracks"][0]["clips"][0];
const payload = (over: Partial<ProjectPayload> = {}): ProjectPayload => ({
  dir: "/p",
  name: "p",
  load: { project: JSON.parse(file), componentCode: "", assets: [] },
  problems: [],
  changed: ["project.json"],
  reason: "reload",
  prefs: {},
  writes,
  ...over,
});
const deliver = (p: ProjectPayload) => store.useStore.getState().applyPayload(p);
const setW = (c: string, w: number): OperationCall => ({
  type: "setProp",
  payload: { clip: c, path: ["props", "w"], value: w },
});
const move = (c: string, from: number): OperationCall => ({
  type: "moveClip",
  payload: { clip: c, from },
});

/** Opens DOC: the store shows it and the history starts from it. */
function open() {
  file = `${JSON.stringify(DOC, null, 2)}\n`;
  h.gatePayload(payload({ reason: "open", writes: 0 }), deliver);
}

describe("the optimistic store", () => {
  beforeEach(open);

  it("keeps a move beyond a fitted timeline out of the gesture, file and History", async () => {
    file = JSON.stringify({ ...DOC, settings: { ...DOC.settings, durationFrames: "fit" } });
    h.gatePayload(payload({ reason: "open", writes: 0 }), deliver);
    const calls = [move("c2", Number.MAX_SAFE_INTEGER)];
    const gesture = h.beginGesture();
    h.previewGesture(gesture, calls);
    expect(clip(shown(), "c2").from).toBe(20);
    h.cancelGesture(gesture);
    expect(await h.applyBatch(calls, { by: "you" })).toBe(false);
    expect(writes).toBe(0);
    expect(h.canUndo()).toBe(false);
  });

  it("a change shows at once, before main has answered", async () => {
    let answer: () => void = () => {};
    const bridge = window.kinetic.project as unknown as { applyBatch: typeof main };
    bridge.applyBatch = vi.fn(
      (b: OperationCall[], m: ProjectBatchMeta) =>
        new Promise((resolve) => (answer = () => resolve(main(b, m)))),
    ) as never;
    const done = h.applyBatch([move("c1", 50)], { by: "you" });
    await Promise.resolve();
    await Promise.resolve();
    expect(clip(shown(), "c1").from).toBe(50);
    expect(clip(disk(), "c1").from).toBe(0);
    answer();
    expect(await done).toBe(true);
    expect(clip(disk(), "c1").from).toBe(50);
  });

  it("a refusal rolls the store back and shows a toast", async () => {
    refuseNext = { key: "project.write.hasErrors" };
    expect(await h.applyBatch([move("c1", 50)], { by: "you" })).toBe(false);
    expect(clip(shown(), "c1").from).toBe(0);
    expect(store.useStore.getState().toasts.map((t) => t.tone)).toEqual(["bad"]);
    expect(h.canUndo()).toBe(false);
  });

  it("a batch that changes nothing writes nothing and makes no entry", async () => {
    expect(await h.applyBatch([move("c1", 0)], { by: "you" })).toBe(true);
    expect(writes).toBe(0);
    expect(h.historyEntries()).toHaveLength(0);
  });

  it("main makes the ids the page made, and Redo makes none", async () => {
    await h.applyBatch(
      [
        {
          type: "addClip",
          payload: { track: "t1", clip: { component: "Rect", from: 100, duration: 5, props: {} } },
        },
      ],
      { by: "you" },
    );
    const ids = (d: Doc) => d.tracks[0]?.clips.map((c) => c.id);
    expect(ids(shown())).toEqual(ids(disk()));
    const made = ids(disk())?.[2];
    await h.undo();
    expect(ids(disk())).toEqual(["c1", "c2"]);
    await h.redo();
    expect(ids(disk())?.[2]).toBe(made);
    expect(ids(shown())).toEqual(ids(disk()));
  });
});

describe("gestures", () => {
  beforeEach(open);

  it("says whether a gesture is in progress, and tells its listeners when that changes", async () => {
    const heard = vi.fn();
    const off = h.subscribeGesture(heard);
    expect(h.gestureInProgress()).toBe(false);
    // committed
    const g = h.beginGesture();
    expect(h.gestureInProgress()).toBe(true);
    h.previewGesture(g, [move("c2", 30)]);
    const done = h.commitGesture(g, { by: "you" });
    expect(h.gestureInProgress()).toBe(false);
    await done;
    // cancelled
    h.cancelGesture(h.beginGesture());
    // ended by another change
    h.beginGesture();
    await h.applyBatch([move("c2", 25)], { by: "you" });
    expect(h.gestureInProgress()).toBe(false);
    // ended by closing the project
    h.beginGesture();
    h.clearHistory();
    expect(h.gestureInProgress()).toBe(false);
    expect(heard).toHaveBeenCalledTimes(8);
    off();
  });

  it("changes the gesture only through setGesture (re-review N1: the Timeline's extent listens)", () => {
    // A direct `gesture = …` elsewhere would change it without telling subscribeGesture's
    // listeners, and the Timeline would hold its extent for ever. Comments are left out.
    const src = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "../../src/ui/history.ts"),
      "utf8",
    )
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    const assigns = [
      ...src.matchAll(/(?<![\w.$])gesture\s*(?:(?:\?\?|\|\||&&|[-+*/|&])?=(?!=)|\+\+|--)/g),
    ];
    expect(assigns).toHaveLength(1);
    const body = src.slice(src.indexOf("function setGesture("));
    const end = body.indexOf("\n}\n");
    expect(end).toBeGreaterThan(0);
    const at = src.indexOf("function setGesture(");
    expect(assigns[0]?.index).toBeGreaterThan(at);
    expect(assigns[0]?.index).toBeLessThan(at + end);
  });

  it("a preview a lock refuses names the track, and shows nothing (#55)", async () => {
    await h.applyOp({ type: "setTrackMeta", payload: { track: "t1", locked: true } }, "you");
    const g = h.beginGesture();
    expect(h.previewGesture(g, [move("c2", 40)])).toBe("t1");
    expect(clip(shown(), "c2").from).toBe(20);
    h.cancelGesture(g);
    await h.applyOp({ type: "setTrackMeta", payload: { track: "t1", locked: false } }, "you");
    const g2 = h.beginGesture();
    expect(h.previewGesture(g2, [move("c2", 40)])).toBeUndefined();
    h.cancelGesture(g2);
  });

  it("names the overlap once in the current language and logs the English reason (#336)", async () => {
    const { setLocale } = await import("../../src/shared/strings/index.js");
    setLocale("de", {
      "project.write.overlap.what": "„{moved}“ und „{other}“ überlappen sich auf „{track}“.",
      "project.write.overlap.start": "Bei Frame {frame, number} beginnen.",
    });
    try {
      expect(await h.applyBatch([move("c2", 5)], { by: "you" })).toBe(false);
      expect(store.useStore.getState().toasts.map((x) => x.text)).toEqual([
        "„c2“ und „c1“ überlappen sich auf „One“. Bei Frame 10 beginnen.",
      ]);
      expect(window.kinetic.output.append).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          text: expect.stringContaining('Clip "c2" would overlap clip "c1"'),
        }),
      );
      expect(writes).toBe(0);
      expect(h.unsavedCount()).toBe(0);
    } finally {
      setLocale("en", null);
    }
  });

  it("shows an operation's own reason instead of reporting a disk failure (#336)", async () => {
    expect(await h.applyBatch([move("missing", 5)], { by: "you" })).toBe(false);
    const toasts = store.useStore.getState().toasts;
    expect(toasts).toHaveLength(1);
    expect(toasts[0]?.text).toContain("missing");
    expect(toasts[0]?.text).not.toMatch(/save|See Output/);
    expect(writes).toBe(0);
  });

  it("a change main refuses for a lock says the track and the lock, and tells its listeners (#55)", async () => {
    const heard: string[] = [];
    const off = h.onTrackLockRefused((t) => heard.push(t));
    refuseNext = { key: "project.write.trackLocked", track: "t1", name: "One" } as never;
    expect(await h.applyBatch([move("c2", 40)], { by: "you" })).toBe(false);
    expect(heard).toEqual(["t1"]);
    expect(store.useStore.getState().toasts.at(-1)?.text).toBe(
      "Couldn't apply “Move Clip”: track “One” is locked. Turn off “Lock Track” on “One”, then try again.",
    );
    off();
  });

  it("a drag the lock refused cues its lock once: its commit's refusal tells no listener again (#55)", async () => {
    await h.applyOp({ type: "setTrackMeta", payload: { track: "t1", locked: true } }, "you");
    const heard: string[] = [];
    const off = h.onTrackLockRefused((t) => heard.push(t));
    const g = h.beginGesture();
    // the drag cues the lock itself while the preview is refused
    expect(h.previewGesture(g, [move("c2", 40)])).toBe("t1");
    refuseNext = { key: "project.write.trackLocked", track: "t1", name: "One" } as never;
    expect(await h.commitGesture(g, { by: "you" })).toBe(false);
    expect(heard).toEqual([]);
    // the toast still names the track and the lock, once
    expect(store.useStore.getState().toasts.at(-1)?.text).toMatch(/track “One” is locked/);
    // a change that wasn't a refused drag still tells them
    refuseNext = { key: "project.write.trackLocked", track: "t1", name: "One" } as never;
    await h.applyBatch([move("c2", 50)], { by: "you" });
    expect(heard).toEqual(["t1"]);
    off();
  });

  it("an undo a lock refuses changes nothing and says the track and the lock (#55)", async () => {
    // an agent moves a clip, then you lock its track: undoing the agent's change is refused
    await h.applyOp(move("c2", 40), "agent:test");
    await h.applyOp({ type: "setTrackMeta", payload: { track: "t1", locked: true } }, "you");
    const heard: string[] = [];
    const off = h.onTrackLockRefused((t) => heard.push(t));
    // a "yes" would unlock the track: the undo must be refused without asking (M2)
    const asked = vi.fn(async () => true);
    h.setConflictChooser(asked);
    const before = file;
    await h.undo("others");
    expect(asked).not.toHaveBeenCalled();
    expect(file).toBe(before);
    expect(clip(shown(), "c2").from).toBe(40);
    expect(heard).toEqual(["t1"]);
    expect(store.useStore.getState().toasts.at(-1)?.text).toBe(
      "Couldn't change the clips of track “One”: it is locked. Turn off “Lock Track” on “One”, then try again.",
    );
    expect(window.kinetic.output.append).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        level: "warn",
        source: "Project",
        text: expect.stringContaining('Change not saved: Track "One" is locked'),
      }),
    );
    // you move a clip, then an agent locks the track: your undo is refused the same way
    await h.applyOp({ type: "setTrackMeta", payload: { track: "t1", locked: false } }, "you");
    await h.applyOp(move("c1", 100), "you");
    await h.applyOp({ type: "setTrackMeta", payload: { track: "t1", locked: true } }, "agent:test");
    const locked = file;
    await h.undo("you");
    expect(asked).not.toHaveBeenCalled();
    expect(file).toBe(locked);
    expect(clip(shown(), "c1").from).toBe(100);
    expect(heard).toEqual(["t1", "t1"]);
    off();
  });

  const lockT1 = (on: boolean): OperationCall => ({
    type: "setTrackMeta",
    payload: { track: "t1", locked: on },
  });
  const lockToast =
    "Couldn't change the clips of track “One”: it is locked. Turn off “Lock Track” on “One”, then try again.";

  it("an undo a lock refuses asks nothing first, though a later change clashes with it (review P2)", async () => {
    await h.applyBatch([setW("c1", 5)], { by: "you" });
    await h.applyBatch([setW("c1", 9)], { by: "agent:test" });
    await h.applyBatch([lockT1(true)], { by: "agent:test" });
    const asked = vi.fn(async () => true);
    h.setConflictChooser(asked);
    const before = file;
    await h.undo("you");
    expect(asked).not.toHaveBeenCalled();
    expect(file).toBe(before);
    expect(clip(disk(), "c1").props.w).toBe(9);
    expect(store.useStore.getState().toasts.at(-1)?.text).toBe(lockToast);
  });

  it("an undo a lock refuses asks nothing first, though a later move it follows is yours (review P3)", async () => {
    await h.applyBatch([move("c2", 40)], { by: "agent:test" });
    await h.applyBatch([move("c2", 60)], { by: "you" });
    await h.applyBatch([lockT1(true)], { by: "you" });
    const asked = vi.fn(async () => true);
    h.setConflictChooser(asked);
    const before = file;
    await h.undo("others");
    expect(asked).not.toHaveBeenCalled();
    expect(file).toBe(before);
    expect(clip(disk(), "c2").from).toBe(60);
    expect(store.useStore.getState().toasts.at(-1)?.text).toBe(lockToast);
  });

  it("undoing back across your own lock unlocks it with no question (review P5)", async () => {
    await h.applyBatch([move("c2", 40)], { by: "you" });
    await h.applyBatch([lockT1(true)], { by: "you" });
    const asked = vi.fn(async () => true);
    h.setConflictChooser(asked);
    const [first] = h.historyEntries();
    await h.undoTo((first as { id: number }).id);
    expect(asked).not.toHaveBeenCalled();
    expect((disk().tracks[0] as { locked?: boolean }).locked).not.toBe(true);
    expect(clip(disk(), "c2").from).toBe(20);
  });

  it("an undo a lock refuses asks nothing, though the clashing change is the one that locked it (review P1)", async () => {
    await h.applyBatch([setW("c1", 5)], { by: "you" });
    await h.applyBatch([setW("c1", 9), lockT1(true)], { by: "agent:test" });
    const asked = vi.fn(async () => true);
    h.setConflictChooser(asked);
    const before = file;
    await h.undo("you");
    expect(asked).not.toHaveBeenCalled();
    expect(file).toBe(before);
    expect(store.useStore.getState().toasts.at(-1)?.text).toBe(lockToast);
  });

  it("a question that would undo a lock says the lock comes off (review M1)", async () => {
    // a track's name may change under its lock: your rename's undo runs, and clashes with the
    // agent's batch, which also locked the track
    const name = (n: string): OperationCall => ({
      type: "setTrackMeta",
      payload: { track: "t1", name: n },
    });
    await h.applyBatch([name("Two")], { by: "you" });
    await h.applyBatch([name("Three"), lockT1(true)], { by: "agent:test" });
    const { conflictQuestion } = await import("../../src/ui/commands/defaults.js");
    const asked: unknown[][] = [];
    const bodies: unknown[] = [];
    h.setConflictChooser(async (c) => {
      asked.push([...c.values]);
      bodies.push(conflictQuestion(c, shown()).body);
      return false;
    });
    await h.undo("you");
    expect(asked).toHaveLength(1);
    const values = asked[0];
    expect(values).toContainEqual({ path: ["tracks", "t1", "name"] });
    expect(values).toContainEqual({ path: ["tracks", "t1", "locked"] });
    // the words on screen name the lock too, not only the track (review I2); the track by its
    // name before the changes, as the rest of the sentence
    expect(bodies[0]).toBe(
      "test changed Track “One” and “Lock Track” on “One” after you. Undoing yours also undoes test's.",
    );
  });

  const trackName = (n: string): OperationCall => ({
    type: "setTrackMeta",
    payload: { track: "t1", name: n },
  });
  /** Your rename; an agent's batch that renames again and changes c1; the agent's lock. */
  async function renamedThenLocked() {
    await h.applyBatch([trackName("Two")], { by: "you" });
    await h.applyBatch([trackName("Three"), setW("c1", 9)], { by: "agent:test" });
    await h.applyBatch([lockT1(true)], { by: "agent:test" });
  }

  it("an undo whose pulled change hits a lock is refused with no question (review m1)", async () => {
    await renamedThenLocked();
    const asked = vi.fn(async () => true);
    h.setConflictChooser(asked);
    const before = file;
    const sent = metas.length;
    await h.undo("you");
    expect(asked).not.toHaveBeenCalled();
    expect(file).toBe(before);
    expect(store.useStore.getState().toasts.at(-1)?.text).toBe(
      "Couldn't change the clips of track “Three”: it is locked. Turn off “Lock Track” on “Three”, then try again.",
    );
    // refused on the page: nothing is sent, so no part of it is ever written (I1, m2)
    expect(metas.length).toBe(sent);
  });

  /** Undo of yours while `unlock` runs in the plan's first turn (its turns are 50 ms each);
      the passes the plan made. Only another program's save can land there: the page's own
      writes wait for the undo's. */
  async function undoWhile(unlock: () => void): Promise<number> {
    let passes = 0;
    const off = h.onPlanPass(() => passes++);
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => (now += 50));
    const timer = setTimeout(unlock, 0);
    try {
      await h.undo("you");
    } finally {
      clearTimeout(timer);
      clock.mockRestore();
      off();
    }
    return passes;
  }

  it("replans a locked Undo when an independent unlock arrives without restoring the file (#321)", async () => {
    await h.applyOp(move("c2", 40), "you");
    await h.applyOp(lockT1(true), "agent:test");
    const asked = vi.fn(async () => true);
    h.setConflictChooser(asked);
    const passes = await undoWhile(() => {
      const doc = disk();
      (doc.tracks[0] as { locked?: boolean }).locked = false;
      file = JSON.stringify(doc);
      h.recordOutside({
        write: ++writes,
        inverse: [lockT1(true)],
        touched: [{ path: ["tracks", "t1", "locked"] }],
        exact: { before: "prior", after: "unlocked" },
      });
      h.gatePayload(payload(), deliver);
    });
    expect(passes).toBe(2);
    expect(asked).not.toHaveBeenCalled();
    expect(disk().tracks[0]).toMatchObject({ name: "One", locked: false });
    expect(clip(disk(), "c2").from).toBe(20);
  });

  // main tells another program's save, then sends the reload that shows it: the plan may run
  // on the locked copy after the save is told, or on the unlocked one
  it.each([
    ["before its reload comes", false],
    ["after its reload came", true],
  ])(
    "another program's unlock told during a locked plan, %s: nothing undone unasked (review I1)",
    async (_when, reload) => {
      await renamedThenLocked();
      const asked = vi.fn(async () => true);
      h.setConflictChooser(asked);
      let unlocked = "";
      const heard: string[] = [];
      const off = h.onTrackLockRefused((t) => heard.push(t));
      const passes = await undoWhile(() => {
        const before = JSON.parse(file) as Doc;
        const doc = structuredClone(before);
        (doc.tracks[0] as { locked?: boolean }).locked = false;
        file = `${JSON.stringify(doc, null, 2)}\n`;
        unlocked = file;
        writes++;
        h.recordOutside({
          write: writes,
          by: "agent:other",
          inverse: [{ type: "replaceDocument", payload: { doc: before } }],
          touched: [{ path: ["tracks", "t1", "locked"] }],
          exact: { before: `h${writes - 1}`, after: `h${writes}` },
        });
        if (reload) h.gatePayload(payload(), deliver);
      });
      // a save told meanwhile plans it again
      expect(passes).toBe(2);
      // locked again (the copy hadn't the reload; or the new plan takes the save back too, its
      // undo being the whole file, which locks t1 before the agent's batch): refused, asked
      // nothing, nothing written
      expect(asked).not.toHaveBeenCalled();
      expect(file).toBe(unlocked);
      expect(disk().tracks[0]?.name).toBe("Three");
      expect(clip(disk(), "c1").props.w).toBe(9);
      off();
      expect(heard).toEqual(reload ? [] : ["t1"]);
      expect(store.useStore.getState().toasts.at(-1)?.text).toBe(
        reload
          ? "Undoing “Change Track Three” would lock track “Three” again. Edit the clips directly instead."
          : "Couldn't change the clips of track “Three”: it is locked. Turn off “Lock Track” on “Three”, then try again.",
      );
    },
  );

  it("100 previews give one write and one entry", async () => {
    const g = h.beginGesture();
    for (let i = 1; i <= 100; i++) {
      h.previewGesture(g, [move("c2", 20 + i)]);
      expect(clip(shown(), "c2").from).toBe(20 + i);
    }
    expect(writes).toBe(0);
    await h.commitGesture(g, { by: "you" });
    expect(writes).toBe(1);
    expect(h.historyEntries()).toHaveLength(1);
    expect(clip(disk(), "c2").from).toBe(120);
    await h.undo();
    expect(clip(disk(), "c2").from).toBe(20);
  });

  it("a cancelled gesture (Esc) writes nothing and shows the document as it was", () => {
    const g = h.beginGesture();
    h.previewGesture(g, [move("c1", 40)]);
    h.cancelGesture(g);
    expect(writes).toBe(0);
    expect(clip(shown(), "c1").from).toBe(0);
    expect(h.historyEntries()).toHaveLength(0);
  });

  it("another batch during a gesture ends it first: the owner hears, the commit writes nothing", async () => {
    const ended = vi.fn();
    const g = h.beginGesture({ onCancel: ended });
    h.previewGesture(g, [move("c1", 40)]);
    // a key's edit mid-drag (Delete, a nudge): made on the document without the preview
    await h.applyBatch([move("c2", 25)], { by: "you" });
    expect(ended).toHaveBeenCalledOnce();
    expect(clip(shown(), "c1").from).toBe(0);
    expect(await h.commitGesture(g, { by: "you" })).toBe(false);
    expect(writes).toBe(1);
    expect(clip(disk(), "c1").from).toBe(0);
    expect(clip(disk(), "c2").from).toBe(25);
    expect(h.historyEntries()).toHaveLength(1);
    expect(store.useStore.getState().toasts).toEqual([]);
  });

  it("an undo or redo during a gesture ends it first", async () => {
    await h.applyBatch([move("c2", 25)], { by: "you" });
    const ended = vi.fn();
    const g = h.beginGesture({ onCancel: ended });
    h.previewGesture(g, [move("c1", 40)]);
    const undone = h.undo();
    expect(ended).toHaveBeenCalledOnce();
    await undone;
    expect(await h.commitGesture(g, { by: "you" })).toBe(false);
    expect(clip(disk(), "c1").from).toBe(0);
    expect(clip(disk(), "c2").from).toBe(20);
    const g2 = h.beginGesture({ onCancel: ended });
    h.previewGesture(g2, [move("c1", 40)]);
    await h.redo();
    expect(ended).toHaveBeenCalledTimes(2);
    expect(await h.commitGesture(g2, { by: "you" })).toBe(false);
    expect(clip(disk(), "c1").from).toBe(0);
  });

  it("its own commit and cancel don't call the owner back", async () => {
    const ended = vi.fn();
    const g = h.beginGesture({ onCancel: ended });
    h.previewGesture(g, [move("c1", 40)]);
    await h.commitGesture(g, { by: "you" });
    const g2 = h.beginGesture({ onCancel: ended });
    h.cancelGesture(g2);
    expect(ended).not.toHaveBeenCalled();
  });

  it("nudges on one target within 1 s merge into one entry, each still written", async () => {
    for (const from of [1, 2, 3])
      await h.applyBatch([move("c1", from)], { by: "you", merge: "c1.from" });
    expect(writes).toBe(3);
    expect(h.historyEntries()).toHaveLength(1);
    await h.undo();
    expect(clip(disk(), "c1").from).toBe(0);
    expect(writes).toBe(4); // one write takes them all back
  });

  it("nudges further apart than 1 s are separate entries", async () => {
    const now = vi.spyOn(Date, "now");
    now.mockReturnValue(1000);
    await h.applyBatch([move("c1", 1)], { by: "you", merge: "c1.from" });
    now.mockReturnValue(2001);
    await h.applyBatch([move("c1", 2)], { by: "you", merge: "c1.from" });
    expect(h.historyEntries()).toHaveLength(2);
  });
});

describe("what you are editing (Live Checks' grace, #15)", () => {
  beforeEach(open);

  it("a gesture tells the clips each preview touches, then its end; your change tells its clips", async () => {
    const seen: unknown[] = [];
    const off = h.subscribeEditing((e) => seen.push(e));
    const g = h.beginGesture();
    h.previewGesture(g, [move("c2", 30)]);
    h.previewGesture(g, [move("c2", 31), move("c1", 5)]);
    await h.commitGesture(g, { by: "you" });
    await h.applyBatch([move("c1", 9)], { by: "you" });
    off();
    await h.applyBatch([move("c1", 10)], { by: "you" });
    expect(seen).toEqual([
      { kind: "gesture", clips: ["c2"] },
      { kind: "gesture", clips: ["c1", "c2"] },
      { kind: "end" },
      { kind: "change", clips: ["c1"] },
    ]);
  });

  it("a cancelled gesture ends too; an agent's change, an undo and a change of no clip tell nothing", async () => {
    const seen: unknown[] = [];
    const off = h.subscribeEditing((e) => seen.push(e));
    const g = h.beginGesture();
    h.previewGesture(g, [move("c1", 40)]);
    h.cancelGesture(g);
    await h.applyBatch([move("c2", 50)], { by: "agent:Claude" });
    await h.applyOp(set("test.prefs.flag", true), "you");
    expect(seen).toEqual([{ kind: "gesture", clips: ["c1"] }, { kind: "end" }]);
    await h.applyBatch([move("c1", 3)], { by: "you" });
    seen.length = 0;
    await h.undo();
    off();
    expect(seen).toEqual([]);
  });
});

describe("two tracks", () => {
  beforeEach(open);

  it("Ctrl+Z never undoes an ai or outside entry", async () => {
    await h.applyBatch([setW("c1", 5)], { by: "agent:test" });
    await h.applyBatch([setW("c2", 6)], { by: "outside" });
    expect(h.canUndo("you")).toBe(false);
    await h.undo();
    expect(writes).toBe(2);
    expect(h.canUndo("others")).toBe(true);
    await h.undo("others");
    expect(clip(disk(), "c2").props.w).toBe(2);
    expect(clip(disk(), "c1").props.w).toBe(5);
  });

  it("undo on one track keeps the other track's later change to another value", async () => {
    await h.applyBatch([setW("c1", 5)], { by: "you" });
    await h.applyBatch([setW("c2", 9)], { by: "agent:test" });
    const asked = vi.fn(async () => true);
    h.setConflictChooser(asked);
    await h.undo("you");
    expect(asked).not.toHaveBeenCalled();
    expect(clip(disk(), "c1").props.w).toBe(1);
    expect(clip(disk(), "c2").props.w).toBe(9);
    expect(clip(shown(), "c2").props.w).toBe(9);
  });

  it("asks before restoring a removed clip across a later rate change (#275)", async () => {
    await h.applyOp({ type: "removeClip", payload: { clip: "c2" } }, "you");
    await h.applyOp({ type: "updateSettings", payload: { fps: 60 } }, "agent:test");
    const asked = vi.fn(async () => false);
    h.setConflictChooser(asked);
    const before = file;
    await h.undo("you");
    expect(asked).toHaveBeenCalledOnce();
    expect(file).toBe(before);
    expect(writes).toBe(2);

    asked.mockResolvedValue(true);
    await h.undo("you");
    expect(disk()).toEqual(DOC);
    expect(writes).toBe(3);
  });

  it("blocks Redo of an old-rate clip after the other track changed fps (#275)", async () => {
    const added = { component: "Rect", from: 90, duration: 30, props: {} };
    await h.applyOp({ type: "addClip", payload: { track: "t1", clip: added } }, "you");
    await h.undo("you");
    expect(h.canRedo("you")).toBe(true);
    await h.applyOp({ type: "updateSettings", payload: { fps: 60 } }, "agent:test");
    const before = file;
    await h.redo("you");
    expect(file).toBe(before);
    expect(writes).toBe(3);
  });

  it("keeps a later rate change when undoing the background color", async () => {
    await h.applyOp({ type: "updateSettings", payload: { background: "#ff0000" } }, "you");
    await h.applyOp({ type: "updateSettings", payload: { fps: 60 } }, "agent:test");
    const asked = vi.fn(async () => false);
    h.setConflictChooser(asked);
    await h.undo("you");
    expect(asked).not.toHaveBeenCalled();
    expect(disk().settings).toMatchObject({ fps: 60, background: DOC.settings.background });
  });

  it("undo asks when the other track changed the same value since", async () => {
    await h.applyBatch([setW("c1", 5)], { by: "you" });
    await h.applyBatch([setW("c1", 9)], { by: "agent:test" });
    const asked = vi.fn(async () => false);
    h.setConflictChooser(asked);
    // leave it: nothing changes
    await h.undo("you");
    expect(asked).toHaveBeenCalledWith(
      expect.objectContaining({
        track: "you",
        others: [expect.objectContaining({ by: "agent:test" })],
      }),
    );
    expect(clip(disk(), "c1").props.w).toBe(9);
    expect(writes).toBe(2);
    // undo both: the later one first, as one write
    asked.mockResolvedValue(true);
    await h.undo("you");
    expect(clip(disk(), "c1").props.w).toBe(1);
    expect(writes).toBe(3);
    expect(h.canUndo("you")).toBe(false);
    expect(h.canUndo("others")).toBe(false);
    // each redoes on its own track, in their first order
    await h.redo("you");
    expect(clip(disk(), "c1").props.w).toBe(5);
    await h.redo("others");
    expect(clip(disk(), "c1").props.w).toBe(9);
    expect(store.useStore.getState().toasts).toEqual([]);
  });

  it("a combined Undo with no net change keeps both Redos and a later independent edit", async () => {
    await h.applyBatch([setW("c1", 5), setW("c2", 2)], { by: "you" });
    await h.applyOp(setW("c1", 1), "agent:test");
    await h.applyOp(setW("c2", 9), "agent:test");
    const asked = vi.fn(async () => true);
    h.setConflictChooser(asked);
    await h.undo("you");
    expect(asked).toHaveBeenCalledOnce();
    expect(writes).toBe(3);
    await h.redo("you");
    expect(clip(disk(), "c1").props.w).toBe(5);
    await h.redo("others");
    expect(clip(disk(), "c1").props.w).toBe(1);
    expect(clip(disk(), "c2").props.w).toBe(9);
    expect(writes).toBe(5);
  });

  it("redo is refused with a toast when the other track changed the same value since the undo", async () => {
    await h.applyBatch([setW("c1", 5)], { by: "you" });
    await h.undo("you");
    await h.applyBatch([setW("c1", 7)], { by: "agent:test" });
    await h.redo("you");
    expect(clip(disk(), "c1").props.w).toBe(7);
    expect(store.useStore.getState().toasts.at(-1)?.tone).toBe("bad");
    expect(h.canRedo("you")).toBe(true);
  });

  it("undoTo takes its track back to that entry in one write", async () => {
    await h.applyBatch([setW("c1", 5)], { by: "you" });
    const first = h.historyEntries()[0];
    await h.applyBatch([setW("c2", 6)], { by: "you" });
    await h.applyBatch([move("c1", 40)], { by: "agent:test" });
    await h.undoTo(first?.id ?? 0);
    expect(writes).toBe(4);
    expect(clip(disk(), "c1").props.w).toBe(1);
    expect(clip(disk(), "c2").props.w).toBe(2);
    expect(clip(disk(), "c1").from).toBe(40);
  });

  it("undoTo keeps individual Redos when only one of three changes survives", async () => {
    await h.applyOp(setW("c1", 5), "you");
    const first = h.historyEntries()[0];
    await h.applyOp(setW("c1", 1), "you");
    await h.applyOp(setW("c2", 6), "you");
    await h.undoTo(first?.id ?? 0);
    expect(disk()).toEqual(DOC);
    for (const widths of [
      [5, 2],
      [1, 2],
      [1, 6],
    ]) {
      await h.redo();
      expect(["c1", "c2"].map((id) => clip(disk(), id).props.w)).toEqual(widths);
    }
  });

  it("undoToReach is what undoTo undoes: its track back to the entry, and the other track's later changes to the same values", async () => {
    await h.applyBatch([setW("c1", 5)], { by: "you" });
    const [first] = h.historyEntries();
    await h.applyBatch([move("c2", 30)], { by: "agent:test" });
    await h.applyBatch([setW("c1", 7)], { by: "agent:test" });
    await h.applyBatch([setW("c2", 6)], { by: "you" });
    const [, , agentSameValue, mine] = h.historyEntries();
    const reach = h.undoToReach(first?.id ?? 0);
    expect([...reach.chosen].sort()).toEqual([first?.id, mine?.id].sort());
    expect([...reach.others]).toEqual([agentSameValue?.id]);
    h.setConflictChooser(async () => true);
    await h.undoTo(first?.id ?? 0);
    const undone = h
      .historyEntries()
      .filter((e) => e.undoneSeq !== undefined)
      .map((e) => e.id);
    expect(undone.sort()).toEqual([...reach.chosen, ...reach.others].sort());
  });

  it("undoToReach is nothing for an undone entry or an unknown id", async () => {
    await h.applyBatch([setW("c1", 5)], { by: "you" });
    const [first] = h.historyEntries();
    await h.undo("you");
    expect(h.undoToReach(first?.id ?? 0).chosen.size).toBe(0);
    expect(h.undoToReach(999).chosen.size).toBe(0);
  });
});

describe("the payload filter (any project data)", () => {
  beforeEach(open);

  it("notifies file observers without reporting a superseded read before the write answer", async () => {
    file = JSON.stringify({ ...DOC, schemaVersion: 3, assets: [] });
    const memory = new RenderRecovery("/unused");
    memory.read = () => undefined;
    const preview = new PreviewRecovery(memory, () => {});
    h.gatePayload(preview.attach(payload({ reason: "open" })), deliver);
    const state = store.useStore.getState;
    const id = state().project?.load.previewId;
    expect(id).toBeDefined();
    const older = payload({ changed: ["project.json", "components/Title.ts"] });
    let receive!: (p: ProjectPayload) => void;
    const listen = () => () => {};
    Object.assign(window.kinetic.project, {
      onError: listen,
      onOutside: listen,
      onPayload: (cb: typeof receive) => {
        receive = cb;
        return () => {};
      },
      applyBatch: async (batch: OperationCall[], meta: ProjectBatchMeta) => {
        const result = await main(batch, meta);
        // The old read finishes bundling while main releases the newer write's lock.
        receive(preview.attach(older, writes));
        return result;
      },
    });
    Object.assign(window.kinetic, { window: { setTitle: async () => {} } });
    const { connectProject, onProjectReload } = await import("../../src/ui/project.js");
    const observed = vi.fn();
    const off = onProjectReload(observed);
    const disconnect = connectProject();
    const errors = () => state().toasts.filter((t) => t.tone === "bad");
    try {
      const workers = state().workerProblems;
      expect(await h.applyBatch([move("c1", 50)], { by: "you" })).toBe(true);
      expect(observed).toHaveBeenCalledTimes(1);
      expect(errors()).toEqual([]);
      expect(state().workerProblems).toBe(workers);
      expect(state().project?.load.previewId).toBe(id);
      expect(clip(shown(), "c1").from).toBe(50);

      receive(preview.attach(payload(), writes));
      expect(observed).toHaveBeenCalledTimes(2);
      expect(state().project?.load.previewId).not.toBe(id);
      expect(clip(shown(), "c1").from).toBe(50);
      expect(errors()).toEqual([]);

      // A genuine failure must still be reported even if no other write or reload follows.
      const problem: Problem = {
        severity: "error",
        code: "schema",
        path: [],
        message: say`invalid`,
      };
      receive(preview.attach(payload({ load: null, problems: [problem] }), writes));
      expect(state().problems).toEqual([problem]);
      expect(errors()).toHaveLength(1);
    } finally {
      disconnect();
      off();
    }
  });

  it.each([false, true])(
    "delivers the held preview with its crash state before the first draw (later rejected read %s)",
    async (rejected) => {
      let notify: (id: number, state: RenderState) => void = () => {};
      const written = Promise.withResolvers<void>();
      const answer = Promise.withResolvers<void>();
      const listen = () => () => {};
      Object.assign(window.kinetic.project, {
        onError: listen,
        onOutside: listen,
        onPayload: listen,
        onRenderState: (cb: typeof notify) => {
          notify = cb;
          return () => {};
        },
        applyBatch: async (batch: OperationCall[], meta: ProjectBatchMeta) => {
          const result = await main(batch, meta);
          written.resolve();
          await answer.promise;
          return result;
        },
      });
      Object.assign(window.kinetic, { window: { setTitle: async () => {} } });
      const { connectProject } = await import("../../src/ui/project.js");
      const off = connectProject();
      const reload = (previewId: number) =>
        h.gatePayload(
          payload({ load: { project: disk(), previewId, componentCode: "", assets: [] } }),
          deliver,
        );
      const first: (RenderState | undefined)[] = [];
      const unsubscribe = store.useStore.subscribe(({ project }) => {
        if (project?.load.previewId === 2) first.push(project.load.recovery);
      });
      try {
        reload(1);
        const done = h.applyBatch([move("c1", 50)], { by: "you" });
        await written.promise;
        reload(2);
        const recovery: RenderState = { revision: "loss", unknown: 2, crashes: [] };
        notify(2, recovery);
        if (rejected)
          h.gatePayload(
            payload({
              load: null,
              problems: [{ severity: "error", code: "schema", path: [], message: say`invalid` }],
            }),
            deliver,
          );
        expect(store.useStore.getState().project?.load).toMatchObject({ previewId: 1 });
        answer.resolve();
        await done;
        expect(first[0]).toEqual(recovery);
        expect(store.useStore.getState().project?.load.previewId).toBe(2);
        if (rejected)
          expect(store.useStore.getState().problems).toMatchObject([{ code: "schema" }]);
        expect(clip(shown(), "c1").from).toBe(50);
      } finally {
        answer.resolve();
        off();
        unsubscribe();
      }
    },
  );

  it("drops a payload read before the newest answered write", async () => {
    const stale = payload();
    await h.applyBatch([move("c1", 50)], { by: "you" });
    h.gatePayload(stale, deliver);
    expect(clip(shown(), "c1").from).toBe(50);
  });

  it("holds a payload read after a write whose answer hasn't come, and keeps the page's changes on it", async () => {
    let answer: () => void = () => {};
    const bridge = window.kinetic.project as unknown as { applyBatch: typeof main };
    bridge.applyBatch = vi.fn(
      (b: OperationCall[], m: ProjectBatchMeta) =>
        new Promise((resolve) => {
          const r = main(b, m); // written at once; answered later
          answer = () => resolve(r);
        }),
    ) as never;
    const done = h.applyBatch([move("c1", 50)], { by: "you" });
    await new Promise((r) => setTimeout(r, 0));
    // an outside edit lands after the write; its reload arrives before the answer
    file = file.replace('"w": 2', '"w": 8');
    h.gatePayload(payload(), deliver);
    expect(clip(shown(), "c2").props.w).toBe(2); // held
    answer();
    await done;
    expect(clip(shown(), "c2").props.w).toBe(8);
    expect(clip(shown(), "c1").from).toBe(50);
  });

  it("a reload while a change is unanswered keeps that change on what it read", async () => {
    let answer: () => void = () => {};
    const bridge = window.kinetic.project as unknown as { applyBatch: typeof main };
    bridge.applyBatch = vi.fn(
      (b: OperationCall[], m: ProjectBatchMeta) =>
        new Promise((resolve) => (answer = () => resolve(main(b, m)))),
    ) as never;
    const done = h.applyBatch([move("c1", 50)], { by: "you" });
    await new Promise((r) => setTimeout(r, 0));
    file = file.replace('"w": 2', '"w": 8');
    h.gatePayload(payload(), deliver);
    expect(clip(shown(), "c2").props.w).toBe(8);
    expect(clip(shown(), "c1").from).toBe(50);
    answer();
    await done;
  });
});

describe("outside edits (plan Task 19)", () => {
  /** Another program saves `next` (a document): main's outside change, as ipc.ts sends it. */
  function outside(
    next: (doc: Record<string, unknown>) => void,
    agent: { by?: `agent:${string}`; label?: string } = {},
  ) {
    const before = JSON.parse(file) as Record<string, unknown>;
    const doc = JSON.parse(file) as Record<string, unknown>;
    next(doc);
    file = `${JSON.stringify(doc, null, 2)}\n`;
    writes++;
    const r = applyBatchToText(
      JSON.stringify(before),
      [{ type: "replaceDocument", payload: { doc } }],
      createOperationContext(),
    );
    if ("problem" in r) throw new Error(r.problem);
    h.recordOutside({
      write: writes,
      inverse: [{ type: "replaceDocument", payload: { doc: before } }],
      touched: r.touched,
      exact: { before: `h${writes - 1}`, after: `h${writes}` },
      ...agent,
    });
    return before;
  }
  const setPref = (id: string, v: unknown) => (doc: Record<string, unknown>) => {
    doc.prefs = { ...((doc.prefs as object) ?? {}), [id]: v };
  };

  it("one outside entry on the others track; Ctrl+Z leaves it, its own Undo restores the document before", async () => {
    const was = outside(setPref("test.prefs.o", 1));
    expect(h.historyEntries().map((e) => [e.by, e.track])).toEqual([["outside", "others"]]);
    expect(h.canUndo("you")).toBe(false);
    await h.undo();
    expect(calls).toEqual([]);
    await h.undo("others");
    expect(calls).toEqual([{ type: "replaceDocument", payload: { doc: was } }]);
    expect(metas.at(-1)).toMatchObject({
      by: "outside",
      step: "undo",
      exact: { before: "h0", after: "h1" },
    });
    expect(JSON.parse(file)).toEqual(was);
    expect(h.canRedo("others")).toBe(true);
  });

  it("an agent's write from another process is its entry on others, named, and undoes the same way (Task 47)", async () => {
    const was = outside(setPref("test.prefs.o", 1), { by: "agent:Claude", label: "Make it pop" });
    expect(h.historyEntries().map((e) => [e.by, e.track, e.title])).toEqual([
      ["agent:Claude", "others", "Make it pop"],
    ]);
    expect(h.trackOf("agent:Claude")).toBe("others");
    expect(h.agentOf("agent:Claude")).toBe("Claude");
    expect(h.agentOf("outside")).toBeUndefined();
    await h.undo("others");
    expect(calls).toEqual([{ type: "replaceDocument", payload: { doc: was } }]);
    expect(metas.at(-1)).toMatchObject({ by: "agent:Claude", step: "undo" });
  });

  it("outside save mid-gesture cancels the gesture and records one outside entry", async () => {
    const ended = vi.fn();
    const g = h.beginGesture({ onCancel: ended });
    h.previewGesture(g, [set("test.prefs.g", 1)]);
    outside(setPref("test.prefs.o", 1));
    expect(ended).toHaveBeenCalledOnce();
    expect(await h.commitGesture(g, { by: "you" })).toBe(false);
    expect(calls).toEqual([]);
    expect(h.historyEntries().map((e) => e.by)).toEqual(["outside"]);
  });

  it("an outside change told after a later write's answer still sits before it", async () => {
    await h.applyOp(set("test.prefs.a", 1), "you"); // write 1
    // main numbered the outside save 2 and the next write 3; the page hears 3 first
    writes++;
    await h.applyOp(set("test.prefs.b", 1), "you"); // write 3
    h.recordOutside({
      write: 2,
      inverse: [{ type: "replaceDocument", payload: { doc: {} } }],
      touched: [{ path: ["settings", "x"] }],
      exact: { before: "x", after: "y" },
    });
    expect(h.historyEntries().map((e) => [e.by, e.seq])).toEqual([
      ["you", 1],
      ["outside", 2],
      ["you", 3],
    ]);
  });

  it("an outside save landing while Undo asks: it asks again, naming the save too (fix round 1)", async () => {
    await h.applyOp(set("test.prefs.n", 1), "you");
    await h.applyOp(set("test.prefs.n", 2), "agent:test");
    const asked: string[][] = [];
    h.setConflictChooser(async (c) => {
      asked.push(c.others.map((e) => e.by));
      // the first time, another program saves the same pref while the question is open
      if (asked.length === 1) outside(setPref("test.prefs.n", 9));
      return true;
    });
    await h.undo("you");
    expect(asked).toEqual([["agent:test"], ["agent:test", "outside"]]);
    // Undo Both on the second question: all three taken back, as one write
    expect(prefs()).toBeUndefined();
  });

  it("undoing an outside change asks first when a later change of yours would go with it, even on another value", async () => {
    outside(setPref("test.prefs.o", 1));
    await h.applyOp(set("test.prefs.mine", 1), "you");
    const asked: number[] = [];
    h.setConflictChooser(async (c) => {
      asked.push(c.others.length);
      return false;
    });
    await h.undo("others");
    expect(asked).toEqual([1]);
    expect(prefs()).toEqual({ "test.prefs.o": 1, "test.prefs.mine": 1 });
  });

  // #282 fix round 1: the outside change's undo puts its whole document from before back, yours
  // included, so undoing yours alone would leave that undo putting yours back unasked (or, now,
  // never possible while yours stays undone): Undo asks, as it does for a later change
  it("your undo of another value asks about a later outside change: its undo would put yours back", async () => {
    await h.applyOp(set("test.prefs.seed", 0), "you"); // prefs exists: the next touches one key
    await h.applyOp(set("test.prefs.mine", 1), "you");
    outside(setPref("test.prefs.o", 1));
    const asked: unknown[] = [];
    h.setConflictChooser(async (c) => {
      asked.push(c);
      return false;
    });
    await h.undo();
    expect(asked).toHaveLength(1);
    expect(prefs()).toEqual({ "test.prefs.seed": 0, "test.prefs.mine": 1, "test.prefs.o": 1 });
  });

  it("an outside change's redo is refused once you changed anything since its undo", async () => {
    outside(setPref("test.prefs.o", 1));
    await h.undo("others");
    await h.applyOp(set("test.prefs.mine", 1), "you");
    const before = calls.length;
    await h.redo("others");
    expect(calls.length).toBe(before);
    expect(store.useStore.getState().toasts.at(-1)?.tone).toBe("bad");
  });
});

// ---- Task 18 fix round 1 ----

describe("what an undo writes decides its conflicts (fix round 1)", () => {
  beforeEach(open);
  const key = (k: string, value: number): OperationCall => ({
    type: "setKeyframe",
    payload: { clip: "c1", path: ["props", "w"], key: k, frame: k === "k1" ? 0 : 5, value },
  });
  const ask = () => {
    const asked = vi.fn(async () => false);
    h.setConflictChooser(asked);
    return asked;
  };

  /** Opens DOC with c1 changed by `edit` first. */
  function openWith(edit: (c1: Record<string, unknown>) => void) {
    const d = structuredClone(DOC) as unknown as { tracks: { clips: Record<string, unknown>[] }[] };
    edit(d.tracks[0]?.clips[0] as Record<string, unknown>);
    file = `${JSON.stringify(d, null, 2)}\n`;
    h.gatePayload(payload({ reason: "open", writes: 0 }), deliver);
  }

  it("two keys of one prop: your undo puts back the whole prop, so it asks about the agent's key", async () => {
    openWith((c) => {
      c.props = {
        w: {
          keyframes: [
            { id: "k1", frame: 0, value: 10 },
            { id: "k2", frame: 5, value: 20 },
          ],
        },
        h: 1,
      };
    });
    await h.applyBatch([key("k1", 50)], { by: "you" });
    await h.applyBatch([key("k2", 70)], { by: "agent:test" });
    const asked = ask();
    await h.undo("you");
    expect(asked).toHaveBeenCalledTimes(1);
    expect(writes).toBe(2);
  });

  it("your added track, then the agent's clip in it: your undo asks, and Keep Both keeps the clip (fix round 2)", async () => {
    await h.applyBatch(
      [{ type: "addTrack", payload: { track: { name: "Mine", kind: "visual" } } }],
      {
        by: "you",
      },
    );
    const tid = disk().tracks.at(-1)?.id as string;
    await h.applyBatch(
      [
        {
          type: "addClip",
          payload: { track: tid, clip: { component: "Rect", from: 0, duration: 5, props: {} } },
        },
      ],
      { by: "agent:test" },
    );
    const asked = ask();
    await h.undo("you");
    expect(asked).toHaveBeenCalledTimes(1);
    expect(disk().tracks.find((t) => t.id === tid)?.clips).toHaveLength(1);
  });

  it("your removed track's redo is refused once the agent put a clip in it after the undo (fix round 2)", async () => {
    await h.applyBatch([{ type: "removeTrack", payload: { track: "t1" } }], { by: "you" });
    await h.undo("you");
    await h.applyBatch(
      [
        {
          type: "addClip",
          payload: { track: "t1", clip: { component: "Rect", from: 50, duration: 5, props: {} } },
        },
      ],
      { by: "agent:test" },
    );
    await h.redo("you");
    expect(disk().tracks.find((t) => t.id === "t1")?.clips).toHaveLength(3);
    expect(store.useStore.getState().toasts.at(-1)?.text).toBe(
      "Couldn't redo “Remove Track”: undo test's “Add Clip” first",
    );
  });

  it("a split, then the other track's change to the same clip: your undo asks", async () => {
    await h.applyBatch([{ type: "splitClip", payload: { clip: "c1", at: 5 } }], { by: "you" });
    await h.applyBatch(
      [{ type: "setProp", payload: { clip: "c1", path: ["props", "h"], value: 9 } }],
      {
        by: "agent:test",
      },
    );
    const asked = ask();
    await h.undo("you");
    expect(asked).toHaveBeenCalledTimes(1);
    expect(clip(disk(), "c1").props.h).toBe(9);
  });

  it("an object value: your undo of one member asks about the agent's change to another", async () => {
    // a project component with an object prop, known to main and the page alike
    const Box = defineComponent<unknown>({
      name: "Box",
      props: { o: p.object({ a: p.number(), b: p.number() }) },
      draw: () => {},
    });
    table = new Map([["Box", Box]]);
    // the same module instance the history reads (the modules were reset for this test)
    (await import("../../src/ui/page-components.js")).setPageComponents(table);
    openWith((c) => {
      c.component = "Box";
      c.props = { o: { a: 1, b: 1 } };
    });
    const o = (v: object): OperationCall => ({
      type: "setProp",
      payload: { clip: "c1", path: ["props", "o"], value: v },
    });
    await h.applyBatch([o({ a: 2, b: 1 })], { by: "you" });
    await h.applyBatch([o({ a: 2, b: 5 })], { by: "agent:test" });
    const asked = ask();
    await h.undo("you");
    expect(asked).toHaveBeenCalledTimes(1);
    expect((clip(disk(), "c1").props as Record<string, unknown>).o).toEqual({ a: 2, b: 5 });
  });

  it("a nudge, the agent's move of the same clip, a nudge: no merge, and Ctrl+Z at the first follows the agent's move (#282)", async () => {
    await h.applyBatch([move("c1", 1)], { by: "you", merge: "c1.from" });
    await h.applyBatch([move("c1", 5)], { by: "agent:test" });
    await h.applyBatch([move("c1", 6)], { by: "you", merge: "c1.from" });
    expect(h.historyEntries().map((e) => e.by)).toEqual(["you", "agent:test", "you"]);
    await h.undo("you");
    expect(clip(disk(), "c1").from).toBe(5);
    // moves add up: your first nudge (+1) goes, the agent's (+4) stays, no question
    const asked = ask();
    await h.undo("you");
    expect(asked).not.toHaveBeenCalled();
    expect(clip(disk(), "c1").from).toBe(4);
  });

  it("merging is timed from when each change was asked, not answered", async () => {
    const now = vi.spyOn(Date, "now");
    let answer: () => void = () => {};
    const bridge = window.kinetic.project as unknown as { applyBatch: typeof main };
    now.mockReturnValue(1000);
    await h.applyBatch([move("c1", 1)], { by: "you", merge: "c1.from" });
    bridge.applyBatch = vi.fn(
      (b: OperationCall[], m: ProjectBatchMeta) =>
        new Promise((resolve) => (answer = () => resolve(main(b, m)))),
    ) as never;
    now.mockReturnValue(1900); // asked within 1 s ...
    const second = h.applyBatch([move("c1", 2)], { by: "you", merge: "c1.from" });
    await Promise.resolve();
    await Promise.resolve();
    now.mockReturnValue(2500); // ... answered after it
    answer();
    await second;
    expect(h.historyEntries()).toHaveLength(1);
  });

  it("an undo of both tracks records both authors for crash reports", async () => {
    await h.applyBatch([setW("c1", 5)], { by: "you" });
    await h.applyBatch([setW("c1", 9)], { by: "agent:test" });
    h.setConflictChooser(async () => true);
    await h.undo("you");
    expect(metas.at(-1)).toMatchObject({
      by: "agent:test",
      step: "undo",
      authors: ["agent:test", "you"],
    });
  });
});

describe("the optimistic view never waits for an answer (fix round 1)", () => {
  beforeEach(open);
  /** Main answers nothing until the test lets it; from then on, each batch at once, in order. */
  function holdAnswers(): () => void {
    const waiting: (() => void)[] = [];
    let held = true;
    const bridge = window.kinetic.project as unknown as { applyBatch: typeof main };
    bridge.applyBatch = vi.fn((b: OperationCall[], m: ProjectBatchMeta) =>
      held ? new Promise((resolve) => waiting.push(() => resolve(main(b, m)))) : main(b, m),
    ) as never;
    return () => {
      held = false;
      for (const go of waiting.splice(0)) go();
    };
  }

  it.each([
    ["you", "you"],
    ["agent:editor", "others"],
  ] as const)(
    "accepts Undo of the first edit by %s before the answer (#274)",
    async (by, track) => {
      const release = holdAnswers();
      const edit = h.applyBatch([move("c1", 5)], { by });
      await Promise.resolve();
      expect(h.canUndo(track)).toBe(true);
      expect(h.canUndo(track === "you" ? "others" : "you")).toBe(false);
      expect(h.historyEntries()).toHaveLength(0);
      const undo = h.undo(track);
      release();
      await Promise.all([edit, undo]);
      expect(clip(disk(), "c1").from).toBe(0);
      expect(h.canRedo(track)).toBe(true);
    },
  );

  it.each(["refused", "unchanged", "rejected"])(
    "never undoes an older edit when the next write is %s (#274)",
    async (answer) => {
      await h.applyBatch([move("c1", 4)], { by: "you" });
      if (answer === "refused") refuseNext = { key: "project.write.hasErrors" };
      if (answer === "rejected")
        vi.mocked(window.kinetic.project.applyBatch).mockRejectedValueOnce(new Error("closed"));
      const edit = h.applyBatch([move("c1", answer === "unchanged" ? 4 : 5)], { by: "you" });
      await Promise.allSettled([edit, h.undo()]);
      expect(clip(disk(), "c1").from).toBe(4);
      expect(h.canUndo()).toBe(true);
      expect(h.canRedo()).toBe(false);
    },
  );

  it("queues two presses behind two writes and accepts a new edit behind Undo (#274)", async () => {
    const release = holdAnswers();
    const first = h.applyBatch([move("c1", 3)], { by: "you" });
    const second = h.applyBatch([move("c1", 4)], { by: "you" });
    const take = h.undo();
    expect(h.canUndo()).toBe(true);
    const both = h.undo();
    const again = h.applyBatch([move("c1", 5)], { by: "you" });
    expect(h.canUndo()).toBe(true);
    const last = h.undo();
    release();
    await Promise.all([first, second, take, both, again, last]);
    expect(clip(disk(), "c1").from).toBe(0);
    expect(metas.map((m) => m.step)).toEqual([
      "change",
      "change",
      "undo",
      "undo",
      "change",
      "undo",
    ]);
  });

  it("a queued Undo cannot cross into another project (#274)", async () => {
    const release = holdAnswers();
    const edit = h.applyBatch([move("c1", 4)], { by: "agent:editor" });
    const undo = h.undo("others");
    h.clearHistory();
    open();
    expect(h.canUndo("others")).toBe(false);
    h.recordOutside({
      write: 1,
      exact: { before: "old", after: "new" },
      inverse: [move("c1", 2)],
      touched: [{ clip: "c1", path: ["from"] }],
    });
    release();
    await Promise.all([edit, undo]);
    expect(h.canUndo("others")).toBe(true);
    expect(metas).toHaveLength(0);
  });

  it("disables Undo again after a claimed first write is refused (#274)", async () => {
    const release = holdAnswers();
    const seen: boolean[] = [];
    const off = h.subscribeHistory(() => seen.push(h.canUndo()));
    refuseNext = { key: "project.write.hasErrors" };
    const write = h.applyBatch([move("c1", 4)], { by: "you" });
    expect(seen.at(-1)).toBe(true);
    const undo = h.undo();
    release();
    await Promise.all([write, undo]);
    off();
    expect(seen.at(-1)).toBe(false);
  });

  it("rapid nudges show each step before any answer", () => {
    holdAnswers();
    for (const from of [1, 2, 3]) {
      void h.applyBatch([move("c1", from)], { by: "you", merge: "c1.from" });
      expect(clip(shown(), "c1").from).toBe(from);
    }
    expect(writes).toBe(0);
  });

  it("a commit after a drag never shows the undragged document", async () => {
    const release = holdAnswers();
    const froms: number[] = [];
    const off = store.useStore.subscribe((s) => {
      const c = (s.project?.load.project as Doc | undefined)?.tracks[0]?.clips[1];
      if (c) froms.push(c.from);
    });
    const g = h.beginGesture();
    for (let i = 1; i <= 5; i++) h.previewGesture(g, [move("c2", 20 + i)]);
    const done = h.commitGesture(g, { by: "you" });
    // anything that redraws before main answers (here an empty batch) shows the dragged clip
    void h.applyBatch([], { by: "you" });
    release();
    await done;
    off();
    expect(froms).toEqual(froms.filter((f) => f !== 20));
    expect(clip(shown(), "c2").from).toBe(25);
  });

  it("a previewed addClip keeps one id from the first preview to the write", async () => {
    const add: OperationCall = {
      type: "addClip",
      payload: { track: "t1", clip: { component: "Rect", from: 100, duration: 5, props: {} } },
    };
    const g = h.beginGesture();
    h.previewGesture(g, [add]);
    const first = shown().tracks[0]?.clips[2]?.id;
    h.previewGesture(g, [add]);
    expect(shown().tracks[0]?.clips[2]?.id).toBe(first);
    await h.commitGesture(g, { by: "you" });
    expect(disk().tracks[0]?.clips[2]?.id).toBe(first);
  });
});

describe("applyBatchResult: a batch that answers the shared shapes (Task 30)", () => {
  beforeEach(open);
  const toasts = () => store.useStore.getState().toasts;

  it("answers the ChangeResult of a written change, recorded as its author", async () => {
    const r = await h.applyBatchResult([move("c1", 50)], { by: "extension:ext" });
    expect(r).toMatchObject({
      ok: true,
      result: { applied: 1, changed: [{ id: "c1", name: "c1" }], created: [] },
    });
    expect(clip(disk(), "c1").from).toBe(50);
    expect(h.historyEntries().map((e) => [e.by, e.track])).toEqual([["extension:ext", "you"]]);
  });

  it("names what it created, with the ids main wrote", async () => {
    const r = await h.applyBatchResult(
      [
        {
          type: "addClip",
          payload: { track: "t1", clip: { component: "Rect", from: 100, duration: 5, props: {} } },
        },
      ],
      { by: "extension:ext" },
    );
    if (!r.ok) throw new Error(r.refusal.message);
    const made = r.result.created.map((x) => x.id);
    expect(made).toHaveLength(1);
    expect(disk().tracks[0]?.clips.map((c) => c.id)).toContain(made[0]);
  });

  it("a change refused on the page never reaches main: its refusal, no toast, no entry", async () => {
    const r = await h.applyBatchResult([move("nope", 5)], { by: "extension:ext" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.refusal.code).toBe("clip.notFound");
    expect(calls).toEqual([]);
    expect(toasts()).toEqual([]);
    expect(h.historyEntries()).toHaveLength(0);
    expect(clip(shown(), "c1").from).toBe(0);
  });

  it("in a batch, the refusal says which call (from 0)", async () => {
    const r = await h.applyBatchResult([move("c1", 50), move("nope", 5)], {
      by: "extension:ext",
    });
    expect(r).toMatchObject({ ok: false, refusal: { code: "clip.notFound", index: 1 } });
    if (!r.ok) expect(r.refusal.message).toMatch(/^Change 2 of 2 \(moveClip\)/);
    expect(clip(shown(), "c1").from).toBe(0);
  });

  it("main's refusal: its key as the code and its reason as the message", async () => {
    refuseNext = { key: "project.write.hasErrors" };
    const r = await h.applyBatchResult([move("c1", 50)], { by: "extension:ext" });
    expect(r).toEqual({
      ok: false,
      refusal: { code: "project.write.hasErrors", message: "refused for the test" },
    });
    expect(clip(shown(), "c1").from).toBe(0);
  });

  it("a batch that changes nothing: applied, nothing to verify, no entry", async () => {
    const r = await h.applyBatchResult([move("c1", 0)], { by: "extension:ext" });
    expect(r).toMatchObject({
      ok: true,
      result: { applied: 1, changed: [], verify: { kind: "none" } },
    });
    expect(h.historyEntries()).toHaveLength(0);
  });

  it("a change the disk kept unsaved still answers its result", async () => {
    refuseNext = { key: "project.write.diskFull" };
    const r = await h.applyBatchResult([move("c1", 50)], { by: "extension:ext" });
    expect(r).toMatchObject({ ok: true, result: { changed: [{ id: "c1" }] } });
    expect(h.unsavedCount()).toBe(1);
  });
});

describe("the conflict question names both edits (copy round, release 3)", () => {
  /** DOC with c1 named "Title", opened. */
  function openNamed() {
    const d = structuredClone(DOC) as unknown as { tracks: { clips: Record<string, unknown>[] }[] };
    const c1 = d.tracks[0]?.clips[0] as Record<string, unknown>;
    c1.name = "Title";
    file = `${JSON.stringify(d, null, 2)}\n`;
    h.gatePayload(payload({ reason: "open", writes: 0 }), deliver);
  }
  const opacity = (value: number): OperationCall => ({
    type: "setProp",
    payload: { clip: "c1", path: ["transform", "opacity"], value },
  });
  /** The question Undo asks (`track`), as the dialog shows it; Cancel answers it. */
  async function question(track: "you" | "others") {
    const { conflictQuestion } = await import("../../src/ui/commands/defaults.js");
    let asked: ReturnType<typeof conflictQuestion> | undefined;
    h.setConflictChooser(async (c) => {
      asked = conflictQuestion(c, shown());
      return false;
    });
    await h.undo(track);
    return asked;
  }
  beforeEach(openNamed);

  it("yours, then an agent's: the title names both, the body who changed what after whom", async () => {
    await h.applyOp(opacity(0.5), "you");
    await h.applyOp(opacity(0.2), "agent:Claude");
    expect(await question("you")).toEqual({
      title: "Undo “Change Opacity” and Claude's “Change Opacity”?",
      body: "Claude changed Opacity of “Title” after you. Undoing yours also undoes Claude's.",
      action: "Undo Both",
      cancel: "Cancel",
    });
  });

  it("a marker without a name is told by where it was last, in the user's time format", async () => {
    const open = () => {
      file = JSON.stringify({ ...DOC, markers: [{ id: "mk_1", frame: 45 }] });
      h.gatePayload(payload({ reason: "open", writes: 0 }), deliver);
    };
    const move = (frame: number) => ({ type: "moveMarker", payload: { marker: "mk_1", frame } });
    const body = (time: string) =>
      `Claude changed Marker at ${time} after you. Undoing yours also undoes Claude's.`;
    open();
    await h.applyOp(move(90), "you");
    await h.applyOp({ type: "removeMarker", payload: { marker: "mk_1" } }, "agent:Claude");
    expect((await question("you"))?.body).toBe(body("3.00s"));
    const format = await import("../../src/ui/settings/time-format.js");
    vi.spyOn(format, "currentTimeFormat").mockReturnValue("timecode");
    open();
    await h.applyOp(move(90), "you");
    await h.applyOp(move(120), "agent:Claude");
    expect((await question("you"))?.body).toBe(body("00:00:04:00"));
  });

  it("an agent's, then yours: Undo Agent Change names the agent's first", async () => {
    await h.applyOp(opacity(0.5), "agent:Claude");
    await h.applyOp(opacity(0.2), "you");
    expect(await question("others")).toEqual({
      title: "Undo Claude's “Change Opacity” and your “Change Opacity”?",
      body: "You changed Opacity of “Title” after Claude. Undoing Claude's also undoes yours.",
      action: "Undo Both",
      cancel: "Cancel",
    });
  });

  it("three changes: the title counts the later ones, the button all of them", async () => {
    await h.applyOp(opacity(0.5), "you");
    await h.applyOp(opacity(0.2), "agent:Claude");
    await h.applyOp(setW("c1", 7), "agent:Claude");
    await h.applyOp(opacity(0.3), "agent:Claude");
    const q = await question("you");
    expect(q?.title).toBe("Undo “Change Opacity” and 2 later changes?");
    expect(q?.body).toBe(
      "Claude changed Opacity of “Title” after you. Undoing yours also undoes Claude's.",
    );
    expect(q?.action).toBe("Undo All 3");
  });

  it("another program's save after yours: named as another program", async () => {
    await h.applyOp(opacity(0.5), "you");
    const before = JSON.parse(file) as Record<string, unknown>;
    const doc = structuredClone(before) as unknown as Doc;
    (clip(doc, "c1") as Record<string, unknown>).transform = { opacity: 0.9 };
    file = `${JSON.stringify(doc, null, 2)}\n`;
    writes++;
    h.recordOutside({
      write: writes,
      inverse: [{ type: "replaceDocument", payload: { doc: before } }],
      touched: [{ clip: "c1", path: ["transform", "opacity"] }],
      exact: { before: "a".repeat(64), after: "b".repeat(64) },
    });
    expect(await question("you")).toEqual({
      title: "Undo “Change Opacity” and another program's save?",
      body: "Another program saved Opacity of “Title” to project.json after you. Undoing yours also undoes its save.",
      action: "Undo Both",
      cancel: "Cancel",
    });
  });

  /** An agent's change made as `kinetic apply` makes it: another process writes project.json
      and notes the agent, so the page records it with no calls, by what it touched. */
  function agentSaves(by: `agent:${string}`, opacityValue: number) {
    const before = JSON.parse(file) as Record<string, unknown>;
    const doc = structuredClone(before) as unknown as Doc;
    (clip(doc, "c1") as Record<string, unknown>).transform = { opacity: opacityValue };
    file = `${JSON.stringify(doc, null, 2)}\n`;
    writes++;
    h.recordOutside({
      write: writes,
      by,
      inverse: [{ type: "replaceDocument", payload: { doc: before } }],
      touched: [{ clip: "c1", path: ["transform", "opacity"] }],
      exact: { before: "a".repeat(64), after: "b".repeat(64) },
    });
  }

  it("an agent's kinetic apply after yours, with no label: named by the value it changed (fix 1: C1)", async () => {
    await h.applyOp(opacity(0.5), "you");
    agentSaves("agent:Claude", 0.9);
    expect(await question("you")).toEqual({
      title: "Undo “Change Opacity” and Claude's “Change Opacity”?",
      body: "Claude changed Opacity of “Title” after you. Undoing yours also undoes Claude's.",
      action: "Undo Both",
      cancel: "Cancel",
    });
  });

  it("Undo Agent Change on a kinetic apply you changed after names both (fix 1: C1)", async () => {
    agentSaves("agent:Claude", 0.9);
    await h.applyOp(opacity(0.2), "you");
    expect(await question("others")).toEqual({
      title: "Undo Claude's “Change Opacity” and your “Change Opacity”?",
      body: "You changed Opacity of “Title” after Claude. Undoing Claude's also undoes yours.",
      action: "Undo Both",
      cancel: "Cancel",
    });
  });

  it("kinetic apply without --as is an unnamed agent: no command name in a sentence (fix 1: I3)", async () => {
    await h.applyOp(opacity(0.5), "you");
    agentSaves("agent:kinetic apply", 0.9);
    expect(await question("you")).toEqual({
      title: "Undo “Change Opacity” and the agent's “Change Opacity”?",
      body: "An agent changed Opacity of “Title” after you. Undoing yours also undoes the agent's.",
      action: "Undo Both",
      cancel: "Cancel",
    });
  });

  it("an unnamed agent's change first, then yours (fix 1: I3)", async () => {
    agentSaves("agent:kinetic apply", 0.9);
    await h.applyOp(opacity(0.2), "you");
    expect(await question("others")).toEqual({
      title: "Undo the agent's “Change Opacity” and your “Change Opacity”?",
      body: "You changed Opacity of “Title” after an agent did. Undoing the agent's also undoes yours.",
      action: "Undo Both",
      cancel: "Cancel",
    });
  });

  it("a Redo a kinetic apply blocks names the agent's change by its value (fix 1: C1, I3)", async () => {
    await h.applyOp(opacity(0.5), "you");
    await h.undo("you");
    agentSaves("agent:Claude", 0.9);
    await h.redo("you");
    expect(store.useStore.getState().toasts.at(-1)?.text).toBe(
      "Couldn't redo “Change Opacity”: undo Claude's “Change Opacity” first",
    );
  });

  it("a Redo an unnamed agent's kinetic apply blocks says the agent's (fix 1: I3)", async () => {
    await h.applyOp(opacity(0.5), "you");
    await h.undo("you");
    agentSaves("agent:kinetic apply", 0.8);
    await h.redo("you");
    expect(store.useStore.getState().toasts.at(-1)?.text).toBe(
      "Couldn't redo “Change Opacity”: undo the agent's “Change Opacity” first",
    );
  });

  it("you change Logo's width, Claude's kinetic apply removes Logo: named from before, no nested quotes (re-review N1)", async () => {
    const d = structuredClone(DOC) as unknown as Doc;
    (clip(d, "c1") as Record<string, unknown>).name = "Logo";
    file = `${JSON.stringify(d, null, 2)}\n`;
    h.gatePayload(payload({ reason: "open", writes: 0 }), deliver);
    await h.applyOp(setW("c1", 7), "you");
    // Claude deletes the Logo from another process; main tells the save, then the reload
    const before = JSON.parse(file) as Record<string, unknown>;
    const after = structuredClone(before) as unknown as Doc;
    after.tracks[0]!.clips = after.tracks[0]!.clips.filter((c) => c.id !== "c1");
    file = `${JSON.stringify(after, null, 2)}\n`;
    writes++;
    const r = applyBatchToText(
      JSON.stringify(before),
      [{ type: "replaceDocument", payload: { doc: after } }],
      createOperationContext(),
    );
    if ("problem" in r) throw new Error(r.problem);
    h.recordOutside({
      write: writes,
      by: "agent:Claude",
      inverse: [{ type: "replaceDocument", payload: { doc: before } }],
      touched: r.touched,
      exact: { before: "a".repeat(64), after: "b".repeat(64) },
    });
    h.gatePayload(payload(), deliver);
    expect(clip(shown(), "c1")).toBeUndefined();
    const { historyRows } = await import("../../src/ui/panels/history/history-view.js");
    const { pageNames } = await import("../../src/ui/page-names.js");
    expect(historyRows(h.historyEntries(), pageNames()).map((row) => row.name)).toEqual([
      "Remove Clip Logo",
      "Change Width",
    ]);
    expect(await question("you")).toEqual({
      title: "Undo “Change Width” and Claude's “Remove Clip Logo”?",
      body: "Claude removed Clip “Logo” after you. Undoing yours also undoes Claude's.",
      action: "Undo Both",
      cancel: "Cancel",
    });
  });

  it("the History renders again when the component table arrives: rows name props by its titles (re-review N1)", async () => {
    const pc = await import("../../src/ui/page-components.js");
    const heard = vi.fn();
    const off = h.subscribeHistory(heard);
    pc.setPageComponents(new Map());
    expect(heard).toHaveBeenCalledTimes(1);
    pc.setPageComponents(pc.pageComponents());
    expect(heard).toHaveBeenCalledTimes(1);
    off();
  });

  it("your earlier row keeps the removed clip's titles when an agent removes it in Kinetic (re-review N1)", async () => {
    await h.applyOp(setW("c1", 7), "you");
    await h.applyOp({ type: "removeClip", payload: { clip: "c1" } }, "agent:Claude");
    const { historyRows } = await import("../../src/ui/panels/history/history-view.js");
    const { pageNames } = await import("../../src/ui/page-names.js");
    expect(historyRows(h.historyEntries(), pageNames()).map((row) => row.name)).toEqual([
      "Remove Clip Title",
      "Change Width",
    ]);
  });

  /** Claude's `kinetic apply` from another process: `edit` changes a copy of the file's
      document; main tells the save (touched as main works it out), then the reload arrives. */
  function claudeSaves(edit: (d: Doc) => void) {
    const before = JSON.parse(file) as Record<string, unknown>;
    const after = structuredClone(before) as unknown as Doc;
    edit(after);
    file = `${JSON.stringify(after, null, 2)}\n`;
    writes++;
    const r = applyBatchToText(
      JSON.stringify(before),
      [{ type: "replaceDocument", payload: { doc: after } }],
      createOperationContext(),
    );
    if ("problem" in r) throw new Error(r.problem);
    h.recordOutside({
      write: writes,
      by: "agent:Claude",
      inverse: [{ type: "replaceDocument", payload: { doc: before } }],
      touched: r.touched,
      exact: { before: "a".repeat(64), after: "b".repeat(64) },
    });
    h.gatePayload(payload(), deliver);
  }
  const rows = async () => {
    const { historyRows } = await import("../../src/ui/panels/history/history-view.js");
    const { pageNames } = await import("../../src/ui/page-names.js");
    return historyRows(h.historyEntries(), pageNames()).map((row) => row.name);
  };
  const removeC1: OperationCall = { type: "removeClip", payload: { clip: "c1" } };

  it("an agent removes the clip in Kinetic: its row names it, the body says removed (fix 3: m2, m3)", async () => {
    await h.applyOp(setW("c1", 7), "you");
    await h.applyOp(removeC1, "agent:Claude");
    expect(await rows()).toEqual(["Remove Clip Title", "Change Width"]);
    expect(await question("you")).toEqual({
      title: "Undo “Change Width” and Claude's “Remove Clip Title”?",
      body: "Claude removed Clip “Title” after you. Undoing yours also undoes Claude's.",
      action: "Undo Both",
      cancel: "Cancel",
    });
  });

  it("you remove the clip after an agent changed it: Undo Agent Change says you removed it (fix 3: m2)", async () => {
    await h.applyOp(setW("c1", 7), "agent:Claude");
    await h.applyOp(removeC1, "you");
    expect(await question("others")).toEqual({
      title: "Undo Claude's “Change Width” and your “Remove Clip Title”?",
      body: "You removed Clip “Title” after Claude. Undoing Claude's also undoes yours.",
      action: "Undo Both",
      cancel: "Cancel",
    });
  });

  it("Claude's save adds back the clip you removed: the body says added (fix 3: m2)", async () => {
    const removed = clip(disk(), "c1");
    await h.applyOp(removeC1, "you");
    claudeSaves((d) => {
      d.tracks[0]!.clips.unshift(structuredClone(removed));
    });
    expect(await rows()).toEqual(["Add Clip Title", "Remove Clip Title"]);
    expect(await question("you")).toEqual({
      title: "Undo “Remove Clip Title” and Claude's “Add Clip Title”?",
      body: "Claude added Clip “Title” after you. Undoing yours also undoes Claude's.",
      action: "Undo Both",
      cancel: "Cancel",
    });
  });

  it("a later change that renamed the clip: row and body use the name from the time of the change (fix 3: m4)", async () => {
    await h.applyOp(opacity(0.5), "you");
    claudeSaves((d) => {
      const c = clip(d, "c1") as Record<string, unknown>;
      c.name = "Banner";
      c.transform = { opacity: 0.9 };
    });
    expect(await rows()).toEqual(["Change Clip Title", "Change Opacity"]);
    expect(await question("you")).toEqual({
      title: "Undo “Change Opacity” and Claude's “Change Clip Title”?",
      body: "Claude changed Opacity of “Title” after you. Undoing yours also undoes Claude's.",
      action: "Undo Both",
      cancel: "Cancel",
    });
  });

  it("an entry's naming data holds only the clips it names, in Kinetic and from another process (fix 3: S1)", async () => {
    await h.applyOp(setW("c1", 7), "you");
    claudeSaves((d) => {
      (clip(d, "c1") as Record<string, unknown>).transform = { opacity: 0.9 };
    });
    await h.applyOp(removeC1, "agent:Claude");
    const kept = h.historyEntries().map((e) => JSON.stringify(e.before ?? null));
    expect(kept).toHaveLength(3);
    for (const k of kept) {
      expect(k).toContain('"c1"');
      expect(k).toContain('"Title"');
      expect(k).not.toContain('"c2"');
      expect(k).not.toContain('"props"');
    }
  });

  it("a Redo the other track blocks names both changes", async () => {
    await h.applyOp(opacity(0.5), "you");
    await h.undo("you");
    await h.applyOp(opacity(0.2), "agent:Claude");
    await h.redo("you");
    expect(store.useStore.getState().toasts.at(-1)?.text).toBe(
      "Couldn't redo “Change Opacity”: undo Claude's “Change Opacity” first",
    );
  });
});

describe("History naming data stays bounded (fix 3: S1)", () => {
  it("1,000 entries on a large project keep a few hundred bytes each, not the document", async () => {
    const d = structuredClone(DOC) as unknown as Doc;
    const big = "x".repeat(1500);
    d.tracks[0]!.clips = Array.from({ length: 20 }, (_, i) => ({
      id: `c${i}`,
      component: "Rect",
      from: i * 10,
      duration: 10,
      props: { w: 1, h: 1, note: big } as never,
    }));
    file = `${JSON.stringify(d, null, 2)}\n`;
    h.gatePayload(payload({ reason: "open", writes: 0 }), deliver);
    expect(file.length).toBeGreaterThan(25_000);
    for (let i = 0; i < 1000; i++) {
      await h.applyOp(setW(`c${i % 20}`, i + 2), "you");
      // main's reload after each write: a fresh document, sharing nothing with the last
      if (i % 10 === 9) h.gatePayload(payload(), deliver);
    }
    const sizes = h.historyEntries().map((e) => JSON.stringify(e.before ?? null).length);
    expect(sizes).toHaveLength(1000);
    expect(Math.max(...sizes)).toBeLessThan(300);
    expect(sizes.reduce((a, b) => a + b, 0)).toBeLessThan(300_000);
    // 1,000 writes through the real history take seconds; a slow CI disk or Windows runner more
  }, 30_000);
});

describe("an agent's request is one group: Undo Agent Change takes it back whole (#289)", () => {
  /** An agent's `kinetic apply` of `prefs` for `request`, told as main tells a noted save. */
  function agentSave(prefsNow: Record<string, unknown>, by: `agent:${string}`, request?: string) {
    const before = Buffer.from(file);
    const doc = JSON.parse(file) as { prefs?: Record<string, unknown> };
    doc.prefs = { ...doc.prefs, ...prefsNow };
    file = `${JSON.stringify(doc, null, 2)}\n`;
    const c = outsideChangeOf(before, Buffer.from(file), true);
    if (!c) throw new Error("no change");
    writes++;
    h.recordOutside({
      write: writes,
      inverse: c.inverse,
      touched: c.touched,
      exact: { before: `h${writes - 1}`, after: `h${writes}` },
      by,
      ...(request ? { request } : {}),
    });
  }
  const undoWrites = () => metas.filter((m) => m.step === "undo").length;
  // a whole document (main reads only those), with prefs, so each step touches its own key
  async function seed() {
    file = `${JSON.stringify({ ...DOC, assets: [] }, null, 2)}\n`;
    h.gatePayload(payload({ reason: "open", writes: 0 }), deliver);
    await h.applyOp(set("test.prefs.seed", 0), "you");
  }

  it("requestGroups: a run of one agent's request, yours between its steps, another's ends it", async () => {
    await seed();
    agentSave({ "test.prefs.a": 1 }, "agent:Claude", "r1");
    await h.applyOp(set("test.prefs.mine", 1), "you");
    agentSave({ "test.prefs.b": 1 }, "agent:Claude", "r1");
    agentSave({ "test.prefs.c": 1 }, "agent:Other", "r1");
    agentSave({ "test.prefs.d": 1 }, "agent:Claude", "r1");
    agentSave({ "test.prefs.e": 1 }, "agent:Claude");
    agentSave({ "test.prefs.f": 1 }, "agent:Claude");
    const groups = h.requestGroups(h.historyEntries());
    expect(groups.map((g) => [g.by, g.request, g.steps.length])).toEqual([
      ["agent:Claude", "r1", 2],
      ["agent:Other", "r1", 1],
      ["agent:Claude", "r1", 1],
      ["agent:Claude", undefined, 1],
      ["agent:Claude", undefined, 1],
    ]);
  });

  it("three steps of one request: one Undo Agent Change undoes all three in one write", async () => {
    await seed();
    agentSave({ "test.prefs.a": 1 }, "agent:Claude", "r1");
    agentSave({ "test.prefs.b": 1 }, "agent:Claude", "r1");
    agentSave({ "test.prefs.c": 1 }, "agent:Claude", "r1");
    await h.undo("others");
    expect(undoWrites()).toBe(1);
    expect(prefs()).toEqual({ "test.prefs.seed": 0 });
    expect(h.canUndo("others")).toBe(false);
  });

  it("your edit between two steps on another value stays, unasked", async () => {
    await seed();
    agentSave({ "test.prefs.a": 1 }, "agent:Claude", "r1");
    agentSave({ "test.prefs.b": 1 }, "agent:Claude", "r1");
    await h.applyOp(set("test.prefs.mine", 1), "you");
    agentSave({ "test.prefs.c": 1 }, "agent:Claude", "r1");
    const asked = vi.fn(async () => true);
    h.setConflictChooser(asked);
    await h.undo("others");
    expect(asked).not.toHaveBeenCalled();
    expect(undoWrites()).toBe(1);
    expect(prefs()).toEqual({ "test.prefs.seed": 0, "test.prefs.mine": 1 });
  });

  it("your edit to a value step 1 wrote: Undo asks the existing question", async () => {
    await seed();
    agentSave({ "test.prefs.a": 1 }, "agent:Claude", "r1");
    agentSave({ "test.prefs.b": 1 }, "agent:Claude", "r1");
    await h.applyOp(set("test.prefs.a", 5), "you");
    agentSave({ "test.prefs.c": 1 }, "agent:Claude", "r1");
    const asked = vi.fn(async () => false);
    h.setConflictChooser(asked);
    await h.undo("others");
    expect(asked).toHaveBeenCalledOnce();
    expect(prefs()).toEqual({
      "test.prefs.seed": 0,
      "test.prefs.a": 5,
      "test.prefs.b": 1,
      "test.prefs.c": 1,
    });
  });

  it("another agent's write between steps: only the newest group is undone, never the other's", async () => {
    await seed();
    agentSave({ "test.prefs.a": 1 }, "agent:Claude", "r1");
    agentSave({ "test.prefs.o": 1 }, "agent:Other", "x");
    agentSave({ "test.prefs.b": 1 }, "agent:Claude", "r1");
    agentSave({ "test.prefs.c": 1 }, "agent:Claude", "r1");
    await h.undo("others");
    expect(undoWrites()).toBe(1);
    expect(prefs()).toEqual({ "test.prefs.seed": 0, "test.prefs.a": 1, "test.prefs.o": 1 });
    expect(
      h
        .historyEntries()
        .filter((e) => e.undoneSeq !== undefined)
        .map((e) => e.by),
    ).toEqual(["agent:Claude", "agent:Claude"]);
  });

  it("another agent's stale entry between steps ends the run too: Undo and the History agree", async () => {
    await seed();
    agentSave({ "test.prefs.a": 1 }, "agent:Claude", "r1");
    // another agent's code save, dropped from the code history's size at once: stale
    const w = window as unknown as { kinetic: Record<string, unknown> };
    w.kinetic.code = {
      apply: vi.fn(async () => ({
        undo: { kind: "write", file: "components/A.ts", text: "x".repeat(64), expect: "h" },
        touched: [{ file: "components/A.ts" }],
      })),
    };
    h.setCodeHistoryCap(8);
    await h.applyCodeChange(
      { kind: "write", file: "components/A.ts", text: "y", expect: "h0" },
      { by: "agent:Other" },
    );
    h.setCodeHistoryCap(undefined);
    expect(h.historyEntries().find((e) => e.by === "agent:Other")?.stale).toBe(true);
    agentSave({ "test.prefs.b": 1 }, "agent:Claude", "r1");
    agentSave({ "test.prefs.c": 1 }, "agent:Claude", "r1");
    const groups = h.requestGroups(h.historyEntries());
    expect(groups.map((g) => g.steps.length)).toEqual([1, 1, 2]);
    await h.undo("others");
    expect(prefs()).toEqual({ "test.prefs.seed": 0, "test.prefs.a": 1 });
  });

  it("entries without a request undo one by one, as before", async () => {
    await seed();
    agentSave({ "test.prefs.a": 1 }, "agent:Claude");
    agentSave({ "test.prefs.b": 1 }, "agent:Claude");
    await h.undo("others");
    expect(prefs()).toEqual({ "test.prefs.seed": 0, "test.prefs.a": 1 });
    await h.undo("others");
    expect(prefs()).toEqual({ "test.prefs.seed": 0 });
    expect(undoWrites()).toBe(2);
  });

  const redoWrites = () => metas.filter((m) => m.step === "redo").length;

  it("Redo Agent Change after its Undo gives the file back byte for byte, in one write", async () => {
    await seed();
    agentSave({ "test.prefs.a": 1 }, "agent:Claude", "r1");
    agentSave({ "test.prefs.b": 1 }, "agent:Claude", "r1");
    // step 3 writes a value step 1 wrote: the steps' own writes never refuse each other
    agentSave({ "test.prefs.a": 2 }, "agent:Claude", "r1");
    const done = file;
    await h.undo("others");
    expect(prefs()).toEqual({ "test.prefs.seed": 0 });
    await h.redo("others");
    expect(file).toBe(done);
    expect(redoWrites()).toBe(1);
    expect(h.canRedo("others")).toBe(false);
    // and it is one group again: Undo Agent Change takes it back whole
    await h.undo("others");
    expect(prefs()).toEqual({ "test.prefs.seed": 0 });
    expect(undoWrites()).toBe(2);
  });

  it("Redo Agent Change keeps a cancellable pair of request steps individually undoable", async () => {
    await seed();
    agentSave({ "test.prefs.seed": 1 }, "agent:test", "r1");
    agentSave({ "test.prefs.seed": 0 }, "agent:test", "r1");
    const last = h.historyEntries().at(-1);
    await h.applyOp(set("test.prefs.mine", 7), "you");
    await h.undo("others");
    await h.redo("others");
    expect(redoWrites()).toBe(1);
    await h.undoTo(last?.id ?? 0);
    expect(prefs()).toEqual({ "test.prefs.seed": 1, "test.prefs.mine": 7 });
  });

  it("your change to one step's value after the undo refuses the whole redo", async () => {
    await seed();
    agentSave({ "test.prefs.a": 1 }, "agent:Claude", "r1");
    agentSave({ "test.prefs.b": 1 }, "agent:Claude", "r1");
    agentSave({ "test.prefs.c": 1 }, "agent:Claude", "r1");
    await h.undo("others");
    await h.applyOp(set("test.prefs.b", 5), "you");
    const before = file;
    await h.redo("others");
    expect(file).toBe(before);
    expect(redoWrites()).toBe(0);
    expect(h.canRedo("others")).toBe(true);
    const toasts = store.useStore.getState().toasts;
    expect(toasts.at(-1)?.tone).toBe("bad");
    // Redo's own toast, naming your later change: not some other refusal
    expect(toasts.at(-1)?.text).toMatch(/^Couldn't redo “.+”: undo your “.+” first$/);
  });

  it("Redo Agent Change of steps without a request redoes one by one, as before", async () => {
    await seed();
    agentSave({ "test.prefs.a": 1 }, "agent:Claude");
    agentSave({ "test.prefs.b": 1 }, "agent:Claude");
    await h.undo("others");
    await h.undo("others");
    await h.redo("others");
    expect(prefs()).toEqual({ "test.prefs.seed": 0, "test.prefs.a": 1 });
    await h.redo("others");
    expect(prefs()).toEqual({ "test.prefs.seed": 0, "test.prefs.a": 1, "test.prefs.b": 1 });
    expect(redoWrites()).toBe(2);
  });
});
