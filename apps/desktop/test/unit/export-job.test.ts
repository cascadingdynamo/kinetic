/** The page's side of a running export (`ui/export-job.ts`): what the status bar shows and for how
    long, what is said once when it ends, and the time left. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExportState } from "../../src/shared/exports.js";
import {
  connectExports,
  exportMinutesLeft,
  exportOpen,
  exportRead,
  exportSaid,
  minutesLeft,
  openExport,
  shownExport,
} from "../../src/ui/export-job.js";
import { clearOutput, listOutput } from "../../src/ui/output/log.js";
import { useStore } from "../../src/ui/store.js";

let tell: (s: ExportState) => void;
/** The window gets the system's focus. */
let focusWindow = () => {};
let id = 0;
/** What `performance.now()` says. */
let now = 0;
/** What main answers to a page that asks for the state (after a reload). */
let asked: ExportState | null = null;
const of = () => ({ id, name: "teaser.mp4", project: "p" });
const running = (step: "starting" | "drawing"): ExportState => ({
  ...of(),
  ...{ state: "running", step, done: 0, total: 9 },
});
const done = (o: object = {}): ExportState => ({
  ...of(),
  ...{ state: "done", frames: 9, fps: 30, width: 2, height: 2, bytes: 1 },
  ...{ warnings: [], notes: [], failedClips: 0, unlikeFrames: null, sound: null },
  ...o,
});
const failed = (): ExportState => ({
  ...of(),
  ...{ state: "failed", problem: { code: "export.cannotWrite", message: "EIO" } },
});
const toasts = () => useStore.getState().toasts.map((x) => [x.text, x.tone]);

afterEach(() => vi.restoreAllMocks());
beforeEach(async () => {
  id++;
  asked = null;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  // the page itself has the keyboard: nothing to follow
  vi.stubGlobal("document", { activeElement: null, body: null });
  vi.stubGlobal("window", {
    addEventListener: (type: string, fn: () => void) => {
      if (type === "focus") focusWindow = fn;
    },
    kinetic: {
      exports: {
        state: async () => asked,
        onState: (cb: typeof tell) => {
          tell = cb;
          return () => {};
        },
      },
    },
  });
  useStore.setState({ toasts: [] });
  clearOutput();
  connectExports();
  openExport(false);
  tell(running("starting"));
});

describe("what the status bar shows", () => {
  it("keeps a finished export until its popover was opened and closed", () => {
    tell(done());
    tell(done());
    expect(shownExport()?.state).toBe("done");
    openExport(true);
    expect(shownExport()?.state).toBe("done");
    now += 1000;
    openExport(false);
    expect(shownExport()).toBeNull();
    id++;
    tell(running("starting"));
    expect(shownExport()?.state).toBe("running");
  });

  it("keeps a result whose popover closed before anyone could read it", () => {
    // a double click, or Escape and a click beside it right after
    tell(failed());
    openExport(true);
    now += 999;
    openExport(false);
    expect(shownExport()?.state).toBe("failed");
    // closed just as the export ended: only the progress was seen
    id++;
    tell(running("drawing"));
    openExport(true);
    now += 60_000;
    tell(done());
    now += 100;
    openExport(false);
    expect(shownExport()?.state).toBe("done");
    // the time counts anew at each opening
    openExport(true);
    now += 950;
    openExport(false);
    expect(shownExport()?.state).toBe("done");
    // a press of one of its buttons needs no time
    openExport(true);
    exportRead();
    openExport(false);
    expect(shownExport()).toBeNull();
  });

  it("keeps a result that came while the user was in another app", () => {
    tell(running("drawing"));
    openExport(true);
    tell(done());
    now += 60_000;
    // the click that brings them back closes the popover
    focusWindow();
    openExport(false);
    expect(shownExport()?.state).toBe("done");
    // back from the file manager that one of its buttons opened: read
    openExport(true);
    exportRead();
    focusWindow();
    openExport(false);
    expect(shownExport()).toBeNull();
  });

  it("keeps a running one whose popover is closed", () => {
    openExport(true);
    openExport(false);
    expect(shownExport()?.state).toBe("running");
  });

  it("is empty after a cancel, and its popover closed", () => {
    openExport(true);
    tell({ ...of(), state: "cancelled", by: "user" });
    expect(shownExport()).toBeNull();
    expect(exportOpen()).toBe(false);
    expect(toasts()).toEqual([["Export canceled", undefined]]);
  });
});

