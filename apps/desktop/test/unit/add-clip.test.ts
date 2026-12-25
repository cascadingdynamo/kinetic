/**
 * Adding to the Timeline (`panels/timeline/add-clip.ts`, `AddMenu.tsx`). Add Text: one batch, so one Undo, puts a text clip at the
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
const batches: { calls: OperationCall[]; label?: string; labelText?: string }[] = [];
let refuse = false;
vi.mock("../../src/ui/history.js", () => ({
  endGestureFirst: () => {},
  applyBatch: (calls: OperationCall[], { label, labelText }: Record<string, string>) => {
    batches.push({ calls, ...(label ? { label } : {}), ...(labelText ? { labelText } : {}) });
    if (refuse) return Promise.resolve(false);
    const p = useStore.getState().project as NonNullable<
      ReturnType<typeof useStore.getState>["project"]
    >;
    const r = applyBatchToText(
      JSON.stringify(p.load.project),
      calls,
      createOperationContext(pageComponents()),
    );
    if (!("text" in r)) throw new Error(JSON.stringify(r));
    show(JSON.parse(r.text));
    return Promise.resolve(true);
  },
  onOperationApplied: () => () => {},
}));

import { BUILTIN_COMPONENTS, p } from "@kinetic/engine";
import { EMPTY_SELECTION } from "../../src/shared/selection.js";
import {
  getCommands,
  menuCommands,
  runCommand,
  searchCommands,
} from "../../src/ui/commands/registry.js";
import type { MenuEntry } from "../../src/ui/look/kit/Menu.js";
import { pageComponents, setPageComponents } from "../../src/ui/page-components.js";
import { takeTextFocus } from "../../src/ui/panels/inspector/text-focus.js";
import { setOnScreenQuery } from "../../src/ui/panels/on-screen.js";
import { addMenuItems } from "../../src/ui/panels/timeline/AddMenu.js";
import { addComponent } from "../../src/ui/panels/timeline/add-clip.js";
import { clipAdded } from "../../src/ui/panels/timeline/clip-added.js";
import { registerTimelineCommands } from "../../src/ui/panels/timeline/commands.js";
import { currentTimelineModel } from "../../src/ui/panels/timeline/use-model.js";
import { setTimelineViewport } from "../../src/ui/panels/timeline/viewport-handle.js";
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
  setPageComponents(null);
  useStore.setState({ project: null, toasts: [] });
  vi.unstubAllGlobals();
});
const add = () => runCommand("clip.addText");

describe("Add Text", () => {
  it("is T, the Add menu's, and found by “text” and “add”", () => {
    const c = getCommands().find((x) => x.id === "clip.addText");
    expect(c).toMatchObject({ title: "Add Text", shortcut: "T", needsProject: true });
    expect(menuCommands("Add").map((x) => x.id)).toEqual([
      "clip.addText",
      "clip.addCaption",
      "timeline.addMenu",
      "file.import",
      "track.addVisual",
      "track.addAudio",
    ]);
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
      props: {
        text: "Text",
        font: "own",
        size: 90,
        color: "#ffffff",
        align: "center",
        maxWidth: 864,
        lineHeight: 1.2,
      },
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
    expect(copyStarterFont).toHaveBeenCalledWith(1, undefined);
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

const TABLE = new Map([
  ["BarChart", { props: { title: p.text(), font: p.asset({ kind: "font" }), rows: p.int() } }],
  ["Badge", { props: { picture: p.asset({ kind: "image" }) } }],
]);
const lastClip = () => shown().tracks.at(-1)?.clips.at(-1);
const labels = (items: MenuEntry[]) =>
  items.map((x) => ("label" in x ? `${x.disabled ? "-" : ""}${x.label}` : "separator"));
const laneOf = (id: string) => currentTimelineModel().tracks.find((x) => x.id === id);

describe("Add a component", () => {
  it.each([
    [
      "clip.addCaption",
      {
        component: "Caption",
        props: {
          text: "Caption",
          font: "own",
          size: 90,
          color: "#ffffff",
          boxColor: "#000000cc",
          padding: 16,
          y: 576,
        },
      },
    ],
    ["clip.addRect", { component: "Rect", props: { w: 400, h: 400, fill: "#ffffff", radius: 0 } }],
    [
      "clip.addGradient",
      { component: "Gradient", props: { from: "#000000", to: "#ffffff", angle: 180 } },
    ],
  ])("%s writes its starting values into the clip, as one named entry", async (id, clip) => {
    await runCommand(id);
    expect(lastClip()).toEqual({ id: expect.any(String), from: 12, duration: 150, ...clip });
    expect(batches).toMatchObject([{ label: `command.${id}` }]);
  });

  it.each(["Text", "Caption", "Rect", "Gradient"])(
    "writes down every value of %s, so a later default never changes an old project",
    async (name) => {
      await addComponent(name);
      const { props } = BUILTIN_COMPONENTS.get(name) ?? { props: {} };
      expect(Object.keys(lastClip()?.props ?? {}).sort()).toEqual(Object.keys(props).sort());
    },
  );

  it("leaves out only the defaults the operation would refuse", async () => {
    const props = {
      title: p.text(),
      count: p.number({ min: 1, default: 0 }),
      rows: p.list(p.object({ label: p.text() }), { default: [{}] }),
      pictures: p.list(p.asset({ kind: "image" }), { default: ["gone"] }),
      size: p.number({ min: 1, default: 7 }),
    };
    setPageComponents(new Map([["Odd", { props }]]));
    await runCommand("clip.addComponent.Odd");
    expect(lastClip()).toMatchObject({ component: "Odd" });
    expect(lastClip()?.props).toEqual({ title: "", size: 7 });
  });

  it("gives a sound prop the project's first sound, and leaves an asset it has none for unset", async () => {
    show(doc({ assets: [{ id: "snd", type: "audio", path: "a.wav" }] }));
    const props = { sound: p.asset({ kind: "audio" }), picture: p.asset({ kind: "image" }) };
    setPageComponents(new Map([["Beat", { props }]]));
    await runCommand("clip.addComponent.Beat");
    expect(lastClip()?.props).toEqual({ sound: "snd" });
  });

  it("names a project component's entry by it, with a new font and track too", async () => {
    show(doc({ assets: [], tracks: [] }));
    setPageComponents(TABLE);
    await addComponent("BarChart", { track: null, frame: 5, fps: 30 });
    expect(batches).toMatchObject([{ labelText: "Add BarChart" }]);
    expect(batches[0]?.calls).toHaveLength(3);
  });

  it.each([
    ["the playhead", undefined, 24],
    ["the pointer", { track: "main", frame: 50, fps: 30 }, 100],
  ])(
    "keeps the time of %s when the frame rate changes while the font is copied",
    async (_, place, from) => {
      show(doc({ assets: [] }));
      copyStarterFont.mockImplementation(async () => {
        useStore.setState((s) => ({ project: { ...s.project, fps: 60 } as never }));
        return { path: "assets/fonts/Inter-Bold.ttf" };
      });
      await addComponent("Text", place);
      expect(lastClip()).toMatchObject({ from });
    },
  );

  it("copies no font for what shows no words", async () => {
    show(doc({ assets: [] }));
    await runCommand("clip.addRect");
    expect(copyStarterFont).not.toHaveBeenCalled();
    await runCommand("clip.addCaption");
    expect(copyStarterFont).toHaveBeenCalledTimes(1);
  });

  it("a project's component starts with its defaults written down and the project's files", async () => {
    show(doc({ assets: [{ id: "pic", type: "image", path: "a.png" }] }));
    setPageComponents(TABLE);
    await runCommand("clip.addComponent.BarChart");
    expect(batches[0]?.calls.map((c) => c.type)).toEqual(["addAsset", "addClip"]);
    expect(lastClip()?.props).toEqual({ title: "", rows: 0, font: shown().assets[1]?.id });
    await runCommand("clip.addComponent.Badge");
    expect(lastClip()?.props).toEqual({ picture: "pic" });
  });

  it("follows the project's components: a command each, found by name", () => {
    const own = () => getCommands().filter((c) => c.id.startsWith("clip.addComponent."));
    expect(own()).toEqual([]);
    setPageComponents(TABLE);
    expect(own().map((c) => c.title)).toEqual(["Add Badge", "Add BarChart"]);
    expect(searchCommands("barchart").map((c) => c.id)).toContain("clip.addComponent.BarChart");
    setPageComponents(null);
    expect(own()).toEqual([]);
  });

  it("a project's own Text takes Kinetic's place, with its own values", async () => {
    setPageComponents(new Map([["Text", { props: { words: p.text() } }]]));
    expect(labels(addMenuItems())).toEqual([
      "Text",
      "Caption",
      "Rectangle",
      "Gradient",
      "separator",
      "Import Files…",
      "separator",
      "Visual Track",
      "Audio Track",
    ]);
    await add();
    expect(lastClip()?.props).toEqual({ words: "" });
  });

  it("a project's own Rect keeps its name in the menu, the palette, on its clip and in the History", async () => {
    await runCommand("clip.addRect");
    const id = lastClip()?.id as string;
    const name = () => currentTimelineModel().clips.get(id)?.name;
    expect(name()).toBe("Rectangle");
    setPageComponents(new Map([["Rect", { props: { w: p.number({ default: 9 }) } }]]));
    // the clip that was there is that component now, and says so
    expect(name()).toBe("Rect");
    expect(labels(addMenuItems())).toContain("Rect");
    expect(labels(addMenuItems())).not.toContain("Rectangle");
    expect(getCommands().find((c) => c.id === "clip.addRect")?.title).toBe("Add Rect");
    await runCommand("clip.addRect");
    expect(batches[1]).toMatchObject({ labelText: "Add Rect" });
    expect(batches[1]?.label).toBeUndefined();
    setPageComponents(null);
    expect(name()).toBe("Rectangle");
  });

  it("gives the keyboard to the first words, else to the clip", async () => {
    setPageComponents(TABLE);
    inspector = true;
    const reveal = vi.fn();
    offs.push(setTimelineViewport({ zoomBy() {}, stepBy() {}, fit() {}, reveal }));
    await runCommand("clip.addComponent.BarChart");
    const [chart] = useStore.getState().selection.clips;
    expect(takeTextFocus([chart as string], ["props", "title"])).toBeTypeOf("function");
    // in view, but without the keyboard
    expect(reveal).toHaveBeenLastCalledWith("main", chart, false);
    await runCommand("clip.addRect");
    const [rect] = useStore.getState().selection.clips;
    expect(reveal).toHaveBeenLastCalledWith(shown().tracks.at(-1)?.id, rect, true);
  });
});

describe("Add a track", () => {
  it.each([
    ["track.addVisual", "visual"],
    ["track.addAudio", "audio"],
  ])("%s puts an empty one on top, with the focus", async (id, kind) => {
    await runCommand(id);
    const added = shown().tracks.at(-1);
    expect(added).toMatchObject({ name: "Track 2", kind, clips: [] });
    expect(useStore.getState().selection.track).toBe(added?.id);
    expect(clipAdded().text).toBe("Added Track 2");
    expect(batches).toMatchObject([{ label: `command.${id}` }]);
  });

  it("a refused one is not announced", async () => {
    refuse = true;
    const said = clipAdded().n;
    await runCommand("track.addVisual");
    expect(clipAdded().n).toBe(said);
  });
});

describe("the Add menu", () => {
  const OWN = ["Text", "Caption", "Rectangle", "Gradient"];
  const IMPORT = ["separator", "Import Files…"];
  const TRACKS = ["separator", "Visual Track", "Audio Track"];

  it("lists Kinetic's components, the project's by name, then the import and both kinds of track", () => {
    expect(labels(addMenuItems())).toEqual([...OWN, ...IMPORT, ...TRACKS]);
    setPageComponents(TABLE);
    expect(labels(addMenuItems())).toEqual([
      ...OWN,
      "separator",
      "Badge",
      "BarChart",
      ...IMPORT,
      ...TRACKS,
    ]);
  });

  it("at a pointer puts the clip on that lane and frame", async () => {
    show(
      doc({
        tracks: [doc().tracks[0], { id: "up", name: "Up", kind: "visual", clips: [] }] as never,
      }),
    );
    const place = { track: "main", frame: 77, fps: 30 };
    const [, , rect] = addMenuItems(place, laneOf("main"));
    if (rect && "onSelect" in rect) rect.onSelect();
    expect(batches).toMatchObject([{ label: "command.clip.addRect" }]);
    // said by the name the menu gave it
    await vi.waitFor(() => expect(clipAdded().text).toBe("Added Rectangle to Main"));
    expect(shown().tracks[0]?.clips).toMatchObject([{ component: "Rect", from: 77 }]);
    await addComponent("Rect", { track: null, frame: 5, fps: 30 });
    expect(shown().tracks[2]?.clips).toMatchObject([{ from: 5 }]);
  });

  it.each([
    [{ locked: true }, "“Main” is locked"],
    [{ kind: "audio" }, "“Main” holds only sound"],
  ])("greys the clips and says why on a lane that can't take them: %j", (extra, why) => {
    show(doc({ tracks: [{ ...doc().tracks[0], ...extra } as never] }));
    const items = addMenuItems({ track: "main", frame: 0, fps: 30 }, laneOf("main"));
    // a sound may still go to an audio lane
    const imports = "locked" in extra ? ["separator", "-Import Files…"] : IMPORT;
    expect(labels(items)).toEqual([...OWN.map((x) => `-${x}`), ...imports, ...TRACKS]);
    expect(items[0]).toMatchObject({ hint: why });
  });
});
