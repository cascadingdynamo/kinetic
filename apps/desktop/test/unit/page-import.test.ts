/**
 * Importing in the app, the page's side (`ui/import-files.ts`): the change main asks for is one
 * entry with the clips of a drop in it, waits for a drag to end and never goes to another project;
 * the selection isn't taken from someone typing; and what is said afterwards.
 */
import type { OperationCall } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let dragging = false;
let made = true;
const gestures = new Set<() => void>();
const batches: { calls: OperationCall[]; label?: string }[] = [];
vi.mock("../../src/ui/history.js", async (original) => ({
  ...(await original<typeof import("../../src/ui/history.js")>()),
  gestureInProgress: () => dragging,
  subscribeGesture: (fn: () => void) => {
    gestures.add(fn);
    return () => gestures.delete(fn);
  },
  endGestureFirst: () => {},
  applyBatch: async (calls: OperationCall[], { label }: { label?: string }) => {
    batches.push({ calls, ...(label ? { label } : {}) });
    if (!made) return false;
    const { project } = useStore.getState();
    const text = JSON.stringify(project?.load.project);
    const r = applyBatchToText(text, calls, createOperationContext());
    if (!("text" in r)) throw new Error(JSON.stringify(r));
    show(JSON.parse(r.text));
    return true;
  },
}));

import { applyBatchToText, createOperationContext } from "@kinetic/project";
import type {
  ImportAnswer,
  ImportedAsset,
  ImportWrite,
  ShownJob,
} from "../../src/shared/imports.js";
import { EMPTY_SELECTION } from "../../src/shared/selection.js";
import {
  chooseAndImport,
  connectImports,
  importFiles,
  SHOW_JOB_AFTER_MS,
  shownJobs,
} from "../../src/ui/import-files.js";
import { listOutput } from "../../src/ui/output/log.js";
import { clipAdded } from "../../src/ui/panels/timeline/clip-added.js";
import { duringSwitch } from "../../src/ui/project.js";
import { useStore } from "../../src/ui/store.js";

const doc = {
  schemaVersion: 3,
  settings: { width: 1080, height: 1920, fps: 30, durationFrames: "fit", background: "#000000" },
  assets: [],
  tracks: [{ id: "main", name: "Main", kind: "visual", clips: [] }],
};
function show(project: unknown, o: { sessionId?: number; readOnly?: string } = {}) {
  const sessionId = o.sessionId ?? useStore.getState().project?.sessionId ?? 1;
  const load = { project, ...(o.readOnly ? { readOnly: o.readOnly } : {}) };
  useStore.setState({ project: { length: 300, fps: 30, sessionId, load } as never });
}
const picture = (index: number, o: Partial<ImportedAsset> = {}): ImportedAsset =>
  ({
    index,
    name: `p${index}.png`,
    asset: `a${index}`,
    already: false,
    kind: "image",
    width: 40,
    height: 20,
    moving: false,
    ...o,
  }) as ImportedAsset;
const adds = (files: ImportedAsset[]): OperationCall[] =>
  files.map((f) => ({
    type: "addAsset",
    payload: { asset: { id: f.asset, type: f.kind, path: `assets/${f.name}` } },
  }));

let askPage: (w: ImportWrite) => void;
let tellJobs: (jobs: ShownJob[]) => void;
let answers: Map<number, (made: boolean) => void>;
const choose = vi.fn();
/** Main's part: copies `files` and has the page add them, then answers `more`. */
let main: (run: number, sessionId: number) => Promise<ImportAnswer>;
const imports = (files: ImportedAsset[], refused: { name: string; code: string }[] = []) => {
  const no = refused.map((r) => ({ ...r, message: `Couldn't import ${r.name}. English.` }));
  main = async (run, sessionId) => {
    const fresh = files.filter((f) => !f.already);
    const ok = await new Promise<boolean>((settle) => {
      if (fresh.length === 0) return settle(true);
      answers.set(1, settle);
      askPage({ id: 1, run, sessionId, calls: adds(fresh), files });
    });
    return ok
      ? { ok: true, files, refused: no }
      : { ok: false, problem: { code: "import.notSaved", message: "" }, refused: no };
  };
};
const refuses = (answer: Omit<Extract<ImportAnswer, { ok: false }>, "ok">) => {
  main = async () => ({ ok: false, ...answer });
};
const toasts = () => useStore.getState().toasts.map((x) => x.text);
const tracks = () => {
  const now = useStore.getState().project?.load.project as {
    tracks: { clips: { id: string }[] }[];
  };
  return now.tracks;
};

