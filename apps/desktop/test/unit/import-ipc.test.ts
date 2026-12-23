/**
 * An import and the open project (`main/ipc.ts`): one that is closed, or gives way to another, in
 * the middle of an import has no half file and no new asset, and nothing of it reaches the project
 * opened after it. A change already on its way to the disk lands whole, with its file. Main's
 * handlers, the import and the project writer are real; Electron, the page and the open session
 * (its bundling) are faked.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ioOf, REAL_IO } from "../../src/main/atomic-file.js";
import { whenBackupsWritten } from "../../src/main/keyed-file.js";
import { RenderRecovery } from "../../src/main/render-recovery.js";
import { SettingsService, SettingsStores } from "../../src/main/settings.js";
import { CreatesInFlight } from "../../src/main/templates/creates-in-flight.js";
import type { ProjectPayload } from "../../src/shared/bridge.js";
import type { ImportAnswer, ImportWrite } from "../../src/shared/imports.js";
import { pngFile } from "../helpers/media-files.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

type Handler = (e: unknown, ...args: unknown[]) => unknown;
const on = vi.hoisted(() => new Map<string, Handler>());
vi.mock("electron", () => ({
  app: undefined,
  ipcMain: {
    handle: (channel: string, fn: Handler) => on.set(channel, fn),
    removeHandler: (channel: string) => on.delete(channel),
    on: (channel: string, fn: Handler) => on.set(channel, fn),
    removeAllListeners: (channel: string) => on.delete(channel),
  },
  BrowserWindow: { fromWebContents: () => undefined },
  clipboard: {},
  dialog: {},
  shell: {},
}));
vi.mock("../../src/main/project-session.js", () => ({
  ProjectSession: class {
    private writes = 0;
    constructor(readonly dir: string) {}
    static async open(dir: string, send: (p: unknown) => void) {
      const project = JSON.parse(readFileSync(join(dir, "project.json"), "utf8"));
      const load = { project, assets: [] };
      send({ dir, name: "p", load, problems: [], changed: [], reason: "open", writes: 0 });
      return new this(dir);
    }
    get latestWrite() {
      return this.writes;
    }
    get openedBytes() {
      return readFileSync(join(this.dir, "project.json"));
    }
    writeWatch() {
      return { read: () => {}, wrote: () => ++this.writes };
    }
    async whenRead() {}
    close() {}
  },
}));
const { registerBridgeHandlers } = await import("../../src/main/ipc.js");

/** A step of the disk that waits until the test lets it go on. */
function gate() {
  const [reached, open] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const pass = async () => {
    reached.resolve();
    await open.promise;
  };
  return { reached: reached.promise, open: open.resolve, pass };
}

let root: string;
let photo: string;
/** Held in the test that sets it: the first piece of a copy, the opening snapshot, or the
    page's change. */
let holdCopy: (() => Promise<void>) | undefined;
let holdSnapshot: (() => Promise<void>) | undefined;
let holdChange: (() => Promise<void>) | undefined;
/** What the render host of an export does. */
let exportMp4: (...args: unknown[]) => Promise<unknown>;
/** What the page does when it is asked to add the copies. */
let onWrite: (w: ImportWrite) => void;
let sessionId: number;
/** How often the page was told that another project, or none, is open. */
let changes: number;
let end: () => Promise<void>;
const mainFrame = {};
const page = {
  mainFrame,
  isDestroyed: () => false,
  send(channel: string, data: unknown) {
    if (channel === "project:payload") sessionId = (data as ProjectPayload).sessionId ?? -1;
    if (channel === "drafts:changed") changes++;
    if (channel === "imports:write") onWrite(data as ImportWrite);
  },
};
const call = async (channel: string, ...args: unknown[]) =>
  on.get(channel)?.({ sender: page, senderFrame: mainFrame }, ...args);
const importPhoto = async () => {
  await call("imports:dropped", [photo]);
  return (await call("imports:run", 1, sessionId, "drop")) as ImportAnswer;
};

