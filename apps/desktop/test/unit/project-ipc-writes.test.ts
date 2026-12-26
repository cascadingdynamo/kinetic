/**
 * `project:applyBatch` in main (`ipc.ts`) writes only to the project open when the call
 * arrived (hard rule 3). A change asked for while project A was open, still queued behind an
 * earlier write when A is closed and the same folder opened again, belongs to no history of the
 * new open (the page cleared it), so it is refused as "no project", never written where no Undo
 * can take it back. The project session and the file write are faked; the handlers are real.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { say } from "@kinetic/engine";
import { applyBatchToText, createOperationContext } from "@kinetic/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ioOf, REAL_IO } from "../../src/main/atomic-file.js";
import { whenBackupsWritten } from "../../src/main/keyed-file.js";
import { RenderRecovery, recoveryFile } from "../../src/main/render-recovery.js";
import { SnapshotSession } from "../../src/main/snapshot-session.js";
import { listSnapshots, ProjectSnapshots, snapshotName } from "../../src/main/snapshots.js";
import { FLUSH_WAIT_MS } from "../../src/main/store-flush.js";
import { CreatesInFlight } from "../../src/main/templates/creates-in-flight.js";
import type { ProjectPayload, SnapshotPreview } from "../../src/shared/bridge.js";
import { STARTER_FONTS } from "../../src/shared/starter-fonts.js";
import { copyExample } from "../helpers/example.js";
import { fakeWatch } from "./helpers/fake-watch.js";

type Handler = (e: unknown, ...args: unknown[]) => unknown;
const handlers = new Map<string, Handler>();
const listeners = new Map<string, Handler>();

vi.mock("electron", () => ({
  app: undefined,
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

/** Where the open session tells of another program's save (`tellOutside` in a test). */
let watcher: (data: unknown) => void = () => {};
let openingLoad: ProjectPayload["load"] | undefined;
let tellOutside: (c: unknown) => void = () => {};
/** A folder that can't be opened. */
const MISSING = "/no/such/folder";
/** The open session's reload under way (`whenRead`). */
let reload: Promise<void> | undefined;

/** Holds back the pieces of sounds that are asked for. */
let pieceHeld: Promise<void> | undefined;

/** A session that opens at once (no bundling) and counts its writes as the real one does. */
vi.mock("../../src/main/project-session.js", () => {
  class FakeSession {
    private writes = 0;
    get latestWrite() {
      return this.writes;
    }
    constructor(readonly dir: string) {}
    follow() {}
    static async open(
      dir: string,
      send: (p: unknown) => void,
      o: { onOutside?: (c: unknown) => void } = {},
    ) {
      if (dir === MISSING) throw new Error("no such folder");
      send({
        dir,
        name: "p",
        load: openingLoad ?? {},
        problems: [],
        changed: [],
        reason: "open",
        writes: 0,
      });
      watcher = send;
      const s = new FakeSession(dir);
      tellOutside = (c) => o.onOutside?.({ ...(c as object), write: ++s.writes });
      return s;
    }
    /** project.json as the open read it (a test's own bytes, so they differ from the file). */
    readonly openedBytes = Buffer.from('{ "schemaVersion": 2, "read": "at open" }');
    noteWrite() {
      return ++this.writes;
    }
    writeWatch() {
      return { read: () => {}, wrote: () => this.noteWrite() };
    }
    async waveformKey(id: string) {
      return id === "tone" ? { hash: "abc" } : null;
    }
    async audioBytes(id: string) {
      return id === "tone" ? Uint8Array.of(7) : null;
    }
    async soundPiece(_id: string, position: number, length: number) {
      await pieceHeld;
      return { size: 9, bytes: Uint8Array.of(position, length) };
    }
    close() {}
    async whenRead() {
      await reload;
    }
  }
  return { ProjectSession: FakeSession };
});

/** Each write waits until the test lets it finish. */
const writes: { dir: string; finish: () => void }[] = [];
/** Calls waiting for the n-th write to start (`writeStarted`). */
const reached: { n: number; go: () => void }[] = [];
/** The component table each write ran with (its context's `components`). */
const tables: unknown[] = [];
/** Each write's context (the ids it makes) and calls. */
const contexts: { newId(p: string): string }[] = [];
const batches: unknown[][] = [];
/** The exact bytes' hashes each write was given (its third argument after the calls). */
const exacts: unknown[] = [];
/** Each write's options (its eighth argument: flip, unheard, beforeWrite). */
const options: {
  flip?: boolean;
  unheard?: unknown[];
  beforeWrite?: (w: { bytes: Buffer; upgrade: boolean }) => Promise<void>;
}[] = [];
/** What the next writes answer (default: one pref undo, one value touched, written). */
const answers: unknown[] = [];
const EXACT = { before: "a".repeat(64), after: "b".repeat(64) };
const PREF_UNDO = { type: "setProjectPref", payload: { id: "a.b.c" } };
vi.mock("../../src/main/project-write.js", () => ({
  isGoodProject: () => true,
  forgetProjectBytes: vi.fn(),
  outsideExact: () => EXACT,
  applyProjectBatch: vi.fn(
    (dir: string, calls: unknown[], ...rest: unknown[]) =>
      new Promise((resolve) => {
        const ctx = rest[3] as { components?: unknown; newId(p: string): string };
        const watch = rest[4] as { wrote(b: Buffer): number } | undefined;
        exacts.push(rest[2]);
        options.push((rest[5] ?? {}) as (typeof options)[number]);
        tables.push(ctx?.components);
        contexts.push(ctx);
        batches.push(calls);
        const answer = answers.shift() ?? {
          inverse: [PREF_UNDO],
          touched: [{ path: ["prefs"] }],
          exact: EXACT,
        };
        // a written answer is numbered by the session, as the real write's watch does
        const written = (a: unknown) =>
          typeof a === "object" && a !== null && "exact" in a
            ? { ...a, write: watch?.wrote(Buffer.alloc(0)) }
            : a;
        writes.push({ dir, finish: () => resolve(written(answer)) });
        for (const r of reached.filter((r) => r.n <= writes.length)) r.go();
      }),
  ),
}));

/** What main recorded for crash reports. */
const recorded: unknown[] = [];
const { registerBridgeHandlers } = await import("../../src/main/ipc.js");
const { SettingsService, SettingsStores } = await import("../../src/main/settings.js");

let home: string;
let project: string;
let dispose: () => void;
/** Resolves once the installed project's snapshots have ended. */
let snapshotsTaken: () => Promise<void>;
let finishSnapshots: () => Promise<void>;
let rendererGone: (close: boolean) => Promise<string | undefined>;
let creates: CreatesInFlight;
let stalled = false;
let closeWaitMs: number | undefined;
let holdCopy: (() => Promise<void>) | undefined;
let holdState: (() => Promise<void>) | undefined;
let drainFixtureWrites: () => Promise<void>;
/** Main's own open request (launch folder, second launch, last project). */
let openFolder: (dir: string, o?: { restore?: boolean }) => void;
/** What the restart service did, in order; `restartSave` is its save (set per test). */
const steps: string[] = [];
let restartSave: (open: {
  writesDone: (phase: "prepare" | "settle") => Promise<void>;
}) => Promise<void> = async () => {};
const mainFrame = {};
/** What main sent the page, in order. */
const sent: { channel: string; data: unknown }[] = [];
const wc = {
  mainFrame,
  isDestroyed: () => false,
  send: (channel: string, data: unknown) => void sent.push({ channel, data }),
};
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
  openingLoad = undefined;
  listeners.clear();
  tables.length = 0;
  contexts.length = 0;
  batches.length = 0;
  exacts.length = 0;
  options.length = 0;
  answers.length = 0;
  recorded.length = 0;
  steps.length = 0;
  restartSave = async () => {};
  writes.length = 0;
  reached.length = 0;
  sent.length = 0;
  home = mkdtempSync(join(tmpdir(), "kinetic-ipc-writes-"));
  project = mkdtempSync(join(tmpdir(), "kinetic-ipc-project-"));
  const service = new SettingsService(
    await SettingsStores.load(home, {
      async writeFile(path, data) {
        if (path.includes("state.json")) await holdState?.();
        await REAL_IO.writeFile(path, data);
      },
    }),
  );
  creates = new CreatesInFlight();
  const h = registerBridgeHandlers({
    creates,
    recovery: new RenderRecovery(home),
    lastSession: { crashed: true, lastProject: project },
    settings: service,
    get snapshotWaitMs() {
      return stalled ? 0 : (closeWaitMs ?? FLUSH_WAIT_MS);
    },
    io: ioOf({
      async writeNew(path, data) {
        if (path.includes(".partial-") && path.endsWith("project.json")) await holdCopy?.();
        await REAL_IO.writeNew(path, data);
      },
    }),
    settingsNotices: [],
    resourceRoot: join(import.meta.dirname, "../../../.."),
    getWindow: () => ({ isDestroyed: () => false, webContents: wc }) as never,
    restart: async (open) => {
      await restartSave(open);
      return undefined;
    },
    diagnostics: { log: () => {}, recordOperation: (op: unknown) => recorded.push(op) } as never,
  });
  dispose = () => h.dispose();
  snapshotsTaken = () => h.whenSnapshotsTaken();
  finishSnapshots = h.finishSnapshots;
  drainFixtureWrites = async () => {
    // A refused switch can still be copying its candidate. A launch sends the payload
    // before its state write finishes. Both can still write into the temporary home.
    await h.finishSnapshots();
    await service.whenWritten();
  };
  rendererGone = h.rendererGone;
  openFolder = (dir, o) => h.openFolder(dir, o);
});
afterEach(async () => {
  await drainFixtureWrites();
  dispose();
  await whenBackupsWritten();
  rmSync(home, { recursive: true, force: true });
  rmSync(project, { recursive: true, force: true });
});

