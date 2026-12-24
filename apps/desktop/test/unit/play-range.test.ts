/**
 * The play range (plan Task 38, #46): In and Out points the Preview plays or loops inside, like
 * After Effects' work area. Project-local view state (`kinetic.preview.playRange` in
 * `.kinetic/prefs.json`), never in project.json, the history or an export. I sets the in point at
 * the playhead, O the out point, Alt+X clears both; Play from outside the range (or from its out
 * point, not looping) starts at its in point.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const local = new Map<string, unknown>();
/** Every write, and the next write's failure when set. */
const writes: unknown[] = [];
let failNext: Error | null = null;
vi.mock("../../src/ui/settings/registry.js", async (orig) => ({
  ...(await orig<object>()),
  getValue: (id: string) => local.get(id) ?? null,
  setValue: (id: string, v: unknown) => {
    writes.push(v);
    if (failNext) {
      const e = failNext;
      failNext = null;
      return Promise.reject(e);
    }
    local.set(id, v);
    return Promise.resolve();
  },
}));

import { PLAY_RANGE_ID } from "../../src/shared/settings/core.js";
import { getCommands, isAvailable, runCommand } from "../../src/ui/commands/registry.js";
import {
  activeRange,
  rangeGesture,
  rangeOf,
  withIn,
  withOut,
} from "../../src/ui/panels/play-range.js";
import { registerPlaybackCommands, togglePlayback } from "../../src/ui/panels/preview/commands.js";
import { playStartFrame, useStore } from "../../src/ui/store.js";

describe("a bracket drag (M1)", () => {
  it("shows the range live and writes it once, at the release", () => {
    const shown: unknown[] = [];
    const written: unknown[] = [];
    const g = rangeGesture(
      (r) => shown.push(r),
      (r) => written.push(r),
    );
    g.start();
    g.change(10, 40);
    g.change(12, 40);
    g.change(15, 40);
    expect(written).toEqual([]);
    expect(shown.at(-1)).toEqual({ in: 15, out: 40 });
    g.end(true);
    expect(written).toEqual([{ in: 15, out: 40 }]);
    expect(shown.at(-1)).toBeNull(); // the stored range shows again
  });

  it("Esc writes nothing; a key on a bracket (no drag) writes at once", () => {
    const written: unknown[] = [];
    const g = rangeGesture(
      () => {},
      (r) => written.push(r),
    );
    g.start();
    g.change(10, 40);
    g.change(20, 40); // the kit gives the start value back on Esc
    g.end(false);
    expect(written).toEqual([]);
    g.change(21, 40);
    expect(written).toEqual([{ in: 21, out: 40 }]);
    // a playhead drag (no bracket moved) writes nothing
    g.start();
    g.end(true);
    expect(written).toHaveLength(1);
  });
});

describe("the range's rules", () => {
  it("one rule says where playback starts (I2): Play, the shuttle keys and Loop", () => {
    const r = { in: 30, out: 60 };
    // [frame, dir, loop, range] -> where it starts
    const rows: [number, 1 | -1, boolean, typeof r | null, number][] = [
      [80, 1, false, r, 30], // outside, forward: the in point
      [0, 1, true, r, 30], // outside, looping: the in point, never (0 - 30) mod 31
      [10, -1, false, r, 60], // outside, backward: the out point, where it heads away from
      [60, 1, false, r, 30], // at the out point, not looping: again from the in point
      [60, 1, true, r, 60], // looping: it wraps anyway
      [30, -1, false, r, 60], // backward from the in point, not looping: from the out point
      [45, 1, false, r, 45], // inside: from where it is
      [45, -1, true, r, 45],
      [99, 1, false, null, 0], // no range: the project's ends stand for it
      [50, 1, false, null, 50],
      [0, -1, false, null, 99],
    ];
    for (const [frame, dir, loop, range, want] of rows) {
      expect(playStartFrame(frame, dir, loop, range, 99), `${frame} ${dir} ${loop}`).toBe(want);
    }
  });

  it("reads a stored range within the project; anything else is none", () => {
    expect(rangeOf({ in: 10, out: 50 }, 99)).toEqual({ in: 10, out: 50 });
    // the project got shorter: the out point comes in to its last frame
    expect(rangeOf({ in: 10, out: 150 }, 99)).toEqual({ in: 10, out: 99 });
    expect(rangeOf({ in: 120, out: 150 }, 99)).toBeNull();
    expect(rangeOf(null, 99)).toBeNull();
    expect(rangeOf({ in: "a" }, 99)).toBeNull();
  });

  it("I sets the in point, keeping the out point or taking the last frame", () => {
    expect(withIn(null, 30, 99)).toEqual({ in: 30, out: 99 });
    expect(withIn({ in: 0, out: 50 }, 30, 99)).toEqual({ in: 30, out: 50 });
    // past the out point: the out point goes to the end
    expect(withIn({ in: 0, out: 50 }, 60, 99)).toEqual({ in: 60, out: 99 });
    // on the last frame: the range keeps one frame before it
    expect(withIn(null, 99, 99)).toEqual({ in: 98, out: 99 });
    expect(withIn(null, 0, 0)).toBeNull();
  });

  it("O sets the out point, keeping the in point or taking frame 0", () => {
    expect(withOut(null, 30, 99)).toEqual({ in: 0, out: 30 });
    expect(withOut({ in: 10, out: 50 }, 30, 99)).toEqual({ in: 10, out: 30 });
    // before the in point: the in point goes to the start
    expect(withOut({ in: 40, out: 50 }, 30, 99)).toEqual({ in: 0, out: 30 });
    expect(withOut(null, 0, 99)).toEqual({ in: 0, out: 1 });
  });
});