let off: () => void;
let typing: unknown = null;
beforeEach(() => {
  dragging = false;
  made = true;
  typing = null;
  batches.length = 0;
  answers = new Map();
  choose.mockReset();
  vi.stubGlobal("document", {
    body: null,
    querySelector: () => null,
    get activeElement() {
      return typing;
    },
  });
  vi.stubGlobal("window", {
    kinetic: {
      imports: {
        choose,
        run: vi.fn((run: number, sessionId: number) => main(run, sessionId)),
        cancel: vi.fn(),
        written: (id: number, ok: boolean) => answers.get(id)?.(ok),
        onWrite: (cb: typeof askPage) => {
          askPage = cb;
          return () => {};
        },
        onJobs: (cb: typeof tellJobs) => {
          tellJobs = cb;
          return () => {};
        },
      },
    },
  });
  useStore.setState({ project: null, selection: EMPTY_SELECTION, toasts: [] });
  show(doc, { sessionId: 1 });
  off = connectImports();
});
afterEach(() => {
  off();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useStore.setState({ project: null, toasts: [] });
});

describe("an import", () => {
  it("adds only the assets, as one entry, and says so", async () => {
    imports([picture(0), picture(1)]);
    await importFiles(2, "drop");
    expect(batches.map((b) => [b.label, b.calls.map((c) => c.type)])).toEqual([
      ["command.file.import", ["addAsset", "addAsset"]],
    ]);
    expect(toasts()).toEqual(["Imported 2 files"]);
  });

  it("adds the clips of a drop in the same entry, selected and said, with no toast", async () => {
    imports([picture(0), picture(1)]);
    await importFiles(2, "drop", { track: "main", frame: 3, fps: 30 });
    expect(batches).toHaveLength(1);
    const ids = tracks()[0]?.clips.map((c) => c.id);
    expect(ids).toHaveLength(2);
    expect(useStore.getState().selection.clips).toEqual(ids);
    expect(clipAdded().text).toBe("Added 2 clips");
    expect(toasts()).toEqual([]);
  });

  it("makes the clips of files the project had already", async () => {
    show({ ...doc, assets: [{ id: "a0", type: "image", path: "assets/p0.png" }] });
    imports([picture(0, { already: true })]);
    await importFiles(1, "drop", { track: null, frame: 0, fps: 30 });
    expect(tracks()).toHaveLength(2);
    expect(toasts()).toEqual([]);

    await importFiles(1, "drop");
    expect(toasts()).toEqual(["The file is in the project already"]);
  });

  it("leaves the selection to someone who is typing", async () => {
    typing = { tagName: "TEXTAREA" };
    imports([picture(0)]);
    await importFiles(1, "drop", { track: "main", frame: 0, fps: 30 });
    expect(tracks()[0]?.clips).toHaveLength(1);
    expect(useStore.getState().selection.clips).toEqual([]);
  });

  it("leaves the focus and the selection where the user has gone meanwhile", async () => {
    const at = { track: "main", frame: 0, fps: 30 };
    const [button, slider] = [{ tagName: "BUTTON" }, { tagName: "DIV" }];
    typing = button;
    imports([picture(0)]);
    const done = importFiles(1, "drop", at);
    typing = slider;
    await done;
    expect(tracks()[0]?.clips).toHaveLength(1);
    expect(useStore.getState().selection.clips).toEqual([]);
    // still on the control it was on, or on none since that one went away: the clips take it
    for (const [n, later] of [slider, null].entries()) {
      useStore.setState({ selection: EMPTY_SELECTION });
      imports([picture(n + 1)]);
      typing = slider;
      const next = importFiles(1, "drop", at);
      typing = later;
      await next;
      expect(useStore.getState().selection.clips).toHaveLength(1);
    }
  });

  it("leaves the selection made during the import, also with no focus moved", async () => {
    const at = { track: "main", frame: 0, fps: 30 };
    imports([picture(0), picture(1)]);
    await importFiles(2, "drop", at);
    const [one = "", two = ""] = tracks()[0]?.clips.map((c) => c.id) ?? [];
    const select = (...clips: string[]) =>
      useStore.setState({ selection: { ...EMPTY_SELECTION, clips } });
    select(one);
    imports([picture(2)]);
    const done = importFiles(1, "drop", at);
    select(two);
    await done;
    expect(useStore.getState().selection.clips).toEqual([two]);
    // the same one as at the start: the new clips take it
    imports([picture(3)]);
    await importFiles(1, "drop", at);
    expect(useStore.getState().selection.clips).not.toContain(two);
  });

  it("waits while the project is being closed, and adds only if it stays open", async () => {
    for (const leaves of [false, true]) {
      batches.length = 0;
      show(doc);
      const [asked, answered] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
      const switching = duringSwitch(() => answered.promise);
      imports([picture(0)]);
      const run = main;
      main = (...a) => {
        asked.resolve();
        return run(...a);
      };
      const done = importFiles(1, "drop", { track: "main", frame: 0, fps: 30 });
      await asked.promise;
      for (let n = 0; n < 5; n++) await Promise.resolve();
      expect(batches).toEqual([]);
      if (leaves) show(doc, { sessionId: 2 });
      answered.resolve();
      await switching;
      await done;
      expect(batches).toHaveLength(leaves ? 0 : 1);
    }
  });

  it("waits for a drag to end", async () => {
    dragging = true;
    imports([picture(0)]);
    const done = importFiles(1, "drop");
    await vi.waitFor(() => expect(gestures.size).toBe(1));
    expect(batches).toEqual([]);
    dragging = false;
    for (const fn of [...gestures]) fn();
    await done;
    expect(batches).toHaveLength(1);
    expect(gestures.size).toBe(0);
  });

  it("never adds to another project opened meanwhile", async () => {
    dragging = true;
    imports([picture(0)]);
    const done = importFiles(1, "drop");
    await vi.waitFor(() => expect(gestures.size).toBe(1));
    show(doc, { sessionId: 2 });
    dragging = false;
    for (const fn of [...gestures]) fn();
    await done;
    expect(batches).toEqual([]);
  });

  it("asks main within the drop itself: main forgets the files after it", async () => {
    imports([picture(0)]);
    const done = importFiles(1, "drop");
    expect(window.kinetic.imports.run).toHaveBeenCalledWith(expect.any(Number), 1, "drop");
    await done;
  });

  it("tells who asked which assets are new, and opens no dialog without a project", async () => {
    choose.mockResolvedValue(2);
    imports([picture(0), picture(1, { already: true })]);
    expect(await chooseAndImport()).toEqual(["a0"]);
    made = false;
    expect(await chooseAndImport()).toEqual([]);
    choose.mockClear();
    useStore.setState({ project: null });
    expect(await chooseAndImport()).toEqual([]);
    expect(choose).not.toHaveBeenCalled();
  });

  it("starts nothing in a read-only project, nor after a canceled dialog", async () => {
    choose.mockResolvedValue(0);
    await chooseAndImport();
    show(doc, { readOnly: "newer" });
    await importFiles(1, "drop");
    expect(window.kinetic.imports.run).not.toHaveBeenCalled();
    expect(toasts()).toEqual(["Couldn't import the file. The project is read-only."]);
  });
});