function heldFixtureWrite() {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  return {
    hold() {
      started.resolve();
      return release.promise;
    },
    started: started.promise,
    release: release.resolve,
    async expectTeardownToWait() {
      const drained = vi.fn();
      const ending = drainFixtureWrites().then(drained);
      await turn();
      expect(drained).not.toHaveBeenCalled();
      release.resolve();
      await ending;
    },
  };
}

describe("renderer recovery belongs to the open project", () => {
  const draw = { clipId: "box", component: "Rect", frame: 1 };
  const doc = {
    schemaVersion: 3,
    settings: { width: 16, height: 16, fps: 30, durationFrames: 3, background: "#000000" },
    assets: [],
    tracks: [
      {
        id: "t",
        kind: "visual",
        name: "T",
        clips: [{ id: "box", component: "Rect", from: 1, duration: 2, props: { w: 1, h: 1 } }],
      },
    ],
  };
  function latest() {
    const p = sent.filter((m) => m.channel === "project:payload").at(-1)?.data as ProjectPayload;
    if (!p?.load) throw new Error("missing project payload");
    return p.load;
  }
  function listener(channel: string) {
    const send = listeners.get(channel);
    if (!send) throw new Error(`no listener ${channel}`);
    return send;
  }
  async function opened() {
    await call("project:open", project);
    watcher({
      dir: project,
      name: "p",
      load: { project: doc, componentCode: "v1", assets: [] },
      problems: [],
      changed: [],
      reason: "reload",
    });
    const id = latest().previewId;
    expect(await call("project:beginPreview", id)).toBe(true);
    return id;
  }

  it.each([
    ["zero fps", 0, 3, 2],
    ["non-finite fps", "overflow", 3, 2],
    ["fractional fps", 0.5, 3, 2],
    ["unsafe duration", 30, 1e17, 2],
    ["fractional fit", 30, "fit", 2.5],
    ["overflowing fit", 30, "fit", Number.MAX_SAFE_INTEGER],
  ] as const)(
    "refuses %s before replacing the session or preview",
    async (_, fps, durationFrames, duration) => {
      const id = await opened();
      const other = join(home, "other");
      mkdirSync(other);
      writeFileSync(
        join(other, "project.json"),
        JSON.stringify({
          ...doc,
          settings: { ...doc.settings, fps, durationFrames },
          tracks: doc.tracks.map((t) => ({
            ...t,
            clips: t.clips.map((c) => ({ ...c, duration })),
          })),
        }).replace('"overflow"', "1e999"),
      );
      const { ProjectSession } = await import("../../src/main/project-session.js");
      const actual = await vi.importActual<typeof import("../../src/main/project-session.js")>(
        "../../src/main/project-session.js",
      );
      const open = vi.spyOn(ProjectSession, "open").mockImplementationOnce((dir, send) =>
        actual.ProjectSession.open(dir, send, {
          watch: fakeWatch().watch,
          bundle: async () => ({ code: "other", files: [], problems: [] }),
        }),
      );
      try {
        const before = sent.filter((m) => m.channel === "project:payload").length;
        expect(await call("project:open", other)).toMatchObject({ ok: false, cause: "errors" });
        expect(sent.filter((m) => m.channel === "project:payload")).toHaveLength(before);
        expect(latest().previewId).toBe(id);
        expect(await call("project:retryRender", id, undefined, { timedOut: "box" })).toBe(true);
      } finally {
        open.mockRestore();
      }
    },
  );

  async function savedCopy() {
    await snapshotsTaken();
    writeFileSync(join(project, "project.json"), JSON.stringify(doc));
    const store = new ProjectSnapshots(project, { kept: () => 4 });
    const saved = await store.take("open");
    if (!saved.ok) throw new Error(saved.reason);
    return async () => {
      const result = (await call("project:previewSnapshot", saved.name)) as SnapshotPreview;
      if ("refusal" in result || !result.load) throw new Error("missing snapshot");
      return result.load;
    };
  }

  it("attributes a lost snapshot draw to its own build and leaves live retry with the editor", async () => {
    const id = await opened();
    const select = await savedCopy();
    const copy = await select();
    const disk = new RenderRecovery(home);
    const key = recoveryFile(project, copy.componentCode);
    const live = recoveryFile(project, "v1");
    expect(key).not.toBe(live);
    expect(copy.previewId).toBeDefined();
    expect(copy.previewId).not.toBe(id);
    expect(await call("project:beginSnapshot", copy.previewId, 1)).toBe(true);
    expect(await call("project:beginPreview", copy.previewId)).toBe(false);
    expect(await call("project:retryRender", copy.previewId, undefined, { timedOut: "box" })).toBe(
      false,
    );
    listener("project:slowDraw")(ui, copy.previewId, draw);
    listener("project:slowDraw")(ui, id, null);
    expect(disk.read(key)).toBeUndefined();
    await rendererGone(false);
    listener("project:listening")(ui);
    expect(disk.read(live)).toBeUndefined();
    expect(latest().recovery).toBeUndefined();
    expect((await select()).recovery?.crashes).toEqual([draw]);
    expect(await call("project:retryRender", copy.previewId, disk.read(key)?.revision, "box")).toBe(
      false,
    );
    expect(disk.read(key)?.crashes).toEqual([draw]);
  });

  it("remembers a snapshot load loss during recovery with no live project", async () => {
    const { ProjectSession } = await import("../../src/main/project-session.js");
    const open = vi.spyOn(ProjectSession, "open").mockRejectedValueOnce(new Error("broken"));
    try {
      expect(await call("project:open", project)).toMatchObject({ ok: false });
    } finally {
      open.mockRestore();
    }
    const select = await savedCopy();
    const copy = await select();
    expect(copy.previewId).toBeDefined();
    expect(await call("project:beginSnapshot", copy.previewId, 1)).toBe(true);
    await rendererGone(false);
    listener("project:listening")(ui);
    const paused = await select();
    expect(paused.recovery).toMatchObject({ unknown: 2, crashes: [] });
    expect(await call("project:beginSnapshot", copy.previewId, 1)).toBe(false);
  });

  it.each(["pending", "finished", "replaced", "closed"])(
    "ignores a %s snapshot and late notices without masking the live draw",
    async (when) => {
      const id = await opened();
      const select = await savedCopy();
      const copy = await select();
      const disk = new RenderRecovery(home);
      listener("project:slowDraw")(ui, id, draw);
      if (when !== "pending") {
        expect(await call("project:beginSnapshot", copy.previewId, 1)).toBe(true);
        if (when === "finished") listener("project:endSnapshot")(ui, copy.previewId);
        if (when === "replaced") await select();
        if (when === "closed") await call("project:close");
        expect(await call("project:beginSnapshot", copy.previewId, 1)).toBe(false);
      }
      listener("project:slowDraw")(ui, copy.previewId, draw);
      await rendererGone(false);
      expect(disk.read(recoveryFile(project, copy.componentCode))).toBeUndefined();
      expect(disk.read(recoveryFile(project, "v1"))?.crashes).toEqual(
        when === "closed" ? undefined : [draw],
      );
    },
  );

  it("ignores a stale end, subframes and draws for another snapshot frame", async () => {
    await opened();
    const select = await savedCopy();
    const old = await select();
    expect(await call("project:beginSnapshot", old.previewId, 1)).toBe(true);
    const copy = await select();
    expect(await call("project:beginSnapshot", copy.previewId, 3)).toBe(false);
    expect(await call("project:beginSnapshot", copy.previewId, 1)).toBe(true);
    expect(await call("project:beginSnapshot", copy.previewId, 1)).toBe(false);
    const subframe = { sender: wc, senderFrame: {} };
    listener("project:endSnapshot")(ui, old.previewId);
    listener("project:endSnapshot")(subframe, copy.previewId);
    listener("project:slowDraw")(ui, old.previewId, draw);
    listener("project:slowDraw")(ui, copy.previewId, { ...draw, frame: 2 });
    listener("project:slowDraw")(subframe, copy.previewId, draw);
    await rendererGone(false);
    expect((await select()).recovery).toMatchObject({ unknown: 2, crashes: [] });
  });

  it("requires a loss and the same draw, editor, open and revision to record or retry", async () => {
    const id = await opened();
    const key = recoveryFile(project, "v1");
    const disk = new RenderRecovery(home);
    const subframe = { sender: wc, senderFrame: {} };
    listener("project:slowDraw")(ui, id, draw);
    expect(disk.read(key)).toBeUndefined();
    listener("project:listening")(subframe);
    expect(latest().previewId).toBe(id);
    await rendererGone(false);
    listener("project:listening")(ui);
    const { previewId, recovery } = latest();
    expect(previewId).not.toBe(id);
    expect(recovery?.crashes).toEqual([draw]);
    const retry = (id: unknown, clip = "box") =>
      call("project:retryRender", id, recovery?.revision, clip);
    const handler = handlers.get("project:retryRender");
    if (!handler) throw new Error("no retry handler");
    expect(() => handler(subframe, previewId, recovery?.revision, "box")).toThrow(/window/);
    expect(await retry(id)).toBe(false);
    expect(await retry(previewId, "other")).toBe(false);
    expect(disk.read(key)?.crashes).toEqual([draw]);
    expect(await retry(previewId)).toBe(true);
    expect(await retry(previewId)).toBe(false);
    expect(await call("project:beginPreview", previewId, recovery?.revision)).toBe(false);
    expect(await call("project:beginPreview", previewId, disk.read(key)?.revision)).toBe(true);
    expect(disk.read(key)?.crashes).toEqual([]);
  });

  it.each(["invalid", "older than a write"])(
    "reopens the drawable project after a reload that was %s",
    async (reason) => {
      const id = await opened();
      listener("project:slowDraw")(ui, id, draw);
      if (reason === "older than a write") tellOutside({ inverse: [], touched: [] });
      const json = reason === "invalid" ? { ...doc, settings: { ...doc.settings, fps: 0 } } : doc;
      watcher({
        dir: project,
        name: "p",
        reason: "reload",
        writes: 0,
        changed: ["components/Box.ts"],
        problems: [],
        load: { project: json, componentCode: "v2", assets: [] },
      });
      // File observers still see a reload, even if the history filter drops the payload.
      expect(sent.at(-1)?.data).toMatchObject({ reason: "reload", changed: ["components/Box.ts"] });
      await rendererGone(false);
      listener("project:listening")(ui);
      expect(latest()).toMatchObject({ componentCode: "v1", recovery: { crashes: [draw] } });
    },
  );

  describe("the page that owns a write answer", () => {
    const initial = {
      ...doc,
      settings: { ...doc.settings, durationFrames: 100 },
      tracks: doc.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => ({ ...c, from: 0 })) })),
    };
    const load = { project: initial, componentCode: "v1", assets: [] };
    const move = (from: number) => ({ type: "moveClip", payload: { clip: "box", from } });
    const invalid = (payload: ProjectPayload) =>
      watcher({
        ...payload,
        load: null,
        problems: [{ severity: "error", code: "schema", path: [], message: say`invalid` }],
      });
    const observed = vi.fn();

    async function openPage() {
      const listen = () => () => {};
      const applyBatch = vi.fn();
      vi.stubGlobal("window", {
        kinetic: {
          project: {
            onError: listen,
            onOutside: listen,
            onPayload: (receive: (p: ProjectPayload) => void) => {
              const port = vi.spyOn(wc, "send").mockImplementation((channel, data) => {
                sent.push({ channel, data });
                if (channel === "project:payload") receive(data as ProjectPayload);
              });
              listener("project:listening")(ui);
              return () => port.mockRestore();
            },
            applyBatch,
          },
          window: { setTitle: async () => {} },
          output: { append: async () => {} },
        },
      });
      const { connectProject, onProjectReload } = await import("../../src/ui/project.js");
      const history = await import("../../src/ui/history.js");
      const { useStore } = await import("../../src/ui/store.js");
      const state = useStore.getState;
      const previous = state();
      const shown = () => state().project?.load;
      observed.mockClear();
      const off = onProjectReload(observed);
      let disconnect = connectProject();
      openingLoad = load;
      await call("project:open", project);
      let file = JSON.stringify(initial);
      let release = () => {};
      return {
        history,
        state,
        shown,
        async replace(version = 0) {
          const id = shown()?.previewId;
          expect(await call("project:beginPreview", id)).toBe(true);
          listener("project:slowDraw")(ui, id, { ...draw, frame: version ? 50 : 1 });
          disconnect();
          await rendererGone(false);
          useStore.setState(previous, true);
          disconnect = connectProject();
          const open = sent.filter((m) => m.channel === "project:payload").at(-1)?.data;
          expect(open).toMatchObject({ reason: "open", writes: version });
          expect(shown()?.previewId).not.toBe(id);
          expect(shown()?.previewId).toBeDefined();
        },
        // Hold the file write and its reply separately. A dead page never answers the new one.
        async edit(from: number) {
          const op = move(from);
          const saved = applyBatchToText(file, [op], createOperationContext(null));
          if ("problem" in saved) throw new Error(saved.problem);
          file = saved.text;
          const n = writes.length + 1;
          answers.push({ inverse: saved.inverse, touched: saved.touched, exact: EXACT });
          const written = Promise.withResolvers<void>();
          const answer = Promise.withResolvers<void>();
          applyBatch.mockImplementationOnce(async (...args) => {
            const result = await call("project:applyBatch", ...args);
            written.resolve();
            await answer.promise;
            return result;
          });
          const done = history.applyBatch([op], { by: "you" });
          await writeStarted(n);
          let finish = writes[n - 1]?.finish;
          const save = () => {
            finish?.();
            finish = undefined;
            return written.promise;
          };
          const respond = () => {
            void save();
            answer.resolve();
            return done;
          };
          release = respond;
          const payload: ProjectPayload = {
            dir: project,
            name: "p",
            reason: "reload",
            changed: ["project.json"],
            writes: n,
            problems: [],
            load: { ...load, project: saved.after },
          };
          return { payload, save, answer: respond };
        },
        async close() {
          release();
          await history.changesAnswered();
          disconnect();
          off();
          history.clearHistory();
          useStore.setState(previous, true);
          vi.unstubAllGlobals();
        },
      };
    }

    let page: Awaited<ReturnType<typeof openPage>>;
    beforeEach(async () => {
      page = await openPage();
    });
    afterEach(async () => {
      await page.close();
    });

    it.each(["answered", "unanswered", "writing", "releasing the lock"])(
      "accepts the saved edit after replacing the page (%s)",
      async (when) => {
        const edit = await page.edit(50);
        if (when === "answered") await edit.answer();
        if (when === "unanswered") await edit.save();
        await page.replace();
        if (when === "writing") await edit.save();
        if (when === "releasing the lock") void edit.save();
        watcher(edit.payload);
        expect(observed).toHaveBeenCalledTimes(1);
        expect(page.shown()?.project).toEqual(edit.payload.load?.project);
        const { previewId, recovery } = latest();
        expect(page.shown()?.previewId).toBe(previewId);
        expect(await call("project:beginPreview", previewId, recovery?.revision)).toBe(true);
        invalid(edit.payload);
        expect(page.state().problems).toMatchObject([{ code: "schema" }]);
        expect(page.state().toasts.filter((t) => t.tone === "bad")).toHaveLength(1);
        await edit.answer();
        expect(page.shown()?.previewId).toBe(previewId);
        expect(page.history.canUndo()).toBe(false);
      },
    );

    it("replays a drag on the replacement page and accepts its first genuine error", async () => {
      const edit = await page.edit(50);
      await page.replace();
      await edit.save();
      invalid(edit.payload);
      expect(page.state().problems).toMatchObject([{ code: "schema" }]);
      expect(page.shown()?.project).toEqual(initial);
      const drag = page.history.beginGesture();
      page.history.previewGesture(drag, [move(75)]);
      watcher(edit.payload);
      expect(page.shown()?.project).toMatchObject({ tracks: [{ clips: [{ from: 75 }] }] });
      page.history.cancelGesture(drag);
      expect(page.shown()?.project).toEqual(edit.payload.load?.project);
    });

    it.each(["same page", "already reloaded", "late reload"])(
      "holds this page's own reload until answered (%s)",
      async (when) => {
        const first = when === "same page" ? undefined : await page.edit(50);
        if (first) {
          await first.answer();
          if (when === "already reloaded") watcher(first.payload);
          await page.replace(when === "already reloaded" ? 1 : 0);
          if (when === "already reloaded")
            expect(page.shown()?.project).toEqual(first.payload.load?.project);
        }
        const edit = await page.edit(75);
        if (first && when === "late reload") {
          const before = page.shown()?.previewId;
          watcher({ ...first.payload, writes: 0, load, changed: ["components/Box.ts"] });
          expect(observed).toHaveBeenCalledTimes(1);
          expect(page.shown()?.previewId).toBe(before);
          expect(page.state().toasts).toEqual([]);
          watcher(first.payload);
          expect(page.shown()?.previewId).toBe(latest().previewId);
          expect(page.shown()?.project).toEqual(edit.payload.load?.project);
        }
        const id = page.shown()?.previewId;
        await edit.save();
        watcher(edit.payload);
        expect(page.shown()?.previewId).toBe(id);
        await edit.answer();
        expect(page.shown()?.previewId).toBe(latest().previewId);
        expect(page.shown()?.project).toEqual(edit.payload.load?.project);
        expect(page.history.canUndo()).toBe(true);
      },
    );
  });

  it("a watchdog-only palette action needs a current editor, a real clip and the exact record", async () => {
    const old = await opened();
    const id = await opened();
    const handler = handlers.get("project:retryRender");
    if (!handler) throw new Error("no retry handler");
    const timeout = { timedOut: "box" };
    expect(() => handler({ sender: wc, senderFrame: {} }, id, undefined, timeout)).toThrow(
      /window/,
    );
    expect(await call("project:retryRender", old, undefined, timeout)).toBe(false);
    expect(await call("project:retryRender", id, undefined, { timedOut: "other" })).toBe(false);
    expect(await call("project:retryRender", id, undefined, undefined)).toBe(false);
    const disk = new RenderRecovery(home);
    const key = recoveryFile(project, "v1");
    expect(disk.read(key)).toBeUndefined();
    expect(await call("project:retryRender", id, undefined, timeout)).toBe(true);
    const record = disk.read(key);
    expect(await call("project:retryRender", id, undefined, timeout)).toBe(false);
    disk.lost(key, draw);
    expect(await call("project:retryRender", id, record?.revision, timeout)).toBe(false);
    expect(await call("project:retryRender", id, disk.read(key)?.revision, timeout)).toBe(false);
    expect(disk.read(key)?.crashes).toEqual([draw]);
  });

  it("a stale draw or a subframe cannot name a clip after a switch", async () => {
    const old = await opened();
    const current = await opened();
    const begin = handlers.get("project:beginPreview");
    if (!begin) throw new Error("no preview handler");
    expect(() => begin({ sender: wc, senderFrame: {} }, current)).toThrow(/window/);
    expect(await call("project:beginPreview", old)).toBe(false);
    const slow = listener("project:slowDraw");
    slow(ui, old, draw);
    slow({ sender: wc, senderFrame: {} }, current, draw);
    await rendererGone(false);
    listener("project:listening")(ui);
    expect(latest().recovery).toMatchObject({ crashes: [], unknown: 2 });
    expect(await rendererGone(true)).toBe("p");
    sent.length = 0;
    listener("project:listening")(ui);
    expect(sent.find((m) => m.channel === "project:payload")).toBeUndefined();
  });
});

