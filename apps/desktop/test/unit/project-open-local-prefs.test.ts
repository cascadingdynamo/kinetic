/**
 * The open payload carries the project's project-local prefs (`.kinetic/prefs.json`), read by
 * main before it sends the payload, so the page has them for its first frame of the project: the
 * remembered safe-zone set shows at once, never None and then the set (Task 18 review, M1). A page
 * reloaded later gets them again with the last payload. The project session is faked; the
 * handlers and the prefs file are real.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { whenBackupsWritten } from "../../src/main/keyed-file.js";

type Handler = (e: unknown, ...args: unknown[]) => unknown;
const handlers = new Map<string, Handler>();
const listeners = new Map<string, (e: unknown) => void>();

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, fn: Handler) => handlers.set(channel, fn),
    removeHandler: (channel: string) => handlers.delete(channel),
    on: (channel: string, fn: (e: unknown) => void) => listeners.set(channel, fn),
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
    follow() {}
    static async open(dir: string, send: (p: unknown) => void) {
      send({
        dir,
        name: "p",
        load: {},
        problems: [],
        changed: [],
        reason: "open",
        writes: 0,
      });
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
const { SettingsService, SettingsStores } = await import("../../src/main/settings.js");

let home: string;
let project: string;
let dispose: () => void;
let sent: { channel: string; data: unknown }[];
const mainFrame = {};
const wc = {
  mainFrame,
  isDestroyed: () => false,
  send: (channel: string, data: unknown) => sent.push({ channel, data }),
};
const ui = { sender: wc, senderFrame: mainFrame };
const call = (channel: string, ...args: unknown[]) => {
  const h = handlers.get(channel);
  if (!h) throw new Error(`no handler ${channel}`);
  return Promise.resolve().then(() => h(ui, ...args));
};
const payloads = () =>
  sent.filter((s) => s.channel === "project:payload").map((s) => s.data as Record<string, unknown>);
const LAST_SET = "kinetic.preview.safeZones.lastSet";

beforeEach(async () => {
  handlers.clear();
  listeners.clear();
  sent = [];
  home = mkdtempSync(join(tmpdir(), "kinetic-open-local-"));
  project = mkdtempSync(join(tmpdir(), "kinetic-open-local-project-"));
  const service = new SettingsService(await SettingsStores.load(home, {}));
  const h = registerBridgeHandlers({
    settings: service,
    settingsNotices: [],
    getWindow: () => ({ isDestroyed: () => false, webContents: wc }) as never,
  });
  dispose = () => h.dispose();
});
afterEach(async () => {
  dispose();
  await whenBackupsWritten();
  rmSync(home, { recursive: true, force: true });
  rmSync(project, { recursive: true, force: true });
});

describe("the open payload carries the project-local prefs", () => {
  it("a remembered value is in the payload itself", async () => {
    mkdirSync(join(project, ".kinetic"));
    writeFileSync(
      join(project, ".kinetic", "prefs.json"),
      JSON.stringify({ version: 2, values: { [LAST_SET]: "reels" } }),
    );
    expect(await call("project:open", project)).toEqual({ ok: true });
    expect(payloads()).toHaveLength(1);
    expect(payloads()[0]).toMatchObject({
      reason: "open",
      localPrefs: { [LAST_SET]: "reels" },
    });
  });

  it("no prefs file: an empty object, so the page knows they were read", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    expect(payloads()[0]).toMatchObject({ reason: "open", localPrefs: {} });
  });

  it("a reloaded page gets them again with the open project", async () => {
    mkdirSync(join(project, ".kinetic"));
    writeFileSync(
      join(project, ".kinetic", "prefs.json"),
      JSON.stringify({ version: 2, values: { [LAST_SET]: "shorts" } }),
    );
    await call("project:open", project);
    await call("project:setLocalPref", LAST_SET, "reels");
    sent = [];
    listeners.get("project:listening")?.({ sender: wc });
    expect(payloads()).toHaveLength(1);
    expect(payloads()[0]).toMatchObject({
      reason: "open",
      localPrefs: { [LAST_SET]: "reels" },
    });
  });
});
