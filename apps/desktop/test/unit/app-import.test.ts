/**
 * Importing in the app, main's side (`main/app-import.ts`): the page is asked to make the change
 * and its answer decides whether the copies stay; a cancel, a full disk, a closed project and a
 * page that is gone add nothing and leave nothing; no answer holds a folder outside the project;
 * and only files picked in the dialog or dropped are read, once, for the project open then.
 * The import itself is real, on real files; only Electron and the page are stand-ins.
 */
import type { ChildProcess } from "node:child_process";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { OperationCall } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const showOpenDialog = vi.fn();
vi.mock("electron", () => ({
  BrowserWindow: { fromWebContents: () => undefined },
  dialog: { showOpenDialog: (...a: unknown[]) => showOpenDialog(...a) },
}));

import { type AppImportHost, jobsToPage, registerAppImport } from "../../src/main/app-import.js";
import { REAL_IO } from "../../src/main/atomic-file.js";
import { createJobs } from "../../src/main/jobs.js";
import { applyProjectBatch } from "../../src/main/project-write.js";
import type { ImportAnswer, ImportWrite } from "../../src/shared/imports.js";
import { pngFile, wavFile } from "../helpers/media-files.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

const SESSION = 7;
let root: string;
let dir: string;
let outside: string;
let handlers: Map<string, (...args: never[]) => unknown>;
let sent: { channel: string; data: unknown }[];
/** What the page does when it is asked to make the change. */
let onWrite: (w: ImportWrite) => void;
const page = {
  isDestroyed: () => false,
  send(channel: string, data: unknown) {
    sent.push({ channel, data });
    if (channel === "imports:write") onWrite(data as ImportWrite);
  },
};
const call = (channel: string, ...args: unknown[]) =>
  (handlers.get(channel) as (...a: unknown[]) => unknown)({ sender: page }, ...args);
const start1 = (from: string, session: unknown = SESSION) =>
  call("imports:run", 1, session, from) as Promise<ImportAnswer>;
/** Drops the files, as the preload tells it, and imports them. */
const run = (files: string[], session: unknown = SESSION) => {
  call("imports:dropped", files);
  return start1("drop", session);
};
const write = async (calls: OperationCall[]) => {
  const r = await applyProjectBatch(dir, calls);
  if ("problem" in r) throw new Error(r.reason);
};
/** Makes the change as the page does, then answers. */
const makes = (w: ImportWrite) =>
  void write(w.calls).then(() => call("imports:written", w.id, true));

function start(o: Partial<AppImportHost> = {}) {
  handlers = new Map();
  return registerAppImport({
    handle: (channel, fn) => handlers.set(channel, fn as never),
    listen: (channel, fn) => handlers.set(channel, fn as never),
    requireUi: () => {},
    fromUi: () => true,
    jobs: createJobs(),
    folderOf: (id) => (id === SESSION ? dir : undefined),
    writesDone: async () => {},
    lookAgain: () => {},
    ...o,
  });
}
const file = (name: string, bytes: Buffer = pngFile(30, 20)) => {
  const at = join(outside, name);
  writeFileSync(at, bytes);
  return at;
};
const copies = () =>
  existsSync(join(dir, "assets/images")) ? readdirSync(join(dir, "assets/images")) : [];

