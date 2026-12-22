/** The page's side of a running export (`ui/export-job.ts`): what the status bar shows and for how
    long, what is said once when it ends, and the time left. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExportState } from "../../src/shared/exports.js";
import {
  connectExports,
  exportOpen,
  exportSaid,
  minutesLeft,
  openExport,
  shownExport,
} from "../../src/ui/export-job.js";
import { clearOutput, listOutput } from "../../src/ui/output/log.js";
import { useStore } from "../../src/ui/store.js";

let tell: (s: ExportState) => void;
let id = 0;
const of = () => ({ id, name: "teaser.mp4", project: "p" });
const running = (step: "starting" | "drawing"): ExportState => ({
  ...of(),
  ...{ state: "running", step, done: 0, total: 9 },
});
const done = (o: object = {}): ExportState => ({
  ...of(),
  ...{ state: "done", frames: 9, fps: 30, width: 2, height: 2, bytes: 1 },
  ...{ warnings: [], failedClips: 0, unlikeFrames: null },
  ...o,
});
const failed = (): ExportState => ({
  ...of(),
  ...{ state: "failed", problem: { code: "export.cannotWrite", message: "EIO" } },
});
const toasts = () => useStore.getState().toasts.map((x) => [x.text, x.tone]);

beforeEach(async () => {
  id++;
  // the page itself has the keyboard: nothing to follow
  vi.stubGlobal("document", { activeElement: null, body: null });
  vi.stubGlobal("window", {
    kinetic: {
      exports: {
        state: async () => null,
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
    openExport(false);
    expect(shownExport()).toBeNull();
    id++;
    tell(running("starting"));
    expect(shownExport()?.state).toBe("running");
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
    tell(done({ warnings: ["No sound yet"] }));
    expect(toasts()).toEqual([["Exported teaser.mp4", "warn"]]);
    expect(listOutput().map((e) => [e.level, e.text])).toEqual([["warn", "No sound yet"]]);
  });

  it("the name it has instead of the one asked for", () => {
    tell(done({ name: "teaser 2.mp4", asked: "teaser.mp4" }));
    expect(toasts()).toEqual([["Exported as teaser 2.mp4: teaser.mp4 was taken", "warn"]]);
  });

  it("a failure by its code, with main's words in Output only", () => {
    tell(failed());
    expect(toasts()).toEqual([
      ["Couldn't export teaser.mp4. Check the drive, then export again.", "bad"],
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

it("tells the time left only from a few seconds of measured speed, in whole minutes", () => {
  const from = { at: 1000, done: 10 };
  expect(minutesLeft(from, 3999, 500, 9000)).toBeNull();
  expect(minutesLeft(from, 9000, 10, 9000)).toBeNull();
  // 100 frames in 10 s, 800 to go
  expect(minutesLeft(from, 11_000, 110, 910)).toBe(2);
  expect(minutesLeft(from, 11_000, 110, 200)).toBe(1);
});
