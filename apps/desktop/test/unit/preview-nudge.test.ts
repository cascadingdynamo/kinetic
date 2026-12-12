import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installKeyHandler, matchShortcut, runCommand } from "../../src/ui/commands/registry.js";
import { applyBatch, gestureInProgress } from "../../src/ui/history.js";
import { setOnScreenQuery } from "../../src/ui/panels/on-screen.js";
import { registerPlaybackCommands } from "../../src/ui/panels/preview/commands.js";
import { registerTimelineCommands } from "../../src/ui/panels/timeline/commands.js";
import { useStore } from "../../src/ui/store.js";
import { timelineDoc } from "./helpers/timeline-doc.js";

let waitingForBitmap = false;

vi.mock("../../src/ui/history.js", async (load) => ({
  ...(await load<typeof import("../../src/ui/history.js")>()),
  gestureInProgress: vi.fn(() => false),
  applyBatch: vi.fn(async () => true),
}));
vi.mock("../../src/ui/panels/preview/playback.js", async (load) => ({
  ...(await load<typeof import("../../src/ui/panels/preview/playback.js")>()),
  getPreviewGeometry: () =>
    waitingForBitmap
      ? null
      : {
          frame: 75,
          clips: [{ clipId: "b", transform: { x: 10, y: -3.5 }, bounds: null }],
        },
}));

const initial = useStore.getState();
let dispose: (() => void)[];
beforeEach(() => {
  useStore.setState({
    project: { length: 300, fps: 30, load: { project: timelineDoc() } } as never,
    playback: { ...initial.playback, frame: 75 },
    selection: { ...initial.selection, clips: ["b"] },
  });
  dispose = [setOnScreenQuery(() => true), registerTimelineCommands(), registerPlaybackCommands()];
});
afterEach(() => {
  for (const off of dispose.reverse()) off();
  useStore.setState(initial);
  waitingForBitmap = false;
  vi.clearAllMocks();
});

function arrow(direction: string, panel = "preview", altKey = true, tagName = "DIV") {
  return {
    key: `Arrow${direction}`,
    altKey,
    target: {
      tagName,
      closest: (s: string) =>
        s === "[data-panel-body]" ? { dataset: { panelBody: panel } } : null,
    },
    preventDefault: vi.fn(),
  } as unknown as KeyboardEvent;
}

it("a transport button left behind by a pointer press yields shortcuts to Timeline", () => {
  expect(matchShortcut(arrow("Right", "preview", true, "BUTTON"))?.id).toBe("clip.nudgeRight");
});

it("does not copy a live drag into a nudge", () => {
  vi.mocked(gestureInProgress).mockReturnValueOnce(true);
  expect(matchShortcut(arrow("Right"))).toBeUndefined();
});

it.each([
  ["Left", "clip.nudgeLeft", "x", 9],
  ["Right", "clip.nudgeRight", "x", 11],
  ["Up", "clip.toPreviousTrack", "y", -4.5],
  ["Down", "clip.toNextTrack", "y", -2.5],
] as const)(
  "Alt+%s moves one project pixel only in Preview",
  async (direction, timeline, axis, value) => {
    expect(matchShortcut(arrow(direction, "timeline"))?.id).toBe(timeline);
    const command = matchShortcut(arrow(direction));
    expect(command?.id).toBe(`preview.nudge${direction}`);
    expect(command?.repeat).toBe(true);
    await runCommand(`preview.nudge${direction}`);
    const animated = axis === "x";
    expect(applyBatch).toHaveBeenCalledWith(
      [
        {
          type: animated ? "setKeyframe" : "setProp",
          payload: {
            clip: "b",
            path: ["transform", axis],
            value,
            ...(animated ? { key: "k2", frame: 75 } : {}),
          },
        },
      ],
      { by: "you", merge: `preview:b:${axis}${animated ? "@75" : ""}` },
    );
  },
);

it("keeps frame stepping and text navigation, and never falls through to Timeline on stale geometry", () => {
  expect(matchShortcut(arrow("Right", "preview", false))?.id).toBe("playback.stepForward");
  let press!: (e: KeyboardEvent) => void;
  const off = installKeyHandler(
    {
      addEventListener: (_: string, f: typeof press) => {
        press = f;
      },
      removeEventListener: () => {},
    } as unknown as Window,
    "main",
  );
  const typing = arrow("Left", "preview", true, "INPUT");
  press(typing);
  expect(typing.preventDefault).not.toHaveBeenCalled();
  useStore.setState({ playback: { ...initial.playback, frame: 76 } });
  press(arrow("Left"));
  expect(applyBatch).not.toHaveBeenCalled();
  off();
});

it.each(["locked", "off", "read-only", "playing", "multiple"])(
  "keeps the Preview shortcut unavailable for %s",
  async (reason) => {
    const doc = {
      tracks: [
        {
          kind: "visual",
          locked: reason === "locked",
          clips: [{ id: "b", enabled: reason !== "off" }],
        },
      ],
    };
    useStore.setState({
      project: {
        length: 300,
        fps: 30,
        load: { project: doc, readOnly: reason === "read-only" },
      } as never,
      playback: { ...initial.playback, frame: 75, playing: reason === "playing" },
      selection: { ...initial.selection, clips: reason === "multiple" ? ["a", "b"] : ["b"] },
    });
    expect(matchShortcut(arrow("Right"))).toBeUndefined();
    await runCommand("preview.nudgeRight");
    expect(applyBatch).not.toHaveBeenCalled();
  },
);

it("keeps agent edits on the caller's history track", async () => {
  await runCommand("preview.nudgeLeft", { by: "agent:demo" });
  expect(applyBatch).toHaveBeenCalledWith(
    expect.any(Array),
    expect.objectContaining({ by: "agent:demo" }),
  );
});

it("counts rapid nudges before redraw only on the document the shortcut just edited", async () => {
  vi.mocked(applyBatch).mockImplementationOnce(async () => {
    waitingForBitmap = true;
    const doc = timelineDoc();
    useStore.getState().showDocument({
      ...doc,
      tracks: [
        {
          id: "main",
          kind: "visual",
          clips: [
            {
              id: "b",
              from: 60,
              duration: 30,
              transform: { x: { keyframes: [{ id: "k2", frame: 75, value: 11 }] } },
            },
          ],
        },
      ],
    });
    return true;
  });
  const first = runCommand("preview.nudgeRight");
  const second = runCommand("preview.nudgeRight");
  await Promise.all([first, second]);
  expect(applyBatch).toHaveBeenNthCalledWith(
    2,
    [
      {
        type: "setKeyframe",
        payload: { clip: "b", key: "k2", path: ["transform", "x"], frame: 75, value: 12 },
      },
    ],
    { by: "you", merge: "preview:b:x@75" },
  );
  useStore.getState().showDocument(timelineDoc());
  expect(matchShortcut(arrow("Right"))).toBeUndefined();
});