beforeEach(() => {
  root = realTempDir("kinetic-app-import-");
  dir = join(root, "project");
  mkdirSync(dir);
  outside = join(root, "private-folder");
  mkdirSync(outside);
  const settings = { width: 100, height: 100, fps: 30, durationFrames: "fit", background: "#000" };
  writeFileSync(
    join(dir, "project.json"),
    JSON.stringify({ schemaVersion: 3, settings, assets: [], tracks: [] }),
  );
  sent = [];
  onWrite = makes;
  showOpenDialog.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

const NOT_CHOSEN = { ok: false, problem: { code: "import.notChosen" }, refused: [] };

describe("which files the page can have imported", () => {
  const pick = async (...filePaths: string[]) => {
    showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths });
    return call("imports:choose", "Import Files");
  };

  it("the ones picked in the dialog, once, and never one it names itself", async () => {
    start();
    const secret = file("secret.png");
    for (const from of ["dialog", "drop"]) expect(await start1(from)).toMatchObject(NOT_CHOSEN);
    for (const from of [secret, [secret], undefined])
      await expect(start1(from as string)).rejects.toThrow("dialog or drop");
    // how many, never where they are
    expect(await pick(file("a.png"))).toBe(1);
    expect(await start1("drop")).toMatchObject(NOT_CHOSEN);
    expect(await start1("dialog")).toMatchObject({ ok: true, files: [{ name: "a.png" }] });
    expect(await start1("dialog")).toMatchObject(NOT_CHOSEN);
    expect(copies()).toEqual(["a.png"]);
  });

  it("forgets them when it refuses, and when others are picked or dropped", async () => {
    start();
    await pick(file("a.png"));
    expect(await start1("dialog", 8)).toMatchObject({ problem: { code: "import.closed" } });
    expect(await start1("dialog")).toMatchObject(NOT_CHOSEN);
    await pick(file("b.png"));
    await pick(file("c.png"));
    expect(await start1("dialog")).toMatchObject({ files: [{ name: "c.png" }] });
    call("imports:dropped", [file("d.png")]);
    call("imports:dropped", []); // the drop is over
    expect(await start1("drop")).toMatchObject(NOT_CHOSEN);
  });

  it("not the ones picked or dropped for a project that has closed since", async () => {
    const { end } = start();
    await pick(file("a.png"));
    call("imports:dropped", [file("a.png")]);
    await end();
    for (const from of ["dialog", "drop"]) expect(await start1(from)).toMatchObject(NOT_CHOSEN);
    // the dialog was open meanwhile
    const answer = Promise.withResolvers<object>();
    showOpenDialog.mockReturnValueOnce(answer.promise);
    const choosing = call("imports:choose", "Import Files");
    await end();
    answer.resolve({ canceled: false, filePaths: [file("a.png")] });
    expect(await choosing).toBe(0);
    expect(await start1("dialog")).toMatchObject(NOT_CHOSEN);
  });

  it("not the ones of another page, nor what another page says was dropped", async () => {
    let ours = false;
    start({ fromUi: () => ours });
    call("imports:dropped", [file("a.png")]);
    ours = true;
    expect(await start1("drop")).toMatchObject(NOT_CHOSEN);
    call("imports:dropped", [file("a.png")]);
    const other = (handlers.get("imports:run") as (...a: unknown[]) => unknown)(
      { sender: { ...page } },
      1,
      SESSION,
      "drop",
    );
    expect(await other).toMatchObject(NOT_CHOSEN);
  });

  it("takes the tests' answer to the dialog only with the test hooks on", async () => {
    vi.stubEnv("KINETIC_TEST_IMPORT_FILES", JSON.stringify([file("a.png")]));
    start();
    showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    expect(await call("imports:choose", "Import Files")).toBe(0);
    start({ testHooks: true });
    expect(await call("imports:choose", "Import Files")).toBe(1);
  });
});

