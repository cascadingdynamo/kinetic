/**
 * Saving and copying a frame, main's side (`main/app-frame.ts`): the picture is the project's as it was on disk
 * at the press, drawn while the system's dialog is open, and written to the place picked there. A
 * file is replaced only after a yes to that very file, the system's or the app's; what fails
 * leaves nothing behind. The dialog, the clipboard and the render host are stand-ins; the files are
 * real.
 */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { realTempDir } from "../helpers/real-temp-dir.js";

const showSaveDialog = vi.hoisted(() => vi.fn());
const writeClipboard = vi.hoisted(() => vi.fn());
vi.mock("electron", () => ({
  BrowserWindow: { fromWebContents: () => undefined },
  dialog: { showSaveDialog },
  // no way to read it: what the person has copied is theirs
  clipboard: { write: writeClipboard },
  ClipboardItem: class {
    constructor(readonly data: Record<string, Blob>) {}
  },
}));

import { registerFrameSave } from "../../src/main/app-frame.js";
import { REAL_IO } from "../../src/main/atomic-file.js";
import { createJobs } from "../../src/main/jobs.js";
import type { FrameAnswer, FrameAsk, FrameCopied } from "../../src/shared/frames.js";
import type { AppState } from "../../src/shared/state-schema.js";
import type { LoadPayload } from "../../src/worker/protocol.js";

const SESSION = 7;
const PICTURE = Buffer.from("the drawn frame");
let root: string;
let dir: string;
let handlers: Map<string, (...args: unknown[]) => unknown>;
let state: Partial<AppState>;
let jobs: ReturnType<typeof createJobs>;
let open: boolean;
let saved: boolean;
let clipErrors: { clipId: string; message: string }[];
/** Runs while the frame is drawn. */
let drawing: (signal: AbortSignal | undefined) => Promise<void>;
const drawn = vi.fn();
const closed = vi.fn();
const show = vi.fn();

const call = (channel: string, ...args: unknown[]) =>
  handlers.get(channel)?.({ sender: {} }, ...args);
const save = (o: Partial<FrameAsk> = {}) =>
  call("frames:save", {
    ...{ sessionId: SESSION, frame: 2, solo: [], title: "Save Frame", ...o },
  }) as Promise<FrameAnswer>;
const copy = (o: Partial<FrameAsk> = {}) =>
  call("frames:copy", { sessionId: SESSION, frame: 2, solo: [], ...o }) as Promise<FrameCopied>;
const answer = (yes: boolean) => call("frames:replace", yes) as Promise<FrameAnswer>;
/** What the person picks in the system's dialog; undefined cancels. */
const picks = (file: string | undefined, meanwhile: () => unknown = () => {}) =>
  showSaveDialog.mockImplementationOnce(async () => {
    await meanwhile();
    return { canceled: file === undefined, filePath: file ?? "" };
  });
const suggested = () => showSaveDialog.mock.calls.at(-1)?.[0].defaultPath as string;
const files = (at = dir) => readdirSync(at).filter((f) => !/^(project\.json|\.kinetic)$/.test(f));
const project = (more: object = {}) =>
  writeFileSync(
    join(dir, "project.json"),
    JSON.stringify({
      schemaVersion: 3,
      settings: { width: 16, height: 16, fps: 30, durationFrames: 4, background: "#000000" },
      assets: [],
      tracks: [],
      ...more,
    }),
  );
const code = async (a: Promise<FrameAnswer | FrameCopied>) => {
  const got = await a;
  return "problem" in got ? got.problem.code : got;
};

const register = (platform: NodeJS.Platform) =>
  registerFrameSave(
    {
      handle: (channel, fn) => handlers.set(channel, fn as never),
      requireUi: () => {},
      jobs,
      folderOf: (id) => (id === SESSION && open ? dir : undefined),
      writesDone: async () => saved,
      state: {
        get: () => state,
        update: async (change) => {
          state = { ...state, ...(typeof change === "function" ? change(state) : change) };
        },
      },
      startHost: async () =>
        ({
          renderFrame: async (
            _p: unknown,
            frame: number,
            signal: AbortSignal | undefined,
            _o: unknown,
            load: LoadPayload,
          ) => {
            drawn(frame, load.project);
            await drawing(signal);
            return { png: PICTURE, problems: [], clipErrors, bounds: {} };
          },
          close: async () => closed(),
        }) as never,
      show,
      log: () => {},
    },
    platform,
  );

