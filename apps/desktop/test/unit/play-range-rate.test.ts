/**
 * A new frame rate and what the window keeps in frames beside the project: the play range's ends
 * land where the edges of the clip they were set to land (the project's own rule, `rescaleFrame`),
 * whichever way the rate changes, and an undone change gives the range back exactly. The playhead
 * keeps its time too.
 */
import { isDeepStrictEqual } from "node:util";
import {
  applyBatchToText,
  createOperationContext,
  type OperationCall,
  rescaleFrame,
  seededContext,
} from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectBatchMeta, ProjectPayload } from "../../src/shared/bridge.js";
import { PLAY_RANGE_ID } from "../../src/shared/settings/core.js";

type Clip = { from: number; duration: number };

let file: string;
let writes: number;
/** What `.kinetic/prefs.json` holds, and how often the range was written. */
let prefs: Record<string, unknown>;
let saves: number;
let h: typeof import("../../src/ui/history.js");
let store: typeof import("../../src/ui/store.js");
let video: typeof import("../../src/ui/settings/video.js");
let settings: typeof import("../../src/ui/settings/registry.js");
let playRange: typeof import("../../src/ui/panels/play-range.js");
let off: () => void = () => {};

function run(calls: OperationCall[], ids: string[] = []) {
  const r = applyBatchToText(file, calls, seededContext(createOperationContext(null), ids));
  if ("problem" in r) throw new Error(r.problem);
  file = r.text;
  writes++;
  return {
    inverse: r.inverse,
    touched: r.touched,
    write: writes,
    exact: { before: `h${writes - 1}`, after: `h${writes}` },
  };
}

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
const s = () => store.useStore.getState();
const show = (p: ProjectPayload) => h.gatePayload(p, (x) => s().applyPayload(x));
/** Opens the project as `ui/project.ts` does: its local prefs first, then the payload. */
function open() {
  h.clearHistory();
  settings.clearProjectValues();
  settings.markProjectOpen({}, prefs);
  settings.setLocalValues(prefs);
  show(payload({ reason: "open" }));
}
const fps = (n: number): OperationCall => ({ type: "updateSettings", payload: { fps: n } });
/** The clip the range is set to, as the window shows it. */
function clip(): Clip {
  const doc = s().project?.load.project as { tracks: { clips: Clip[] }[] };
  return doc.tracks[0]?.clips[0] as Clip;
}
/** The range's first frame and the frame after its last: a clip's `from` and its end. */
const ends = () => {
  const r = playRange.activeRange();
  return r && [r.in, r.out + 1];
};
const edges = () => [clip().from, clip().from + clip().duration];
/** The gesture's end and the save it asks for have run. */
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(async () => {
  writes = 0;
  saves = 0;
  prefs = {};
  file = JSON.stringify({
    schemaVersion: 3,
    settings: { width: 1920, height: 1080, fps: 30, durationFrames: 300, background: "#000000" },
    assets: [],
    tracks: [
      {
        id: "t",
        name: "T",
        kind: "visual",
        clips: [{ id: "c", component: "Rect", from: 32, duration: 45, props: {} }],
      },
    ],
  });
  vi.stubGlobal("window", {
    kinetic: {
      project: {
        applyBatch: vi.fn(async (calls: OperationCall[], meta: ProjectBatchMeta) =>
          run(calls, meta.ids),
        ),
        // as main's: given what it is to replace, it leaves any other value alone
        setLocalPref: vi.fn(async (id: string, value: unknown, over?: unknown) => {
          saves++;
          if (over === undefined || isDeepStrictEqual(prefs[id], over))
            prefs = { ...prefs, [id]: value };
          return prefs;
        }),
      },
      output: { append: vi.fn(async () => {}) },
    },
  });
  vi.resetModules();
  h = await import("../../src/ui/history.js");
  store = await import("../../src/ui/store.js");
  video = await import("../../src/ui/settings/video.js");
  settings = await import("../../src/ui/settings/registry.js");
  playRange = await import("../../src/ui/panels/play-range.js");
  const commands = await import("../../src/ui/panels/preview/commands.js");
  off = commands.registerPlaybackCommands();
  open();
  await playRange.setPlayRange({ in: 32, out: 76 });
  expect(ends()).toEqual(edges());
  saves = 0;
});
afterEach(() => {
  off();
  vi.unstubAllGlobals();
});