describe("the range's commands", () => {
  let off: () => void = () => {};
  const command = (id: string) => getCommands().find((c) => c.id === id);
  beforeEach(() => {
    local.clear();
    useStore.setState({ project: { length: 100, fps: 30, load: { project: {} } } as never });
    useStore.getState().pause();
    useStore.getState().setLoop(false);
    useStore.getState().setFrame(20);
    off = registerPlaybackCommands();
  });
  afterEach(() => {
    off();
    useStore.setState({ project: null });
  });

  it("I and O and Alt+X, in the Playback group, need a project", () => {
    expect(command("playback.setIn")).toMatchObject({ shortcut: "I", category: "Playback" });
    expect(command("playback.setOut")).toMatchObject({ shortcut: "O", category: "Playback" });
    expect(command("playback.clearRange")).toMatchObject({ shortcut: "Alt+X" });
    expect(command("playback.setIn")?.needsProject).toBe(true);
    // nothing to clear yet
    expect(isAvailable(command("playback.clearRange") as never)).toBe(false);
  });

  it("set the range at the playhead, project-local, and clear it", async () => {
    await runCommand("playback.setIn");
    useStore.getState().setFrame(60);
    await runCommand("playback.setOut");
    expect(local.get(PLAY_RANGE_ID)).toEqual({ in: 20, out: 60, fps: 30 });
    expect(activeRange()).toEqual({ in: 20, out: 60 });
    expect(isAvailable(command("playback.clearRange") as never)).toBe(true);
    await runCommand("playback.clearRange");
    expect(local.get(PLAY_RANGE_ID)).toBeNull();
    expect(activeRange()).toBeNull();
  });

  it("a failed save is said, once (M2: the settings guide's rule)", async () => {
    writes.length = 0;
    const toasts = () => useStore.getState().toasts.filter((x) => x.tone === "bad");
    const n = toasts().length;
    failNext = new Error("disk full");
    await runCommand("playback.setIn");
    await new Promise((r) => setTimeout(r, 0));
    expect(writes).toHaveLength(1);
    expect(toasts()).toHaveLength(n + 1);
  });

  it("L and J from outside the range start inside it, not frozen at its edge (I2)", () => {
    local.set(PLAY_RANGE_ID, { in: 30, out: 60 });
    useStore.getState().setFrame(0);
    void runCommand("playback.shuttleForward");
    expect(useStore.getState().playback).toMatchObject({ frame: 30, playing: true, speed: 1 });
    useStore.getState().pause();
    useStore.getState().setFrame(90);
    void runCommand("playback.shuttleBack");
    expect(useStore.getState().playback).toMatchObject({ frame: 60, playing: true, speed: -1 });
    useStore.getState().pause();
    // Loop on, from outside: the in point
    useStore.getState().setLoop(true);
    useStore.getState().setFrame(0);
    void runCommand("playback.shuttleForward");
    expect(useStore.getState().playback.frame).toBe(30);
    // a faster shuttle while playing keeps the frame
    useStore.getState().setFrame(40);
    void runCommand("playback.shuttleForward");
    expect(useStore.getState().playback).toMatchObject({ frame: 40, speed: 2 });
    useStore.getState().pause();
  });

  it("Play from outside the range, or from its out point, starts at its in point", () => {
    local.set(PLAY_RANGE_ID, { in: 30, out: 60 });
    useStore.getState().setFrame(80);
    togglePlayback();
    expect(useStore.getState().playback).toMatchObject({ frame: 30, playing: true });
    useStore.getState().pause();
    useStore.getState().setFrame(60);
    togglePlayback();
    expect(useStore.getState().playback.frame).toBe(30);
    useStore.getState().pause();
    // inside it: from where it is
    useStore.getState().setFrame(45);
    togglePlayback();
    expect(useStore.getState().playback.frame).toBe(45);
    useStore.getState().pause();
  });
});