describe("imports:run", () => {
  it("has the page add the copies, and says what came in and what didn't, by name alone", async () => {
    start();
    const r = await run([
      file("a.png"),
      file("notes.txt", Buffer.from("hi")),
      file("b.wav", wavFile(1)),
    ]);
    expect(r).toMatchObject({
      ok: true,
      files: [
        { index: 0, name: "a.png", kind: "image", width: 30, height: 20, already: false },
        { index: 2, name: "b.wav", kind: "audio", already: false },
      ],
      refused: [{ name: "notes.txt", code: "import.unsupported" }],
    });
    expect(copies()).toEqual(["a.png"]);
    const asked = sent.filter((m) => m.channel === "imports:write");
    expect(asked).toHaveLength(1);
    expect(asked[0]?.data).toMatchObject({ run: 1, sessionId: SESSION });
    expect(JSON.stringify([r, sent])).not.toContain("private-folder");
  });

  it("takes the copies back when the page didn't make the change", async () => {
    start();
    onWrite = (w) => call("imports:written", w.id, false);
    expect(await run([file("a.png")])).toMatchObject({
      ok: false,
      problem: { code: "import.notSaved" },
    });
    expect(copies()).toEqual([]);
  });

  it("says how much room is missing", async () => {
    start({ io: { ...REAL_IO, freeBytes: async () => 10 } });
    const png = pngFile(30, 20);
    expect(await run([file("a.png", png)])).toMatchObject({
      ok: false,
      problem: { code: "import.diskFull" },
      short: png.length - 10,
    });
  });

  it("refuses paths that aren't full, and a project that isn't the open one", async () => {
    start();
    for (const files of [[], ["a.png"], [3], ["/a\0b"], "x"])
      expect(await run(files as string[])).toMatchObject(NOT_CHOSEN);
    await expect(run(Array(10_001).fill("/x"))).rejects.toThrow("too many files");
    expect(await run([file("a.png")], 8)).toMatchObject({ problem: { code: "import.closed" } });
    expect(copies()).toEqual([]);
  });

  it("is a job that can be canceled", async () => {
    const jobs = createJobs();
    start({ jobs });
    const running = run([file("a.png")]);
    expect(jobs.list()).toHaveLength(1);
    await call("imports:cancel", jobs.list()[0]?.id);
    expect(await running).toMatchObject({ ok: false, problem: { code: "import.canceled" } });
    expect(copies()).toEqual([]);
    expect(jobs.list()).toEqual([]);
  });
});