describe("waveform work belongs to one project open (#340)", () => {
  it("a late decode cannot write to or read from another open, even of the same folder", async () => {
    async function open(dir: string) {
      expect(await call("project:open", dir)).toEqual({ ok: true });
      const p = sent.filter((m) => m.channel === "project:payload").at(-1)?.data;
      return (p as { sessionId: number }).sessionId;
    }
    const a = await open(project);
    const bytes = Uint8Array.of(7);
    const name = "waveform-test.bin";
    expect(await call("project:waveformKey", "tone", a)).toEqual({ hash: "abc" });
    expect(await call("project:audioBytes", "tone", a)).toEqual(bytes);
    // The page is still decoding A as main opens B in the same window.
    const other = join(home, "other");
    mkdirSync(other);
    const b = await open(other);
    await call("project:cacheWrite", name, bytes, a);
    expect(await call("project:cacheRead", name, b)).toBeNull();
    expect(await call("project:waveformKey", "tone", a)).toBeNull();
    expect(await call("project:audioBytes", "tone", a)).toBeNull();
    expect(await call("project:audioBytes", "tone", b)).toEqual(bytes);
    await call("project:cacheWrite", name, bytes, b);
    expect(await call("project:cacheRead", name, a)).toBeNull();
    expect(await call("project:cacheRead", name, b)).toEqual(bytes);
    const reopened = await open(other);
    await call("project:cacheWrite", name, Uint8Array.of(8), b);
    expect(await call("project:cacheRead", name, reopened)).toEqual(bytes);
    expect(await call("project:audioBytes", "tone", b)).toBeNull();
  });
});

