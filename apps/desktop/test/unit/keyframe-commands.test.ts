/**
 * Next and previous keyframe (#52, M3 Task 33, `ui/editing/commands.ts`): the playhead jumps to
 * the focused value's next or previous key, over the selected clips; with no focused value, to
 * any keyed value of theirs. Shift+J and Shift+K (J/K are the shuttle; ←/→ stay frame step).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getCommands, runCommand } from "../../src/ui/commands/registry.js";
import { registerKeyframeCommands } from "../../src/ui/editing/commands.js";
import { useStore } from "../../src/ui/store.js";

const keyed = (...frames: number[]) => ({
  keyframes: frames.map((frame, i) => ({ id: `k${frame}_${i}`, frame, value: i })),
});
const doc = (w = keyed(10, 50)) => ({
  schemaVersion: 2,
  settings: {},
  tracks: [
    {
      id: "t1",
      kind: "visual",
      clips: [
        {
          id: "a",
          component: "Rect",
          from: 0,
          duration: 100,
          props: { w },
          transform: { x: keyed(30) },
        },
        { id: "b", component: "Rect", from: 100, duration: 100, props: { w: keyed(70, 400) } },
      ],
    },
  ],
});

let off: () => void = () => {};
const playhead = () => useStore.getState().playback.frame;
const at = (frame: number) =>
  useStore.setState({ playback: { ...useStore.getState().playback, frame, playing: false } });
const select = (clips: string[], focusedValue?: { clip: string; path: string[] }) =>
  useStore.setState({
    selection: { clips, keyframes: [], ...(focusedValue ? { focusedValue } : {}) },
  });

beforeEach(() => {
  useStore.setState({
    project: { length: 300, fps: 30, load: { project: doc() } } as never,
  });
  at(0);
  select([]);
  off = registerKeyframeCommands();
});
afterEach(() => {
  off();
  useStore.setState({ project: null });
});

describe("keyframe commands (#52)", () => {
  it("are bound to Shift+J and Shift+K and need a project", () => {
    const c = (id: string) => getCommands().find((x) => x.id === id);
    expect(c("keyframe.previous")?.shortcut).toBe("Shift+J");
    expect(c("keyframe.next")?.shortcut).toBe("Shift+K");
    expect(c("keyframe.next")?.needsProject).toBe(true);
  });

  it("skips the same malformed focused color keys as the Inspector", async () => {
    const data = doc();
    const clip = data.tracks[0]?.clips[0];
    if (!clip) throw Error("missing fixture");
    Object.assign(clip.props, {
      fill: {
        keyframes: [
          { id: "start", frame: 0, value: "bad" },
          { id: "end", frame: 10, value: "#ffffff" },
        ],
      },
    });
    useStore.setState({ project: { length: 300, fps: 30, load: { project: data } } as never });
    select(["a"], { clip: "a", path: ["props", "fill"] });
    at(5);
    await runCommand("keyframe.next");
    expect(playhead()).toBe(5);
    await runCommand("keyframe.previous");
    expect(playhead()).toBe(5);
  });

  it("finds both neighbours without spreading a long animation into function arguments", async () => {
    const count = 145_000;
    const keyframes = Array.from({ length: count }, (_, i) => ({
      id: `k${i}`,
      frame: i + 1,
      value: i,
    }));
    useStore.setState({
      project: { length: count + 2, fps: 30, load: { project: doc({ keyframes }) } } as never,
    });
    select(["a"], { clip: "a", path: ["props", "w"] });
    await runCommand("keyframe.next");
    expect(playhead()).toBe(1);
    at(count + 1);
    await runCommand("keyframe.previous");
    expect(playhead()).toBe(count);
  });

  it("jump between the focused value's keys, over the selected clips", async () => {
    select(["a", "b"], { clip: "a", path: ["props", "w"] });
    await runCommand("keyframe.next");
    expect(playhead()).toBe(10);
    await runCommand("keyframe.next");
    expect(playhead()).toBe(50);
    // b's key at 70 counts too (the same value of every selected clip); x's key at 30 doesn't
    await runCommand("keyframe.next");
    expect(playhead()).toBe(70);
    await runCommand("keyframe.previous");
    expect(playhead()).toBe(50);
  });

  it("skip a key past the video's end, and do nothing with no key that way", async () => {
    select(["b"], { clip: "b", path: ["props", "w"] });
    at(70);
    await runCommand("keyframe.next");
    expect(playhead()).toBe(70);
    await runCommand("keyframe.previous");
    expect(playhead()).toBe(70);
  });

  it("with no focused value, jump to any keyed value of the selected clips", async () => {
    select(["a"]);
    await runCommand("keyframe.next");
    expect(playhead()).toBe(10);
    await runCommand("keyframe.next");
    expect(playhead()).toBe(30);
  });

  it("with nothing selected, do nothing", async () => {
    at(20);
    await runCommand("keyframe.next");
    await runCommand("keyframe.previous");
    expect(playhead()).toBe(20);
  });

  it("pause playback first, as a frame step does", async () => {
    select(["a"]);
    useStore.setState({ playback: { ...useStore.getState().playback, playing: true } });
    await runCommand("keyframe.next");
    expect(useStore.getState().playback.playing).toBe(false);
    expect(playhead()).toBe(10);
  });
});
