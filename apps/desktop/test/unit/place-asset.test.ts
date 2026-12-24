/**
 * An asset put on the Timeline from the project (`timeline/place-asset.ts`): at the pointer as a
 * dropped file lands, else at the playhead by the Add menu's rule; one entry, with no copy.
 */
import { applyBatchToText, createOperationContext, type OperationCall } from "@kinetic/project";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

let dragging = false;
const gestures = new Set<() => void>();
const batches: { calls: OperationCall[]; labelText?: string }[] = [];
vi.mock("../../src/ui/history.js", async (original) => ({
  ...(await original<typeof import("../../src/ui/history.js")>()),
  endGestureFirst: () => {},
  gestureInProgress: () => dragging,
  subscribeGesture: (fn: () => void) => {
    gestures.add(fn);
    return () => gestures.delete(fn);
  },
  applyBatch: async (calls: OperationCall[], { labelText }: { labelText?: string }) => {
    batches.push({ calls, ...(labelText ? { labelText } : {}) });
    const { project } = useStore.getState();
    const text = JSON.stringify(project?.load.project);
    const r = applyBatchToText(text, calls, createOperationContext());
    if (!("text" in r)) return false;
    if (project)
      useStore.setState({
        project: { ...project, load: { ...project.load, project: JSON.parse(r.text) } },
      });
    return true;
  },
}));

import { EMPTY_SELECTION, replaceSelection } from "../../src/shared/selection.js";
import { handOnFocus } from "../../src/ui/busy-elsewhere.js";
import { placeAsset } from "../../src/ui/panels/timeline/place-asset.js";
import { useStore } from "../../src/ui/store.js";

type Clip = { id: string; from: number; duration: number; asset?: string; props?: object };
type Doc = { tracks: { id: string; kind: string; clips: Clip[] }[] };
const doc = {
  schemaVersion: 3,
  settings: { width: 100, height: 200, fps: 30, durationFrames: "fit", background: "#000000" },
  assets: [
    { id: "pic", type: "image", path: "assets/images/p.png" },
    { id: "song", type: "audio", path: "assets/audio/s.wav" },
    { id: "font", type: "font", path: "assets/fonts/f.ttf" },
  ],
  tracks: [
    { id: "low", name: "Low", kind: "visual", clips: [] },
    { id: "top", name: "Top", kind: "visual", clips: [] },
  ],
};
const tracks = () => {
  const now = useStore.getState().project?.load.project as Doc;
  return now.tracks;
};
const soundPiece = vi.fn();
let size: { w: number; h: number } | null;
let focus: object | null;

