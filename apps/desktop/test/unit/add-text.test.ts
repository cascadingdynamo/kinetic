/**
 * Add Text (`panels/timeline/add-text.ts`): one batch, so one Undo, puts a text clip at the
 * playhead with its starting values, on the track `landingTrack` picks or a new one, with a font
 * copied first when the project has none; then it is the selection, and the Inspector's Text
 * field is asked for the keyboard when the Inspector is on screen. The calls run through the real
 * operations here, so a batch that main would refuse fails.
 */
import { applyBatchToText, createOperationContext, type OperationCall } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Doc = Record<string, unknown> & {
  assets: Record<string, unknown>[];
  tracks: { id: string; name: string; clips: Record<string, unknown>[] }[];
};
const batches: { calls: OperationCall[]; label?: string }[] = [];
let refuse = false;
vi.mock("../../src/ui/history.js", () => ({
  endGestureFirst: () => {},
  applyBatch: (calls: OperationCall[], o: { label?: string }) => {
    batches.push({ calls, ...(o.label ? { label: o.label } : {}) });
    if (refuse) return Promise.resolve(false);
    const p = useStore.getState().project as NonNullable<
      ReturnType<typeof useStore.getState>["project"]
    >;
    const r = applyBatchToText(JSON.stringify(p.load.project), calls, createOperationContext(null));
    if (!("text" in r)) throw new Error(JSON.stringify(r));
    show(JSON.parse(r.text));
    return Promise.resolve(true);
  },
  onOperationApplied: () => () => {},
}));

import { EMPTY_SELECTION } from "../../src/shared/selection.js";
import {
  getCommands,
  menuCommands,
  runCommand,
  searchCommands,
} from "../../src/ui/commands/registry.js";
import { takeTextFocus } from "../../src/ui/panels/inspector/text-focus.js";
import { setOnScreenQuery } from "../../src/ui/panels/on-screen.js";
import { clipAdded } from "../../src/ui/panels/timeline/clip-added.js";
import { registerTimelineCommands } from "../../src/ui/panels/timeline/commands.js";
import { useStore } from "../../src/ui/store.js";

const FONT = { id: "own", type: "font", path: "own.ttf" };
const doc = (o: Partial<Doc> = {}): Doc => ({
  schemaVersion: 3,
  settings: { width: 1080, height: 1920, fps: 30, durationFrames: "fit", background: "#000000" },
  assets: [FONT],
  tracks: [{ id: "main", name: "Main", kind: "visual", clips: [] } as Doc["tracks"][number]],
  ...o,
});
function show(project: Doc, o: { sessionId?: number; readOnly?: string } = {}) {
  const before = useStore.getState().project;
  useStore.setState({
    project: {
      length: 300,
      fps: 30,
      sessionId: o.sessionId ?? before?.sessionId ?? 1,
      load: { project, ...(o.readOnly ? { readOnly: o.readOnly } : {}) },
    } as never,
  });
}
const shown = () => useStore.getState().project?.load.project as Doc;
const toasts = () => useStore.getState().toasts.map((x) => x.text);

const copyStarterFont = vi.fn();
let offs: (() => void)[] = [];
let inspector = false;
beforeEach(() => {
  batches.length = 0;
  refuse = false;
  inspector = false;
  copyStarterFont.mockReset().mockResolvedValue({ path: "assets/fonts/Inter-Bold.ttf" });
  vi.stubGlobal("window", { kinetic: { project: { copyStarterFont } } });
  useStore.setState({
    project: null,
    selection: EMPTY_SELECTION,
    toasts: [],
    playback: { ...useStore.getState().playback, frame: 12 },
  });
  show(doc(), { sessionId: 1 });
  offs = [setOnScreenQuery((id) => id === "inspector" && inspector), registerTimelineCommands()];
});
afterEach(() => {
  for (const off of offs) off();
  useStore.setState({ project: null, toasts: [] });
  vi.unstubAllGlobals();
});
const add = () => runCommand("clip.addText");