beforeEach(() => {
  root = realTempDir("kinetic-app-frame-");
  dir = join(root, "My Film");
  mkdirSync(dir);
  project();
  state = {};
  open = saved = true;
  clipErrors = [];
  drawing = async () => {};
  handlers = new Map();
  jobs = createJobs();
  for (const f of [showSaveDialog, writeClipboard, drawn, closed, show]) f.mockReset();
  register("darwin");
});
afterEach(async () => {
  vi.restoreAllMocks();
  await jobs.stop(5000);
  rmSync(root, { recursive: true, force: true });
});

it("suggests the project's folder and a name with the frame, and saves the picture there", async () => {
  picks(join(dir, "My Film frame 2.png"));
  expect(await save()).toEqual({ ok: true, id: 1, name: "My Film frame 2.png", failedClips: 0 });
  expect(suggested()).toBe(join(dir, "My Film frame 2.png"));
  expect(readFileSync(join(dir, "My Film frame 2.png"))).toEqual(PICTURE);
  expect(files()).toEqual(["My Film frame 2.png"]);
  expect(drawn).toHaveBeenCalledWith(2, expect.anything());
  expect(closed).toHaveBeenCalledTimes(1);
  // a taken name isn't suggested
  picks(undefined);
  expect(await save()).toEqual({ ok: false, canceled: true });
  expect(suggested()).toBe(join(dir, "My Film frame 2 2.png"));
});

it("shares the folder and name of the project's exports", async () => {
  const stills = join(root, "stills");
  mkdirSync(stills);
  state = { exportPlaces: [{ project: dir, folder: dir, name: "teaser" }] };
  picks(join(stills, "a.png"));
  await save();
  expect(state.exportPlaces).toEqual([{ project: dir, folder: stills, name: "teaser" }]);
  picks(undefined);
  await save();
  expect(suggested()).toBe(join(stills, "teaser frame 2.png"));
  rmSync(stills, { recursive: true });
  picks(undefined);
  await save();
  expect(suggested()).toBe(join(dir, "teaser frame 2.png"));
});

it("keeps the name of a video export that started while the dialog was open", async () => {
  state = { exportPlaces: [{ project: dir, folder: dir, name: "teaser" }] };
  picks(join(root, "still.png"), () => {
    state = { exportPlaces: [{ project: dir, folder: dir, name: "trailer" }] };
  });
  expect(await save()).toMatchObject({ ok: true });
  expect(state.exportPlaces).toEqual([{ project: dir, folder: root, name: "trailer" }]);
});

it("fits the suggested name of a project with a very long one", async () => {
  state = { exportPlaces: [{ project: dir, folder: dir, name: "ж".repeat(127) }] };
  picks(undefined);
  await save();
  expect(suggested()).toMatch(/ж frame 2\.png$/);
  expect(Buffer.byteLength(suggested().slice(dir.length + 1))).toBeLessThanOrEqual(255);
});

it("stops drawing when the dialog is canceled, and keeps nothing", async () => {
  let stopped = false;
  drawing = (signal) =>
    new Promise((_, reject) =>
      signal?.addEventListener("abort", () => {
        stopped = true;
        reject(signal.reason);
      }),
    );
  picks(undefined, () => vi.waitFor(() => expect(drawn).toHaveBeenCalled()));
  expect(await save()).toEqual({ ok: false, canceled: true });
  await vi.waitFor(() => expect(closed).toHaveBeenCalled());
  expect(stopped).toBe(true);
  expect(files()).toEqual([]);
});

it("draws the project as it was at the press, whatever happens while the dialog is open", async () => {
  picks(join(root, "still.png"), () => {
    project({ settings: { width: 32, height: 32, fps: 30, durationFrames: 9 } });
    open = false;
  });
  expect(await save()).toMatchObject({ ok: true });
  expect(drawn.mock.calls[0]?.[1]).toMatchObject({ settings: { width: 16 } });
});