it("gives pieces of a sound only to the app's page, and only of the project it has open", async () => {
  async function open(dir: string) {
    expect(await call("project:open", dir)).toEqual({ ok: true });
    const p = sent.filter((m) => m.channel === "project:payload").at(-1)?.data;
    return (p as { sessionId: number }).sessionId;
  }
  const a = await open(project);
  const piece = { size: 9, bytes: Uint8Array.of(2, 3) };
  expect(await call("project:soundPiece", "tone", 2, 3, a)).toEqual(piece);
  for (const wrong of [a + 1, String(a), undefined, null])
    expect(await call("project:soundPiece", "tone", 2, 3, wrong)).toBeNull();
  // a read still under way when the next project opens
  const held = Promise.withResolvers<void>();
  pieceHeld = held.promise;
  const late = call("project:soundPiece", "tone", 2, 3, a);
  const other = join(home, "other");
  mkdirSync(other);
  const b = await open(other);
  held.resolve();
  pieceHeld = undefined;
  expect(await late).toBeNull();
  expect(await call("project:soundPiece", "tone", 2, 3, a)).toBeNull();
  expect(await call("project:soundPiece", "tone", 2, 3, b)).toEqual(piece);
});

describe("project:copyStarterFont and the open project", () => {
  async function open() {
    expect(await call("project:open", project)).toEqual({ ok: true });
    const p = sent.filter((m) => m.channel === "project:payload").at(-1)?.data;
    return (p as { sessionId: number }).sessionId;
  }
  const copied = () => existsSync(join(project, "assets"));

  it("copies the font into the project the page asked for", async () => {
    const owner = await open();
    expect(await call("project:copyStarterFont", owner)).toEqual({
      path: "assets/fonts/Inter-Bold.ttf",
    });
    expect(copied()).toBe(true);
  });

  it("copies the starter font it names, and none by a name, path or file it doesn't know", async () => {
    const owner = await open();
    for (const other of ["Nope", "../Anton", "anton/Anton-Regular.ttf", 1, null])
      await expect((async () => call("project:copyStarterFont", owner, other))()).rejects.toThrow(
        "no such starter font",
      );
    expect(copied()).toBe(false);
    expect(await call("project:copyStarterFont", owner, "Anton")).toEqual({
      path: "assets/fonts/Anton-Regular.ttf",
    });
  });

  it("gives the page the starter fonts to offer", async () => {
    const fonts = (await call("project:starterFonts")) as { id: string }[];
    expect(fonts.map((f) => f.id)).toEqual(STARTER_FONTS.map((f) => f.name));
  });

  it("copies nothing for an earlier open of the same folder", async () => {
    const before = await open();
    await open();
    expect(await call("project:copyStarterFont", before)).toEqual({ problem: "closed" });
    expect(copied()).toBe(false);
  });

  it("copies nothing into a project closing as it waits behind a write", async () => {
    const owner = await open();
    const write = call("project:applyBatch", [set(1)], { by: "you" });
    await writeStarted(1);
    const copy = call("project:copyStarterFont", owner);
    await turn();
    const closing = call("project:close");
    await turn();
    writes[0]?.finish();
    await Promise.all([write, closing]);
    expect(await copy).toEqual({ problem: "closed" });
    expect(copied()).toBe(false);
  });
});

describe("project:applyBatch and the open project", () => {
  it("each write is numbered within its open", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    const first = call("project:applyBatch", [set(1)], { by: "you" });
    await writeStarted(1);
    writes[0]?.finish();
    expect(await first).toMatchObject({ write: 1 });
  });

  it("a change asked for before the same folder was opened again is refused, not written", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    const first = call("project:applyBatch", [set(1)], { by: "you" });
    await writeStarted(1);
    // asked while the first open is current, queued behind the first write
    const second = call("project:applyBatch", [set(2)], { by: "you" });
    await turn();
    const closing = call("project:close");
    await turn();
    writes[0]?.finish();
    await closing;
    expect(await call("project:open", project)).toEqual({ ok: true });
    await first;
    await turn();
    expect(writes).toHaveLength(1); // the second change never reached the file
    for (const w of writes) w.finish();
    expect(await second).toEqual({ problem: { key: "project.write.noProject" } });
  });
});

it.skipIf(process.platform === "win32")(
  "an agent's draft isn't accepted through a name ending in .asar: the write never starts",
  async () => {
    await call("project:open", project);
    rmSync(join(project, "project.json"), { force: true });
    symlinkSync("x.asar/project.json", join(project, "project.json"));
    const hash = "a".repeat(64);
    const draft = { agent: "Agent", id: "r1", revision: hash, project: hash, choices: [] };
    expect(await call("project:applyBatch", [set(1)], { by: "agent:Agent", draft })).toMatchObject({
      refusal: { code: "project.asar", item: "x.asar", message: expect.stringContaining("Rename") },
    });
    expect(writes).toEqual([]);
  },
);

