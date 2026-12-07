/**
 * Editable Video settings (#107, plan Task 23 Part 1): the Settings dialog's Size and Frame Rate
 * rows change project.json's `settings` with `updateSettings` through the shared history. One
 * edit is one entry, which Undo takes back: a typed value, a run of arrow steps (merged), a
 * whole scrub (a gesture). A cancelled scrub writes nothing.
 */
import {
  applyBatchToText,
  createOperationContext,
  type OperationCall,
  seededContext,
} from "@kinetic/project";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectBatchMeta, ProjectPayload } from "../../src/shared/bridge.js";

type History = typeof import("../../src/ui/history.js");
type Store = typeof import("../../src/ui/store.js");
type Video = typeof import("../../src/ui/settings/video.js");

let file: string;
let writes: number;
let h: History;
let store: Store;
let video: Video;
let batches: OperationCall[][];

async function main(batch: OperationCall[], meta: ProjectBatchMeta) {
  batches.push(batch);
  const r = applyBatchToText(
    file,
    batch,
    seededContext(createOperationContext(null), meta.ids ?? []),
  );
  if ("problem" in r) return { problem: { key: "project.write.refused" }, reason: r.problem };
  file = r.text;
  writes++;
  return {
    inverse: r.inverse,
    touched: r.touched,
    write: writes,
    exact: { before: `h${writes - 1}`, after: `h${writes}` },
  };
}

const doc = () => ({
  schemaVersion: 3,
  settings: { width: 1920, height: 1080, fps: 30, durationFrames: 300, background: "#000000" },
  assets: [],
  tracks: [],
});
const payload = (over: Partial<ProjectPayload> = {}): ProjectPayload => ({
  dir: "/p",
  name: "p",
  load: { project: JSON.parse(file), componentCode: "", assets: [] },
  problems: [],
  changed: ["project.json"],
  reason: "open",
  prefs: {},
  writes,
  ...over,
});
const shown = () =>
  (store.useStore.getState().project?.load.project as { settings: Record<string, unknown> })
    ?.settings ?? {};
const onDisk = () => (JSON.parse(file) as { settings: Record<string, unknown> }).settings;

beforeEach(async () => {
  file = `${JSON.stringify(doc(), null, 2)}\n`;
  writes = 0;
  batches = [];
  vi.stubGlobal("window", {
    kinetic: {
      project: { applyBatch: vi.fn(main) },
      output: { append: vi.fn(async () => {}) },
    },
  });
  vi.resetModules();
  h = await import("../../src/ui/history.js");
  store = await import("../../src/ui/store.js");
  video = await import("../../src/ui/settings/video.js");
  h.gatePayload(payload({ writes: 0 }), (p) => store.useStore.getState().applyPayload(p));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a typed or stepped value", () => {
  it("is one updateSettings entry that Undo takes back", async () => {
    expect(await video.setVideoValue("width", 1280)).toBe(true);
    expect(batches).toEqual([[{ type: "updateSettings", payload: { width: 1280 } }]]);
    expect(onDisk().width).toBe(1280);
    expect(shown().width).toBe(1280);
    expect(h.historyEntries()).toHaveLength(1);
    expect(h.historyEntries()[0]?.track).toBe("you");
    await h.undo();
    expect(onDisk().width).toBe(1920);
    expect(shown().width).toBe(1920);
  });

  it("each of size and frame rate is its own setting", async () => {
    await video.setVideoValue("height", 720);
    await video.setVideoValue("fps", 60);
    expect(batches.map((b) => b[0]?.payload)).toEqual([{ height: 720 }, { fps: 60 }]);
    expect(h.historyEntries()).toHaveLength(2);
  });

  it("arrow steps in a quick run join one entry", async () => {
    await video.setVideoValue("fps", 31, "step");
    await video.setVideoValue("fps", 32, "step");
    await video.setVideoValue("fps", 33, "step");
    expect(h.historyEntries()).toHaveLength(1);
    await h.undo();
    expect(onDisk().fps).toBe(30);
  });

  it("the same value again writes nothing", async () => {
    await video.setVideoValue("width", 1920);
    expect(batches).toEqual([]);
    expect(h.historyEntries()).toHaveLength(0);
  });

  it("a size is always written whole and even, within the size bounds", async () => {
    await video.setVideoValue("width", 1281);
    expect(onDisk().width).toBe(1282);
    await video.setVideoValue("height", 3);
    expect(onDisk().height).toBe(16);
    await video.setVideoValue("height", 99999);
    expect(onDisk().height).toBe(7680);
    await video.setVideoValue("fps", 999);
    expect(onDisk().fps).toBe(240);
  });
});

