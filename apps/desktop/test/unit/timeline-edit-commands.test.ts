/**
 * The Timeline's keyboard twins (plan Task 28, panels/timeline/commands.ts): split at the playhead
 * (S), delete (Delete), nudge by 1 or 10 frames, trim an edge to the playhead, move to the next or
 * previous track, and the magnet. Each acts on the selected clips through the edit geometry
 * (`model/edits.ts`) and writes one batch: one history entry. None needs the Timeline on screen
 * (a closed panel stays closed); with nothing selected they don't run.
 */
import type { OperationCall } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const batches: { calls: OperationCall[]; merge?: string }[] = [];
vi.mock("../../src/ui/history.js", () => ({
  endGestureFirst: () => {},
  applyBatch: (calls: OperationCall[], o: { merge?: string }) => {
    batches.push({ calls, ...(o.merge ? { merge: o.merge } : {}) });
    return Promise.resolve(true);
  },
  // the settings runtime (solo's Turn Off Solo reads it) listens for applied operations
  onOperationApplied: () => () => {},
}));

import {
  getCommands,
  isAvailable,
  menuCommands,
  runCommand,
} from "../../src/ui/commands/registry.js";
import { setOnScreenQuery } from "../../src/ui/panels/on-screen.js";
import { registerTimelineCommands } from "../../src/ui/panels/timeline/commands.js";
import { magnetOn, setMagnet } from "../../src/ui/panels/timeline/magnet.js";
import { useStore } from "../../src/ui/store.js";
import { timelineDoc } from "./helpers/timeline-doc.js";

let off: () => void = () => {};
let offScreen: () => void = () => {};
const select = (...clips: string[]) =>
  useStore.setState({ selection: { ...useStore.getState().selection, clips } });
const playhead = (frame: number) =>
  useStore.setState({ playback: { ...useStore.getState().playback, frame } });

beforeEach(() => {
  batches.length = 0;
  offScreen = setOnScreenQuery(() => false);
  useStore.setState({
    // a fake store: `length` is set by hand and never derived from the document (which says
    // "fit"), so these rows don't cover a length that follows the final clip; the Timeline's
    // extent tests (timeline-extent.test.ts) and the integration edits do
    project: { length: 300, fps: 30, load: { project: timelineDoc() } } as never,
  });
  select();
  playhead(0);
  setMagnet(true);
  off = registerTimelineCommands();
});
afterEach(() => {
  off();
  offScreen();
  useStore.setState({ project: null });
});

const KEYS: [string, string][] = [
  ["clip.split", "S"],
  ["clip.delete", "Delete"],
  ["clip.nudgeLeft", "Alt+ArrowLeft"],
  ["clip.nudgeRight", "Alt+ArrowRight"],
  ["clip.nudgeLeft10", "Alt+Shift+ArrowLeft"],
  ["clip.nudgeRight10", "Alt+Shift+ArrowRight"],
  ["clip.trimStartToPlayhead", "["],
  ["clip.trimEndToPlayhead", "]"],
  ["clip.toPreviousTrack", "Alt+ArrowUp"],
  ["clip.toNextTrack", "Alt+ArrowDown"],
  // Task 38: the ripple edits
  ["clip.rippleDelete", "Shift+Delete"],
  ["clip.rippleTrimStart", "Q"],
  ["clip.rippleTrimEnd", "W"],
  ["timeline.magnet", "N"],
  ["timeline.zoomIn", "Alt+="],
  ["timeline.zoomOut", "Alt+-"],
  ["timeline.zoomFit", "Alt+0"],
  ["timeline.panLeft", "Alt+PageUp"],
  ["timeline.panRight", "Alt+PageDown"],
];

const command = (id: string) => getCommands().find((c) => c.id === id);