describe("Find File…: the chosen file is for an asset whose own is missing", () => {
  const TITLE = "Find “logo.png”";
  const lists = (...names: string[]) => {
    const at = join(dir, "project.json");
    const assets = names.map((n) => ({ id: n, type: "image", path: `assets/images/${n}.png` }));
    writeFileSync(at, JSON.stringify({ ...JSON.parse(readFileSync(at, "utf8")), assets }));
  };
  const paths = () =>
    (JSON.parse(readFileSync(join(dir, "project.json"), "utf8")).assets as { path: string }[]).map(
      (a) => a.path,
    );
  const logo = { asset: "logo", type: "image", path: "assets/images/logo.png", missing: true };
  const find = async (filePath: string, relink: unknown = logo) => {
    showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [filePath] });
    return [await call("imports:choose", TITLE, relink), await start1("dialog")] as const;
  };
  let looks: number;
  const lookAgain = () => void looks++;
  beforeEach(() => {
    looks = 0;
    lists("logo", "a");
  });

  it.each(["changed", "new"])(
    "refuses an unsaved %s asset before comparing or copying",
    async (which) => {
      const open = vi.fn(REAL_IO.open);
      start({ io: { ...REAL_IO, open } });
      mkdirSync(join(dir, "assets/images"), { recursive: true });
      const old = join(dir, logo.path);
      writeFileSync(old, pngFile(9, 9));
      const shown = { ...logo, missing: false, path: "unsaved.png" };
      if (which === "new") shown.asset = "new";
      const [, result] = await find(old, shown);
      expect(result).toMatchObject({ ok: false, problem: { code: "conflict.changedSince" } });
      expect(open).not.toHaveBeenCalled();
      expect(copies()).toEqual(["logo.png"]);
      expect(paths()).toEqual([logo.path, "assets/images/a.png"]);
    },
  );

  it.each([
    "original back",
    "sibling back",
    "destination gone",
    "destination changed",
    "sibling changed",
  ])("stops the whole Find on Retry Save when the project text is unchanged (%s)", async (why) => {
    start();
    file("a.png", pngFile(3, 3));
    let kept!: ImportWrite;
    onWrite = (w) => {
      kept = w;
      call("imports:written", w.id, true);
    };
    const before = paths();
    await find(file("logo.png"));
    const files = ["logo", "a"].map((id) => ({
      id,
      type: "image" as const,
      path: `assets/images/${id}.png`,
    }));
    const { choice } = kept;
    if (!choice) throw new Error("Missing check of the imported files");
    const retry = () =>
      applyProjectBatch(dir, kept.calls, {}, undefined, undefined, undefined, undefined, {
        relink: { files, choice, sessionId: SESSION },
        flip: true,
      });
    const picked = join(dir, "assets/images/logo-2.png");
    if (why === "original back") writeFileSync(join(dir, logo.path), pngFile(8, 8));
    if (why === "sibling back") writeFileSync(join(dir, "assets/images/a.png"), pngFile(4, 4));
    if (why === "destination gone") rmSync(picked);
    if (why === "destination changed") writeFileSync(picked, "changed");
    if (why === "sibling changed") writeFileSync(join(dir, "assets/images/a-2.png"), "changed");
    expect(await retry()).toMatchObject({
      problem: { key: "project.write.changedOutside", relink: "retry" },
    });
    expect(paths()).toEqual(before);
  });

  it("asks for one file and says for which; a Mac shows only the message", async () => {
    start();
    showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    expect(await call("imports:choose", TITLE, logo)).toBe(0);
    expect(showOpenDialog).toHaveBeenCalledWith({
      title: TITLE,
      message: TITLE,
      properties: ["openFile"],
    });
    expect(await start1("dialog")).toMatchObject(NOT_CHOSEN);
  });

  it("has the page change the paths, of the others found beside it too, and names no folder", async () => {
    start({ lookAgain });
    file("a.png", pngFile(3, 3));
    const [count, r] = await find(file("logo.png"));
    expect(count).toBe(1);
    expect(r).toMatchObject({ ok: true, files: [{ asset: "logo" }, { asset: "a" }], refused: [] });
    expect(sent.filter((m) => m.channel === "imports:write").map((m) => m.data)).toMatchObject([
      { calls: [{ type: "setAssetPath" }, { type: "setAssetPath" }] },
    ]);
    expect(paths()).toEqual(["assets/images/logo-2.png", "assets/images/a-2.png"]);
    expect(JSON.stringify([r, sent])).not.toContain("private-folder");
    // the change itself has the project read again
    expect(looks).toBe(0);
  });

  it("is for one import: the next chosen files are new assets again", async () => {
    start();
    await find(file("logo.png"));
    const other = file("b.png", pngFile(5, 5));
    showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [other] });
    await call("imports:choose", "Import Files");
    await start1("dialog");
    expect(paths()).toHaveLength(3);
  });

  it("says why the chosen one can't be used, by its name alone", async () => {
    start({ lookAgain });
    file("a.png", pngFile(3, 3));
    const [, r] = await find(file("voice.wav", wavFile(1)));
    expect(r).toMatchObject({
      ok: false,
      problem: { code: "import.otherKind" },
      refused: [{ name: "voice.wav", code: "import.otherKind" }],
    });
    expect(JSON.stringify([r, sent])).not.toContain("private-folder");
    expect(copies()).toEqual([]);
    expect(looks).toBe(0);
  });

  it("looks at the project again when there was nothing to change, or its check would stay", async () => {
    start({ lookAgain });
    mkdirSync(join(dir, "assets/images"), { recursive: true });
    writeFileSync(join(dir, "assets/images/logo.png"), pngFile(9, 9));
    onWrite = () => expect.unreachable();
    expect((await find(file("logo.png")))[1]).toEqual({ ok: true, files: [], refused: [] });
    expect(looks).toBe(1);
  });

  it("takes no other shape", async () => {
    start();
    for (const relink of [
      null,
      "logo",
      {},
      { ...logo, asset: 1 },
      { ...logo, type: "movie" },
      { ...logo, path: null },
      { ...logo, missing: "yes" },
      { asset: "logo", missing: true },
    ])
      await expect(call("imports:choose", TITLE, relink)).rejects.toThrow("an asset");
    expect(showOpenDialog).not.toHaveBeenCalled();
  });
});

describe("the project closes, or the page is gone, during an import", () => {
  it("takes the copies back, though the page never answers", async () => {
    const { end } = start();
    const asked = new Promise<void>((r) => {
      onWrite = () => r();
    });
    const running = run([file("a.png")]);
    await asked;
    expect(copies()).toEqual(["a.png"]);
    await end();
    expect(await running).toMatchObject({ ok: false, problem: { code: "import.closed" } });
    expect(copies()).toEqual([]);
  });

  it("keeps the copies when the change lands all the same", async () => {
    let landed: Promise<void> = Promise.resolve();
    const { end } = start({ writesDone: () => landed });
    const asked = new Promise<void>((r) => {
      onWrite = (w) => {
        landed = write(w.calls);
        r();
      };
    });
    const running = run([file("a.png")]);
    await asked;
    await end();
    await running;
    expect(copies()).toEqual(["a.png"]);
  });

  it("leaves a later import alone", async () => {
    const { end } = start();
    await end();
    expect(await run([file("a.png")])).toMatchObject({ ok: true });
  });
});

