/**
 * The bridge side of New Project in main: the request check, the startup that fills main's
 * template registry, `project:newDefaults` precedence, `project:create` (stores the folder,
 * opens the project, refuses a window that isn't the UI) and `project:chooseParent`.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type FileIo, ioOf, REAL_IO } from "../../src/main/atomic-file.js";
import { whenBackupsWritten } from "../../src/main/keyed-file.js";

type Handler = (e: unknown, ...args: unknown[]) => unknown;
const handlers = new Map<string, Handler>();
const picked: { options?: unknown; result: { canceled: boolean; filePaths: string[] } } = {
  result: { canceled: true, filePaths: [] },
};

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, fn: Handler) => handlers.set(channel, fn),
    removeHandler: (channel: string) => handlers.delete(channel),
    on: () => {},
    removeAllListeners: () => {},
  },
  BrowserWindow: { fromWebContents: () => undefined },
  clipboard: { writeText: () => {} },
  dialog: {
    showOpenDialog: async (...a: unknown[]) => {
      picked.options = a[a.length - 1];
      return picked.result;
    },
  },
  shell: {},
}));

const opened: string[] = [];
let openFails = false;
vi.mock("../../src/main/project-session.js", () => {
  class FakeSession {
    constructor(readonly dir: string) {}
    static async open(dir: string, send: (p: unknown) => void) {
      opened.push(dir);
      if (openFails) throw new Error("can't open that");
      send({ dir, name: "p", load: {}, problems: [], changed: [], reason: "open", writes: 0 });
      return new FakeSession(dir);
    }
    noteWrite() {
      return 1;
    }
    close() {}
    async whenRead() {}
  }
  return { ProjectSession: FakeSession };
});

const { registerBridgeHandlers } = await import("../../src/main/ipc.js");
const { readNewProjectRequest } = await import("../../src/main/templates/request.js");
const { SettingsService, SettingsStores } = await import("../../src/main/settings.js");
const { CreatesInFlight, endingCreates } = await import(
  "../../src/main/templates/creates-in-flight.js"
);
const { makeEndRun } = await import("../../src/main/end-run.js");
const { getTemplate } = await import("../../src/shared/templates/index.js");

let home: string;
let docs: string;
let service: InstanceType<typeof SettingsService>;
let dispose: () => void;
let finishSnapshots: () => Promise<void>;
const mainFrame = {};
const wc = { mainFrame, isDestroyed: () => false, send: () => {} };
const ui = { sender: wc, senderFrame: mainFrame };
const call = (channel: string, ...args: unknown[]) => {
  const h = handlers.get(channel);
  if (!h) throw new Error(`no handler ${channel}`);
  return Promise.resolve().then(() => h(ui, ...args));
};
const req = (over: Record<string, unknown> = {}) => ({
  templateId: "blank",
  width: 1920,
  height: 1080,
  name: "Film",
  parent: join(docs ?? "/p", "Kinetic"),
  ...over,
});

beforeEach(async () => {
  handlers.clear();
  opened.length = 0;
  openFails = false;
  picked.result = { canceled: true, filePaths: [] };
  home = mkdtempSync(join(tmpdir(), "kinetic-np-home-"));
  docs = mkdtempSync(join(tmpdir(), "kinetic-np-docs-"));
  service = new SettingsService(await SettingsStores.load(home, {}));
  const h = registerBridgeHandlers({
    settings: service,
    settingsNotices: [],
    getWindow: () => ({ isDestroyed: () => false, webContents: wc }) as never,
    documentsDir: docs,
    resourceRoot: process.cwd(),
    packaged: false,
  });
  dispose = () => h.dispose();
  finishSnapshots = h.finishSnapshots;
});
afterEach(async () => {
  await finishSnapshots(); // the opening copy may still be at work in the folder
  dispose();
  await whenBackupsWritten();
  rmSync(home, { recursive: true, force: true });
  rmSync(docs, { recursive: true, force: true });
});

describe("main's template registry", () => {
  it("has the built-ins once the bridge handlers are registered", () => {
    expect(getTemplate("blank")).toBeDefined();
    expect(getTemplate("example")).toBeDefined();
  });
});

describe("readNewProjectRequest", () => {
  it("returns the known fields of a good request", () => {
    const r = req();
    expect(readNewProjectRequest({ ...r, extra: 1 })).toEqual(r);
  });
  it.each([
    ["null", null],
    ["a string", "x"],
    ["an array", []],
    ["a missing field", { templateId: "blank", width: 1, height: 1, name: "a" }],
    ["a non-string name", req({ name: 5 })],
    ["a non-string parent", req({ parent: undefined })],
    ["a non-string template", req({ templateId: 3 })],
    ["a non-number width", req({ width: "1920" })],
    ["a NaN height", req({ height: Number.NaN })],
    ["a huge name", req({ name: "a".repeat(5000) })],
  ])("refuses %s", (_label, x) => {
    expect(() => readNewProjectRequest(x)).toThrow();
  });
});

describe("project:newDefaults", () => {
  it("the given parent wins, with its taken names", async () => {
    const given = join(docs, "Given");
    mkdirSync(join(given, "Film"), { recursive: true });
    writeFileSync(join(given, "Film", "project.json"), "{}");
    await service.state.update({ lastNewProjectParent: join(docs, "Last") });
    expect(await call("project:newDefaults", given)).toEqual({ parent: given, taken: ["Film"] });
  });
  it("else the last parent used", async () => {
    const last = join(docs, "Last");
    mkdirSync(join(last, "A"), { recursive: true });
    writeFileSync(join(last, "A", "project.json"), "{}");
    await service.state.update({ lastNewProjectParent: last });
    expect(await call("project:newDefaults")).toEqual({ parent: last, taken: ["A"] });
  });
  it("else Documents/Kinetic, taken empty while it doesn't exist", async () => {
    expect(await call("project:newDefaults")).toEqual({
      parent: join(docs, "Kinetic"),
      taken: [],
    });
  });
  it("ignores a folder that isn't a full path: the start folder answers", async () => {
    expect(await call("project:newDefaults", "relative/folder")).toEqual({
      parent: join(docs, "Kinetic"),
      taken: [],
    });
  });
  it("refuses a parent that isn't text", async () => {
    await expect(call("project:newDefaults", 5)).rejects.toThrow();
    await expect(call("project:newDefaults", "")).rejects.toThrow();
  });
});

describe("project:create", () => {
  it("makes the project, remembers the parent, opens it", async () => {
    const r = await call("project:create", req());
    const dir = join(docs, "Kinetic", "Film");
    expect(r).toEqual({ ok: true, dir });
    expect(existsSync(join(dir, "project.json"))).toBe(true);
    expect(opened).toEqual([dir]);
    expect(service.state.get().lastNewProjectParent).toBe(join(docs, "Kinetic"));
    expect(service.state.get().recent[0]).toBe(dir);
  });
  it("a refusal stores nothing and opens nothing", async () => {
    const r = await call("project:create", req({ name: "bad/name" }));
    expect(r).toMatchObject({ ok: false, reason: "badName" });
    expect(opened).toEqual([]);
    expect(service.state.get().lastNewProjectParent).toBeUndefined();
  });
  it("an open that fails comes back as openFailed with the open's own failure, the folder stays", async () => {
    openFails = true;
    const r = await call("project:create", req());
    expect(r).toMatchObject({
      ok: false,
      reason: "openFailed",
      failure: { message: "can't open that" },
    });
    expect(existsSync(join(docs, "Kinetic", "Film", "project.json"))).toBe(true);
  });
  it("throws, never guesses a relative path, when the wiring gave no resource root", async () => {
    dispose();
    const h = registerBridgeHandlers({
      settings: service,
      settingsNotices: [],
      getWindow: () => ({ isDestroyed: () => false, webContents: wc }) as never,
      documentsDir: docs,
    });
    dispose = () => h.dispose();
    await expect(call("project:create", req())).rejects.toThrow(/resourceRoot/);
    expect(existsSync(join(docs, "Kinetic"))).toBe(false);
  });
  it("throws on a malformed call before any disk work", async () => {
    await expect(call("project:create", { name: 1 })).rejects.toThrow();
    expect(existsSync(join(docs, "Kinetic"))).toBe(false);
  });
  it("only answers the UI window", async () => {
    const other = { sender: { mainFrame: {} }, senderFrame: {} };
    for (const [ch, ...a] of [
      ["project:create", req()],
      ["project:newDefaults"],
      ["project:chooseParent", docs],
    ] as const) {
      const h = handlers.get(ch) as Handler;
      await expect(Promise.resolve().then(() => h(other, ...a))).rejects.toThrow(/only available/);
    }
    expect(existsSync(join(docs, "Kinetic"))).toBe(false);
  });
});

describe("project:chooseParent", () => {
  it("forwards the selected language to both native project pickers", async () => {
    await call("project:openDialog", "Projekt öffnen");
    expect(picked.options).toMatchObject({ title: "Projekt öffnen" });
    await call("project:chooseParent", docs, "Neues Projekt");
    expect(picked.options).toMatchObject({ title: "Neues Projekt" });
  });
  it("shows the system picker at the start folder; null when cancelled", async () => {
    expect(await call("project:chooseParent", docs)).toBeNull();
    expect(picked.options).toMatchObject({
      defaultPath: docs,
      properties: ["openDirectory", "createDirectory"],
    });
    picked.result = { canceled: false, filePaths: ["/x/y"] };
    expect(await call("project:chooseParent", docs)).toBe("/x/y");
  });
  it("refuses a start that isn't text", async () => {
    await expect(call("project:chooseParent", 1)).rejects.toThrow();
  });
});

describe("state.json", () => {
  it("keeps lastNewProjectParent", async () => {
    await service.state.update({ lastNewProjectParent: "/p" });
    await whenBackupsWritten();
    expect(JSON.parse(readFileSync(join(home, "state.json"), "utf8")).lastNewProjectParent).toBe(
      "/p",
    );
  });
});

describe("StateSchema", () => {
  it("parses an older file without lastNewProjectParent, and keeps one with it", async () => {
    const { StateSchema } = await import("../../src/shared/state-schema.js");
    expect(StateSchema.parse({ version: 1, recent: [] }).lastNewProjectParent).toBeUndefined();
    expect(StateSchema.parse({ lastNewProjectParent: "/p" }).lastNewProjectParent).toBe("/p");
    expect(StateSchema.safeParse({ lastNewProjectParent: 5 }).success).toBe(false);
  });
});

describe("project:create while the app ends", () => {
  /** A bridge whose create stops after the build folder is made, until `release()`. */
  function slowBridge(gateOn: "writeNew" | "rm" = "writeNew", extra: Partial<FileIo> = {}) {
    dispose();
    const creates = new CreatesInFlight();
    let release = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let reached = () => {};
    const atGate = new Promise<void>((r) => {
      reached = r;
    });
    const h = registerBridgeHandlers({
      settings: service,
      settingsNotices: [],
      getWindow: () => ({ isDestroyed: () => false, webContents: wc }) as never,
      documentsDir: docs,
      resourceRoot: process.cwd(),
      packaged: false,
      creates,
      io: ioOf({
        ...(gateOn === "writeNew"
          ? {
              writeNew: async (path: string, data: string | Uint8Array) => {
                reached();
                await gate;
                return REAL_IO.writeNew(path, data);
              },
            }
          : {
              rm: async (path: string) => {
                reached();
                await gate;
                return REAL_IO.rm(path);
              },
            }),
        ...extra,
      }),
    });
    dispose = () => h.dispose();
    finishSnapshots = h.finishSnapshots;
    return { creates, release, atGate };
  }
  const parent = () => join(docs, "Kinetic");
  const builds = () =>
    existsSync(parent()) ? readdirSync(parent()).filter((n) => n.includes(".creating-")) : [];
  const log = vi.fn();

  it("the ending removes the build folder of a create still running; nothing is stored or opened", async () => {
    const { creates, release, atGate } = slowBridge();
    const made = call("project:create", req());
    await atGate;
    // The shutdown deadline can expire while the disk is still working (#374).
    // Hold removal until it expires, then observe the actual directory removal
    // before the stuck writer can do its own cleanup.
    const allowRemoval = Promise.withResolvers<void>();
    const removed = Promise.withResolvers<void>();
    const io = ioOf({
      async rmdir(path) {
        await allowRemoval.promise;
        await REAL_IO.rmdir(path);
        removed.resolve();
      },
    });
    try {
      expect(builds()).toHaveLength(1);
      await creates.settle({ io, waitMs: 10, removeMs: 100, log });
      allowRemoval.resolve();
      await removed.promise;
      expect(builds()).toEqual([]);
    } finally {
      allowRemoval.resolve();
      release();
    }
    expect(await made).toMatchObject({ ok: false });
    expect(builds()).toEqual([]);
    expect(readdirSync(parent())).toEqual([]);
    expect(service.state.get().lastNewProjectParent).toBeUndefined();
    expect(opened).toEqual([]);
  });

  it("a create that finishes after the ending started stores and opens nothing", async () => {
    const { creates, release, atGate } = slowBridge();
    const made = call("project:create", req());
    await atGate;
    creates.close();
    release();
    expect(await made).toMatchObject({ ok: false, reason: "io" });
    expect(service.state.get().lastNewProjectParent).toBeUndefined();
    expect(opened).toEqual([]);
  });

  it("the ending's first step (through endRun) closes it: a create finishing during the page's save stores and opens nothing", async () => {
    const { creates, release, atGate } = slowBridge();
    const work = endingCreates(creates, REAL_IO, log);
    const order: string[] = [];
    const closedWhenHidden = () => creates.isClosed();
    const made = call("project:create", req());
    await atGate;
    const end = makeEndRun({
      boundMs: 4000,
      // the step as window-app wires it: creates close, then the window goes
      hideWindow: work.hideWindow(() => {
        order.push(closedWhenHidden() ? "hide (creates closed)" : "hide (creates open)");
      }),
      stopAgents: async () => {},
      savePage: async () => {
        release();
        await made;
        return true;
      },
      finishWrites: async ({ boundMs }) => {
        await work.writes(boundMs);
        return true;
      },
      flushLog: async () => {},
      markClean: () => {},
    });
    await end();
    expect(order).toEqual(["hide (creates closed)"]);
    expect(await made).toMatchObject({ ok: false, reason: "io" });
    expect(service.state.get().lastNewProjectParent).toBeUndefined();
    expect(opened).toEqual([]);
  });

  it("the ending waits for an abandoned create's own cleanup", async () => {
    const { creates, release, atGate } = slowBridge();
    const made = call("project:create", req());
    await atGate;
    const settled = creates.settle({ io: REAL_IO, waitMs: 5, removeMs: 5000, log });
    let over = false;
    void settled.then(() => {
      over = true;
    });
    await new Promise((r) => setTimeout(r, 50)); // wait-loop
    expect(over).toBe(false); // the create hasn't finished yet
    release();
    await settled;
    await made;
    expect(builds()).toEqual([]);
  });

  it("a create that passed the first check but began after the ending started is refused", async () => {
    let creates: InstanceType<typeof CreatesInFlight> | undefined;
    const b = slowBridge("writeNew", {
      // the ending starts while the create is still checking its folder
      lstat: async (path: string) => {
        creates?.close();
        return REAL_IO.lstat(path);
      },
    });
    creates = b.creates;
    expect(await call("project:create", req())).toMatchObject({ ok: false, reason: "io" });
    expect(builds()).toEqual([]);
  });

  it("a create that is finishing is left alone by the ending: no half-emptied folder reaches the name", async () => {
    const { creates, release, atGate } = slowBridge("rm");
    const made = call("project:create", req());
    await atGate; // at rm(marker): the create is finishing
    const settled = creates.settle({ io: REAL_IO, waitMs: 10, removeMs: 5000, log });
    release();
    await settled;
    await made;
    expect(builds()).toEqual([]);
    expect(existsSync(join(parent(), "Film", "project.json"))).toBe(true);
    expect(readdirSync(join(parent(), "Film"))).toEqual(["project.json"]);
  });

  it("an ending turned back during its wait (a launch, #147) keeps a running create: it finishes, its folder stays", async () => {
    const { creates, release, atGate } = slowBridge();
    const made = call("project:create", req());
    await atGate;
    const settled = creates.settle({ io: REAL_IO, waitMs: 20, removeMs: 5000, log });
    // the launch turns the ending back: the app runs on (`turnBack` reopens the creates)
    creates.reopen();
    await settled;
    // past the wait: nothing was abandoned or removed
    expect(builds()).toHaveLength(1);
    release();
    expect(await made).toMatchObject({ ok: true });
    expect(existsSync(join(parent(), "Film", "project.json"))).toBe(true);
    expect(builds()).toEqual([]);
  });

  it("a create the ending abandoned can't start finishing", async () => {
    const creates = new CreatesInFlight();
    const handle = creates.begin();
    handle?.building(join(docs, "gone"));
    await creates.settle({ io: REAL_IO, waitMs: 5, removeMs: 50, log });
    expect(handle?.startFinishing()).toBe(false);
    expect(creates.begin()).toBeNull();
  });

  it("a create asked for after the ending started is refused before any disk step", async () => {
    const { creates } = slowBridge();
    creates.close();
    expect(await call("project:create", req())).toMatchObject({ ok: false, reason: "io" });
    expect(builds()).toEqual([]);
  });

  it("the ending doesn't wait on a create that finishes by itself", async () => {
    const { creates, release, atGate } = slowBridge();
    const made = call("project:create", req());
    await atGate;
    const settled = creates.settle({ io: REAL_IO, waitMs: 5000, removeMs: 5000, log });
    release();
    await settled;
    expect(await made).toMatchObject({ ok: false });
    expect(existsSync(join(parent(), "Film", "project.json"))).toBe(true);
  });
});