describe("app:restart and the writes around it", () => {
  it("an edit sent while the restart saves lands before the exit; settings and frame writes are refused", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    let saved: () => void = () => {};
    restartSave = async ({ writesDone }) => {
      await writesDone("prepare");
      steps.push("saved");
      await new Promise<void>((r) => (saved = r)); // the save is under way
      await writesDone("settle");
      steps.push("exit");
    };
    const restart = call("app:restart");
    await turn();
    expect(steps).toEqual(["saved"]);
    // an edit (an agent's, a late keystroke) arrives mid-save: it is taken, not lost
    const edit = call("project:applyBatch", [set(1)], { by: "you" });
    await turn();
    await expect(call("settings:set", "user", "kinetic.output.runsKept", 20)).rejects.toThrow(
      "Kinetic is restarting",
    );
    await expect(call("frames:replace", true)).rejects.toThrow("Kinetic is restarting");
    saved();
    await turn();
    // the exit waits for that write
    expect(steps).toEqual(["saved"]);
    writes[0]?.finish();
    expect(await edit).toMatchObject({ write: 1 });
    await restart;
    expect(steps).toEqual(["saved", "exit"]);
  });

  it.each(["complete", "stall"])(
    "settles the backup of an edit after the restart's first drain (%s)",
    async (how) => {
      await call("project:open", project);
      await snapshotsTaken();
      const started = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const settling = Promise.withResolvers<void>();
      restartSave = async ({ writesDone }) => {
        await writesDone("prepare");
        await finishSnapshots();
        holdCopy = () => {
          started.resolve();
          return release.promise;
        };
        const edit = call("project:applyBatch", [set(1)], { by: "you" });
        await writeStarted(1);
        await options[0]?.beforeWrite?.({ bytes: Buffer.from("late upgrade"), upgrade: true });
        writes[0]?.finish();
        await edit;
        await started.promise;
        stalled = how === "stall";
        settling.resolve();
        await writesDone("settle");
        steps.push("exit");
      };
      const restart = call("app:restart");
      try {
        await settling.promise;
        await turn();
        if (how === "stall") await expect(restart).rejects.toThrow(/snapshot/);
        expect(steps).toEqual([]);
      } finally {
        stalled = false;
        release.resolve();
        holdCopy = undefined;
        await restart.catch(() => {});
      }
      await snapshotsTaken();
      expect(await listSnapshots(project)).toHaveLength(2);
      expect(steps).toEqual(how === "stall" ? [] : ["exit"]);
    },
  );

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
    const r = call("project:applyBatch", [set(n)], { by: "you" });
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

  // review r3 R-m3: the page runs each change with the table it has when it asks, and its
  // messages reach main in order, so main takes the table when the change arrives, not when
  // its queued turn comes (a table published meanwhile would make main's write differ: a jump)
  it("a change queued behind another runs with the table of when it was asked, as the page ran it", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    publish(project, box);
    const first = call("project:applyBatch", [set(1)], { by: "you" });
    await writeStarted(1);
    const second = call("project:applyBatch", [set(2)], { by: "you" });
    await turn();
    // the Preview builds again and its components fail: a new table, after the second was asked
    publish(project, null);
    writes[0]?.finish();
    await first;
    await writeStarted(2);
    writes[1]?.finish();
    await second;
    expect([...((tables[1] as ReadonlyMap<string, unknown> | null)?.keys() ?? [])]).toEqual([
      "Box",
    ]);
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

describe("main hands out the undo calls (#205)", () => {
  const restore = {
    type: "restoreValue",
    payload: { clip: "c1", path: ["props", "size"], value: 3, index: 0 },
  };
  /** Writes `calls` and lets the write finish; resolves with the answer. */
  const write = async (calls: unknown[], meta: object = { by: "you" }) => {
    const n = writes.length + 1;
    const r = call("project:applyBatch", calls, meta);
    await writeStarted(n);
    writes[n - 1]?.finish();
    return r;
  };

  it("an internal operation main didn't issue is refused before anything is written", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    await expect(call("project:applyBatch", [restore], { by: "you" })).rejects.toThrow(
      /internal operation/,
    );
    await expect(
      call("project:applyBatch", [{ type: "replaceDocument", payload: { doc: {} } }], {
        by: "agent:test",
      }),
    ).rejects.toThrow(/internal operation/);
    expect(writes).toHaveLength(0);
  });

  it("the undo calls a write answered with may be run, until the project closes", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    answers.push({
      inverse: [restore],
      touched: [{ clip: "c1", path: ["props", "size"] }],
      exact: EXACT,
    });
    await write([{ type: "setProp", payload: { clip: "c1", path: ["props", "size"], value: 9 } }]);
    expect(await write([restore], { by: "you", step: "undo" })).toMatchObject({ write: 2 });
    await call("project:close");
    expect(await call("project:open", project)).toEqual({ ok: true });
    await expect(call("project:applyBatch", [restore], { by: "you" })).rejects.toThrow(
      /internal operation/,
    );
  });

  it("the undo of removing an asset that holds a -0 gets through: main checks it as project JSON (#264)", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    const putBack = {
      type: "restoreAsset",
      payload: { assets: [{ asset: { id: "a1", type: "image", path: "a.png", w: -0 }, index: 0 }] },
    };
    answers.push({ inverse: [putBack], touched: [{ path: ["assets"] }], exact: EXACT });
    await write([{ type: "removeAsset", payload: { asset: "a1" } }]);
    expect(await write([putBack], { by: "you", step: "undo" })).toMatchObject({ write: 2 });
    // and a batch nested too deep is still refused plainly, before anything is written
    const n = 100_000;
    const deep = JSON.parse(`${"[".repeat(n)}${"]".repeat(n)}`) as unknown;
    await expect(
      call(
        "project:applyBatch",
        [{ type: "setProp", payload: { clip: "c1", path: ["props", "x"], value: deep } }],
        { by: "you" },
      ),
    ).rejects.toThrow(/nested too deep/);
    expect(writes).toHaveLength(2);
  });

  it.each(["undo", "redo"])("passes the %s step to the project writer", async (step) => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    await write([set(1), set(2)], { by: "you", step });
    expect(options.at(-1)).toMatchObject({ step, flip: true });
  });

  it("an undo is given the outside saves the page hadn't heard of when it asked (heard)", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    answers.push({
      inverse: [restore],
      touched: [{ clip: "c1", path: ["props", "size"] }],
      exact: EXACT,
    });
    await write([{ type: "setProp", payload: { clip: "c1", path: ["props", "size"], value: 9 } }]);
    const touched = [{ clip: "c1", path: ["props", "size"] }];
    const undoTheirs = { type: "replaceDocument", payload: { doc: { schemaVersion: 2 } } };
    tellOutside({ inverse: [undoTheirs], touched }); // write 2
    answers.push({ problem: { key: "project.write.changedOutside" }, reason: "theirs" });
    // asked before the page heard of write 2: main hands the writer that save's values
    await write([restore], { by: "you", step: "undo", heard: 1 });
    expect(options.at(-1)).toMatchObject({ flip: true, unheard: touched });
    // asked after: nothing it hasn't heard of
    await write([restore], { by: "you", step: "undo", heard: 2 });
    expect(options.at(-1)).toMatchObject({ flip: true, unheard: [] });
  });

  it("a Retry of a kept change is given them too: never written over a save the page hasn't heard of", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    const touched = [{ path: ["prefs", "a.b.c"] }];
    tellOutside({ inverse: [], touched }); // write 1
    answers.push({ problem: { key: "project.write.changedOutside" }, reason: "theirs" });
    await write([set(1)], { by: "you", step: "change", retry: true, heard: 0 });
    expect(options.at(-1)).toMatchObject({ step: "change", flip: true, unheard: touched });
    // an ordinary change is never refused so
    await write([set(2)], { by: "you", step: "change", heard: 0 });
    expect(options.at(-1)).toMatchObject({ flip: false });
  });

  it("heard must be a write number", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    await expect(call("project:applyBatch", [set(1)], { by: "you", heard: -1 })).rejects.toThrow(
      /heard/,
    );
  });

  it("passes only a matching set of original files to a relink write", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    const old = { id: "a", type: "image", path: "./a.png" };
    const change = { type: "setAssetPath", payload: { asset: "a", path: "new.png" } };
    const choice = { missing: false, version: "a".repeat(64), seal: "b".repeat(64) };
    const meta = { by: "you", relink: { files: [old], choice } };
    const payload = sent.filter((m) => m.channel === "project:payload").at(-1)
      ?.data as ProjectPayload;
    const expected = { ...meta.relink, sessionId: payload.sessionId };
    await write([change], meta);
    expect(options.at(-1)).toMatchObject({ relink: expected, flip: false });
    await write([change], { ...meta, retry: true });
    expect(options.at(-1)).toMatchObject({ relink: expected, flip: true });
    // Bad metadata is refused before queuing any write, even with no project open.
    await call("project:close");
    for (const files of [
      null,
      {},
      [],
      [null],
      [{ ...old, type: "movie" }],
      [{ ...old, path: 1 }],
      [{ ...old, path: "" }],
      [{ ...old, id: "b" }],
      [old, old],
    ]) {
      const relink = { files, choice };
      await expect(call("project:applyBatch", [change], { by: "you", relink })).rejects.toThrow();
    }
    for (const bad of [null, {}, { ...choice, seal: "" }, { ...choice, missing: "true" }]) {
      const relink = { files: [old], choice: bad };
      await expect(call("project:applyBatch", [change], { by: "you", relink })).rejects.toThrow();
    }
    await expect(call("project:applyBatch", [set(1)], meta)).rejects.toThrow();
    await expect(
      call("project:applyBatch", [change, change], {
        ...meta,
        relink: { files: [old, old], choice },
      }),
    ).rejects.toThrow();
    expect(writes).toHaveLength(2);
  });

  it("another program's save is told to the page, numbered, and its undo may be run once told", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    const undo = { type: "replaceDocument", payload: { doc: { schemaVersion: 2 } } };
    await expect(call("project:applyBatch", [undo], { by: "outside" })).rejects.toThrow(
      /internal operation/,
    );
    const touched = [
      { path: ["settings", "fps"] },
      { clip: "c1", path: ["from"] },
      { path: ["tracks", "t1", "name"] },
    ];
    tellOutside({ before: Buffer.from("a"), after: Buffer.from("b"), inverse: [undo], touched });
    expect(sent.filter((m) => m.channel === "project:outside").map((m) => m.data)).toEqual([
      { write: 1, inverse: [undo], touched, exact: EXACT },
    ]);
    // the record says what happened: another program's save, and what it touched (not its undo)
    expect(recorded.at(-1)).toEqual({
      op: "outsideSave",
      ids: ["c1", "t1"],
      by: "outside",
      step: "change",
    });
    // its undo is a write main issued, numbered after it
    expect(await write([undo], { by: "outside", step: "undo" })).toMatchObject({ write: 2 });
  });

  it("an agent's save is told to the page with its name, label and request", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    const touched = [{ path: ["prefs", "a.b.c"] }];
    tellOutside({
      before: Buffer.from("a"),
      after: Buffer.from("b"),
      inverse: [],
      touched,
      by: "agent:Claude",
      label: "Step 1",
      request: "req-1",
    });
    expect(sent.filter((m) => m.channel === "project:outside").at(-1)?.data).toMatchObject({
      by: "agent:Claude",
      label: "Step 1",
      request: "req-1",
    });
  });

  it("an unknown operation, a malformed batch or meta is refused", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    await expect(
      call("project:applyBatch", [{ type: "nope", payload: {} }], { by: "you" }),
    ).rejects.toThrow();
    await expect(call("project:applyBatch", [], { by: "you" })).rejects.toThrow();
    await expect(call("project:applyBatch", set(1), { by: "you" })).rejects.toThrow();
    await expect(call("project:applyBatch", [set(1)], { by: "me!" })).rejects.toThrow();
    await expect(call("project:applyBatch", [set(1)], { by: "you", ids: [1] })).rejects.toThrow();
    expect(writes).toHaveLength(0);
  });
});