describe("Add Text", () => {
  it("is T, the Add menu's, and found by “text” and “add”", () => {
    const c = getCommands().find((x) => x.id === "clip.addText");
    expect(c).toMatchObject({ title: "Add Text", shortcut: "T", needsProject: true });
    expect(menuCommands("Add").map((x) => x.id)).toEqual(["clip.addText"]);
    for (const q of ["text", "add"])
      expect(
        searchCommands(q).map((x) => x.id),
        q,
      ).toContain("clip.addText");
  });

  it("puts a text clip at the playhead, 5 seconds long, sized for the video", async () => {
    await add();
    expect(batches).toHaveLength(1);
    expect(batches[0]?.label).toBe("command.clip.addText");
    const [clip] = shown().tracks[0]?.clips ?? [];
    expect(clip).toEqual({
      id: expect.any(String),
      component: "Text",
      from: 12,
      duration: 150,
      props: { text: "Text", font: "own", size: 90, maxWidth: 864 },
    });
    expect(copyStarterFont).not.toHaveBeenCalled();
    expect(useStore.getState().playback.frame).toBe(12);
    expect(useStore.getState().selection.clips).toEqual([clip?.id]);
    expect(clipAdded().text).toBe("Added Text to Main");
  });

  it("writes whole frames for any frame rate", async () => {
    useStore.setState({ project: { ...useStore.getState().project, fps: 29.97 } as never });
    await add();
    expect(shown().tracks[0]?.clips[0]?.duration).toBe(150);
  });

  it("brings the font and a track in the same batch when the project has neither", async () => {
    show(doc({ assets: [], tracks: [] }));
    await add();
    expect(copyStarterFont).toHaveBeenCalledWith(1);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.calls.map((c) => c.type)).toEqual(["addAsset", "addTrack", "addClip"]);
    const now = shown();
    expect(now.assets).toMatchObject([{ type: "font", path: "assets/fonts/Inter-Bold.ttf" }]);
    expect(now.tracks).toMatchObject([{ name: "Track 1", kind: "visual" }]);
    expect(now.tracks[0]?.clips[0]?.props).toMatchObject({ font: now.assets[0]?.id });
  });

  it("a second press goes on a new track on top, with a name of its own", async () => {
    show(doc({ tracks: [{ id: "x", name: "Track 2", kind: "visual", clips: [] } as never] }));
    await add();
    await add();
    expect(shown().tracks.map((x) => [x.name, x.clips.length])).toEqual([
      ["Track 2", 1],
      ["Track 3", 1],
    ]);
  });

  it("two quick presses share one font", async () => {
    show(doc({ assets: [] }));
    await Promise.all([add(), add()]);
    expect(shown().assets).toHaveLength(1);
    expect(shown().tracks.flatMap((x) => x.clips)).toHaveLength(2);
  });

  it("asks for the Text field only while the Inspector is on screen", async () => {
    await add();
    const first = useStore.getState().selection.clips;
    expect(takeTextFocus(first, ["props", "text"])).toBeUndefined();
    inspector = true;
    await add();
    const second = useStore.getState().selection.clips;
    expect(takeTextFocus(first, ["props", "text"])).toBeUndefined();
    expect(takeTextFocus(second, ["name"])).toBeUndefined();
    expect(takeTextFocus(second, ["props", "text"])).toBeTypeOf("function");
    // once only
    expect(takeTextFocus(second, ["props", "text"])).toBeUndefined();
  });

  it.each([
    ["diskFull", "Couldn't copy the font into the project. Free some disk space, then try again."],
    [
      "readOnly",
      "Couldn't copy the font into the project. Make the project folder writable, then try again.",
    ],
    [
      "notFolder",
      "Couldn't copy the font into the project. Make “assets/fonts” a normal folder, then try again.",
    ],
    [
      "failed",
      "Couldn't copy the font into the project. Check the project folder, then try again.",
    ],
  ])("changes nothing and says why when the font can't be copied: %s", async (problem, text) => {
    show(doc({ assets: [] }));
    copyStarterFont.mockResolvedValue({ problem });
    await add();
    expect(batches).toEqual([]);
    expect(toasts()).toEqual([text]);
  });

  it("does nothing in another project opened during the copy", async () => {
    show(doc({ assets: [] }));
    copyStarterFont.mockImplementation(async () => {
      show(doc({ assets: [] }), { sessionId: 2 });
      return { path: "assets/fonts/Inter-Bold.ttf" };
    });
    await add();
    expect(batches).toEqual([]);
    expect(toasts()).toEqual([]);
  });

  it("lands by the document as it is after the copy", async () => {
    show(doc({ assets: [] }));
    copyStarterFont.mockImplementation(async () => {
      // an agent added a font and locked the track meanwhile
      const d = doc();
      show({ ...d, tracks: d.tracks.map((x) => ({ ...x, locked: true })) });
      return { path: "assets/fonts/Inter-Bold.ttf" };
    });
    await add();
    expect(batches[0]?.calls.map((c) => c.type)).toEqual(["addTrack", "addClip"]);
    expect(shown().tracks[1]?.clips[0]?.props).toMatchObject({ font: "own" });
  });

  it("copies nothing into a project it may not change; the write says why", async () => {
    refuse = true;
    show(doc({ assets: [] }), { readOnly: "newer-version" });
    const said = clipAdded().n;
    await add();
    expect(copyStarterFont).not.toHaveBeenCalled();
    expect(batches).toHaveLength(1);
    expect(useStore.getState().selection.clips).toEqual([]);
    expect(clipAdded().n).toBe(said);
  });
});
