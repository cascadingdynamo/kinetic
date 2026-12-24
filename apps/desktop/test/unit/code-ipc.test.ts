/**
 * The code files bridge in main (`code:*` in ipc.ts, plan Task 48A): only the app's own window
 * (its main frame) may call it, it reaches only the open project's `components/`, and a change
 * asked while one project was open is never written into the next open, even of the same folder.
 * The project session is faked (no bundling); the handlers and the code files service are real.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { realTempDir } from "../helpers/real-temp-dir.js";

type Handler = (e: unknown, ...args: unknown[]) => unknown;
const handlers = new Map<string, Handler>();

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, fn: Handler) => handlers.set(channel, fn),
    removeHandler: (channel: string) => handlers.delete(channel),
    on: () => {},
    removeAllListeners: () => {},
  },
  BrowserWindow: { fromWebContents: () => undefined },
  clipboard: { writeText: () => {} },
  dialog: {},
  shell: {},
}));

vi.mock("../../src/main/project-session.js", () => {
  class FakeSession {
    constructor(readonly dir: string) {}
    static async open(dir: string, send: (p: unknown) => void) {
      send({ dir, name: "p", load: {}, problems: [], changed: [], reason: "open", writes: 0 });
      return new FakeSession(dir);
    }
    readonly openedBytes = null;
    close() {}
    async whenRead() {}
  }
  return { ProjectSession: FakeSession };
});

const { registerBridgeHandlers } = await import("../../src/main/ipc.js");
const { SettingsService, SettingsStores } = await import("../../src/main/settings.js");
const { REAL_IO } = await import("../../src/main/atomic-file.js");

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const mainFrame = {};
const wc = { mainFrame, isDestroyed: () => false, send: () => {} };
const ui = { sender: wc, senderFrame: mainFrame };
const call = (e: unknown, channel: string, ...args: unknown[]) => {
  const h = handlers.get(channel);
  if (!h) throw new Error(`no handler ${channel}`);
  return Promise.resolve().then(() => h(e, ...args));
};

let home: string;
let project: string;
let dispose: () => void;
let finishSnapshots: () => Promise<void>;
/** Hold only the code write, never the snapshot publication that close must drain. */
let hold: Promise<void> | undefined;
let writing: (() => void) | undefined;

beforeEach(async () => {
  handlers.clear();
  hold = undefined;
  writing = undefined;
  home = realTempDir("kinetic-code-ipc-home-");
  project = realTempDir("kinetic-code-ipc-");
  writeFileSync(join(project, "project.json"), "{}");
  mkdirSync(join(project, "components"));
  writeFileSync(join(project, "components", "Title.ts"), "one\n");
  const h = registerBridgeHandlers({
    settings: new SettingsService(await SettingsStores.load(home, {})),
    settingsNotices: [],
    getWindow: () => ({ isDestroyed: () => false, webContents: wc }) as never,
    io: {
      ...REAL_IO,
      rename: async (from, to) => {
        if (to === join(project, "components", "Title.ts")) {
          writing?.();
          await hold;
        }
        await REAL_IO.rename(from, to);
      },
    },
  });
  dispose = () => h.dispose();
  finishSnapshots = h.finishSnapshots;
});
afterEach(async () => {
  await finishSnapshots(); // the opening copy may still be at work in the folder
  dispose();
  rmSync(home, { recursive: true, force: true });
  rmSync(project, { recursive: true, force: true });
});

describe("code:* and who may call them", () => {
  const others = [
    ["a subframe of the window", { sender: wc, senderFrame: {} }],
    ["another page", { sender: { mainFrame: {} }, senderFrame: {} }],
  ] as const;
  it.each(others)("refuses %s, reading and writing nothing", async (_name, e) => {
    await call(ui, "project:open", project);
    const change = { kind: "write", file: "components/Title.ts", text: "x", expect: hash("one\n") };
    await expect(call(e, "code:read", "components/Title.ts")).rejects.toThrow(/Kinetic window/);
    await expect(call(e, "code:list")).rejects.toThrow(/Kinetic window/);
    await expect(call(e, "code:apply", change)).rejects.toThrow(/Kinetic window/);
    expect(readFileSync(join(project, "components", "Title.ts"), "utf8")).toBe("one\n");
  });
});

describe("code:* and the open project", () => {
  it("with no project open, refuses with code.noProject", async () => {
    expect(await call(ui, "code:read", "components/Title.ts")).toMatchObject({
      refusal: { code: "code.noProject" },
    });
    expect(await call(ui, "code:list")).toEqual([]);
  });

  it("reads, lists and changes the open project's code files", async () => {
    await call(ui, "project:open", project);
    expect(await call(ui, "code:list")).toEqual(["components/Title.ts"]);
    const read = (await call(ui, "code:read", "components/Title.ts")) as { hash: string };
    expect(read).toEqual({ file: "components/Title.ts", text: "one\n", hash: hash("one\n") });
    const r = await call(ui, "code:apply", {
      kind: "write",
      file: "components/Title.ts",
      text: "two\n",
      expect: read.hash,
    });
    expect(r).toMatchObject({ touched: [{ file: "components/Title.ts" }], hash: hash("two\n") });
    expect(readFileSync(join(project, "components", "Title.ts"), "utf8")).toBe("two\n");
    expect(await call(ui, "code:read", "project.json")).toMatchObject({
      refusal: { code: "code.projectJson" },
    });
  });

  it("a change asked before the same folder was opened again is refused, not written", async () => {
    await call(ui, "project:open", project);
    const started = Promise.withResolvers<void>();
    writing = started.resolve;
    let release: () => void = () => {};
    hold = new Promise<void>((r) => (release = r));
    // the first holds the disk; the second is queued behind it, asked in the first open
    const first = call(ui, "code:apply", {
      kind: "write",
      file: "components/Title.ts",
      text: "two\n",
      expect: hash("one\n"),
    });
    const second = call(ui, "code:apply", {
      kind: "create",
      file: "components/New.ts",
      text: "new\n",
    });
    await started.promise;
    const closing = call(ui, "project:close");
    await Promise.resolve();
    release();
    await closing;
    await call(ui, "project:open", project);
    await first;
    expect(await second).toMatchObject({ refusal: { code: "code.noProject" } });
    expect(() => readFileSync(join(project, "components", "New.ts"))).toThrow();
  });
});