describe("a scrub", () => {
  it("shows each move, writes once at the end, and is one entry", async () => {
    const s = video.startVideoScrub("width");
    s.move(1930);
    s.move(1940);
    expect(shown().width).toBe(1940);
    expect(batches).toEqual([]);
    expect(await s.end(true)).toBe(true);
    expect(batches).toEqual([[{ type: "updateSettings", payload: { width: 1940 } }]]);
    expect(h.historyEntries()).toHaveLength(1);
    await h.undo();
    expect(onDisk().width).toBe(1920);
  });

  it("cancelled (Esc, a lost pointer) writes nothing and shows the value from before", async () => {
    const s = video.startVideoScrub("fps");
    s.move(40);
    expect(shown().fps).toBe(40);
    await s.end(false);
    expect(shown().fps).toBe(30);
    expect(batches).toEqual([]);
    expect(h.historyEntries()).toHaveLength(0);
  });

  it("that ends where it started writes nothing", async () => {
    const s = video.startVideoScrub("fps");
    s.move(40);
    s.move(30);
    await s.end(true);
    expect(batches).toEqual([]);
    expect(h.historyEntries()).toHaveLength(0);
  });
});

describe("the field's handlers (what the kit's InlineNumber calls)", () => {
  /** The kit's order for a scrub: start, a commit per move, end. */
  it("a scrub through the handlers writes nothing until it ends, then once", async () => {
    const f = video.videoFieldHandlers("fps");
    f.onGestureStart();
    f.onCommit(31, "scrub");
    f.onCommit(35, "scrub");
    expect(batches).toEqual([]);
    expect(shown().fps).toBe(35);
    await f.onGestureEnd(true);
    expect(batches).toEqual([[{ type: "updateSettings", payload: { fps: 35 } }]]);
    expect(h.historyEntries()).toHaveLength(1);
  });

  it("a cancelled scrub (the kit commits the start value again, then ends false) writes nothing", async () => {
    const f = video.videoFieldHandlers("width");
    f.onGestureStart();
    f.onCommit(1940, "scrub");
    f.onCommit(1920, "scrub");
    await f.onGestureEnd(false);
    expect(batches).toEqual([]);
    expect(shown().width).toBe(1920);
    expect(h.historyEntries()).toHaveLength(0);
  });

  it("after a scrub, a commit is a plain edit again", async () => {
    const f = video.videoFieldHandlers("fps");
    f.onGestureStart();
    f.onCommit(31, "scrub");
    await f.onGestureEnd(true);
    await f.onCommit(40, "typed");
    expect(batches).toHaveLength(2);
    expect(h.historyEntries()).toHaveLength(2);
  });

  it("a typed value never joins a run of steps: each is its own entry", async () => {
    const f = video.videoFieldHandlers("fps");
    await f.onCommit(31, "step");
    await f.onCommit(32, "step");
    await f.onCommit(50, "typed");
    await f.onCommit(60, "typed");
    expect(h.historyEntries()).toHaveLength(3);
    await h.undo();
    expect(onDisk().fps).toBe(50);
  });
});

describe("the rows", () => {
  const html = () =>
    renderToStaticMarkup(
      createElement(video.VideoRows, {
        facts: video.videoFacts(store.useStore.getState().project, "frames"),
      }),
    );

  it("Size, Frame Rate and Length are editable; Background stays read-only", () => {
    const out = html();
    // size: two compact fields (Width, Height) named by their row; fps: one; length: one
    expect(out.match(/role="spinbutton"/g)).toHaveLength(4);
    // the boxes' names are their accessible names only (the row's label is the one shown)
    expect(out).toMatch(/class="k-inline-num-name k-visually-hidden"[^>]*>Width</);
    expect(out).toMatch(/class="k-inline-num-name k-visually-hidden"[^>]*>Height</);
    expect(out).toMatch(/class="k-inline-num-name k-visually-hidden"[^>]*>Frame Rate</);
    expect(out.match(/data-readonly/g)).toHaveLength(1);
    // the editable rows say where a change goes: the project's undo history
    expect(out.match(/data-badge="history"/g)).toHaveLength(3);
    // Length: the two choices, the set one chosen, and the time box beside them
    expect(out).toContain("Match Length to Final Clip");
    expect(out).toContain("Set a Length");
  });

  it("no project open: no rows", () => {
    store.useStore.getState().closeProject();
    expect(html()).toBe("");
  });
});