it("draws only the soloed tracks, as the Preview does", async () => {
  const track = (id: string) => ({ id, name: id, kind: "visual", clips: [] });
  project({ tracks: [track("a"), track("b")] });
  picks(join(root, "still.png"));
  await save({ solo: ["b"] });
  expect(drawn.mock.calls[0]?.[1]).toMatchObject({
    tracks: [{ id: "a", hidden: true }, { id: "b" }],
  });
});

it("lets the system's question be the only one, and asks itself about a name it completed", async () => {
  writeFileSync(join(dir, "a.png"), "old");
  picks(join(dir, "a.png"));
  expect(await save()).toMatchObject({ ok: true });
  expect(readFileSync(join(dir, "a.png"))).toEqual(PICTURE);

  writeFileSync(join(dir, "a.png"), "old");
  picks(join(dir, "a"));
  expect(await save()).toEqual({ ok: false, exists: true, name: "a.png" });
  expect(readFileSync(join(dir, "a.png"), "utf8")).toBe("old");
  expect(await answer(false)).toEqual({ ok: false, canceled: true });
  // the no holds
  expect(await answer(true)).toEqual({ ok: false, canceled: true });
  expect(readFileSync(join(dir, "a.png"), "utf8")).toBe("old");

  picks(join(dir, "a"));
  await save();
  expect(await answer(true)).toMatchObject({ ok: true, name: "a.png" });
  expect(readFileSync(join(dir, "a.png"))).toEqual(PICTURE);
  expect(files()).toEqual(["a.png"]);
});

it("asks itself on Linux, whose dialog may add the .png after its question", async () => {
  register("linux");
  const file = join(dir, "a.png");
  writeFileSync(file, "old");
  picks(file);
  expect(await save()).toEqual({ ok: false, exists: true, name: "a.png" });
  expect(showSaveDialog.mock.lastCall?.[0].properties).toEqual(["createDirectory"]);
  expect(readFileSync(file, "utf8")).toBe("old");
  // one yes is enough
  expect(await answer(true)).toMatchObject({ ok: true, name: "a.png" });
  expect(readFileSync(file)).toEqual(PICTURE);
});

it("replaces the very file that was picked when its ending is in capitals, asking no more than for another", async () => {
  const file = join(dir, "A.PNG");
  writeFileSync(file, "old");
  picks(file);
  expect(await save()).toMatchObject({ ok: true, name: "A.PNG" });
  expect(readFileSync(file)).toEqual(PICTURE);
  // by the listing: a disk that ignores case finds the file under either name
  expect(files()).toEqual(["A.PNG"]);

  register("linux");
  writeFileSync(file, "old");
  picks(file);
  expect(await save()).toEqual({ ok: false, exists: true, name: "A.PNG" });
  expect(readFileSync(file, "utf8")).toBe("old");
  expect(await answer(true)).toMatchObject({ ok: true, name: "A.PNG" });
  expect(readFileSync(file)).toEqual(PICTURE);
  expect(files()).toEqual(["A.PNG"]);
});