describe("the play range at a new frame rate", () => {
  it.each([24, 25, 60, 7, 240])(
    "lands on its clip's edges at %i fps, and Undo and Redo do too",
    async (n) => {
      await video.setVideoValue("fps", n);
      expect(clip().from).toBe(rescaleFrame(32, 30, n));
      const there = ends();
      expect(there).toEqual(edges());
      await h.undo();
      expect(playRange.activeRange()).toEqual({ in: 32, out: 76 });
      await h.redo();
      expect(ends()).toEqual(there);
      expect(ends()).toEqual(edges());
    },
  );

  it("follows arrow steps one by one, as the clips do; their one Undo gives it back", async () => {
    for (const n of [29, 28, 27, 26, 25, 24, 23]) {
      await video.setVideoValue("fps", n, "step");
      expect(ends(), `${n} fps`).toEqual(edges());
    }
    await h.undo();
    expect(s().project?.fps).toBe(30);
    expect(playRange.activeRange()).toEqual({ in: 32, out: 76 });
  });

  it("a scrub counts each rate from the start and saves once, at its end; Esc saves nothing", async () => {
    const drag = video.startVideoScrub("fps");
    for (const n of [12, 2, 50, 24]) {
      drag.move(n);
      expect(ends(), `${n} fps`).toEqual(edges());
    }
    await drag.end(false);
    await settle();
    expect(playRange.activeRange()).toEqual({ in: 32, out: 76 });
    expect(saves).toBe(0);
    const again = video.startVideoScrub("fps");
    again.move(2);
    again.move(24);
    await again.end(true);
    await settle();
    expect(ends()).toEqual(edges());
    expect(saves).toBe(1);
  });

  it("an agent's edit, and its undo", async () => {
    await h.applyOp(fps(24), "agent:test");
    expect(ends()).toEqual(edges());
    await h.undo("others");
    expect(playRange.activeRange()).toEqual({ in: 32, out: 76 });
  });

  it("another program's save of project.json, and its undo", async () => {
    h.recordOutside(run([fps(24)]));
    show(payload());
    expect(s().project?.fps).toBe(24);
    expect(ends()).toEqual(edges());
    await h.undo("others");
    expect(playRange.activeRange()).toEqual({ in: 32, out: 76 });
  });

  it("a change made while the project was closed", async () => {
    run([fps(24)]);
    open();
    expect(ends()).toEqual(edges());
  });

  it("a range without a rate (an agent's, an older Kinetic's) counts at the project's", async () => {
    await settings.setValue(PLAY_RANGE_ID, { in: 32, out: 76 }, "agent:test");
    await video.setVideoValue("fps", 24);
    expect(ends()).toEqual(edges());
    await h.undo();
    expect(playRange.activeRange()).toEqual({ in: 32, out: 76 });
  });

  it("set anew at the new rate, it isn't the old one after Undo", async () => {
    await video.setVideoValue("fps", 60);
    await playRange.setPlayRange({ in: 100, out: 199 });
    await h.undo();
    expect(playRange.activeRange()).toEqual({ in: 50, out: 99 });
  });

  it("stays at least two frames, inside the project", async () => {
    await playRange.setPlayRange({ in: 298, out: 299 });
    await video.setVideoValue("fps", 10);
    expect(s().project?.length).toBe(100);
    expect(playRange.activeRange()).toEqual({ in: 98, out: 99 });
    await h.undo();
    expect(playRange.activeRange()).toEqual({ in: 298, out: 299 });
  });

  it("one set outside meanwhile is never saved over: it stays, and shows from then on", async () => {
    prefs = { [PLAY_RANGE_ID]: { in: 100, out: 199 } };
    await video.setVideoValue("fps", 24);
    await settle();
    expect(prefs[PLAY_RANGE_ID]).toEqual({ in: 100, out: 199 });
    expect(playRange.activeRange()).toEqual({ in: 100, out: 199 });
    expect(s().toasts).toEqual([]);
    // from here it is the range in use, on the rate it was found at
    await video.setVideoValue("fps", 48);
    await settle();
    expect(prefs[PLAY_RANGE_ID]).toEqual({ in: 200, out: 399, fps: 48 });
  });

  it.each([
    ["with its rate", { in: 32, out: 76, fps: 30 }],
    ["without one", { in: 32, out: 76 }],
  ])(
    "a range %s whose save fails still reads right, says nothing, and is tried once",
    async (_, r) => {
      await settings.setValue(PLAY_RANGE_ID, r, "agent:test");
      saves = 0;
      window.kinetic.project.setLocalPref = async () => {
        saves++;
        throw new Error("disk full");
      };
      await video.setVideoValue("fps", 24);
      await settle();
      expect(ends()).toEqual(edges());
      for (const width of [1280, 1282, 1284]) {
        await h.applyOp({ type: "updateSettings", payload: { width } }, "you");
        await settle();
      }
      expect(ends()).toEqual(edges());
      expect(s().toasts).toEqual([]);
      expect(saves).toBe(1);
      // a new rate is a new try
      await video.setVideoValue("fps", 60);
      await settle();
      expect(saves).toBe(2);
      expect(ends()).toEqual([64, 154]);
    },
  );

  it("without a rate, its failed first save outlives the answer to a later one", async () => {
    await settings.setValue(PLAY_RANGE_ID, { in: 32, out: 76 }, "agent:test");
    const { project } = window.kinetic;
    const save = project.setLocalPref;
    let fail = () => {};
    project.setLocalPref = () => {
      project.setLocalPref = save;
      return new Promise((_, no) => {
        fail = () => no(new Error("disk full"));
      });
    };
    await video.setVideoValue("fps", 24);
    await video.setVideoValue("fps", 60);
    fail();
    await settle();
    expect(prefs[PLAY_RANGE_ID]).toEqual({ in: 32, out: 76 });
    expect(playRange.activeRange()).toEqual({ in: 64, out: 153 });
  });

  it("dragged back to the rate it was set at, it doesn't move on release", async () => {
    await video.setVideoValue("fps", 24);
    const drag = video.startVideoScrub("fps");
    drag.move(27);
    drag.move(30);
    const held = playRange.activeRange();
    await drag.end(true);
    await settle();
    expect(playRange.activeRange()).toEqual(held);
  });
});