describe("the Timeline's edit commands", () => {
  it("have their keys, written in the command definitions", () => {
    for (const [id, key] of KEYS) expect(command(id)?.shortcut, id).toBe(key);
  });

  it("don't run with nothing selected, and need no panel on screen", () => {
    for (const [id] of KEYS.filter(([i]) => i.startsWith("clip."))) {
      const c = command(id);
      expect(c && isAvailable(c), id).toBe(false);
      expect(c?.needsPanel, id).toBeUndefined();
    }
    select("a");
    for (const [id] of KEYS.filter(([i]) => i.startsWith("clip."))) {
      const c = command(id);
      expect(c && isAvailable(c), id).toBe(true);
    }
  });

  it("split the selected clips under the playhead, as one entry", async () => {
    select("a", "b", "c");
    playhead(70);
    await runCommand("clip.split");
    expect(batches).toEqual([{ calls: [{ type: "splitClip", payload: { clip: "b", at: 70 } }] }]);
  });

  it("delete the selected clips, as one entry", async () => {
    select("a", "d");
    await runCommand("clip.delete");
    expect(batches).toEqual([
      {
        calls: [
          { type: "removeClip", payload: { clip: "a" } },
          { type: "removeClip", payload: { clip: "d" } },
        ],
      },
    ]);
  });

  it("delete and close the gap, as one entry", async () => {
    select("b");
    await runCommand("clip.rippleDelete");
    expect(batches).toEqual([
      {
        calls: [
          { type: "removeClip", payload: { clip: "b" } },
          { type: "moveClips", payload: { clips: ["c"], by: -30 } },
        ],
      },
    ]);
  });

  it("ripple trim the start or the end to the playhead, each one entry", async () => {
    select("a");
    playhead(20);
    await runCommand("clip.rippleTrimEnd");
    select("b");
    playhead(70);
    await runCommand("clip.rippleTrimStart");
    expect(batches).toEqual([
      {
        calls: [
          { type: "trimClip", payload: { clip: "a", edge: "end", frame: 20 } },
          { type: "moveClips", payload: { clips: ["b", "c"], by: -10 } },
        ],
      },
      {
        calls: [
          { type: "trimClip", payload: { clip: "b", edge: "start", frame: 70 } },
          { type: "moveClips", payload: { clips: ["b", "c"], by: -10 } },
        ],
      },
    ]);
  });

  it("the Edit menu holds split, delete, the trims, off/on and grouping; nudges and track moves are keys and palette", () => {
    const clip = menuCommands("Edit")
      .map((c) => c.id)
      .filter((id) => id.startsWith("clip."));
    expect(clip).toEqual([
      "clip.split",
      "clip.delete",
      "clip.trimStartToPlayhead",
      "clip.trimEndToPlayhead",
      // Task 38: the ripple edits
      "clip.rippleDelete",
      "clip.rippleTrimStart",
      "clip.rippleTrimEnd",
      // Task 37: the clip states; the colour labels are palette-only
      "clip.toggleEnabled",
      "clip.group",
      "clip.ungroup",
    ]);
    // their own group: a separator parts them from Undo and Redo
    expect(
      new Set(
        menuCommands("Edit")
          .filter((c) => c.id.startsWith("clip."))
          .map((c) => c.menuGroup),
      ),
    ).toEqual(new Set(["clip"]));
  });

  it("nudge by 1 and 10 frames, repeated presses joining one entry", async () => {
    select("d");
    await runCommand("clip.nudgeRight");
    await runCommand("clip.nudgeLeft10");
    expect(batches.map((b) => b.calls[0]?.payload)).toEqual([
      { clip: "d", from: 41 },
      { clip: "d", from: 30 },
    ]);
    expect(batches[0]?.merge).toBe("timeline.nudge:d");
    expect(command("clip.nudgeRight")?.repeat).toBe(true);
  });

  it("trim an edge to the playhead", async () => {
    select("b");
    playhead(70);
    await runCommand("clip.trimStartToPlayhead");
    await runCommand("clip.trimEndToPlayhead");
    expect(batches.map((b) => b.calls)).toEqual([
      [{ type: "trimClip", payload: { clip: "b", edge: "start", frame: 70 } }],
      [{ type: "trimClip", payload: { clip: "b", edge: "end", frame: 70 } }],
    ]);
  });

  it("move a clip to the next or previous track it may go on", async () => {
    select("d");
    await runCommand("clip.toPreviousTrack");
    expect(batches[0]?.calls).toEqual([
      { type: "moveClip", payload: { clip: "d", from: 40, track: "main" } },
    ]);
  });

  it("write nothing when nothing would change", async () => {
    select("a");
    playhead(200);
    await runCommand("clip.split");
    await runCommand("clip.nudgeLeft");
    expect(batches).toEqual([]);
  });

  it("toggle the magnet, shown as a check", async () => {
    expect(command("timeline.magnet")?.checked?.()).toBe(true);
    await runCommand("timeline.magnet");
    expect(magnetOn()).toBe(false);
    expect(command("timeline.magnet")?.checked?.()).toBe(false);
  });
});