describe("after the page was reloaded", () => {
  /** A new page on the export that main has by now. */
  const reload = async (state: ExportState) => {
    tell({ ...of(), state: "cancelled", by: "user" });
    useStore.setState({ toasts: [] });
    id++;
    asked = { ...state, id };
    connectExports();
    await Promise.resolve();
  };

  it("shows how the export ended, with its details in Output and no toast", async () => {
    await reload(failed());
    expect(shownExport()?.state).toBe("failed");
    expect(toasts()).toEqual([]);
    expect(listOutput().map((e) => e.text)).toEqual(["EIO"]);
    await reload(done({ warnings: ["No sound yet"] }));
    expect(shownExport()?.state).toBe("done");
    expect(listOutput().map((e) => e.text)).toEqual(["EIO", "No sound yet"]);
  });

  it("shows the running one, and says its end", async () => {
    await reload(running("drawing"));
    expect(shownExport()?.state).toBe("running");
    tell(done());
    expect(toasts()).toEqual([["Exported teaser.mp4", "ok"]]);
  });
});

describe("what is said", () => {
  it("the start once the dialog is gone, not at every percent", () => {
    expect(exportSaid()).toBe("");
    tell(running("drawing"));
    openExport(true);
    openExport(false);
    expect(exportSaid()).toBe("Exporting teaser.mp4");
    tell(done());
    expect(exportSaid()).toBe("");
  });

  it("the end in one toast, and the details in Output", () => {
    tell(done({ failedClips: 1, warnings: ["No sound"], notes: ["Space was short"] }));
    expect(toasts()).toEqual([["Exported teaser.mp4 with problems", "warn"]]);
    expect(listOutput().map((e) => [e.level, e.text])).toEqual([
      ["warn", "No sound"],
      ["warn", "Space was short"],
    ]);
  });

  it.each([
    { failedClips: 1 },
    { unlikeFrames: 2 },
    { sound: { cut: 0, broken: 1, silent: false, wronglySilent: false, unlike: 0 } },
  ])("that a video with %o has problems, in the toast or over the open popover", (o) => {
    tell(done(o));
    expect(toasts()).toEqual([["Exported teaser.mp4 with problems", "warn"]]);
    id++;
    tell(running("drawing"));
    openExport(true);
    tell(done(o));
    expect(exportSaid()).toBe("Exported teaser.mp4 with problems");
  });

  it("no problem for how the video was made", () => {
    tell(done({ notes: ["Space was short"] }));
    expect(toasts()).toEqual([["Exported teaser.mp4", "ok"]]);
  });

  it("the name it has instead of the one asked for", () => {
    tell(done({ name: "teaser 2.mp4", asked: "teaser.mp4" }));
    expect(toasts()).toEqual([["Exported as teaser 2.mp4: teaser.mp4 was taken", "warn"]]);
  });

  it("a failure by its code, with main's words in Output only", () => {
    tell(failed());
    expect(toasts()).toEqual([
      ["Couldn't export teaser.mp4. Close it if it's open, or try another folder.", "bad"],
    ]);
    expect(listOutput().map((e) => [e.level, e.text])).toEqual([["error", "EIO"]]);
  });

  it("no toast over the open popover, which shows the same: it is only read out", () => {
    openExport(true);
    tell(failed());
    expect(toasts()).toEqual([]);
    expect(exportSaid()).toContain("Couldn't export teaser.mp4.");
    expect(exportOpen()).toBe(true);
  });

  it("that a quit turned back has stopped it", () => {
    tell({ ...of(), state: "cancelled", by: "ending" });
    expect(toasts()).toEqual([["Export stopped", "warn"]]);
  });
});

it("has the time left of the export that draws, and none of one that is checked", () => {
  tell({ ...of(), state: "running", step: "drawing", done: 10, total: 910 });
  expect(exportMinutesLeft()).toBeNull();
  now += 10_000;
  tell({ ...of(), state: "running", step: "drawing", done: 110, total: 910 });
  expect(exportMinutesLeft()).toBe(2);
  tell({ ...of(), state: "running", step: "checking", done: 910, total: 910 });
  expect(exportMinutesLeft()).toBeNull();
});

it("tells the time left only from a few seconds of measured speed, in whole minutes", () => {
  const from = { at: 1000, done: 10 };
  expect(minutesLeft(from, 3999, 500, 9000)).toBeNull();
  expect(minutesLeft(from, 9000, 10, 9000)).toBeNull();
  // 100 frames in 10 s, 800 to go
  expect(minutesLeft(from, 11_000, 110, 910)).toBe(2);
  expect(minutesLeft(from, 11_000, 110, 200)).toBe(1);
});
