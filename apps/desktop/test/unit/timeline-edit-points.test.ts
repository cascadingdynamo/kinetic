/**
 * Go to the previous or next edit point (plan Task 38, #51): the playhead jumps to the nearest
 * clip edge before or after it, on any track (every clip's first frame and the frame after its
 * last), never past the project's last frame. A jump pauses playback first, as a step does. The
 * keys are Premiere's, ArrowUp and ArrowDown (the plain Left and Right step frames).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getCommands, isAvailable, runCommand } from "../../src/ui/commands/registry.js";
import { setOnScreenQuery } from "../../src/ui/panels/on-screen.js";
import { registerTimelineCommands } from "../../src/ui/panels/timeline/commands.js";
import { editPoint } from "../../src/ui/panels/timeline/model/edit-points.js";
import { buildTimeline } from "../../src/ui/panels/timeline/model/model.js";
import { useStore } from "../../src/ui/store.js";
import { timelineDoc } from "./helpers/timeline-doc.js";

// the small project's edges: a 0–30, b 60–90, c 100–110, d 40–50, s 0–40, e 200–210
const m = buildTimeline(timelineDoc());

describe("edit points", () => {
  it("the next edge after the frame, on any track; the previous before it", () => {
    expect(editPoint(m, 0, 1, 299)).toBe(30);
    expect(editPoint(m, 30, 1, 299)).toBe(40);
    expect(editPoint(m, 45, 1, 299)).toBe(50);
    expect(editPoint(m, 45, -1, 299)).toBe(40);
    expect(editPoint(m, 100, -1, 299)).toBe(90);
  });

  it("none past the ends: no edge after the last or before the first", () => {
    expect(editPoint(m, 210, 1, 299)).toBeNull();
    expect(editPoint(m, 0, -1, 299)).toBeNull();
  });

  it("the end of the last clip is reached, on the project's last frame (M3)", () => {
    // e ends at 210: the project is 210 frames long, its last frame 209
    expect(editPoint(m, 200, 1, 209)).toBe(209);
    expect(editPoint(m, 209, 1, 209)).toBeNull();
    // an edge past a shorter project's end lands on its last frame, once
    expect(editPoint(m, 110, 1, 204)).toBe(200);
    expect(editPoint(m, 200, 1, 204)).toBe(204);
    expect(editPoint(m, 204, -1, 204)).toBe(200);
  });

  it("an off clip's edges count, as in other editors (M8): it still sits on the lane", () => {
    const doc = timelineDoc() as unknown as { tracks: { clips: Record<string, unknown>[] }[] };
    for (const t of doc.tracks) for (const c of t.clips) if (c.id === "d") c.enabled = false;
    const off = buildTimeline(doc as never);
    expect(editPoint(off, 30, 1, 299)).toBe(40);
    expect(editPoint(off, 45, 1, 299)).toBe(50);
  });
});

describe("the edit point commands", () => {
  let off: () => void = () => {};
  let offScreen: () => void = () => {};
  const command = (id: string) => getCommands().find((c) => c.id === id);
  beforeEach(() => {
    offScreen = setOnScreenQuery(() => false);
    useStore.setState({
      project: { length: 300, fps: 30, load: { project: timelineDoc() } } as never,
    });
    useStore.getState().setFrame(45);
    off = registerTimelineCommands();
  });
  afterEach(() => {
    off();
    offScreen();
    useStore.setState({ project: null });
  });

  it("have Premiere's keys, need a project and no panel", () => {
    expect(command("timeline.previousEditPoint")?.shortcut).toBe("ArrowUp");
    expect(command("timeline.nextEditPoint")?.shortcut).toBe("ArrowDown");
    expect(command("timeline.nextEditPoint")?.needsProject).toBe(true);
    expect(command("timeline.nextEditPoint")?.needsPanel).toBeUndefined();
    expect(isAvailable(command("timeline.nextEditPoint") as never)).toBe(true);
  });

  it("move the playhead, pausing first", async () => {
    useStore.getState().play();
    await runCommand("timeline.nextEditPoint");
    expect(useStore.getState().playback).toMatchObject({ frame: 50, playing: false });
    await runCommand("timeline.previousEditPoint");
    expect(useStore.getState().playback.frame).toBe(40);
    await runCommand("timeline.previousEditPoint");
    expect(useStore.getState().playback.frame).toBe(30);
  });

  it("past the last edit point, nothing moves", async () => {
    useStore.getState().setFrame(250);
    await runCommand("timeline.nextEditPoint");
    expect(useStore.getState().playback.frame).toBe(250);
  });
});