beforeEach(() => {
  batches.length = 0;
  size = { w: 400, h: 200 };
  focus = null;
  vi.stubGlobal("document", {
    body: null,
    querySelector: () => null,
    get activeElement() {
      return focus;
    },
  });
  soundPiece.mockReset().mockResolvedValue({ seconds: 1.01 });
  vi.stubGlobal("window", { kinetic: { project: { soundPiece } } });
  vi.stubGlobal(
    "Image",
    class {
      onload = () => {};
      onerror = () => {};
      naturalWidth = size?.w;
      naturalHeight = size?.h;
      set src(_: string) {
        queueMicrotask(() => (size ? this.onload() : this.onerror()));
      }
    },
  );
  const file = (id: string, kind: string) => ({ id, kind, bytes: new Uint8Array(1) });
  useStore.setState((s) => ({
    selection: EMPTY_SELECTION,
    playback: { ...s.playback, frame: 40 },
    project: {
      length: 300,
      fps: 30,
      sessionId: 1,
      waveSources: { song: "token" },
      load: { project: doc, assets: [file("pic", "image"), file("font", "font")] },
    } as never,
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  useStore.setState({ project: null, selection: EMPTY_SELECTION });
});

it("puts a picture where the pointer let go, fitted to the video, as one named entry", async () => {
  expect(await placeAsset("pic", "p.png", { track: "low", frame: 7, fps: 30 })).toBe(true);
  expect(batches.map((b) => [b.labelText, b.calls.map((c) => c.type)])).toEqual([
    ["Add p.png", ["addClip"]],
  ]);
  const [clip] = tracks()[0]?.clips ?? [];
  expect(clip).toMatchObject({ from: 7, duration: 150, props: { asset: "pic", w: 100, h: 50 } });
  expect(useStore.getState().selection.clips).toEqual([clip?.id]);
});

it("with no pointer goes to the playhead: the track with focus, else the top one", async () => {
  await placeAsset("pic", "p.png");
  useStore.setState({ selection: replaceSelection({ track: "low" }) });
  await placeAsset("pic", "p.png");
  expect(tracks().map((x) => x.clips.map((c) => c.from))).toEqual([[40], [40]]);
});

it.each([
  [30, 60, 80],
  [60, 60, 40],
  [60, 30, 20],
])("keeps the time of the playhead when %i fps are %i after the read", async (fps, then, from) => {
  const rate = (n: number) =>
    useStore.setState((s) => ({ project: { ...s.project, fps: n } as never }));
  rate(fps);
  soundPiece.mockImplementation(async () => {
    rate(then);
    return { seconds: 1 };
  });
  await placeAsset("song", "s.wav");
  expect(tracks()[2]?.clips).toMatchObject([{ from, duration: then }]);
});

it("gives a sound its own length and an audio track, reading none of its bytes", async () => {
  await placeAsset("song", "s.wav");
  expect(soundPiece).toHaveBeenCalledWith("token", 0, 0, 1);
  expect(tracks()[2]).toMatchObject({
    kind: "audio",
    clips: [{ asset: "song", from: 40, duration: 31 }],
  });
});

it("adds nothing for a font, a file that can't be read, or a project closed meanwhile", async () => {
  expect(await placeAsset("font", "f.ttf")).toBe(false);
  size = null;
  expect(await placeAsset("pic", "p.png")).toBe(false);
  expect(useStore.getState().toasts.at(-1)?.text).toBe(
    "Couldn't add p.png. Check that its file is in the project folder and opens in other apps.",
  );
  soundPiece.mockResolvedValue({ reason: "missing" });
  expect(await placeAsset("song", "s.wav")).toBe(false);
  soundPiece.mockImplementation(async () => {
    useStore.setState({ project: null });
    return { seconds: 1 };
  });
  expect(await placeAsset("song", "s.wav")).toBe(false);
  expect(batches).toEqual([]);
});

it("waits for a drag begun while the file was read: the change would end it", async () => {
  soundPiece.mockImplementation(async () => {
    dragging = true;
    return { seconds: 1 };
  });
  const done = placeAsset("song", "s.wav");
  await vi.waitFor(() => expect(gestures.size).toBe(1));
  expect(batches).toEqual([]);
  dragging = false;
  for (const fn of [...gestures]) fn();
  expect(await done).toBe(true);
  expect(batches).toHaveLength(1);
});

it("leaves the selection to someone who went on while the file was read", async () => {
  const row = { tagName: "BUTTON" };
  const goes = async (on: () => void) => {
    focus = row;
    useStore.setState({ selection: EMPTY_SELECTION });
    soundPiece.mockImplementationOnce(async () => {
      on();
      return { seconds: 1 };
    });
    expect(await placeAsset("song", "s.wav")).toBe(true);
    return useStore.getState().selection;
  };
  expect((await goes(() => {})).clips).toHaveLength(1);
  expect((await goes(() => (focus = { tagName: "TEXTAREA" }))).clips).toEqual([]);
  expect((await goes(() => (focus = { tagName: "BUTTON" }))).clips).toEqual([]);
  // the row went (Unused Only) and its panel moved the focus: not the user, until they act there
  const box = Object.assign(new EventTarget(), {
    tagName: "DIV",
    ownerDocument: new EventTarget(),
    focus: () => (focus = box),
  });
  const handOn = () => handOnFocus(row as never, box as never);
  const then = (type: string, more?: object) => () => {
    handOn();
    box.dispatchEvent(Object.assign(new Event(type), more));
  };
  expect((await goes(handOn)).clips).toHaveLength(1);
  // the Enter that added it, still held
  expect((await goes(then("keydown", { repeat: true }))).clips).toHaveLength(1);
  expect((await goes(then("keydown"))).clips).toEqual([]);
  expect((await goes(then("pointerdown"))).clips).toEqual([]);
  const awayAndBack = () => {
    then("focusout", { relatedTarget: {} })();
    focus = box;
  };
  expect((await goes(awayAndBack)).clips).toEqual([]);
  const on = () => {
    handOn();
    focus = { tagName: "INPUT", type: "search" };
  };
  expect((await goes(on)).clips).toEqual([]);
  const other = replaceSelection({ track: "low" });
  expect(await goes(() => useStore.setState({ selection: other }))).toEqual(other);
});

it("adds nothing when the asset was removed while its length was read", async () => {
  soundPiece.mockImplementation(async () => {
    const { project } = useStore.getState();
    const assets = doc.assets.filter((a) => a.id !== "song");
    if (project)
      useStore.setState({
        project: { ...project, load: { ...project.load, project: { ...doc, assets } } },
      });
    return { seconds: 1 };
  });
  expect(await placeAsset("song", "s.wav")).toBe(false);
  expect(tracks().flatMap((x) => x.clips)).toEqual([]);
  expect(useStore.getState().selection).toEqual(EMPTY_SELECTION);
});
