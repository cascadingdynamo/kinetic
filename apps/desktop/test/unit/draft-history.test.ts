/** An accepted draft in the app's ordinary History (#401): the page's own history over main's real
    handlers and project writer. Only Electron and the open session (its bundling) are faked. */
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { listDrafts } from "../../src/main/agent-drafts.js";
import { whenBackupsWritten } from "../../src/main/keyed-file.js";
import { RenderRecovery } from "../../src/main/render-recovery.js";
import { SettingsService, SettingsStores } from "../../src/main/settings.js";
import { CreatesInFlight } from "../../src/main/templates/creates-in-flight.js";
import type { DraftReview, KineticBridge } from "../../src/shared/bridge.js";
import {
  applyBatchResult,
  clearHistory,
  historyEntries,
  redo,
  undo,
} from "../../src/ui/history.js";
import { connectProject } from "../../src/ui/project.js";
import { stage, title, valuesIn, width, writeProject } from "../helpers/drafts.js";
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

const entries = () =>
  historyEntries().map((e) => [e.by, e.undoneSeq === undefined ? "done" : "undone"]);
let end = async () => {};
afterEach(() => end());

it("undoes and redoes an accepted draft whole, as one agent entry", async () => {
  const home = realTempDir("kinetic-draft-history-home-");
  const dir = realTempDir("kinetic-draft-history-");
  writeProject(dir);
  const revision = await stage(dir, "a", await stage(dir, "a", null, title("A")), width(340));
  const mainFrame = {};
  let receive = (_: unknown) => {};
  const page = {
    mainFrame,
    isDestroyed: () => false,
    send: (channel: string, data: unknown) => {
      if (channel === "project:payload") receive(data);
    },
  };
  const call = async (channel: string, ...args: unknown[]) =>
    on.get(channel)?.({ sender: page, senderFrame: mainFrame }, ...args);
  const settings = new SettingsService(await SettingsStores.load(home));
  const main = registerBridgeHandlers({
    creates: new CreatesInFlight(),
    recovery: new RenderRecovery(home),
    settings,
    settingsNotices: [],
    getWindow: () => ({ isDestroyed: () => false, webContents: page }) as never,
  } as never);
  const listen = () => () => {};
  const project = {
    onError: listen,
    onOutside: listen,
    onPayload(to: typeof receive) {
      receive = to;
      void call("project:listening");
      return () => {};
    },
    applyBatch: (...a: unknown[]) => call("project:applyBatch", ...a),
  } as unknown as KineticBridge["project"];
  vi.stubGlobal("window", {
    kinetic: {
      project,
      window: { setTitle: async () => {} },
      output: { append: async () => {} },
    },
  });
  const disconnect = connectProject();
  end = async () => {
    disconnect();
    clearHistory();
    await main.finishSnapshots();
    await settings.whenWritten();
    main.dispose();
    await whenBackupsWritten();
    vi.unstubAllGlobals();
    rmSync(home, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  };
  await call("project:open", dir);

  const before = readFileSync(join(dir, "project.json"));
  const review = (await call("drafts:review", "Agent", "a", revision, [])) as DraftReview;
  const draft = { agent: "Agent", id: "a", revision, project: review.project, choices: [] };
  const accepted = await applyBatchResult(review.calls, {
    by: "agent:Agent",
    label: "drafts.history",
    ids: review.ids,
    draft,
  });
  expect(accepted).toMatchObject({ ok: true });
  const after = readFileSync(join(dir, "project.json"));
  expect(valuesIn(dir)).toMatchObject({ text: "A", w: 340 });
  expect(entries()).toEqual([["agent:Agent", "done"]]);

  await undo("others");
  expect(entries()).toEqual([["agent:Agent", "undone"]]);
  expect(readFileSync(join(dir, "project.json"))).toEqual(before);
  await redo("others");
  expect(readFileSync(join(dir, "project.json"))).toEqual(after);
  expect(entries()).toEqual([["agent:Agent", "done"]]);
  expect(await listDrafts(dir)).toEqual([]);
});
