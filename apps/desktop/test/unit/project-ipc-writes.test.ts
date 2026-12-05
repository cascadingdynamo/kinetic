/**
 * `project:applyOperation` in main (`ipc.ts`) writes only to the project open when the call
 * arrived (hard rule 3). A change asked for while project A was open, still queued behind an
 * earlier write when A is closed and the same folder opened again, belongs to no history of the
 * new open (the page cleared it), so it is refused as "no project", never written where no Undo
 * can take it back. The project session and the file write are faked; the handlers are real.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { whenBackupsWritten } from "../../src/main/keyed-file.js";

type Handler = (e: unknown, ...args: unknown[]) => unknown;
const handlers = new Map<string, Handler>();
const listeners = new Map<string, Handler>();

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, fn: Handler) => handlers.set(channel, fn),
    removeHandler: (channel: string) => handlers.delete(channel),
    on: (channel: string, fn: Handler) => listeners.set(channel, fn),
    removeAllListeners: (channel: string) => listeners.delete(channel),
  },
  BrowserWindow: { fromWebContents: () => undefined },
  clipboard: { writeText: () => {} },
  dialog: {},
  shell: {},
}));

/** A session that opens at once (no bundling) and counts its writes as the real one does. */
vi.mock("../../src/main/project-session.js", () => {
  class FakeSession {
    private writes = 0;
    constructor(readonly dir: string) {}
    static async open(dir: string, send: (p: unknown) => void) {
      send({ dir, name: "p", load: {}, problems: [], changed: [], reason: "open", writes: 0 });
      return new FakeSession(dir);
    }
    noteWrite() {
      return ++this.writes;
    }
    close() {}
  }
  return { ProjectSession: FakeSession };
});

/** Each write waits until the test lets it finish. */
const writes: { dir: string; finish: () => void }[] = [];
/** Calls waiting for the n-th write to start (`writeStarted`). */
const reached: { n: number; go: () => void }[] = [];
/** The component table each write ran with (its context's `components`). */
const tables: unknown[] = [];
vi.mock("../../src/main/project-write.js", () => ({
  forgetProjectBytes: vi.fn(),
  applyProjectOperation: vi.fn(
    (dir: string, ...rest: unknown[]) =>
      new Promise((resolve) => {
        tables.push((rest[4] as { components?: unknown } | undefined)?.components);
        writes.push({
          dir,
          finish: () => resolve({ inverse: { type: "setProjectPref", payload: { id: "a.b.c" } } }),
        });
        for (const r of reached.filter((r) => r.n <= writes.length)) r.go();
      }),
  ),
}));

const { registerBridgeHandlers } = await import("../../src/main/ipc.js");
const { SettingsService, SettingsStores } = await import("../../src/main/settings.js");

let home: string;
let project: string;
let dispose: () => void;
/** What the restart service did, in order; `restartSave` is its save (set per test). */
const steps: string[] = [];
let restartSave: (open: { writesDone: () => Promise<void> }) => Promise<void> = async () => {};
const mainFrame = {};
const wc = { mainFrame, isDestroyed: () => false, send: () => {} };
const ui = { sender: wc, senderFrame: mainFrame };
const call = (channel: string, ...args: unknown[]) => {
  const h = handlers.get(channel);
  if (!h) throw new Error(`no handler ${channel}`);
  return Promise.resolve().then(() => h(ui, ...args));
};
const set = (value: unknown) => ({ type: "setProjectPref", payload: { id: "test.a.b", value } });
/** Resolves once the n-th write has started (the handler reached the faked file write). */
const writeStarted = (n: number) =>
  writes.length >= n ? Promise.resolve() : new Promise<void>((go) => reached.push({ n, go }));
/** Lets queued promise callbacks run (the handler's queue), without any timer. */
const turn = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