describe("the length (#273)", () => {
  it("Match length to final clip is one entry; Undo puts the set length back", async () => {
    expect(await video.setLengthMode("fit")).toBe(true);
    expect(batches).toEqual([[{ type: "updateSettings", payload: { durationFrames: "fit" } }]]);
    expect(onDisk().durationFrames).toBe("fit");
    // no clips: 0 frames long
    expect(store.useStore.getState().project?.length).toBe(0);
    await h.undo();
    expect(onDisk().durationFrames).toBe(300);
  });

  it("Set a length starts from the length it has now (at least 1 frame)", async () => {
    await video.setLengthMode("fit");
    await video.setLengthMode("set");
    expect(onDisk().durationFrames).toBe(1);
    expect(h.historyEntries()).toHaveLength(2);
  });

  it("the time box sets a length in frames, one entry; the same mode again writes nothing", async () => {
    await video.setVideoValue("durationFrames", 450);
    expect(onDisk().durationFrames).toBe(450);
    await video.setLengthMode("set");
    expect(h.historyEntries()).toHaveLength(1);
  });

  it("the mode follows the document: set, then matching the final clip", async () => {
    expect(video.lengthModeIn(store.useStore.getState().project)).toBe("set");
    await video.setLengthMode("fit");
    expect(video.lengthModeIn(store.useStore.getState().project)).toBe("fit");
  });

  it("a typed length: a bare number is the box's unit; any time is read", () => {
    expect(video.parseLength("12.5", 30, "seconds")).toBe(375);
    expect(video.parseLength("300", 30, "frames")).toBe(300);
    expect(video.parseLength("2s", 30, "frames")).toBe(60);
    expect(video.parseLength("0:01.15", 30, "seconds")).toBe(45);
    expect(video.parseLength("long", 30, "seconds")).toBeUndefined();
  });
});

describe("in Settings' window (review I1, I2)", () => {
  it("Settings' Ctrl+Z takes back a Video edit made there, and only that", async () => {
    const u = await import("../../src/ui/settings/undo.js");
    await video.setVideoValue("width", 1280);
    expect(shown().width).toBe(1280);
    expect((await u.undoSetting()).skipped).toEqual([]);
    expect(onDisk().width).toBe(1920);
    expect(shown().width).toBe(1920);
    expect(u.canUndoSetting()).toBe(false);
    u.clearSettingsUndo();
  });

  it("a run of arrow steps the history joined is one entry of Settings' undo too", async () => {
    const u = await import("../../src/ui/settings/undo.js");
    await video.setVideoValue("fps", 31, "step");
    await video.setVideoValue("fps", 32, "step");
    await u.undoSetting();
    expect(onDisk().fps).toBe(30);
    expect(u.canUndoSetting()).toBe(false);
    u.clearSettingsUndo();
  });

  it("a scrub's one entry: Settings' Ctrl+Z gives the start value back", async () => {
    const u = await import("../../src/ui/settings/undo.js");
    const s = video.startVideoScrub("height");
    s.move(900);
    s.move(800);
    await s.end(true);
    expect(onDisk().height).toBe(800);
    await u.undoSetting();
    expect(onDisk().height).toBe(1080);
    u.clearSettingsUndo();
  });

  it("a Video value changed since (main's own edit) is left alone and named", async () => {
    const u = await import("../../src/ui/settings/undo.js");
    await video.setVideoValue("width", 1280);
    await h.applyBatch([{ type: "updateSettings", payload: { width: 640 } }], { by: "you" });
    expect((await u.undoSetting()).skipped).toEqual(["video.width"]);
    expect(onDisk().width).toBe(640);
    u.clearSettingsUndo();
  });

  it.each([
    ["you", "Width not undone: you changed it in the main window"],
    ["agent:Claude", "Width not undone: Claude changed it after"],
    ["outside", "Width not undone: another program saved project.json"],
  ] as const)("the footer names who changed it since (%s; review I3)", async (by, text) => {
    const u = await import("../../src/ui/settings/undo.js");
    const fb = await import("../../src/ui/settings/feedback.js");
    await video.setVideoValue("width", 1280);
    await h.applyBatch([{ type: "updateSettings", payload: { width: 640 } }], { by });
    await fb.undoSettings();
    expect(store.useStore.getState().toasts.map((t) => t.text)).toEqual([text]);
    u.clearSettingsUndo();
  });

  it("main's Ctrl+Z of the edit: the footer says you undid it in the main window", async () => {
    const u = await import("../../src/ui/settings/undo.js");
    const fb = await import("../../src/ui/settings/feedback.js");
    await video.setVideoValue("width", 1280);
    await h.undo();
    await fb.undoSettings();
    expect(store.useStore.getState().toasts.map((t) => t.text)).toEqual([
      "Width not undone: you undid it in the main window",
    ]);
    u.clearSettingsUndo();
  });

  it("a refused edit asked in Settings' window says so there, not in main", async () => {
    const { inSettings } = await import("../../src/ui/settings/window-key.js");
    const scope = await import("../../src/ui/window-scope.js");
    // Settings' window open (it draws the app's UI), main current
    scope.setWindowScope({
      current: () => "main",
      kindOf: (k) => (k === "main" || k === "settings" ? k : undefined),
      documentOf: () => undefined,
      drawsUi: (k) => k === "main" || k === "settings",
      focus: () => {},
    });
    const kinetic = (window as unknown as { kinetic: { project: { applyBatch: unknown } } })
      .kinetic;
    kinetic.project.applyBatch = vi.fn(async () => ({
      problem: { key: "project.write.refused" },
      reason: "a frames prop would pass its maximum",
    }));
    expect(await inSettings(() => video.setVideoValue("fps", 60))).toBe(false);
    const toasts = store.useStore.getState().toasts;
    expect(toasts.length).toBe(1);
    expect(toasts[0]?.in).toBe("settings");
  });
});

