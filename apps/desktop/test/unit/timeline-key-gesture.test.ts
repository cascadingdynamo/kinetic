/** Wire actual pointer events through the Timeline's press handler, the shared scrub,
    real preview and history, and an in-memory project.json (including Undo). */
import {
  applyBatchToText,
  createOperationContext,
  lockedTrackOfRefusal,
  type OperationCall,
  seededContext,
} from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectBatchMeta, ProjectPayload } from "../../src/shared/bridge.js";

import { layoutLanes } from "../../src/ui/panels/timeline/model/lanes.js";
import { buildTimeline } from "../../src/ui/panels/timeline/model/model.js";
import { TIMELINE_DIMS } from "../../src/ui/panels/timeline/scene.js";
import type { LanesShow } from "../../src/ui/panels/timeline/use-lanes-pointer.js";
import { timelineDoc } from "./helpers/timeline-doc.js";

type History = typeof import("../../src/ui/history.js");
type Store = typeof import("../../src/ui/store.js");

let file: string;
let writes: number;
let h: History;
let store: Store;

async function main(batch: OperationCall[], meta: ProjectBatchMeta) {
  const r = applyBatchToText(
    file,
    batch,
    seededContext(createOperationContext(null), meta.ids ?? []),
  );
  if ("problem" in r) {
    const locked = lockedTrackOfRefusal(r.refusal);
    const problem =
      locked === undefined
        ? { key: "project.write.refused" }
        : { key: "project.write.trackLocked", track: locked, name: locked };
    return { problem, reason: r.problem };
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

type Pointer = typeof import("../../src/ui/panels/timeline/use-lanes-pointer.js");
let pointer: Pointer;
let start: string;
const shown = () => store.useStore.getState().project?.load.project;
const frames = () =>
  buildTimeline(shown())
    .clips.get("b")
    ?.keys.map((k) => [k.id, k.frame]);
const selection = () => store.useStore.getState().selection.keyframes;
const select = (...keyframes: string[]) =>
  store.useStore.setState({ selection: { clips: ["b"], keyframes } });
function load(reason: "open" | "reload", project: unknown) {
  const payload: ProjectPayload = {
    dir: "/p",
    name: "p",
    load: { project, componentCode: "", assets: [] },
    problems: [],
    changed: ["project.json"],
    reason,
    writes,
  };
  h.gatePayload(payload, (p) => store.useStore.getState().applyPayload(p));
}

beforeEach(async () => {
  file = start = `${JSON.stringify(timelineDoc(), null, 2)}\n`;
  writes = 0;
  vi.stubGlobal("window", {
    kinetic: { project: { applyBatch: vi.fn(main) }, output: { append: vi.fn(async () => {}) } },
  });
  vi.resetModules();
  h = await import("../../src/ui/history.js");
  store = await import("../../src/ui/store.js");
  pointer = await import("../../src/ui/panels/timeline/use-lanes-pointer.js");
  load("open", JSON.parse(file));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function press({ x = 608, y = 44, shift = false, ctrl = false } = {}) {
  const target = new EventTarget();
  const keyboard = new EventTarget();
  const doc = shown();
  const model = buildTimeline(doc);
  const layout = layoutLanes(model, TIMELINE_DIMS, new Set(["b"]));
  const show: LanesShow[] = [];
  const done = vi.fn();
  const abort = pointer.wireLanePress({
    target,
    keyboard,
    pointerId: 1,
    origin: { x, y },
    keys: { shift, ctrl },
    latest: () => ({
      model,
      doc,
      layout,
      view: { scale: 10, offset: { x: 0, y: 0 } },
      frames: 210,
      fps: 30,
    }),
    show: (s) => show.push(s),
    done,
  });
  return {
    show,
    done,
    abort,
    move: (dx: number, dy = 0) =>
      target.dispatchEvent(
        Object.assign(new Event("pointermove"), { clientX: x + dx, clientY: y + dy, buttons: 1 }),
      ),
    release: async () => {
      target.dispatchEvent(new Event("pointerup"));
      await h.retrySave();
    },
    lost: () => target.dispatchEvent(new Event("pointercancel")),
    esc: () => keyboard.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" })),
  };
}
describe("Timeline key gestures", () => {
  it.each(["Timeline drag", "Inspector scrub"])(
    "nudges from the saved key, never the %s preview",
    async (source) => {
      const { registerTimelineCommands } = await import("../../src/ui/panels/timeline/commands.js");
      const { runCommand } = await import("../../src/ui/commands/registry.js");
      const { gestureEdit } = await import("../../src/ui/panels/inspector/inspector-edit.js");
      const off = registerTimelineCommands();
      try {
        select("k1");
        const scrub = gestureEdit<[number]>(() => (value) => [
          {
            type: "setKeyframe",
            payload: { clip: "b", path: ["transform", "x"], key: "k1", frame: 60, value },
          },
        ]);
        const drag = source === "Timeline drag" ? press() : null;
        const key = () =>
          JSON.parse(JSON.stringify(shown())).tracks[0].clips[1].transform.x.keyframes[0];
        if (drag) {
          drag.move(100);
          expect(key()).toMatchObject({ frame: 70, value: 0 });
        } else {
          scrub.onGestureStart();
          scrub.onCommit(444);
          expect(key()).toMatchObject({ frame: 60, value: 444 });
        }
        await runCommand("clip.nudgeRight");
        expect(h.gestureInProgress()).toBe(false);
        if (drag) await drag.release();
        else scrub.onGestureEnd(true);
        await h.retrySave();
        expect(writes).toBe(1);
        expect(key()).toMatchObject({ id: "k1", frame: 61, value: 0 });
        expect(JSON.parse(file)).toEqual(shown());
        await h.undo();
        expect(file).toBe(start);
      } finally {
        off();
      }
    },
  );
  it("nudges only selected keys through the command registry, even without a selected clip", async () => {
    const { registerTimelineCommands } = await import("../../src/ui/panels/timeline/commands.js");
    const { runCommand, getCommands } = await import("../../src/ui/commands/registry.js");
    const off = registerTimelineCommands();
    try {
      store.useStore.setState({ selection: { clips: [], keyframes: ["k1", "k4"] } });
      expect(getCommands().some((c) => c.id === "timeline.keyMenu")).toBe(true);
      await runCommand("clip.nudgeRight");
      await h.retrySave();
      expect(frames()).toEqual([
        ["k1", 61],
        ["k2", 75],
        ["k4", 76],
        ["k5", 80],
      ]);
      expect(writes).toBe(1);
      await h.undo();
      await h.retrySave();
      expect(JSON.parse(file)).toEqual(JSON.parse(start));
    } finally {
      off();
    }
  });
  it("can drag a group back after a selected peer crossed the trim", async () => {
    select("k2", "k5");
    const out = press({ x: 750 });
    out.move(100);
    await out.release();
    expect(selection()).toEqual(["k2", "k5"]);
    expect(frames()).toContainEqual(["k2", 85]);
    expect(frames()?.map(([id]) => id)).not.toContain("k5");
    const back = press({ x: 850 });
    back.move(-100);
    await back.release();
    expect(frames()).toContainEqual(["k2", 75]);
    expect(frames()).toContainEqual(["k5", 80]);
    expect(writes).toBe(2);
  });
  it("keeps a partial key selection across preview and commits only those keys in one Undo", async () => {
    select("k1", "k4");
    const drag = press();
    expect(selection()).toEqual(["k1", "k4"]);
    drag.move(20);
    expect(frames()).toEqual([
      ["k1", 62],
      ["k2", 75],
      ["k4", 77],
      ["k5", 80],
    ]);
    drag.move(36, 24);
    expect(frames()).toEqual([
      ["k1", 64],
      ["k2", 75],
      ["k4", 79],
      ["k5", 80],
    ]);
    expect(writes).toBe(0);
    await drag.release();
    expect(writes).toBe(1);
    expect(h.historyEntries()).toHaveLength(1);
    await h.undo();
    expect(file).toBe(start);
    await h.redo();
    expect(frames()?.[0]).toEqual(["k1", 64]);
  });
  it("drags the selected value of a stack without retargeting its unselected neighbour", async () => {
    select("k4");
    // k2 and k4 share the main diamond. Only the width key k4 was selected.
    const g = press({ x: 750, y: 24 });
    g.move(30);
    await g.release();
    expect(selection()).toEqual(["k4"]);
    expect(frames()).toEqual([
      ["k1", 60],
      ["k2", 75],
      ["k4", 78],
      ["k5", 80],
    ]);
  });
  it("commits the corrected preview after leaving a collision", async () => {
    select("k1", "k4");
    const g = press();
    g.move(150);
    g.move(30);
    expect(g.show.at(-1)?.refused).toBeNull();
    await g.release();
    expect(writes).toBe(1);
    expect(frames()).toEqual([
      ["k1", 63],
      ["k2", 75],
      ["k4", 78],
      ["k5", 80],
    ]);
  });
  it("a click collapses only on release, Shift adds a peer, Ctrl toggles without dragging", async () => {
    select("k1", "k4");
    const click = press();
    click.move(2);
    expect(selection()).toEqual(["k1", "k4"]);
    await click.release();
    expect(selection()).toEqual(["k1"]);
    const add = press({ x: 750, y: 64, shift: true });
    expect(selection()).toEqual(["k1", "k4"]);
    add.move(20);
    expect(frames()?.[0]).toEqual(["k1", 62]);
    add.esc();
    const toggle = press({ x: 750, y: 64, ctrl: true });
    toggle.move(20);
    await toggle.release();
    expect(selection()).toEqual(["k1"]);
    expect(writes).toBe(0);
  });
  it("a collision after a valid preview restores the whole group and never submits the earlier move", async () => {
    select("k1", "k4");
    const g = press();
    g.move(30);
    g.move(150);
    expect(g.show.at(-1)?.refused).toBe("main");
    expect(shown()).toEqual(JSON.parse(start));
    await g.release();
    expect(writes).toBe(0);
    expect(h.gestureInProgress()).toBe(false);
  });
  it.each(["esc", "lost", "abort"] as const)(
    "cancels on %s even if release follows",
    async (why) => {
      const g = press();
      g.move(50);
      g[why]?.();
      await g.release();
      expect(g.done).toHaveBeenCalledTimes(1);
      expect(shown()).toEqual(JSON.parse(start));
      expect(writes).toBe(0);
    },
  );
  it.each([false, true])(
    "drops stale input on a document reload (already previewing: %s)",
    async (moving) => {
      const g = press();
      if (moving) g.move(50);
      const changed = JSON.parse(start);
      changed.tracks[0].clips[1].transform.x.keyframes[0].value = 300;
      load("reload", changed);
      g.move(80);
      await g.release();
      expect(shown()).toEqual(changed);
      expect(g.done).toHaveBeenCalledTimes(1);
      expect(writes).toBe(0);
    },
  );
  it.each([false, true])(
    "goes on over a reload that changes nothing, as after a save (already previewing: %s)",
    async (moving) => {
      const g = press();
      if (moving) g.move(50);
      load("reload", JSON.parse(start));
      g.move(80);
      await g.release();
      expect(writes).toBe(1);
      expect(frames()?.[0]).toEqual(["k1", 68]);
    },
  );
  it("settling back on the starting frame writes nothing", async () => {
    const g = press();
    g.move(50);
    g.move(0);
    await g.release();
    expect(h.gestureInProgress()).toBe(false);
    expect(writes).toBe(0);
  });
  it("refuses a locked key, pointing out the lock once across all moves", async () => {
    const locked = JSON.parse(start);
    locked.tracks[0].locked = true;
    file = JSON.stringify(locked);
    load("reload", locked);
    const cue = vi.spyOn(await import("../../src/ui/panels/timeline/lock-cue.js"), "cueLock");
    const g = press();
    g.move(40);
    g.move(50);
    expect(g.show.at(-1)?.refused).toBe("main");
    expect(cue).toHaveBeenCalledExactlyOnceWith("main");
    await g.release();
    expect(writes).toBe(0);
    expect(shown()).toEqual(locked);
  });
});