function project(name: string): string {
  const dir = join(root, name);
  mkdirSync(dir);
  const settings = { width: 100, height: 100, fps: 30, durationFrames: "fit", background: "#000" };
  writeFileSync(
    join(dir, "project.json"),
    JSON.stringify({ schemaVersion: 3, settings, assets: [], tracks: [] }),
  );
  return dir;
}
const textOf = (dir: string) => readFileSync(join(dir, "project.json"), "utf8");
/** Everything among its pictures, temporary copies too. */
const pictures = (dir: string) =>
  existsSync(join(dir, "assets/images")) ? readdirSync(join(dir, "assets/images")) : [];

beforeEach(async () => {
  root = realTempDir("kinetic-import-ipc-");
  const home = join(root, "home");
  mkdirSync(home);
  photo = join(root, "photo.png");
  writeFileSync(photo, pngFile(30, 20));
  holdCopy = holdSnapshot = holdChange = undefined;
  onWrite = () => {};
  changes = 0;
  const settings = new SettingsService(await SettingsStores.load(home));
  const main = registerBridgeHandlers({
    creates: new CreatesInFlight(),
    recovery: new RenderRecovery(home),
    settings,
    settingsNotices: [],
    exportHost: async () => ({
      exportMp4: (...a: unknown[]) => exportMp4(...a),
      close: async () => {},
    }),
    getWindow: () => ({ isDestroyed: () => false, webContents: page }) as never,
    io: ioOf({
      async open(path, how) {
        const file = await REAL_IO.open(path, how);
        if (how === "read") return file;
        return {
          ...file,
          append: async (bytes) => {
            await file.append(bytes);
            await holdCopy?.();
          },
        };
      },
      async writeNew(path, data) {
        if (path.includes("snapshots")) await holdSnapshot?.();
        await REAL_IO.writeNew(path, data);
      },
      async rename(from, to) {
        if (to.endsWith("project.json")) await holdChange?.();
        await REAL_IO.rename(from, to);
      },
    }),
  } as never);
  end = async () => {
    await main.finishSnapshots();
    await settings.whenWritten();
    main.dispose();
    await whenBackupsWritten();
  };
});
afterEach(async () => {
  await end();
  rmSync(root, { recursive: true, force: true });
});

it.each(["project:close", "project:open"])("%s lets a running export go on", async (leave) => {
  const [a, b] = [project("a"), project("b")];
  writeFileSync(
    join(a, "project.json"),
    textOf(a).replace('"fit"', "5").replace("#000", "#000000"),
  );
  await call("project:open", a);
  await call("exports:place", sessionId);
  const drawing = gate();
  const signals: AbortSignal[] = [];
  exportMp4 = async (...args) => {
    signals.push(args[3] as AbortSignal);
    await drawing.pass();
    return { clipErrors: [], video: { bytes: 1 } };
  };
  expect(await call("exports:start", { sessionId, name: "x" })).toEqual({ ok: true, id: 1 });
  await drawing.reached;
  await call(leave, b);
  expect(signals[0]?.aborted).toBe(false);
  drawing.open();
  await vi.waitFor(async () =>
    expect(await call("exports:state")).toMatchObject({ state: "done", project: "a" }),
  );
});

it("an export asked for while a change is being saved has that change", async () => {
  const a = project("a");
  writeFileSync(join(a, "project.json"), textOf(a).replace("#000", "#000000"));
  await call("project:open", a);
  await call("exports:place", sessionId);
  const given: unknown[] = [];
  exportMp4 = async (p) => {
    given.push((p as { json: { settings: unknown } }).json.settings);
    return { clipErrors: [], video: { bytes: 1 } };
  };
  const saving = gate();
  holdChange = saving.pass;
  const change = { type: "updateSettings", payload: { durationFrames: 7 } };
  const saved = call("project:applyBatch", [change], { by: "you" });
  await saving.reached;
  const asked = call("exports:start", { sessionId, name: "x" });
  await new Promise((r) => setTimeout(r, 50));
  expect(given).toEqual([]);
  saving.open();
  await saved;
  expect(await asked).toEqual({ ok: true, id: 1 });
  await vi.waitFor(() => expect(given).toMatchObject([{ durationFrames: 7 }]));
  await vi.waitFor(async () =>
    expect(await call("exports:state")).toMatchObject({ state: "done" }),
  );
});