describe("what a write answers and records", () => {
  it("the ids the page made are the ones main's write makes", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    const r = call("project:applyBatch", [set(1)], { by: "you", ids: ["c_abc12345", "k_zz"] });
    await writeStarted(1);
    expect(contexts[0]?.newId("c")).toBe("c_abc12345");
    expect(contexts[0]?.newId("k")).toBe("k_zz");
    expect(contexts[0]?.newId("c")).toMatch(/^c_[0-9a-z]{8}$/);
    writes[0]?.finish();
    await r;
  });

  it("a written change is recorded for crash reports: types, ids and source, never values", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    const r = call(
      "project:applyBatch",
      [{ type: "setProp", payload: { clip: "c1", path: ["props", "text"], value: "private" } }],
      { by: "agent:test", step: "change" },
    );
    await writeStarted(1);
    writes[0]?.finish();
    await r;
    expect(recorded).toEqual([{ op: "setProp", ids: ["c1"], by: "agent:test", step: "change" }]);
  });

  it("a batch that changed nothing has no write number and records nothing", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    answers.push({ inverse: [PREF_UNDO], touched: [] });
    const r = call("project:applyBatch", [set(1)], { by: "you" });
    await writeStarted(1);
    writes[0]?.finish();
    const answer = await r;
    expect(answer).toEqual({ inverse: [PREF_UNDO], touched: [] });
    expect(recorded).toEqual([]);
  });
});

describe("issued writes only (#205, Task 18 fix round 1)", () => {
  const restore = {
    type: "restoreValue",
    payload: { clip: "c1", path: ["props", "size"], value: 3, index: 0 },
  };
  const change = { type: "setProp", payload: { clip: "c1", path: ["props", "size"], value: 9 } };
  const OTHER = { before: "c".repeat(64), after: "d".repeat(64) };
  const write = async (calls: unknown[], meta: object = { by: "you" }) => {
    const n = writes.length + 1;
    const r = call("project:applyBatch", calls, meta);
    await writeStarted(n);
    writes[n - 1]?.finish();
    return r;
  };
  const issueRestore = async () => {
    answers.push({
      inverse: [restore],
      touched: [{ clip: "c1", path: ["props", "size"] }],
      exact: EXACT,
    });
    await write([change]);
  };

  it("bytes to put back verbatim are honoured only with the undo batch they were issued with", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    // a public change claiming remembered bytes: written as the change, never as those bytes
    await write([set(1)], { by: "you", exact: EXACT });
    expect(exacts.at(-1)).toBeUndefined();
    await issueRestore();
    // the issued undo with other bytes' hashes: run as the operation
    await write([restore], { by: "you", step: "undo", exact: OTHER });
    expect(exacts.at(-1)).toBeUndefined();
    await issueRestore();
    await write([restore], { by: "you", step: "undo", exact: EXACT });
    expect(exacts.at(-1)).toEqual(EXACT);
  });

  it("an issued call is used up by its write: sent again, it is refused", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    await issueRestore();
    await write([restore], { by: "you", step: "undo" });
    await expect(call("project:applyBatch", [restore], { by: "you" })).rejects.toThrow(
      /internal operation/,
    );
    // issued twice, it may run twice
    await issueRestore();
    await issueRestore();
    await write([restore], { by: "you", step: "undo" });
    await write([restore], { by: "you", step: "undo" });
    await expect(call("project:applyBatch", [restore], { by: "you" })).rejects.toThrow(
      /internal operation/,
    );
  });

  it("one issued undo sent twice at once runs once (fix round 2)", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    await issueRestore();
    const n = writes.length + 1;
    const first = call("project:applyBatch", [restore], { by: "you", step: "undo" });
    const second = call("project:applyBatch", [restore], { by: "you", step: "undo" });
    await writeStarted(n);
    writes[n - 1]?.finish();
    await first;
    await expect(second).rejects.toThrow(/internal operation/);
    expect(writes).toHaveLength(n);
  });

  it("an issued undo that changed nothing is used up too (fix round 2)", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    await issueRestore();
    answers.push({ inverse: [restore], touched: [] });
    await write([restore], { by: "you", step: "undo" });
    // its own undo (the same call) is issued again, the one it ran is spent: once, not twice
    await expect(call("project:applyBatch", [restore, restore], { by: "you" })).rejects.toThrow(
      /internal operation/,
    );
  });

  it("a batch naming one issued call twice is refused", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    await issueRestore();
    await expect(call("project:applyBatch", [restore, restore], { by: "you" })).rejects.toThrow(
      /internal operation/,
    );
  });

  it("an open during a write: that write's undo calls belong to no later open", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    answers.push({
      inverse: [restore],
      touched: [{ clip: "c1", path: ["props", "size"] }],
      exact: EXACT,
    });
    const first = call("project:applyBatch", [change], { by: "you" });
    await writeStarted(1);
    const reopening = call("project:open", project);
    writes[0]?.finish();
    expect(await reopening).toEqual({ ok: true });
    await first;
    await expect(call("project:applyBatch", [restore], { by: "you" })).rejects.toThrow(
      /internal operation/,
    );
  });
});

