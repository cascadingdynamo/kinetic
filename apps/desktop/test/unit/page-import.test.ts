/**
 * Importing in the app, the page's side (`ui/import-files.ts`): the change main asks for is one
 * entry with the clips of a drop in it, waits for a drag to end and never goes to another project;
 * the selection isn't taken from someone typing; and what is said afterwards. Find File… is the
 * same import for an asset whose file is missing.
 */
import { quoted, say } from "@kinetic/engine";
import type { OperationCall, Problem } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectBatchMeta } from "../../src/shared/bridge.js";

let dragging = false;
let made = true;
let unsaved = 0;
let awaited: string[] = [];
const gestures = new Set<() => void>();
type Batch = Pick<ProjectBatchMeta, "relink"> & { label?: string };
const batches: (Batch & { calls: OperationCall[] })[] = [];
vi.mock("../../src/ui/history.js", async (original) => ({
  ...(await original<typeof import("../../src/ui/history.js")>()),
  gestureInProgress: () => dragging,
  unsavedCount: () => unsaved,
  awaitedAssets: () => awaited,
  subscribeGesture: (fn: () => void) => {
    gestures.add(fn);
    return () => gestures.delete(fn);
  },
  endGestureFirst: () => {},
  applyBatch: async (calls: OperationCall[], { label, relink }: Batch) => {
    batches.push({ calls, ...(label ? { label } : {}), ...(relink ? { relink } : {}) });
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
import { missingFiles } from "../../src/ui/checks/missing-file.js";
import {
  chooseAndImport,
  connectImports,
  findFile,
  findFileCommand,
  importFiles,
  replaceFile,
  SHOW_JOB_AFTER_MS,
  shownJobs,
} from "../../src/ui/import-files.js";
import { listOutput } from "../../src/ui/output/log.js";
import { setChosenAsset } from "../../src/ui/panels/assets/chosen.js";
import { setOnScreenQuery } from "../../src/ui/panels/on-screen.js";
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
const gives = (files: ImportedAsset[]): OperationCall[] =>
  files.map((f) => ({
    type: "setAssetPath",
    payload: { asset: f.asset, path: `assets/${f.name}` },
  }));

let askPage: (w: ImportWrite) => void;
let tellJobs: (jobs: ShownJob[]) => void;
let answers: Map<number, (made: boolean) => void>;
const choose = vi.fn();
const checked = (missing: boolean) => ({ missing, version: "v", seal: "s" });
/** Main's part: copies `files` and has the page add them (`calls`), then answers `more`. */
let main: (run: number, sessionId: number) => Promise<ImportAnswer>;
const imports = (
  files: ImportedAsset[],
  refused: { name: string; code: string }[] = [],
  calls = adds,
) => {
  const no = refused.map((r) => ({ ...r, message: `Couldn't import ${r.name}. English.` }));
  main = async (run, sessionId) => {
    const fresh = files.filter((f) => !f.already);
    const ok = await new Promise<boolean>((settle) => {
      if (fresh.length === 0) return settle(true);
      answers.set(1, settle);
      askPage({
        id: 1,
        run,
        sessionId,
        calls: calls(fresh),
        files,
        ...(calls === gives ? { choice: checked(choose.mock.calls.at(-1)?.[1].missing) } : {}),
      });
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
  unsaved = 0;
  awaited = [];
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
    expect(batches[0]?.relink).toBeUndefined();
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
      "Couldn't import 3 files. The disk is full. Free 1.2 GB, then try again.",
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

describe("Find File…", () => {
  const lost = (asset: string, index: number): Problem => ({
    severity: "error",
    code: "missing-asset-file",
    message: say`${quoted(asset)} is missing`,
    path: ["assets", index, "path"],
    asset,
  });
  const listed = [
    { id: "logo", type: "image", path: "images/logo.png" },
    { id: "song", type: "audio", path: "music/song.wav" },
    { id: "type", type: "font", path: "fonts/Title.ttf" },
  ];
  /** The missing file of an asset, as Live Checks has it. */
  const missing = (asset: string) => {
    const file = [...missingFiles(useStore.getState()).values()].find((m) => m.asset === asset);
    if (!file) throw new Error(`${asset} isn't missing`);
    return file;
  };
  /** Main has read the project again: only these are missing now. */
  const readAgain = (...assets: string[]) =>
    useStore.setState({
      problems: listed.flatMap(({ id }, n) => (assets.includes(id) ? [lost(id, n)] : [])),
    });
  beforeEach(() => {
    show({ ...doc, assets: listed });
    readAgain("logo", "song", "type");
    choose.mockResolvedValue(1);
  });
  afterEach(() => readAgain());

  it("asks for the file by its name, and gives all that were found as one entry", async () => {
    imports(
      [
        picture(0, { asset: "logo", name: "logo-2.png" }),
        { index: 1, name: "song.wav", asset: "song", already: false, kind: "audio", seconds: 2 },
      ],
      [],
      gives,
    );
    const found = findFile(missing("logo"));
    await vi.waitFor(() => expect(toasts()).toEqual(["2 files found"]));
    expect(choose.mock.calls).toEqual([
      ["Find “logo.png”", { asset: "logo", missing: true, type: "image", path: "images/logo.png" }],
    ]);
    expect(batches.map((b) => [b.label, b.calls.map((c) => c.type)])).toEqual([
      ["command.file.find", ["setAssetPath", "setAssetPath"]],
    ]);
    expect(batches[0]?.relink).toEqual({ files: listed.slice(0, 2), choice: checked(true) });
    // true once Live Checks has the row no more: the keyboard waits for that
    const settled = vi.fn();
    void found.then(settled);
    readAgain("logo", "type");
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();
    readAgain("type");
    expect(await found).toBe(true);
    expect(useStore.getState().selection.clips).toEqual([]);
  });

  it.each(["changed path", "sibling back", "picked asset back"])(
    "refuses the whole find after a change during a drag: %s",
    async (change) => {
      dragging = true;
      imports(
        [
          picture(0, { asset: "logo", name: "logo-2.png" }),
          { index: 1, name: "song.wav", asset: "song", already: false, kind: "audio", seconds: 2 },
        ],
        [],
        gives,
      );
      const found = findFile(missing("logo"));
      await vi.waitFor(() => expect(gestures.size).toBe(1));
      if (change === "changed path") {
        show({
          ...doc,
          assets: listed.map((a) => (a.id === "song" ? { ...a, path: "other/song.wav" } : a)),
        });
      } else {
        readAgain(change === "sibling back" ? "logo" : "song");
      }
      dragging = false;
      for (const fn of [...gestures]) fn();
      await vi.waitFor(() => expect(toasts()).toHaveLength(1));
      readAgain();
      expect(await found).toBe(false);
      expect(batches).toEqual([]);
      expect(toasts()).toEqual([
        "Couldn't import the file. An asset changed. Choose the file again.",
      ]);
    },
  );

  it("keeps the current file when it came back before the picker closed", async () => {
    imports([picture(0, { asset: "logo" })], [], gives);
    choose.mockImplementationOnce(async () => {
      readAgain("song", "type");
      return 1;
    });
    expect(await findFile(missing("logo"))).toBe(false);
    expect(window.kinetic.imports.run).not.toHaveBeenCalled();
    expect(batches).toEqual([]);
  });

  it("keeps the end of a long path in the dialog: there the files of one name differ", async () => {
    const name = `${"long folder/".repeat(9)}intro/logo.png`;
    choose.mockResolvedValue(0);
    await findFile({ asset: "logo", type: "image", name });
    const title: string = choose.mock.calls[0]?.[0];
    expect(title).toMatch(/^Find “….*intro\/logo\.png”$/);
    expect(title).toHaveLength("Find “”".length + 64);
  });

  it("says one file found, and nothing when the file had come back", async () => {
    imports([picture(0, { asset: "logo" })], [], gives);
    const one = findFile(missing("logo"));
    await vi.waitFor(() => expect(toasts()).toEqual(["1 file found"]));
    readAgain("song");
    expect(await one).toBe(true);

    useStore.setState({ toasts: [] });
    imports([]);
    const back = findFile(missing("song"));
    await vi.waitFor(() => expect(window.kinetic.imports.run).toHaveBeenCalledTimes(2));
    readAgain();
    expect(await back).toBe(true);
    expect(toasts()).toEqual([]);
    expect(batches).toHaveLength(1);
  });

  it.each(["before an empty answer", "after an empty answer", "after a write"])(
    "doesn't wait for a different missing file with the same id %s",
    async (when) => {
      const reload = () => {
        show({
          ...doc,
          assets: listed.map((a) => (a.id === "logo" ? { ...a, path: "other/logo.png" } : a)),
        });
        readAgain("logo");
      };
      if (when === "after a write") imports([picture(0, { asset: "logo" })], [], gives);
      else
        main = async () => {
          if (when === "before an empty answer") reload();
          return { ok: true, files: [], refused: [] };
        };
      const settled = vi.fn();
      void findFile(missing("logo")).then(settled);
      if (when !== "before an empty answer") {
        await vi.waitFor(() => expect(window.kinetic.imports.run).toHaveBeenCalledOnce());
        reload();
      }
      await vi.waitFor(() => expect(settled).toHaveBeenCalledWith(false));
    },
  );

  it("does nothing after a canceled dialog, or when another project opened behind it", async () => {
    const file = missing("logo");
    choose.mockResolvedValue(0);
    expect(await findFile(file)).toBe(false);
    choose.mockImplementation(async () => {
      show({ ...doc, assets: listed }, { sessionId: 2 });
      return 1;
    });
    expect(await findFile(file)).toBe(false);
    expect(window.kinetic.imports.run).not.toHaveBeenCalled();
    expect(toasts()).toEqual([]);
  });

  it("names the picked file that can't be used and says what to do, by the kind it needs", async () => {
    const refusal = (name: string, code: string) => {
      const refused = { name, code, message: `Couldn't import ${name}. English for ${code}.` };
      refuses({ problem: refused, refused: [refused] });
    };
    const says: [string, string, string, string][] = [
      ["logo", "song.wav", "import.otherKind", "Couldn't use song.wav. Choose a picture."],
      ["song", "logo.png", "import.otherKind", "Couldn't use logo.png. Choose a sound."],
      ["type", "logo.png", "import.otherKind", "Couldn't use logo.png. Choose a font."],
      [
        "logo",
        "a.svg",
        "import.svg",
        "Couldn't use a.svg. Kinetic can't read SVG. Save it as PNG.",
      ],
    ];
    for (const [asset, name, code, said] of says) {
      useStore.setState({ toasts: [] });
      refusal(name, code);
      expect(await findFile(missing(asset))).toBe(false);
      expect(toasts()).toEqual([said]);
      expect(listOutput().at(-1)).toMatchObject({
        level: "warn",
        text: expect.stringMatching(code),
      });
    }
    expect(batches).toEqual([]);
  });

  it("a full disk, a cancel and the change's own refusal are said as in an import", async () => {
    const file = missing("logo");
    refuses({ problem: { code: "import.diskFull", message: "Full." }, short: 2e6, refused: [] });
    expect(await findFile(file)).toBe(false);
    refuses({ problem: { code: "import.canceled", message: "x" }, refused: [] });
    expect(await findFile(file)).toBe(false);
    made = false;
    imports([picture(0, { asset: "logo" })], [], gives);
    expect(await findFile(file)).toBe(false);
    expect(toasts()).toEqual([
      "Couldn't import the file. The disk is full. Free 2 MB, then try again.",
      "Import canceled",
    ]);
  });

  it("stops waiting for the row when the project is closed", async () => {
    imports([picture(0, { asset: "logo" })], [], gives);
    const found = findFile(missing("logo"));
    await vi.waitFor(() => expect(toasts()).toHaveLength(1));
    useStore.setState({ project: null });
    expect(await found).toBe(false);
  });

  it("doesn't offer or open Find for an old finding while the new file is on its way", async () => {
    const command = findFileCommand();
    const old = missing("logo");
    awaited = ["logo"];
    expect(command.does).toBe("Asks for the missing file “song.wav” in the file picker");
    readAgain("logo");
    expect(command.when?.()).toBe(false);
    expect(await findFile(old)).toBe(false);
    expect(choose).not.toHaveBeenCalled();
    awaited = [];
    expect(command.when?.()).toBe(true);
  });

  it("the palette's command asks for the first missing file, and is there only while one is", async () => {
    const command = findFileCommand();
    expect([command.when?.(), command.does]).toEqual([
      true,
      "Asks for the missing file “logo.png” in the file picker",
    ]);
    readAgain("song");
    choose.mockResolvedValue(0);
    await command.run();
    expect(choose.mock.calls).toEqual([
      ["Find “song.wav”", { asset: "song", missing: true, type: "audio", path: "music/song.wav" }],
    ]);
    readAgain();
    expect(command.when?.()).toBe(false);
    await command.run();
    expect(choose).toHaveBeenCalledTimes(1);
  });

  it("the palette's command asks for the one chosen in the Assets panel, while that is on screen", () => {
    const command = findFileCommand();
    const asks = (file: string) =>
      expect(command.does).toBe(`Asks for the missing file “${file}” in the file picker`);
    const row = { id: "song", uses: 0, kind: "audio", fullName: "song.wav" } as const;
    setChosenAsset({ ...row, file: "missing" });
    const off = setOnScreenQuery(() => true);
    asks("song.wav");
    readAgain("logo");
    asks("logo.png");
    readAgain("logo", "song");
    off();
    asks("logo.png");
    setChosenAsset(null);
  });
});

describe("Replace File…", () => {
  const file = { asset: "logo", type: "image", name: "logo.png" };
  beforeEach(() => {
    show({ ...doc, assets: [{ id: "logo", type: "image", path: "images/logo.png" }] });
    choose.mockResolvedValue(1);
  });

  it("refuses a late write for a picker that no longer belongs to this page", async () => {
    const files = [picture(0, { asset: "logo", name: "brand.png" })];
    const answer = new Promise<boolean>((settle) => answers.set(1, settle));
    askPage({ id: 1, run: -1, sessionId: 1, calls: gives(files), files });
    expect(await answer).toBe(false);
    expect(batches).toEqual([]);
  });

  it("asks for this asset's file alone, and says which was replaced, as one entry", async () => {
    imports([picture(0, { asset: "logo", name: "brand.png" })], [], gives);
    await replaceFile(file);
    expect(choose.mock.calls).toEqual([
      [
        "Replace “logo.png”",
        { asset: "logo", missing: false, type: "image", path: "images/logo.png" },
      ],
    ]);
    expect(batches.map((b) => [b.label, b.calls.map((c) => c.type)])).toEqual([
      ["command.assets.replace", ["setAssetPath"]],
    ]);
    expect(toasts()).toEqual(["“logo.png” replaced"]);
    expect(batches[0]?.relink).toEqual({
      files: [{ id: "logo", type: "image", path: "images/logo.png" }],
      choice: checked(false),
    });
  });

  it("explains how to finish an unsaved replacement before choosing again", async () => {
    unsaved = 1;
    refuses({
      problem: { code: "conflict.changedSince", message: "The file on disk differs." },
      refused: [],
    });
    await replaceFile(file);
    expect(batches).toEqual([]);
    expect(toasts()).toEqual([expect.stringMatching(/Retry Save.*undo/)]);
  });

  it("doesn't suggest Retry Save when the file changed outside with nothing unsaved", async () => {
    refuses({
      problem: { code: "conflict.changedSince", message: "The file on disk differs." },
      refused: [],
    });
    await replaceFile(file);
    expect(toasts()).toEqual([expect.stringMatching(/Choose the file again/)]);
  });

  it.each([
    { type: "image", path: "other/logo.png" },
    { type: "font", path: "images/logo.png" },
  ])("leaves a file changed to $type at $path while the dialog was open", async (other) => {
    imports([picture(0, { asset: "logo", name: "brand.png" })], [], gives);
    choose.mockImplementationOnce(async () => {
      show({ ...doc, assets: [{ id: "logo", ...other }] });
      return 1;
    });
    await replaceFile(file);
    expect(batches).toEqual([]);
    expect(window.kinetic.imports.run).not.toHaveBeenCalled();
    expect(toasts()).toEqual([
      "Couldn't import the file. An asset changed. Choose the file again.",
    ]);
  });

  it("keeps unrelated changes made while the dialog was open", async () => {
    imports([picture(0, { asset: "logo", name: "brand.png" })], [], gives);
    const other = { id: "next", type: "image", path: "other/logo.png" };
    choose.mockImplementationOnce(async () => {
      show({ ...doc, assets: [other, { id: "logo", type: "image", path: "images/logo.png" }] });
      return 1;
    });
    await replaceFile(file);
    expect(useStore.getState().project?.load.project).toMatchObject({
      assets: [other, { id: "logo", path: "assets/brand.png" }],
    });
  });

  it("with the same file, or a canceled dialog, changes nothing and says nothing", async () => {
    imports([]);
    await replaceFile(file);
    choose.mockResolvedValue(0);
    await replaceFile(file);
    expect(window.kinetic.imports.run).toHaveBeenCalledTimes(1);
    expect(batches).toEqual([]);
    expect(toasts()).toEqual([]);
  });

  it("names a file of another kind and says what to choose", async () => {
    const refused = { name: "song.wav", code: "import.otherKind", message: "English." };
    refuses({ problem: refused, refused: [refused] });
    await replaceFile(file);
    expect(toasts()).toEqual(["Couldn't use song.wav. Choose a picture."]);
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