describe("Settings' undo and redo of a Video edit (re-review I5–I7, minors)", () => {
  type Undo = typeof import("../../src/ui/settings/undo.js");
  type Feedback = typeof import("../../src/ui/settings/feedback.js");
  let u: Undo;
  let fb: Feedback;
  const said = () => store.useStore.getState().toasts.map((t) => t.text);
  /** Opens Settings' window beside main (it draws the app's UI), main current. */
  const settingsOpen = async () => {
    const scope = await import("../../src/ui/window-scope.js");
    scope.setWindowScope({
      current: () => "main",
      kindOf: (k) => (k === "main" || k === "settings" ? k : undefined),
      documentOf: () => undefined,
      drawsUi: (k) => k === "main" || k === "settings",
      focus: () => {},
    });
    return scope;
  };
  beforeEach(async () => {
    u = await import("../../src/ui/settings/undo.js");
    fb = await import("../../src/ui/settings/feedback.js");
  });
  afterEach(() => u.clearSettingsUndo());

  it("I5: a refused undo keeps the entry, and the next Ctrl+Z tries it again", async () => {
    await video.setVideoValue("width", 1280);
    const kinetic = (window as unknown as { kinetic: { project: { applyBatch: unknown } } })
      .kinetic;
    kinetic.project.applyBatch = vi.fn(async () => ({
      problem: { key: "project.write.refused" },
      reason: "refused for the test",
    }));
    await fb.undoSettings();
    expect(onDisk().width).toBe(1280);
    expect(u.canUndoSetting()).toBe(true);
    kinetic.project.applyBatch = vi.fn(main);
    await fb.undoSettings();
    expect(onDisk().width).toBe(1920);
    expect(u.canUndoSetting()).toBe(false);
  });

  it("I5: Keep Both on the question keeps the entry; the next Ctrl+Z asks again, in Settings' window", async () => {
    const scope = await settingsOpen();
    const { inSettings } = await import("../../src/ui/settings/window-key.js");
    const asked: string[] = [];
    let answer = false;
    const off = h.setConflictChooser(async () => {
      asked.push(scope.uiWindowKey());
      return answer;
    });
    try {
      await inSettings(() => video.setVideoValue("fps", 25));
      // an agent's timing change after it: the frame rate's undo reaches it (the other track)
      await h.applyBatch([{ type: "updateSettings", payload: { durationFrames: 200 } }], {
        by: "agent:Claude",
      });
      await inSettings(() => fb.undoSettings());
      expect(asked).toEqual(["settings"]);
      expect(onDisk().fps).toBe(25);
      expect(u.canUndoSetting()).toBe(true);
      answer = true;
      await inSettings(() => fb.undoSettings());
      expect(asked).toEqual(["settings", "settings"]);
      expect(onDisk().fps).toBe(30);
      expect(onDisk().durationFrames).toBe(300);
      expect(said()).toEqual([]);
    } finally {
      off();
    }
  });

  it("I6: your own later timing change in main: no question, the frame rate left, and you named", async () => {
    const asked = vi.fn(async () => true);
    const off = h.setConflictChooser(asked);
    try {
      await video.setVideoValue("fps", 25);
      // your edit in the main window, after it: a frame rate's undo reaches every timing change
      await h.applyBatch([{ type: "updateSettings", payload: { durationFrames: 200 } }], {
        by: "you",
      });
      await fb.undoSettings();
      expect(asked).not.toHaveBeenCalled();
      expect(onDisk().fps).toBe(25);
      expect(onDisk().durationFrames).toBe(200);
      expect(said()).toEqual(["Frame Rate not undone: you then changed Length in the main window"]);
    } finally {
      off();
    }
  });

  /** A registry setting `x` in a fake store, changed in Settings. */
  const fakeX = () => {
    const box = { x: 1 };
    const off = u.setSettingStore({
      snap: (id) => (id === "x" ? { value: box.x } : undefined),
      set: async (_id, v) => {
        box.x = v as number;
      },
      reset: async () => {},
    });
    return { box, off };
  };

  it("I8: your later change in main stops that Ctrl+Z: nothing older is undone, the entry stays", async () => {
    const { box, off } = fakeX();
    try {
      await u.recordAction(["x"], async () => {
        box.x = 2;
      });
      await video.setVideoValue("fps", 25);
      await h.applyBatch([{ type: "updateSettings", payload: { durationFrames: 200 } }], {
        by: "you",
      });
      await fb.undoSettings();
      expect(onDisk().fps).toBe(25);
      expect(box.x).toBe(2);
      expect(u.canUndoSetting()).toBe(true);
      expect(said()).toEqual(["Frame Rate not undone: you then changed Length in the main window"]);
      // main's Ctrl+Z of the Length edit: Settings' Ctrl+Z undoes the frame rate again
      await h.undo();
      await fb.undoSettings();
      expect(onDisk().fps).toBe(30);
      expect(box.x).toBe(2);
    } finally {
      off();
    }
  });

  it("I8: an extension action you started is named as that extension's", async () => {
    await video.setVideoValue("fps", 25);
    await h.applyBatch([{ type: "updateSettings", payload: { durationFrames: 200 } }], {
      by: "extension:grid",
      track: "you",
    });
    await fb.undoSettings();
    expect(onDisk().fps).toBe(25);
    expect(said()).toEqual(["Frame Rate not undone: extension “grid” then set Length"]);
  });

  it("I8: a later change of yours made in Settings is named as made there", async () => {
    const { inSettings } = await import("../../src/ui/settings/window-key.js");
    await inSettings(() => video.setVideoValue("fps", 25));
    await inSettings(() => video.setVideoValue("durationFrames", 200));
    // an agent changes the length after: Settings' undo leaves the length, then meets the frame
    // rate, whose undo would take back the length edit made in Settings too
    await h.applyBatch([{ type: "updateSettings", payload: { durationFrames: 250 } }], {
      by: "agent:Claude",
    });
    await fb.undoSettings();
    expect(onDisk().fps).toBe(25);
    expect(said()).toEqual([
      "Length not undone: Claude changed it after; Frame Rate not undone: you then changed Length in Settings",
    ]);
  });

  it("re-review minor 1: a redo says what it didn't redo in redo words", async () => {
    await video.setVideoValue("width", 1280);
    await fb.undoSettings();
    await h.applyBatch([{ type: "updateSettings", payload: { width: 640 } }], {
      by: "agent:Claude",
    });
    await fb.redoSettings();
    expect(onDisk().width).toBe(640);
    expect(said()).toEqual(["Width not redone: Claude changed it after"]);
  });

  it("re-review minor 1: a redo that can't redo its Video entry stops there, even while busy", async () => {
    const { box, off } = fakeX();
    try {
      await video.setVideoValue("width", 1280);
      await u.recordAction(["x"], async () => {
        box.x = 2;
      });
      await u.undoSetting();
      await u.undoSetting();
      expect([onDisk().width, box.x]).toEqual([1920, 1]);
      // the width is the next redo; a new change in main ends the history's redo of it
      await h.applyBatch([{ type: "updateSettings", payload: { height: 720 } }], { by: "you" });
      // pressed while something still lands: the key runs, and must stop at the width
      let land: () => void = () => {};
      const landing = u.recordAction(["y"], () => new Promise<void>((r) => (land = r)));
      expect(u.canRedoSetting()).toBe(true);
      const redo = u.redoSetting();
      land();
      await landing;
      await redo;
      expect(box.x).toBe(1);
    } finally {
      off();
    }
  });

  it("I7: an older change by an agent is never named; your undo in main since is", async () => {
    // an agent set it once, before Settings' change
    await h.applyBatch([{ type: "updateSettings", payload: { width: 1600 } }], {
      by: "agent:Claude",
    });
    await video.setVideoValue("width", 1280);
    // in main: Ctrl+Z of the Settings change, then another edit (it ends that redo)
    await h.undo();
    await h.applyBatch([{ type: "updateSettings", payload: { height: 720 } }], { by: "you" });
    await fb.undoSettings();
    expect(said()).toEqual(["Width not undone: you undid it in the main window"]);
  });

  it("minor 1: Ctrl+Shift+Z redoes a Video edit, in order with the rest of the list", async () => {
    const off = u.setSettingStore({
      snap: (id) => (id === "x" ? { value: x } : undefined),
      set: async (_id, v) => {
        x = v as number;
      },
      reset: async () => {},
    });
    let x = 1;
    try {
      await video.setVideoValue("width", 1280);
      await u.recordAction(["x"], async () => {
        x = 2;
      });
      await u.undoSetting();
      await u.undoSetting();
      expect([onDisk().width, x]).toEqual([1920, 1]);
      expect(u.canRedoSetting()).toBe(true);
      await u.redoSetting();
      // the Video edit, not skipped: the setting after it waits for the next press
      expect([onDisk().width, x]).toEqual([1280, 1]);
      await u.redoSetting();
      expect(x).toBe(2);
      // and the redone edit undoes again
      await u.undoSetting();
      await u.undoSetting();
      expect(onDisk().width).toBe(1920);
    } finally {
      off();
    }
  });

  it("minor 1: once the history can't redo it (a new change in main), Ctrl+Shift+Z is off there", async () => {
    await video.setVideoValue("width", 1280);
    await u.undoSetting();
    expect(u.canRedoSetting()).toBe(true);
    await h.applyBatch([{ type: "updateSettings", payload: { height: 720 } }], { by: "you" });
    expect(u.canRedoSetting()).toBe(false);
    await u.redoSetting();
    expect(onDisk().width).toBe(1920);
  });

  it("minor 6: Ctrl+Z right after a scrub ends waits for its commit, and undoes the scrub", async () => {
    await video.setVideoValue("width", 1280);
    const s = video.startVideoScrub("width");
    s.move(1000);
    const ended = s.end(true);
    await u.undoSetting();
    await ended;
    expect(onDisk().width).toBe(1280);
    expect(u.canUndoSetting()).toBe(true);
  });

  it("minor 5: steps the history merged are one entry, with another change between them", async () => {
    let x = 1;
    const off = u.setSettingStore({
      snap: (id) => (id === "x" ? { value: x } : undefined),
      set: async (_id, v) => {
        x = v as number;
      },
      reset: async () => {},
    });
    try {
      await video.setVideoValue("fps", 31, "step");
      await u.recordAction(["x"], async () => {
        x = 2;
      });
      await video.setVideoValue("fps", 32, "step");
      await fb.undoSettings();
      expect(x).toBe(1);
      expect(onDisk().fps).toBe(32);
      await fb.undoSettings();
      expect(onDisk().fps).toBe(30);
      expect(u.canUndoSetting()).toBe(false);
      expect(said()).toEqual([]);
    } finally {
      off();
    }
  });

  it("minor 8: Settings' undo of a Video edit ends a gesture in progress first", async () => {
    await video.setVideoValue("width", 1280);
    const g = h.beginGesture();
    h.previewGesture(g, [{ type: "updateSettings", payload: { height: 900 } }]);
    await u.undoSetting();
    expect(h.gestureInProgress()).toBe(false);
    expect(onDisk().width).toBe(1920);
  });
});