beforeEach(async () => {
  handlers.clear();
  listeners.clear();
  tables.length = 0;
  steps.length = 0;
  restartSave = async () => {};
  writes.length = 0;
  reached.length = 0;
  home = mkdtempSync(join(tmpdir(), "kinetic-ipc-writes-"));
  project = mkdtempSync(join(tmpdir(), "kinetic-ipc-project-"));
  const service = new SettingsService(await SettingsStores.load(home, {}));
  const h = registerBridgeHandlers({
    settings: service,
    settingsNotices: [],
    getWindow: () => ({ isDestroyed: () => false, webContents: wc }) as never,
    restart: (open) => restartSave(open),
  });
  dispose = () => h.dispose();
});
afterEach(async () => {
  dispose();
  await whenBackupsWritten();
  rmSync(home, { recursive: true, force: true });
  rmSync(project, { recursive: true, force: true });
});

describe("project:applyOperation and the open project", () => {
  it("each write is numbered within its open", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    const first = call("project:applyOperation", set(1));
    await writeStarted(1);
    writes[0]?.finish();
    expect(await first).toMatchObject({ write: 1 });
  });

  it("a change asked for before the same folder was opened again is refused, not written", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    const first = call("project:applyOperation", set(1));
    await writeStarted(1);
    // asked while the first open is current, queued behind the first write
    const second = call("project:applyOperation", set(2));
    await turn();
    await call("project:close");
    expect(await call("project:open", project)).toEqual({ ok: true });
    writes[0]?.finish();
    await first;
    await turn();
    expect(writes).toHaveLength(1); // the second change never reached the file
    for (const w of writes) w.finish();
    expect(await second).toEqual({ problem: { key: "project.write.noProject" } });
  });
});

describe("app:restart and the writes around it", () => {
  it("an edit sent while the restart saves lands before the exit; settings writes are refused", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    let saved: () => void = () => {};
    restartSave = async ({ writesDone }) => {
      await writesDone();
      steps.push("saved");
      await new Promise<void>((r) => (saved = r)); // the save is under way
      await writesDone();
      steps.push("exit");
    };
    const restart = call("app:restart");
    await turn();
    expect(steps).toEqual(["saved"]);
    // an edit (an agent's, a late keystroke) arrives mid-save: it is taken, not lost
    const edit = call("project:applyOperation", set(1));
    await turn();
    await expect(call("settings:set", "user", "kinetic.output.runsKept", 20)).rejects.toThrow(
      "Kinetic is restarting",
    );
    saved();
    await turn();
    // the exit waits for that write
    expect(steps).toEqual(["saved"]);
    writes[0]?.finish();
    expect(await edit).toMatchObject({ write: 1 });
    await restart;
    expect(steps).toEqual(["saved", "exit"]);
  });

  it("a restart that fails lets settings be written again", async () => {
    restartSave = async () => {
      throw new Error("Couldn't save state.json");
    };
    await expect(call("app:restart")).rejects.toThrow("Couldn't save state.json");
    await expect(
      call("settings:set", "user", "kinetic.output.runsKept", 20),
    ).resolves.not.toThrow();
  });
});

describe("the component table the page publishes (spec §4.1)", () => {
  const box = { Box: { props: { size: { kind: "number", animatable: true, default: 0 } } } };
  const publish = (dir: unknown, components: unknown) =>
    listeners.get("project:components")?.(ui, dir, components);
  const written = async (n: number) => {
    const r = call("project:applyOperation", set(n));
    await writeStarted(n);
    writes[n - 1]?.finish();
    await r;
    return tables[n - 1] as ReadonlyMap<string, unknown> | null | undefined;
  };

  it("operations run with the open project's latest table, null before it and after a failed build", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    expect(await written(1)).toBeNull();
    publish(project, box);
    expect([...((await written(2))?.keys() ?? [])]).toEqual(["Box"]);
    publish(project, null);
    expect(await written(3)).toBeNull();
  });

  it("a table for another folder, or from another window, is ignored; a new open starts with none", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    publish(join(project, "other"), box);
    expect(await written(1)).toBeNull();
    listeners.get("project:components")?.({ sender: {}, senderFrame: {} }, project, box);
    expect(await written(2)).toBeNull();
    publish(project, box);
    expect(await call("project:open", project)).toEqual({ ok: true });
    expect(await written(3)).toBeNull();
  });
});