describe("snapshots of the open project (plan Task 21)", () => {
  const outputLines = () => sent.filter((m) => m.channel === "output:line").map((m) => m.data);
  /** Opens the project and holds its opening copy half made, until the answer is called. */
  const openHeld = async () => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    holdCopy = () => {
      started.resolve();
      return release.promise;
    };
    expect(await call("project:open", project)).toEqual({ ok: true });
    await started.promise;
    return () => {
      holdCopy = undefined;
      release.resolve();
    };
  };
  const copied = (name: string, file: string, dir = project) =>
    readFileSync(join(dir, ".kinetic", "snapshots", name, file), "utf8");

  it.each(["close", "switch", "reopen", "ending"])(
    "%s drains a slow opening snapshot before releasing its folder (#283)",
    async (mode) => {
      writeFileSync(join(project, "project.json"), "{}");
      const started = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      holdCopy = () => {
        started.resolve();
        return release.promise;
      };
      expect(await call("project:open", project)).toEqual({ ok: true });
      await started.promise;
      const waiting = Promise.withResolvers<void>();
      const original = ProjectSnapshots.prototype.whenIdle;
      const idle = vi.spyOn(ProjectSnapshots.prototype, "whenIdle").mockImplementation(function (
        this: ProjectSnapshots,
      ) {
        waiting.resolve();
        return original.call(this);
      });
      const action =
        mode === "ending"
          ? finishSnapshots()
          : mode === "close"
            ? call("project:close")
            : call("project:open", mode === "switch" ? home : project);
      try {
        expect(
          await Promise.race([
            action.then(() => "released"),
            waiting.promise.then(() => "waiting"),
          ]),
        ).toBe("waiting");
      } finally {
        holdCopy = undefined;
        release.resolve();
        idle.mockRestore();
        await action;
      }
    },
  );

  it.each(["reload", "invalid", "gone"])(
    "keeps a candidate's %s while the old copy drains (#283)",
    async (event) => {
      await call("project:open", project);
      const drain = ProjectSnapshots.prototype.whenIdle;
      const wait = vi
        .spyOn(ProjectSnapshots.prototype, "whenIdle")
        .mockImplementationOnce(function (this: ProjectSnapshots) {
          watcher({
            dir: home,
            name: "updated",
            changed: ["project.json"],
            reason: event === "gone" ? "gone" : "reload",
            load: event === "reload" ? { revision: 2 } : null,
            writes: 1,
            problems: [],
          });
          return drain.call(this);
        });
      try {
        const result = await call("project:open", home);
        const payloads = sent.filter((m) => m.channel === "project:payload");
        if (event === "reload") {
          expect(result).toEqual({ ok: true });
          expect(payloads.at(-1)?.data).toMatchObject({
            reason: "open",
            dir: home,
            changed: [],
            load: { revision: 2 },
            writes: 1,
          });
        } else {
          expect(result).toMatchObject({
            ok: false,
            cause: event === "gone" ? "missing" : "errors",
          });
          expect(payloads).toHaveLength(1);
        }
      } finally {
        wait.mockRestore();
      }
    },
  );

  it("an open during an ending that is turned back still gets its copy (#283)", async () => {
    const opening = call("project:open", project);
    creates.close();
    await finishSnapshots();
    await opening;
    creates.reopen();
    await snapshotsTaken();
    expect(await listSnapshots(project)).toHaveLength(1);
  });

  it.each(["ending", "close"])(
    "%s includes backups requested by an in-flight write (#283)",
    async (mode) => {
      await call("project:open", project);
      await snapshotsTaken();
      const write = call("project:applyBatch", [set(1)], { by: "you" });
      await writeStarted(1);
      let finished = false;
      const finish = (mode === "close" ? call("project:close") : finishSnapshots()).then(() => {
        finished = true;
      });
      try {
        await turn();
        expect(finished).toBe(false);
        await options[0]?.beforeWrite?.({ bytes: Buffer.from("upgrade"), upgrade: true });
      } finally {
        writes[0]?.finish();
        await Promise.all([write, finish]);
      }
      expect(await listSnapshots(project)).toHaveLength(2);
    },
  );

  it.each(["project.json", "components/Title.ts"])(
    "a close right after another program changes %s keeps what was there before (#283)",
    async (file) => {
      mkdirSync(join(project, "components"));
      writeFileSync(join(project, "project.json"), "{}");
      writeFileSync(join(project, "components/Title.ts"), "original");
      const release = await openHeld();
      // the session has not noticed it: nothing tells main
      writeFileSync(join(project, file), "changed outside");
      const closing = call("project:close");
      await turn();
      release();
      await closing;
      const names = await listSnapshots(project);
      expect(names).toHaveLength(1);
      expect(copied(names[0] as string, "project.json")).toContain("at open");
      expect(copied(names[0] as string, "components/Title.ts")).toBe("original");
    },
  );

  it.each([
    "a close that timed out",
    "a refused switch",
    "a close overtaken by an open that fails",
    "a failed restart",
    "a quit a launch turned back",
  ])("%s leaves the open project its opening copy (#283)", async (how) => {
    const release = await openHeld();
    const payload = sent.find((m) => m.channel === "project:payload")?.data as {
      sessionId: number;
    };
    let ending: Promise<unknown> = Promise.resolve();
    try {
      if (how === "a close overtaken by an open that fails") {
        ending = call("project:close");
        await turn();
        expect(await call("project:open", MISSING)).toMatchObject({ ok: false });
      } else if (how === "a quit a launch turned back") {
        creates.close();
        ending = finishSnapshots(); // nothing more: the app runs on
        await turn();
        creates.reopen();
      } else {
        stalled = true;
        if (how === "a refused switch")
          expect(await call("project:open", home)).toMatchObject({ ok: false, project: true });
        else if (how === "a failed restart") {
          restartSave = ({ writesDone }) => writesDone("settle");
          await expect(call("app:restart")).rejects.toThrow(/snapshot/);
        } else await expect(call("project:close")).rejects.toThrow(/snapshot/);
      }
    } finally {
      stalled = false;
      release();
      await ending;
      await snapshotsTaken();
    }
    expect(await call("project:waveformKey", "tone", payload.sessionId)).toEqual({ hash: "abc" });
    expect(await listSnapshots(project)).toHaveLength(1);
  });

  it("teardown waits for a refused switch's opening copy in the temporary home (#420)", async () => {
    const releaseProject = await openHeld();
    const candidate = heldFixtureWrite();
    holdCopy = candidate.hold;
    try {
      stalled = true;
      expect(await call("project:open", home)).toMatchObject({ ok: false, cause: "stillSaving" });
      await candidate.started;
      releaseProject();
      await snapshotsTaken();
      await candidate.expectTeardownToWait();
      expect(await listSnapshots(home)).toHaveLength(1);
    } finally {
      stalled = false;
      releaseProject();
      candidate.release();
    }
  });

  it.each(["opened", "refused"])(
    "a switch that waits for the old project copies the new one as it was read (%s, #283)",
    async (how) => {
      const release = await openHeld();
      holdCopy = undefined; // only the open project's copy stays held
      if (how === "refused") closeWaitMs = 400;
      mkdirSync(join(home, "components"));
      writeFileSync(join(home, "project.json"), "{}");
      writeFileSync(join(home, "components/Title.ts"), "original");
      const switching = call("project:open", home);
      try {
        await vi.waitFor(async () => expect(await listSnapshots(home)).toHaveLength(1));
        writeFileSync(join(home, "components/Title.ts"), "changed outside");
        if (how === "refused")
          expect(await switching).toMatchObject({ ok: false, cause: "stillSaving" });
      } finally {
        closeWaitMs = undefined;
        release();
        await switching;
        await snapshotsTaken();
      }
      const names = await listSnapshots(home);
      expect(names).toHaveLength(1);
      expect(copied(names[0] as string, "components/Title.ts", home)).toBe("original");
      expect(await listSnapshots(project)).toHaveLength(1);
    },
  );

  it.each(["invalid", "gone", "superseded"])(
    "a candidate that isn't opened (%s) is let go once its copy has ended, and a quit waits for it (#283)",
    async (how) => {
      writeFileSync(join(home, "project.json"), "{}");
      await call("project:open", project);
      await snapshotsTaken();
      const write = call("project:applyBatch", [set(1)], { by: "you" });
      await writeStarted(1);
      const started = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      holdCopy = () => {
        started.resolve();
        return release.promise;
      };
      let answered = false;
      let ended = false;
      const switching = call("project:open", home).finally(() => {
        answered = true;
      });
      await started.promise;
      if (how === "superseded")
        expect(await call("project:open", MISSING)).toMatchObject({ ok: false });
      else
        watcher({
          dir: home,
          reason: how === "gone" ? how : "reload",
          load: null,
          changed: [],
          problems: [],
        });
      writes[0]?.finish();
      await write;
      const ending = finishSnapshots().then(() => {
        ended = true;
      });
      await new Promise((r) => setTimeout(r, 50));
      const early = { answered, ended };
      holdCopy = undefined;
      release.resolve();
      expect(await switching).toMatchObject({ ok: how === "superseded" });
      await ending;
      expect(early).toEqual({ answered: false, ended: false });
      expect(readdirSync(join(home, ".kinetic/snapshots"))).toHaveLength(1); // no half copy
      const payload = sent.find((m) => m.channel === "project:payload")?.data;
      const { sessionId } = payload as { sessionId: number };
      expect(await call("project:waveformKey", "tone", sessionId)).toEqual({ hash: "abc" });
    },
  );

  it("a switch never waits for the new project's own copy (#283)", async () => {
    await call("project:open", project);
    await snapshotsTaken();
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    holdCopy = () => {
      started.resolve();
      return release.promise;
    };
    writeFileSync(join(home, "project.json"), "{}");
    closeWaitMs = 400;
    try {
      const switching = call("project:open", home);
      await started.promise;
      expect(await switching).toEqual({ ok: true });
    } finally {
      closeWaitMs = undefined;
      holdCopy = undefined;
      release.resolve();
      await snapshotsTaken();
    }
  });

  it("an opening copy that failed before its project was installed is still said (#283)", async () => {
    await call("project:open", project);
    await snapshotsTaken();
    const write = call("project:applyBatch", [set(1)], { by: "you" });
    await writeStarted(1);
    const failed = Promise.withResolvers<void>();
    holdCopy = async () => {
      failed.resolve();
      throw new Error("disk full");
    };
    writeFileSync(join(home, "project.json"), "{}");
    const switching = call("project:open", home);
    await failed.promise;
    await new Promise((r) => setTimeout(r, 50));
    expect(outputLines()).toEqual([]); // the open project's copy is fine
    holdCopy = undefined;
    writes[0]?.finish();
    await write;
    expect(await switching).toEqual({ ok: true });
    expect(outputLines()).toHaveLength(1);
  });

  it("a restart takes an edit made while the copy finishes, and waits for it (#283)", async () => {
    const release = await openHeld();
    restartSave = async ({ writesDone }) => {
      await writesDone("settle");
      steps.push("exit");
    };
    const restart = call("app:restart");
    await turn();
    const edit = call("project:applyBatch", [set(1)], { by: "you" });
    await writeStarted(1); // not refused
    release();
    await snapshotsTaken();
    await turn();
    expect(steps).toEqual([]);
    writes[0]?.finish();
    expect(await edit).toMatchObject({ write: 1 });
    await restart;
    expect(steps).toEqual(["exit"]);
  });

  it("a close a newer open overtook never closes the project that open brought (#283)", async () => {
    await call("project:open", project);
    const write = call("project:applyBatch", [set(1)], { by: "you" });
    await writeStarted(1);
    const closing = call("project:close");
    const restore = vi.spyOn(SnapshotSession.prototype, "restore");
    const restoring = call("project:restoreSnapshot", { token: "t" });
    const opening = call("project:open", home);
    await turn();
    writes[0]?.finish();
    expect(await closing).toBeNull();
    expect(await opening).toEqual({ ok: true });
    await Promise.all([write, restoring]);
    expect(restore).not.toHaveBeenCalled(); // asked while the project was leaving
    restore.mockRestore();
    const opened = sent.filter((m) => m.channel === "project:payload").at(-1)?.data;
    const { sessionId } = opened as { sessionId: number };
    expect(await call("project:waveformKey", "tone", sessionId)).toEqual({ hash: "abc" });
  });

  it("close answers once a reload under way has let the folder go, bounded (#283)", async () => {
    await call("project:open", project);
    const reading = Promise.withResolvers<void>();
    reload = reading.promise;
    let closed = false;
    const closing = call("project:close").then(() => (closed = true));
    await snapshotsTaken();
    await new Promise((r) => setTimeout(r, 200));
    expect(closed).toBe(false);
    reading.resolve();
    await closing;

    await call("project:open", project);
    reload = new Promise(() => {}); // a read that never ends
    await snapshotsTaken();
    const opened = sent.filter((m) => m.channel === "project:payload").at(-1)?.data;
    closeWaitMs = 30;
    expect(await call("project:close")).toBe((opened as { sessionId: number }).sessionId);
  });

  it("on a stalled snapshot keeps the active project available for retry (#283)", async () => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    holdCopy = () => {
      started.resolve();
      return release.promise;
    };
    expect(await call("project:open", project)).toEqual({ ok: true });
    await started.promise;
    const payload = sent.find((m) => m.channel === "project:payload")?.data as {
      sessionId: number;
    };
    const current = () => call("project:waveformKey", "tone", payload.sessionId);
    try {
      stalled = true;
      await expect(call("project:close")).rejects.toThrow(/snapshot/);
      expect(await call("project:open", home)).toMatchObject({ ok: false, project: true });
      expect(await current()).toEqual({ hash: "abc" });
    } finally {
      stalled = false;
      holdCopy = undefined;
      release.resolve();
      await snapshotsTaken();
    }
    await call("project:close");
    expect(await current()).toBeNull();
  });

  it("opening a project takes one; the newest N are kept, as its .kinetic/prefs.json says", async () => {
    writeFileSync(join(project, "project.json"), '{ "schemaVersion": 2 }');
    mkdirSync(join(project, ".kinetic", "snapshots", snapshotName(1, 1000)), { recursive: true });
    mkdirSync(join(project, ".kinetic", "snapshots", snapshotName(2, 2000)));
    writeFileSync(
      join(project, ".kinetic", "prefs.json"),
      JSON.stringify({ version: 2, values: { "kinetic.project.snapshotsKept": 2 } }),
    );
    expect(await call("project:open", project)).toEqual({ ok: true });
    await snapshotsTaken();
    const names = await listSnapshots(project);
    expect(names).toHaveLength(2);
    expect(names[0]).toBe(snapshotName(2, 2000));
    // what the Snapshots Kept guard asks before a lower count deletes some
    expect(await call("project:snapshotCount")).toBe(2);
    expect(outputLines()).toEqual([]);
  });

  it("the open snapshot holds project.json as the open read it, not as it is later", async () => {
    writeFileSync(join(project, "project.json"), '{ "schemaVersion": 2, "saved": "after" }');
    expect(await call("project:open", project)).toEqual({ ok: true });
    await snapshotsTaken();
    const [name] = await listSnapshots(project);
    expect(
      readFileSync(join(project, ".kinetic", "snapshots", name as string, "project.json"), "utf8"),
    ).toBe('{ "schemaVersion": 2, "read": "at open" }');
  });

  it("keeps the component bytes the open read, even if changed or removed before the copy (#461)", async () => {
    copyExample(project);
    const root = join(project, "components");
    const source = Buffer.from(
      '\uFEFFimport text from "./lib/note.txt";\r\nexport default { text };\r\n',
    );
    writeFileSync(join(root, "Extra.ts"), source);
    writeFileSync(join(root, "lib/note.txt"), "original");
    writeFileSync(join(root, "lib/unused.txt"), "support file");
    const easing = readFileSync(join(root, "lib/easing.ts"));
    const { ProjectSession } = await import("../../src/main/project-session.js");
    const real = await vi.importActual<typeof import("../../src/main/project-session.js")>(
      "../../src/main/project-session.js",
    );
    const opening = vi
      .spyOn(ProjectSession, "open")
      .mockImplementationOnce(async (dir, send, options) => {
        const session = await real.ProjectSession.open(dir, send, {
          ...options,
          watch: fakeWatch().watch,
        });
        // Exactly between the real opening build and the copy. No sleep or filesystem watch.
        writeFileSync(join(root, "Extra.ts"), "export default {};");
        rmSync(join(root, "lib/easing.ts"));
        writeFileSync(join(root, "lib/note.txt"), "changed");
        writeFileSync(join(root, "New.ts"), "export default {};");
        return session;
      });
    try {
      expect(await call("project:open", project)).toEqual({ ok: true });
      await snapshotsTaken();
      const [name] = await listSnapshots(project);
      const snaps = new ProjectSnapshots(project, { kept: () => 30 });
      const files = await snaps.read(name as string);
      expect(files.get("components/Extra.ts")).toEqual(source);
      expect(files.get("components/lib/easing.ts")).toEqual(easing);
      expect(files.get("components/lib/note.txt")?.toString()).toBe("original");
      expect(files.get("components/lib/unused.txt")?.toString()).toBe("support file");
      expect(files.has("components/New.ts")).toBe(false);
      expect(outputLines()).toEqual([]);
    } finally {
      opening.mockRestore();
    }
  });

  it("each write gets the open project's snapshot step", async () => {
    writeFileSync(join(project, "project.json"), '{ "schemaVersion": 1 }');
    expect(await call("project:open", project)).toEqual({ ok: true });
    await snapshotsTaken();
    const edit = call("project:applyBatch", [set(1)], { by: "you" });
    await writeStarted(1);
    // a migration write: the writer hands it the bytes it read
    await options[0]?.beforeWrite?.({ bytes: Buffer.from("v1 bytes"), upgrade: true });
    writes[0]?.finish();
    expect(await edit).toMatchObject({ write: 1 });
    // taken beside the write, never inside its lock
    await snapshotsTaken();
    expect(await listSnapshots(project)).toHaveLength(2);
  });

  it("one that can't be taken is one Output line; the change is still written", async () => {
    writeFileSync(join(project, "project.json"), '{ "schemaVersion": 2 }');
    writeFileSync(join(project, ".kinetic"), "a file in the way");
    expect(await call("project:open", project)).toEqual({ ok: true });
    await snapshotsTaken();
    expect(outputLines()).toEqual([
      {
        level: "warn",
        source: "Project",
        text: "Snapshot not taken: .kinetic is a file, not a folder",
      },
    ]);
    const edit = call("project:applyBatch", [set(1)], { by: "you" });
    await writeStarted(1);
    await options[0]?.beforeWrite?.({ bytes: Buffer.from("{}"), upgrade: true });
    writes[0]?.finish();
    expect(await edit).toMatchObject({ write: 1 });
    await snapshotsTaken();
    expect(outputLines()).toHaveLength(2);
  });
});