describe("the playhead at a new frame rate", () => {
  it("keeps its time, and Undo gives its frame back", async () => {
    s().setFrame(77);
    await video.setVideoValue("fps", 24);
    expect(s().playback.frame).toBe(rescaleFrame(77, 30, 24));
    await h.undo();
    expect(s().playback.frame).toBe(77);
  });

  it("a scrub past a low rate and back leaves it where it was", async () => {
    s().setFrame(200);
    const drag = video.startVideoScrub("fps");
    drag.move(1);
    expect(s().playback.frame).toBe(7);
    drag.move(60);
    expect(s().playback.frame).toBe(400);
    await drag.end(false);
    expect(s().playback.frame).toBe(200);
  });

  it("moved at the new rate, it stays with its new place", async () => {
    s().setFrame(77);
    await video.setVideoValue("fps", 60);
    s().setFrame(20);
    await h.undo();
    expect(s().playback.frame).toBe(10);
  });

  it("on the out point, it stays on it: a change, its Undo and a drag", async () => {
    for (let out = 40; out < 60; out++) {
      await playRange.setPlayRange({ in: 10, out });
      s().setFrame(out);
      const onOut = (at: string) =>
        expect(s().playback.frame, `out ${out}, ${at}`).toBe(playRange.activeRange()?.out);
      for (const n of [24, 60]) {
        await video.setVideoValue("fps", n);
        onOut(`${n} fps`);
        await h.undo();
        expect(s().playback.frame).toBe(out);
      }
      const drag = video.startVideoScrub("fps");
      for (const n of [24, 2, 50]) {
        drag.move(n);
        onOut(`dragged to ${n} fps`);
      }
      await drag.end(false);
      expect(s().playback.frame).toBe(out);
    }
  });

  it("near the out point, a scrub past a low rate doesn't leave it there", async () => {
    s().setFrame(70);
    const drag = video.startVideoScrub("fps");
    drag.move(1);
    expect(s().playback.frame).toBe(playRange.activeRange()?.out);
    drag.move(60);
    expect(s().playback.frame).toBe(140);
    await drag.end(false);
  });

  it("where playback started follows too, for Stop and Return", async () => {
    s().setFrame(40);
    s().play();
    s().setFrame(50);
    await video.setVideoValue("fps", 60);
    expect(s().playback).toMatchObject({ frame: 100, playing: true });
    s().stopAndReturn();
    expect(s().playback.frame).toBe(80);
  });
});
