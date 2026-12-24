/**
 * Files dragged over the window and dropped (`ui/shell/FileDropOverlay.tsx`): what each drop does,
 * and what is shown before it. The import, the project and the Timeline are stand-ins.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { importFiles, openProjectFolder } = vi.hoisted(() => ({
  importFiles: vi.fn(),
  openProjectFolder: vi.fn(),
}));
let switching = false;
vi.mock("../../src/ui/import-files.js", () => ({ importFiles }));
vi.mock("../../src/ui/project.js", () => ({
  openProjectFolder,
  isSwitchingProject: () => switching,
}));

import type { PointerPlace } from "../../src/ui/panels/timeline/model/landing.js";
import { setTimelineViewport } from "../../src/ui/panels/timeline/viewport-handle.js";
import { watchFileDrags } from "../../src/ui/shell/FileDropOverlay.js";
import { useStore } from "../../src/ui/store.js";

interface Dropped {
  name: string;
  type?: string;
  path?: string;
  folder?: boolean;
}
const photo: Dropped = { name: "a.png", type: "image/png", path: "/x/a.png" };
const folder: Dropped = { name: "film", path: "/x/film", folder: true };

let win: EventTarget;
/** What the Timeline answers for the pointer's place. */
let place: PointerPlace | "refused" | null;
const dragFiles = vi.fn((at: object | null) => (at ? place : null));
const shown = vi.fn();
let stops: (() => void)[];

/** One event of a drag of `files`; gives its drop effect. */
function drag(type: string, files: Dropped[]) {
  const dataTransfer = {
    types: ["Files"],
    dropEffect: "",
    files,
    items: files.map((f) => ({
      kind: "file",
      type: f.type ?? "",
      getAsFile: () => f,
      webkitGetAsEntry: () => ({ isDirectory: f.folder === true }),
    })),
  };
  const e = Object.assign(new Event(type, { cancelable: true }), {
    dataTransfer,
    clientX: 30,
    clientY: 40,
  });
  win.dispatchEvent(e);
  // or the page would go to the file
  if (type !== "dragleave") expect(e.defaultPrevented).toBe(true);
  return dataTransfer.dropEffect;
}
const toasts = () => useStore.getState().toasts.map((x) => x.text);

beforeEach(() => {
  switching = false;
  place = null;
  vi.clearAllMocks();
  win = new EventTarget();
  vi.stubGlobal(
    "window",
    Object.assign(win, {
      kinetic: { project: { pathForFile: (f: Dropped) => f.path ?? "" } },
    }),
  );
  vi.stubGlobal("document", { body: null, querySelector: () => null });
  useStore.setState({ project: { sessionId: 1 } as never, toasts: [] });
  stops = [setTimelineViewport({ dragFiles } as never), watchFileDrags(shown)];
});
afterEach(() => {
  for (const stop of stops) stop();
  vi.unstubAllGlobals();
  useStore.setState({ project: null, toasts: [] });
});

it("imports files, with their place on the lanes if they have one, within the drop", () => {
  drag("drop", [photo, photo]);
  expect(importFiles).toHaveBeenLastCalledWith(2, "drop", undefined);
  place = { track: "t", frame: 3, fps: 30 };
  drag("drop", [photo]);
  expect(importFiles).toHaveBeenLastCalledWith(1, "drop", place);
  expect(dragFiles).toHaveBeenCalledWith(
    { x: 30, y: 40 },
    expect.objectContaining({ pictures: 1, sounds: 0, unknown: 0 }),
  );
  // on a lane that can't take them they are only imported
  place = "refused";
  drag("drop", [photo]);
  expect(importFiles).toHaveBeenLastCalledWith(1, "drop", undefined);
  // the Timeline's outline ends with the drag
  expect(dragFiles.mock.lastCall?.[0]).toBeNull();
});

it("counts a HEIC photo as a picture where the system knows its type", () => {
  const heic = { name: "IMG_1.HEIC", type: "image/heic", path: "/x/IMG_1.HEIC" };
  drag("dragover", [heic, { ...heic, type: "image/heif" }]);
  expect(dragFiles).toHaveBeenLastCalledWith(
    { x: 30, y: 40 },
    expect.objectContaining({ pictures: 2, unknown: 0 }),
  );
  expect(shown).toHaveBeenLastCalledWith({ files: 2 }, false);
});

it("shows the files over the window, but not where the lanes show them", () => {
  expect(drag("dragenter", [photo])).toBe("copy");
  expect(shown).toHaveBeenLastCalledWith({ files: 1 }, false);
  place = { track: "t", frame: 3, fps: 30 };
  drag("dragover", [photo]);
  expect(shown).toHaveBeenLastCalledWith({ files: 1 }, true);
  place = "refused";
  expect(drag("dragover", [photo])).toBe("none");
  expect(shown).toHaveBeenLastCalledWith(null, false);
  drag("dragleave", [photo]);
  expect(shown).toHaveBeenLastCalledWith(null, false);
});

it("opens one folder as a project, wherever it is dropped", () => {
  place = { track: "t", frame: 3, fps: 30 };
  drag("dragover", [folder]);
  expect(shown).toHaveBeenLastCalledWith({ either: true }, true);
  drag("drop", [folder]);
  expect(openProjectFolder).toHaveBeenCalledWith("/x/film");
  expect(importFiles).not.toHaveBeenCalled();
});

it("imports nothing while the project is being closed, nor without one", () => {
  switching = true;
  expect(drag("dragover", [photo])).toBe("none");
  drag("drop", [photo]);
  switching = false;
  useStore.setState({ project: null });
  drag("drop", [photo]);
  drag("drop", [photo, photo]);
  expect(importFiles).not.toHaveBeenCalled();
  expect(toasts()).toHaveLength(2);
});

it("leaves out what has no file on the disk, and says so when nothing has", () => {
  const made = { name: "from a web page.png", type: "image/png" };
  drag("drop", [photo, made]);
  expect(importFiles).toHaveBeenLastCalledWith(1, "drop", undefined);
  importFiles.mockClear();
  drag("drop", [made]);
  expect(importFiles).not.toHaveBeenCalled();
  expect(toasts()).toEqual([
    "Couldn't find the file on disk. Save it as a file, then import that.",
  ]);
});