describe("an open main is asked for while the page runs (a second launch, Task 20 review)", () => {
  it("goes to the page, which opens it as its own Open does (asking about unsaved changes)", async () => {
    expect(await call("project:open", project)).toEqual({ ok: true });
    listeners.get("project:listening")?.(ui);
    sent.length = 0;
    openFolder("/somewhere/else");
    await turn();
    expect(sent).toEqual([{ channel: "project:openRequested", data: "/somewhere/else" }]);
  });

  it("a late failed restore cannot replace a newer open's recovery", async () => {
    const { ProjectSession } = await import("../../src/main/project-session.js");
    let reject!: (e: Error) => void;
    const delayed = new Promise<never>((_, fail) => {
      reject = fail;
    });
    const first = vi.spyOn(ProjectSession, "open").mockReturnValueOnce(delayed);
    try {
      openFolder(project, { restore: true });
      listeners.get("project:listening")?.(ui);
      expect(first).toHaveBeenCalledTimes(1);
      await call("project:open", project);
      reject(new Error("late restore failure"));
      await turn();
      expect(sent.filter((m) => m.channel === "project:error")).toEqual([]);
    } finally {
      first.mockRestore();
    }
  });

  it("before the page listens, it waits and opens when the page starts, as before", async () => {
    openFolder(project);
    await turn();
    expect(sent.filter((m) => m.channel === "project:openRequested")).toEqual([]);
    listeners.get("project:listening")?.(ui);
    await vi.waitFor(() => expect(sent.some((m) => m.channel === "project:payload")).toBe(true));
  });

  it("teardown waits for the launch's pending state write after the payload (#420)", async () => {
    const state = heldFixtureWrite();
    holdState = state.hold;
    try {
      openFolder(project);
      listeners.get("project:listening")?.(ui);
      await state.started;
      expect(sent.some((m) => m.channel === "project:payload")).toBe(true);
      await finishSnapshots();
      await state.expectTeardownToWait();
      expect(JSON.parse(readFileSync(join(home, "state.json"), "utf8")).lastProject).toBe(project);
    } finally {
      holdState = undefined;
      state.release();
    }
  });
});