describe.runIf(process.platform === "darwin")("a HEIC photo, on a Mac", () => {
  const photo = () =>
    file("IMG_1.HEIC", readFileSync(join(import.meta.dirname, "../fixtures/heic/turned.heic")));
  let temp: string;
  beforeEach(() => {
    temp = join(root, "temp");
    mkdirSync(temp);
    vi.stubEnv("TMPDIR", temp);
  });

  it("comes in upright, with its size as shown", async () => {
    start();
    expect(await run([photo()])).toMatchObject({
      ok: true,
      files: [{ name: "IMG_1.jpg", kind: "image", width: 48, height: 64 }],
    });
    expect(readdirSync(temp)).toEqual([]);
  });

  it.each([
    ["Cancel", "import.canceled"],
    ["closing the project", "import.closed"],
    ["quitting", "import.canceled"],
  ])("%s during the conversion ends the converter and leaves nothing", async (how, code) => {
    const jobs = createJobs();
    const { end } = start({ jobs });
    const started: ChildProcess[] = [];
    const ends: unknown[] = [];
    const see = (message: unknown) => {
      started.push((message as { process: ChildProcess }).process);
      // told while it is being started; a step later it runs
      queueMicrotask(() => {
        if (how === "Cancel") ends.push(call("imports:cancel", jobs.list()[0]?.id));
        else ends.push(how === "quitting" ? jobs.stop(5000) : end());
      });
    };
    subscribe("child_process", see);
    try {
      expect(await run([photo()])).toMatchObject({ ok: false, problem: { code } });
    } finally {
      unsubscribe("child_process", see);
    }
    await Promise.all(ends);
    const [sips] = started;
    if (!sips || started.length > 1) throw new Error("sips didn't start once");
    expect(sips.spawnfile).toBe("/usr/bin/sips");
    expect(sips.killed).toBe(true);
    expect(copies()).toEqual([]);
    expect(readdirSync(temp)).toEqual([]);
  });
});

it("opens the system's file dialog for several files, and gives none when it is canceled", async () => {
  start();
  showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ["/x/a.png"] });
  expect(await call("imports:choose", "Import Files")).toBe(1);
  expect(showOpenDialog).toHaveBeenCalledWith({
    title: "Import Files",
    properties: ["openFile", "multiSelections"],
  });
  showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
  expect(await call("imports:choose", "Import Files")).toBe(0);
});

it("tells the page at once when a job starts and stops converting", () => {
  const tell = jobsToPage(() => page as never);
  const job = { id: 1, name: "import", done: 0, total: 0 };
  tell([job]);
  tell([{ ...job, total: 1, step: "converting" }]);
  tell([{ ...job, total: 90 }]);
  expect(sent.map((m) => m.data)).toEqual([
    [{ id: 1, done: 0, total: 0 }],
    [{ id: 1, done: 0, total: 1, step: "converting" }],
    [{ id: 1, done: 0, total: 90 }],
  ]);
});

it("tells the page of a job's start and end at once, and of its progress now and then", () => {
  const tell = jobsToPage(() => page as never);
  const job = (done: number) => [{ id: 1, name: "import", done, total: 100 }];
  tell(job(0));
  for (let n = 1; n < 50; n++) tell(job(n));
  tell([]);
  expect(sent.at(0)?.data).toEqual([{ id: 1, done: 0, total: 100 }]);
  expect(sent.at(-1)?.data).toEqual([]);
  expect(sent.length).toBeLessThan(10);
});

it("doesn't show an export as an import", () => {
  const tell = jobsToPage(() => page as never);
  const running = { id: 1, name: "export", done: 0, total: 100 };
  tell([running]);
  expect(sent).toEqual([]);
  tell([running, { id: 2, name: "import", done: 0, total: 5 }]);
  expect(sent.map((s) => s.data)).toEqual([[{ id: 2, done: 0, total: 5 }]]);
});
