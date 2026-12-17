/**
 * Break-it #78, the bridge: values from the page keep their shared references across IPC
 * (structured clone), so a few hundred bytes can stand for billions once written out. Every
 * channel that takes a value measures it before anything expands it; diagnostics events are cut to
 * a size; and dispose removes every handler it registered, so registering again works (real
 * `ipcMain.handle` throws on a second registration; the mock here does too). `KINETIC_FUZZ=large`
 * makes the values far larger.
 */
import { cpSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { countedShared, SHARED_LEVELS } from "../helpers/shared-refs.js";

type Handler = (e: unknown, ...args: unknown[]) => unknown;
const handlers = new Map<string, Handler>();
const listeners = new Map<string, Handler>();

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, fn: Handler) => {
      if (handlers.has(channel))
        throw new Error(`Attempted to register a second handler for '${channel}'`);
      handlers.set(channel, fn);
    },
    removeHandler: (channel: string) => handlers.delete(channel),
    on: (channel: string, fn: Handler) => listeners.set(channel, fn),
    removeAllListeners: (channel: string) => listeners.delete(channel),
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
    writeWatch() {
      return { read: () => {}, wrote: () => 1 };
    }
    close() {}
    async whenRead() {}
  }
  return { ProjectSession: FakeSession };
});

const { registerBridgeHandlers } = await import("../../src/main/ipc.js");
const { SettingsService, SettingsStores } = await import("../../src/main/settings.js");
const { SessionLogger } = await import("../../src/diagnostics/logger.js");
type SessionLogger = InstanceType<typeof SessionLogger>;
type LogEvent = import("../../src/diagnostics/logger.js").LogEvent;

const LARGE = process.env.KINETIC_FUZZ === "large";
/** Member reads a check may take on a shared value: a few per level, never one per leaf. */
const MAX_READS = 1000;

const mainFrame = {};
const wc = { mainFrame, isDestroyed: () => false, send: () => {}, setZoomFactor: () => {} };
const ui = { sender: wc, senderFrame: mainFrame };

let home: string;
let project: string;
let dispose: () => void;
let logger: SessionLogger;
const logLines = async () => {
  await logger.flush();
  return readFileSync(logger.file, "utf8").split("\n").filter(Boolean);
};

async function register() {
  const h = registerBridgeHandlers({
    settings: new SettingsService(await SettingsStores.load(home, {})),
    settingsNotices: [],
    getWindow: () => ({ isDestroyed: () => false, webContents: wc }) as never,
    restart: async () => undefined,
    openFolder: async () => "",
    // the real session logger: what it writes is what is checked
    diagnostics: {
      log() {},
      ingest: (e: LogEvent) => logger.ingest(e),
      reportCrash: async () => "",
    } as never,
  });
  return h;
}

beforeEach(async () => {
  handlers.clear();
  listeners.clear();
  home = realTempDir("kinetic-limits-home-");
  logger = new SessionLogger(join(home, "session.jsonl"), "app");
  project = realTempDir("kinetic-limits-proj-");
  cpSync(join(__dirname, "../fixtures/ok"), project, { recursive: true });
  const h = await register();
  dispose = () => h.dispose();
});
afterEach(() => {
  dispose();
  rmSync(home, { recursive: true, force: true });
  rmSync(project, { recursive: true, force: true });
});

const open = () => (handlers.get("project:open") as Handler)(ui, project);
describe("a value built from shared references is refused before it is written out", () => {
  const call = async (channel: string, args: unknown[]) => {
    try {
      await (handlers.get(channel) as Handler)(ui, ...args);
    } catch (e) {
      return e;
    }
    return undefined;
  };
  for (const [channel, args] of [
    ["settings:set", (v: unknown) => ["user", "acme.view.zoom", v]],
    ["state:update", (v: unknown) => [{ layout: v }]],
    ["project:setLocalPref", (v: unknown) => ["acme.view.zoom", v]],
    [
      "project:applyBatch",
      (v: unknown) => [
        [{ type: "setProjectPref", payload: { id: "acme.a.b", value: v } }],
        { by: "you" },
      ],
    ],
    ["settings:restore", (v: unknown) => [v]],
  ] as const) {
    it(`${channel}: refused, never written out`, async () => {
      await open();
      const shared = countedShared(SHARED_LEVELS);
      expect(await call(channel, args(shared.value))).toBeInstanceOf(Error);
      expect(shared.reads()).toBeLessThan(MAX_READS);
    });
  }

  it("project:applyBatch: calls sharing one payload count it once per call", async () => {
    await open();
    // each call within the cap, the batch over it
    const payload = { id: "acme.a.b", value: "x".repeat(4 * 1024 * 1024) };
    const calls = Array(10).fill({ type: "setProjectPref", payload });
    expect(await call("project:applyBatch", [calls, { by: "you" }])).toBeInstanceOf(Error);
  });

  it("project:components: an oversized description is measured, never written out", async () => {
    await open();
    const shared = countedShared(SHARED_LEVELS);
    (listeners.get("project:components") as Handler)(
      ui,
      project,
      { Badge: { props: {}, x: shared.value } },
      true,
    );
    expect(shared.reads()).toBeLessThan(MAX_READS);
  });
});

describe("diagnostics events from the page and its worker are cut to a size", () => {
  for (const channel of ["diagnostics:event", "diagnostics:worker-event"]) {
    it(`${channel}: a shared-reference log line is written small`, async () => {
      const { DIAGNOSTICS_CHANNEL, DIAGNOSTICS_WORKER_CHANNEL } = await import(
        "../../src/diagnostics/index.js"
      );
      const { SANITIZE_BUDGET } = await import("../../src/diagnostics/sanitize.js");
      const name =
        channel === "diagnostics:event" ? DIAGNOSTICS_CHANNEL : DIAGNOSTICS_WORKER_CHANNEL;
      const proc = channel === "diagnostics:event" ? "ui" : "worker";
      const shared = countedShared(7, LARGE ? 30 : 14);
      const msg = {
        type: "log",
        payload: { proc, level: "info", msg: "x", data: { v: shared.value } },
      };
      (listeners.get(name) as Handler)(ui, msg);
      // the walk stops at its budget: it reads at most about that many members
      expect(shared.reads()).toBeLessThanOrEqual(SANITIZE_BUDGET);
      const lines = await logLines();
      expect(lines).toHaveLength(1);
      expect(lines[0]?.length).toBeLessThan(128 * 1024);
      expect(lines[0]).toContain("[Too large]");
    });
  }
});

describe("dispose", () => {
  it("removes every handler and listener it registered, so they can be registered again", async () => {
    dispose();
    expect([...handlers.keys()]).toEqual([]);
    expect([...listeners.keys()]).toEqual([]);
    const again = await register();
    dispose = () => again.dispose();
    expect(handlers.size).toBeGreaterThan(50);
  });
});

describe("guard: no channel is registered past the list dispose removes", () => {
  it("ipc.ts calls ipcMain.handle and ipcMain.on only in its recording wrappers", () => {
    const code = readFileSync(join(__dirname, "../../src/main/ipc.ts"), "utf8")
      .split("\n")
      .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
      .join("\n");
    expect(code.match(/ipcMain\.handle\(/g)).toHaveLength(1);
    expect(code.match(/ipcMain\.on\(/g)).toHaveLength(1);
    expect(code).not.toMatch(/ipcMain\.(once|handleOnce)\(/);
  });
});
