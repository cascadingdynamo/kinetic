/**
 * The clip meta commands (plan Task 37, panels/timeline/meta-commands.ts): turn the selected clips
 * off or on (Shift+E), group them (Ctrl+G), ungroup them (Ctrl+Shift+G), and give them a colour
 * label or take it off (palette only). Each writes one batch of `setClipMeta` or `setClipGroup`
 * calls (one history entry), only for the clips it changes; none needs the Timeline on screen.
 */
import type { OperationCall, ProjectDoc } from "@kinetic/project";
import { CLIP_LABELS } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const batches: OperationCall[][] = [];
vi.mock("../../src/ui/history.js", () => ({
  endGestureFirst: () => {},
  applyBatch: (calls: OperationCall[]) => {
    batches.push(calls);
    return Promise.resolve(true);
  },
  onOperationApplied: () => () => {},
}));

import { getCommands, isAvailable, runCommand } from "../../src/ui/commands/registry.js";
import { setOnScreenQuery } from "../../src/ui/panels/on-screen.js";
import { registerTimelineCommands } from "../../src/ui/panels/timeline/commands.js";
import { useStore } from "../../src/ui/store.js";
import { timelineDoc } from "./helpers/timeline-doc.js";

type Obj = Record<string, unknown>;

/** The small project with some members set on its clips. */
function docWith(members: Record<string, Obj>): ProjectDoc {
  const doc = timelineDoc() as unknown as { tracks: { clips: Obj[] }[] };
  for (const t of doc.tracks)
    for (const c of t.clips) Object.assign(c, members[c.id as string] ?? {});
  return doc as unknown as ProjectDoc;
}

let off: () => void = () => {};
let offScreen: () => void = () => {};
const open = (doc: ProjectDoc) =>
  useStore.setState({ project: { length: 300, fps: 30, load: { project: doc } } as never });
const select = (...clips: string[]) =>
  useStore.setState({ selection: { ...useStore.getState().selection, clips } });
const command = (id: string) => getCommands().find((c) => c.id === id);

beforeEach(() => {
  batches.length = 0;
  offScreen = setOnScreenQuery(() => false);
  open(timelineDoc());
  select();
  off = registerTimelineCommands();
});
afterEach(() => {
  off();
  offScreen();
  useStore.setState({ project: null });
});

const meta = (clip: string, p: Obj): OperationCall => ({
  type: "setClipMeta",
  payload: { clip, ...p },
});

describe("the clip meta commands", () => {
  it("have their keys; the colour labels are palette-only", () => {
    expect(command("clip.toggleEnabled")?.shortcut).toBe("Shift+E");
    expect(command("clip.group")?.shortcut).toBe("Ctrl+G");
    expect(command("clip.ungroup")?.shortcut).toBe("Ctrl+Shift+G");
    for (const l of CLIP_LABELS) {
      const c = command(`clip.color.${l}`);
      expect(c?.shortcut, l).toBeUndefined();
      expect(c?.menu, l).toBe(false);
    }
    expect(command("clip.colorNone")?.menu).toBe(false);
    expect(command("clip.color.red")?.title).toBe("Label Clips Red");
  });

  it("need a selection, never the panel; Group needs two clips, Ungroup a grouped one", () => {
    const ids = ["clip.toggleEnabled", "clip.group", "clip.ungroup", "clip.color.red"];
    for (const id of ids) {
      expect(isAvailable(command(id) as never), id).toBe(false);
      expect(command(id)?.needsPanel, id).toBeUndefined();
    }
    select("a");
    expect(isAvailable(command("clip.toggleEnabled") as never)).toBe(true);
    expect(isAvailable(command("clip.color.red") as never)).toBe(true);
    expect(isAvailable(command("clip.group") as never)).toBe(false);
    expect(isAvailable(command("clip.ungroup") as never)).toBe(false);
    select("a", "s");
    expect(isAvailable(command("clip.group") as never)).toBe(true);
    open(docWith({ a: { group: "g" } }));
    select("a");
    expect(isAvailable(command("clip.ungroup") as never)).toBe(true);
  });

  it("turn the selected clips off as one entry; when all are off, on again", async () => {
    select("a", "b");
    await runCommand("clip.toggleEnabled");
    expect(batches).toEqual([[meta("a", { enabled: false }), meta("b", { enabled: false })]]);
    open(docWith({ a: { enabled: false }, b: { enabled: false } }));
    await runCommand("clip.toggleEnabled");
    expect(batches[1]).toEqual([meta("a", { enabled: true }), meta("b", { enabled: true })]);
  });

  it("a mix of on and off clips: the ones off go on (as the Inspector's mixed switch)", async () => {
    open(docWith({ a: { enabled: false } }));
    select("a", "b");
    await runCommand("clip.toggleEnabled");
    expect(batches).toEqual([[meta("a", { enabled: true })]]);
  });

  it("the title says what it will do: Off when all are on, else On", () => {
    select("a", "b");
    expect(command("clip.toggleEnabled")?.title).toBe("Turn Clips Off");
    expect(command("clip.toggleEnabled")?.does).toBe("Turns the selected clips off");
    open(docWith({ a: { enabled: false } }));
    select("a", "b");
    expect(command("clip.toggleEnabled")?.title).toBe("Turn Clips On");
    expect(command("clip.toggleEnabled")?.does).toBe("Turns the selected clips on");
  });

  it("group the selected clips under a group id no clip uses; linked audio is a group of two", async () => {
    open(docWith({ c: { group: "group-1" }, d: { group: "group-1" } }));
    select("a", "s");
    await runCommand("clip.group");
    expect(batches).toEqual([
      [{ type: "setClipGroup", payload: { clips: ["a", "s"], group: "group-2" } }],
    ]);
  });

  it("group does nothing when the selection already is exactly one group", async () => {
    open(docWith({ a: { group: "g" }, s: { group: "g" } }));
    select("a", "s");
    expect(isAvailable(command("clip.group") as never)).toBe(false);
    await runCommand("clip.group");
    expect(batches).toEqual([]);
    // part of a group (after going in to its clips) can still become a group of its own
    open(docWith({ a: { group: "g" }, s: { group: "g" }, b: { group: "g" } }));
    select("a", "s");
    expect(isAvailable(command("clip.group") as never)).toBe(true);
  });

  it("ungroup takes every clip of the selected clips' groups out", async () => {
    open(docWith({ a: { group: "g" }, s: { group: "g" }, c: { group: "h" } }));
    select("a");
    await runCommand("clip.ungroup");
    expect(batches).toEqual([
      [{ type: "setClipGroup", payload: { clips: ["s", "a"], group: null } }],
    ]);
  });

  it("label the selected clips, only those that differ; none takes labels off", async () => {
    open(docWith({ a: { label: "teal" }, b: { label: "red" } }));
    select("a", "b", "c");
    await runCommand("clip.color.teal");
    expect(batches).toEqual([[meta("b", { label: "teal" }), meta("c", { label: "teal" })]]);
    await runCommand("clip.colorNone");
    expect(batches[1]).toEqual([meta("a", { label: null }), meta("b", { label: null })]);
  });
});