it.each(["closed", "switched"])(
  "a project %s while a file is copied keeps nothing of it",
  async (how) => {
    const [a, b] = [project("a"), project("b")];
    const before = textOf(a);
    await call("project:open", a);
    const copying = gate();
    holdCopy = copying.pass;
    const asked = vi.fn();
    onWrite = asked;
    const running = importPhoto();
    await copying.reached;
    expect(pictures(a)).toHaveLength(1); // the half file

    const gone = vi.fn();
    const [old, told] = [sessionId, changes];
    const leaving = (how === "closed" ? call("project:close") : call("project:open", b)).then(gone);
    // refused from the first moment on; the import is stopped once the last snapshot is taken
    await vi.waitFor(() => expect(changes).toBeGreaterThan(told));
    await vi.waitFor(async () => {
      const r = (await call("imports:run", 2, old, "drop")) as ImportAnswer;
      expect(r).toMatchObject({ problem: { code: "import.closed" } });
    });
    expect(gone).not.toHaveBeenCalled(); // the folder isn't free yet
    copying.open();
    expect(await running).toMatchObject({ ok: false, problem: { code: "import.closed" } });
    await leaving;

    expect(asked).not.toHaveBeenCalled();
    for (const dir of [a, b]) {
      expect(pictures(dir)).toEqual([]);
      expect(textOf(dir)).toBe(before);
    }
  },
);

// closing waits for the opening snapshot, and the copy can end during that wait
it.each(["closed", "switched"])(
  "a project being %s, its snapshot still under way as the copy ends, isn't asked to add it",
  async (how) => {
    const [a, b] = [project("a"), project("b")];
    const before = textOf(a);
    const snapshot = gate();
    holdSnapshot = snapshot.pass;
    await call("project:open", a);
    await snapshot.reached;
    const copying = gate();
    holdCopy = copying.pass;
    const asked = vi.fn();
    onWrite = (w) => {
      asked();
      void call("imports:written", w.id, false);
    };
    const running = importPhoto();
    await copying.reached;

    const old = sessionId;
    const gone = vi.fn();
    const leaving = (how === "closed" ? call("project:close") : call("project:open", b)).then(gone);
    await vi.waitFor(async () => {
      const r = (await call("imports:run", 2, old, "drop")) as ImportAnswer;
      expect(r).toMatchObject({ problem: { code: "import.closed" } });
    });
    copying.open();
    const answer = await running; // the import ends first: the snapshot is still held
    expect(gone).not.toHaveBeenCalled();
    snapshot.open();
    await leaving;

    expect(asked).not.toHaveBeenCalled();
    expect(answer).toMatchObject({ ok: false, problem: { code: "import.closed" } });
    for (const dir of [a, b]) {
      expect(pictures(dir)).toEqual([]);
      expect(textOf(dir)).toBe(before);
    }
  },
);

it("a page asked to add the copies that never answers: the next project gets none of them", async () => {
  const [a, b] = [project("a"), project("b")];
  const before = textOf(a);
  await call("project:open", a);
  const asked = Promise.withResolvers<ImportWrite>();
  onWrite = asked.resolve;
  const running = importPhoto();
  const { id } = await asked.promise;
  expect(pictures(a)).toEqual(["photo.png"]);
  await call("project:open", b);
  await call("imports:written", id, true); // too late
  expect(await running).toMatchObject({ ok: false, problem: { code: "import.closed" } });
  for (const dir of [a, b]) {
    expect(pictures(dir)).toEqual([]);
    expect(textOf(dir)).toBe(before);
  }
});

it("a change on its way to the disk as the project closes lands whole, with its file", async () => {
  const a = project("a");
  await call("project:open", a);
  const saving = gate();
  holdChange = saving.pass;
  onWrite = ({ id, calls }) =>
    void call("project:applyBatch", calls, { by: "you" }).then(() =>
      call("imports:written", id, true),
    );
  const running = importPhoto();
  await saving.reached;
  const closing = call("project:close");
  saving.open();
  await Promise.all([running, closing]);
  expect(JSON.parse(textOf(a)).assets).toMatchObject([{ path: "assets/images/photo.png" }]);
  expect(pictures(a)).toEqual(["photo.png"]);
});