describe("what is said when files are refused", () => {
  const heic = { name: "photo.heic", code: "import.heic" };
  it("one: its name and what to do, and the rest comes in", async () => {
    imports([picture(0)], [heic]);
    await importFiles(2, "drop");
    expect(toasts()).toEqual([
      "Couldn't import photo.heic. This computer can't read HEIC photos. Save it as JPEG.",
      "Imported 1 file",
    ]);
    expect(listOutput().at(-1)).toMatchObject({
      level: "warn",
      text: "Couldn't import photo.heic. English.",
    });
  });

  it("a HEIC photo this Mac could read but not convert isn't blamed on the computer", async () => {
    imports([picture(0)], [{ ...heic, code: "import.heicFailed" }]);
    await importFiles(2, "drop");
    expect(toasts()[0]).toBe("Couldn't import photo.heic. Output has the reason.");
  });

  it("several: one toast, with the reason when it is the same for all", async () => {
    imports([picture(0)], [heic, { ...heic, name: "b.heic" }]);
    await importFiles(3, "drop");
    expect(toasts()[0]).toMatch(/^Couldn't import 2 files\. This computer/);
    useStore.setState({ toasts: [] });
    imports([picture(1)], [heic, { name: "a.svg", code: "import.svg" }]);
    await importFiles(3, "drop");
    expect(toasts()[0]).toBe("Couldn't import 2 files. Output has the reason for each.");
  });

  it("a full disk: how much to free; a cancel: that it was; the change's own refusal: nothing", async () => {
    const full = { code: "import.diskFull", message: "The disk is full." };
    refuses({ problem: full, short: 1.15e9, refused: [] });
    await importFiles(3, "drop");
    expect(toasts()).toEqual([
      "Couldn't import 3 files. The disk is full. Free 1.2 GB, then import again.",
    ]);
    useStore.setState({ toasts: [] });
    refuses({ problem: { code: "import.canceled", message: "x" }, refused: [] });
    await importFiles(1, "drop");
    expect(toasts()).toEqual(["Import canceled"]);
    useStore.setState({ toasts: [] });
    made = false;
    imports([picture(0)]);
    await importFiles(1, "drop");
    expect(toasts()).toEqual([]);
  });

  it("a moving picture: that only its first frame shows", async () => {
    imports([picture(0, { moving: true })]);
    await importFiles(1, "drop", { track: "main", frame: 0, fps: 30 });
    expect(toasts()).toEqual(["1 picture shows only the first frame"]);
  });
});

it("shows a job once it has run for half a second, until it ends", () => {
  vi.useFakeTimers();
  const job = { id: 4, done: 1, total: 9 };
  tellJobs([job]);
  vi.advanceTimersByTime(SHOW_JOB_AFTER_MS - 1);
  expect(shownJobs()).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(shownJobs()).toEqual([job]);
  tellJobs([{ ...job, done: 5 }]);
  expect(shownJobs()).toMatchObject([{ done: 5 }]);
  tellJobs([]);
  expect(shownJobs()).toEqual([]);
});