it("asks again about a file that changed or came since the yes", async () => {
  const file = join(dir, "a.png");
  picks(file);
  drawing = async () => {
    await vi.waitFor(() => expect(showSaveDialog).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    writeFileSync(file, "someone's");
  };
  expect(await save()).toMatchObject({ exists: true });
  writeFileSync(file, "changed again");
  expect(await answer(true)).toMatchObject({ exists: true });
  expect(readFileSync(file, "utf8")).toBe("changed again");
  expect(await answer(true)).toMatchObject({ ok: true });

  // taken in the last moment, between the look and the link
  const late = join(dir, "late.png");
  const link = REAL_IO.link;
  vi.spyOn(REAL_IO, "link").mockImplementationOnce(async (from, to) => {
    writeFileSync(late, "late");
    return link(from, to);
  });
  drawing = async () => {};
  picks(late);
  expect(await save()).toMatchObject({ exists: true, name: "late.png" });
  expect(readFileSync(late, "utf8")).toBe("late");
  expect(files()).toEqual(["a.png", "late.png"]);
});

it("never writes over a file the project needs", async () => {
  writeFileSync(join(dir, "logo.png"), "logo");
  project({ assets: [{ id: "logo", type: "image", path: "logo.png" }] });
  picks(join(dir, "logo.png"));
  expect(await code(save())).toBe("export.inUse");
  expect(readFileSync(join(dir, "logo.png"), "utf8")).toBe("logo");
});

it("never writes over a file the project came to need while the picture was written", async () => {
  const file = join(dir, "logo.png");
  const { writeNew } = REAL_IO;
  const needed = async (...args: Parameters<typeof writeNew>) => {
    await writeNew(...args);
    project({ assets: [{ id: "logo", type: "image", path: "logo.png" }] });
  };
  vi.spyOn(REAL_IO, "writeNew").mockImplementationOnce(needed);
  writeFileSync(file, "logo");
  picks(file);
  expect(await code(save())).toBe("export.inUse");
  expect(readFileSync(file, "utf8")).toBe("logo");
  // nor takes the name of one that is missing
  project();
  rmSync(file);
  vi.spyOn(REAL_IO, "writeNew").mockImplementationOnce(needed);
  picks(file);
  expect(await code(save())).toBe("export.inUse");
  expect(files()).toEqual([]);
});

it("lets a write that has begun finish when the app quits, and begins none after", async () => {
  const begun = Promise.withResolvers<void>();
  const disk = Promise.withResolvers<void>();
  const { writeNew } = REAL_IO;
  vi.spyOn(REAL_IO, "writeNew").mockImplementationOnce(async (...args) => {
    begun.resolve();
    await disk.promise;
    return writeNew(...args);
  });
  picks(join(dir, "a.png"));
  const saving = save();
  await begun.promise;
  let ended = false;
  const quit = jobs.stop(5000).then(() => {
    ended = true;
  });
  await new Promise((r) => setTimeout(r, 20));
  expect(ended).toBe(false);
  disk.resolve();
  await quit;
  // before anything else is waited for: the app exits now
  expect(files()).toEqual(["a.png"]);
  expect(readFileSync(join(dir, "a.png"))).toEqual(PICTURE);
  expect(await saving).toMatchObject({ ok: true });

  picks(join(dir, "b.png"));
  expect(await code(save())).toBe("export.failed");
  expect(files()).toEqual(["a.png"]);
});

it("refuses before the dialog what can't give a true picture", async () => {
  expect(await code(save({ frame: 4 }))).toBe("export.failed");
  saved = false;
  expect(await code(save())).toBe("export.notSaved");
  saved = true;
  // a picture that is missing
  project({ assets: [{ id: "logo", type: "image", path: "logo.png" }] });
  expect(await code(save())).toBe("export.blocked");
  writeFileSync(join(dir, "project.json"), "{");
  expect(await code(save())).toBe("export.blocked");
  open = false;
  expect(await code(save())).toBe("export.closed");
  expect(showSaveDialog).not.toHaveBeenCalled();
});

it("counts the clips that couldn't be drawn", async () => {
  clipErrors = [
    { clipId: "b", message: "x" },
    { clipId: "b", message: "y" },
  ];
  picks(join(root, "still.png"));
  expect(await save()).toMatchObject({ ok: true, failedClips: 1 });
});

it("says why a picture couldn't be written, without its folder, and leaves nothing", async () => {
  picks(join(root, "gone", "a.png"));
  expect(await code(save())).toBe("export.noFolder");
  picks(join(dir, ".png"));
  expect(await code(save())).toBe("export.badName");
  picks(join(dir, "ж".repeat(130)));
  expect(await code(save())).toBe("export.nameTooLong");
  mkdirSync(join(dir, "folder.png"));
  picks(join(dir, "folder"));
  expect(await code(save())).toBe("export.folderThere");
  rmSync(join(dir, "folder.png"), { recursive: true });
  for (const [error, why] of [
    ["ENOSPC", "export.noSpace"],
    ["EROFS", "export.cannotWrite"],
  ] as const) {
    vi.spyOn(REAL_IO, "writeNew").mockRejectedValueOnce(
      Object.assign(new Error(`${error}: ${dir}`), { code: error, syscall: "open" }),
    );
    picks(join(dir, "a.png"));
    const got = await save();
    expect(got).toMatchObject({ ok: false, problem: { code: why } });
    expect(JSON.stringify(got)).not.toContain(root);
  }
  drawing = async () => {
    throw new Error("The window that draws stopped");
  };
  picks(join(dir, "a.png"));
  expect(await code(save())).toBe("export.failed");
  expect(files()).toEqual([]);
});

it.skipIf(process.platform === "win32")(
  "saves elsewhere from a project that is read-only",
  async () => {
    chmodSync(dir, 0o500);
    try {
      picks(join(dir, "a.png"));
      expect(await code(save())).toBe("export.cannotWrite");
      picks(join(root, "a.png"));
      expect(await save()).toMatchObject({ ok: true });
    } finally {
      chmodSync(dir, 0o700);
    }
    expect(existsSync(join(root, "a.png"))).toBe(true);
  },
);

it("saves one frame at a time, beside a running export", async () => {
  const exporting = Promise.withResolvers<void>();
  const video = jobs.run("export", () => exporting.promise);
  const first = Promise.withResolvers<void>();
  picks(join(root, "a.png"), () => first.promise);
  const one = save();
  expect(await code(save())).toBe("export.failed");
  first.resolve();
  expect(await one).toMatchObject({ ok: true });
  exporting.resolve();
  await video;
});

it("shows only the frame it saved, while it is still that file", async () => {
  const file = join(root, "still.png");
  picks(file);
  const got = await save();
  if (!got.ok) throw new Error("not saved");
  expect(await call("frames:show", got.id)).toBe("ok");
  expect(show).toHaveBeenCalledWith(file);
  expect(await call("frames:show", got.id + 1)).toBe("gone");
  writeFileSync(file, "another");
  expect(await call("frames:show", got.id)).toBe("gone");
  expect(show).toHaveBeenCalledTimes(1);
});

it("copies the same picture, with no dialog and no file", async () => {
  project({ tracks: ["a", "b"].map((id) => ({ id, name: id, kind: "visual", clips: [] })) });
  clipErrors = [{ clipId: "c", message: "no" }];
  expect(await copy({ solo: ["b"] })).toEqual({ ok: true, failedClips: 1 });
  picks(join(root, "still.png"));
  await save({ solo: ["b"] });
  expect(drawn.mock.calls[0]).toEqual(drawn.mock.calls[1]);
  expect(writeClipboard).toHaveBeenCalledOnce();
  expect(writeClipboard).toHaveBeenCalledWith([{ data: { "image/png": expect.any(Blob) } }]);
  const picture: Blob = writeClipboard.mock.lastCall?.[0][0].data["image/png"];
  expect(picture.type).toBe("image/png");
  expect(Buffer.from(await picture.arrayBuffer())).toEqual(PICTURE);
  expect(showSaveDialog).toHaveBeenCalledOnce();
  expect(files()).toEqual([]);
});

it("copies the frame of the press, also when the project changes or closes meanwhile", async () => {
  drawing = async () => {
    project({ settings: { width: 32, height: 32, fps: 30, durationFrames: 9 } });
    open = false;
  };
  expect(await copy()).toMatchObject({ ok: true });
  expect(drawn.mock.calls[0]?.[1]).toMatchObject({ settings: { width: 16 } });
  expect(writeClipboard).toHaveBeenCalledOnce();
});

it("leaves the clipboard as it is when there is no true picture to copy", async () => {
  saved = false;
  expect(await code(copy())).toBe("export.notSaved");
  saved = true;
  expect(await code(copy({ sessionId: 1 }))).toBe("export.closed");
  expect(await code(copy({ frame: 99 }))).toBe("export.failed");
  drawing = async () => {
    throw new Error("The window that draws stopped");
  };
  expect(await code(copy())).toBe("export.failed");
  // a quit while it is drawn
  drawing = (signal) =>
    new Promise((_, no) => signal?.addEventListener("abort", () => no(signal.reason)));
  const quit = copy();
  await vi.waitFor(() => expect(drawn).toHaveBeenCalledTimes(2));
  await jobs.stop(5000);
  expect(await quit).toMatchObject({ ok: false });
  expect(writeClipboard).not.toHaveBeenCalled();
});

it("says so when the clipboard didn't take the picture, and can go on", async () => {
  writeClipboard.mockRejectedValueOnce(new Error("The clipboard is in use"));
  expect(await copy()).toMatchObject({
    ok: false,
    problem: { code: "export.failed", message: expect.stringContaining("The clipboard is in use") },
  });
  expect(await copy()).toMatchObject({ ok: true });
});
