/**
 * Exporting in the app, main's side (`main/app-export.ts`): the job from the page's question to
 * the file, with a failure, a cancel or a quit put at each step of the disk. An existing video
 * stays whole until the new one is complete and checked; nothing unfinished stays; the host is
 * closed and the computer may sleep again. The render host, the partial file, the check and the
 * project's files are real; only Electron and the host's page are stand-ins, and the video's
 * packets are made up.
 */
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  closeSync,
  existsSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { madeMp4 } from "../helpers/made-mp4.js";
import { realTempDir } from "../helpers/real-temp-dir.js";

/** Runs before a step of the disk on the export's own file; what it throws is the step's error. */
const disk = vi.hoisted(() => ({
  before: async (_step: string, _path: string): Promise<void> => {},
  free: undefined as number | undefined,
  /** The device a folder is on, where it isn't its own. */
  dev: (_path: string): number | undefined => undefined,
  /** Runs before a file of the project is read whole. */
  reading: async (_path: string): Promise<void> => {},
  /** Runs before a second name of an unfinished file is dropped. */
  aside: async (): Promise<void> => {},
}));
vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  const ours = (path: unknown): path is string =>
    typeof path === "string" && path.endsWith(".partial");
  return {
    ...real,
    async open(path: string, flags?: string) {
      if (!ours(path) || flags !== "wx+") return real.open(path, flags);
      await disk.before("open", path);
      const fh = await real.open(path, flags);
      let writes = 0;
      for (const step of ["write", "sync", "truncate"] as const) {
        const run = (fh[step] as (...a: unknown[]) => Promise<unknown>).bind(fh);
        Object.assign(fh, {
          [step]: async (...a: unknown[]) => {
            // the first write is the mark
            await disk.before(step === "write" && writes++ === 0 ? "mark" : step, path);
            return run(...a);
          },
        });
      }
      return fh;
    },
    async link(from: string, to: string) {
      if (ours(from)) await disk.before("link", from);
      return real.link(from, to);
    },
    async readFile(path: string, ...o: unknown[]) {
      await disk.reading(String(path));
      return (real.readFile as (...a: unknown[]) => Promise<unknown>)(path, ...o);
    },
    async rename(from: string, to: string) {
      if (ours(from)) await (to.endsWith(".stale") ? disk.aside() : disk.before("rename", from));
      return real.rename(from, to);
    },
    async stat(path: string, ...o: []) {
      const its = await real.stat(path, ...o);
      const dev = disk.dev(path);
      return dev === undefined ? its : Object.assign(its, { dev });
    },
    statfs: async (path: string) =>
      disk.free === undefined ? real.statfs(path) : { bavail: disk.free, bsize: 1, blocks: 1e12 },
  };
});

const showOpenDialog = vi.hoisted(() => vi.fn());
const host = vi.hoisted(() => ({
  says: (_: unknown) => {},
  chunk: async (_id: number, _at: number, _b: Uint8Array): Promise<unknown> => false,
  sound: async (..._asked: unknown[]): Promise<unknown> => null,
  gone: () => {},
  /** Loads the page. */
  loads: async (): Promise<void> => {},
  /** What the page does with an export job. */
  run: (_job: never): void => {},
  opened: 0,
  destroyed: 0,
  profile: "",
}));
vi.mock("electron", () => {
  class BrowserWindow {
    static fromWebContents = () => undefined;
    webContents = {
      on: (event: string, f: (e: unknown, d: unknown) => void) => {
        if (event === "render-process-gone") host.gone = () => f({}, { reason: "crashed" });
      },
      setWindowOpenHandler: () => {},
      isDestroyed: () => false,
      getOSProcessId: () => 0,
      ipc: {
        handle: (channel: string, f: (...a: unknown[]) => Promise<unknown>) => {
          if (channel === CHUNK_CHANNEL) host.chunk = (...a) => f({}, ...a);
          if (channel === SOUND_CHANNEL) host.sound = (...a) => f({}, ...a);
        },
        on: (channel: string, f: (e: unknown, msg: unknown) => void) => {
          if (channel === REPLY_CHANNEL) host.says = (msg) => f({}, msg);
        },
      },
      send: (_: string, job: { type: string; jobId: number }) => {
        if (job.type === "try-encoder")
          host.says({ type: "encoder", jobId: job.jobId, software: false, errors: [] });
        if (job.type === "export") host.run(job as never);
      },
    };
    constructor() {
      host.opened++;
    }
    loadURL = async () => {
      await host.loads();
      host.says({ type: "ready" });
    };
    isDestroyed = () => false;
    destroy = () => void host.destroyed++;
  }
  const events = { on: () => {}, off: () => {} };
  return {
    app: { ...events, isReady: () => true, whenReady: async () => {}, getPath: () => host.profile },
    BrowserWindow,
    dialog: { showOpenDialog },
    powerMonitor: events,
    protocol: { registerSchemesAsPrivileged: () => {} },
    session: {
      fromPartition: () => ({
        protocol: { handle: () => {} },
        webRequest: { onBeforeRequest: () => {} },
        setPermissionRequestHandler: () => {},
      }),
    },
  };
});

import { type AppExportHost, registerAppExport, videoName } from "../../src/main/app-export.js";
import { inTurn } from "../../src/main/disk-turns.js";
import { PARTIAL_TAG } from "../../src/main/export-partial.js";
import { createJobs } from "../../src/main/jobs.js";
import { RenderHost } from "../../src/main/render-host.js";
import type { ExportAsk, ExportStart, ExportState } from "../../src/shared/exports.js";
import { type AppState, StateSchema } from "../../src/shared/state-schema.js";
import {
  CHUNK_CHANNEL,
  type HostJob,
  REPLY_CHANNEL,
  SOUND_CHANNEL,
} from "../../src/worker/protocol.js";
import { wavFile } from "../helpers/sound-bytes.js";
import { fakeTimeIo } from "./helpers/fake-time-io.js";

const SESSION = 7;
const FRAMES = 4;
let root: string;
let dir: string;
let handlers: Map<string, (...args: unknown[]) => unknown>;
let sent: ExportState[];
let state: Partial<AppState>;
let jobs: ReturnType<typeof createJobs>;
/** Runs before a change of the state is saved. */
let saving: () => Promise<void>;
let awake: number;
let open: boolean;
let cleaned: Promise<void>;
let limits: Parameters<typeof RenderHost.start>[0];
/** Runs before the page writes the video, and before it says that it is done. */
let drawing: () => Promise<void> | void;
let drawn: () => Promise<void> | void;
const log = vi.fn();
const show = vi.fn();
const play = vi.fn(async (_file: string) => "");

const call = (channel: string, ...args: unknown[]) =>
  handlers.get(channel)?.({ sender: {} }, ...args);
const start = (o: Partial<ExportAsk> = {}) =>
  call("exports:start", { sessionId: SESSION, name: "teaser", ...o }) as Promise<ExportStart>;
const place = () => call("exports:place", SESSION);
const now = () => sent.at(-1);
/** The unfinished files the app has noted. */
const noted = () => state.exporting ?? [];
const ended = () =>
  vi.waitFor(() => {
    expect(now()?.state).not.toBe("running");
    return now() as ExportState;
    // the folder of a drive that fails is looked for during a second
  }, 3000);
/** Exports, and gives how that ended. */
async function exported(o: Partial<ExportAsk> = {}): Promise<ExportState> {
  expect(await start(o)).toMatchObject({ ok: true });
  return ended();
}
const out = () => join(dir, "teaser.mp4");
const video = (name = "teaser.mp4") => readFileSync(join(dir, name));
/** The files beside the project's own. */
const files = (at = dir) => readdirSync(at).filter((f) => !/^(project\.json|\.kinetic)$/.test(f));

function register(o: Partial<AppExportHost> = {}) {
  handlers = new Map();
  jobs = createJobs();
  ({ cleaned } = registerAppExport({
    handle: (channel, fn) => handlers.set(channel, fn as never),
    requireUi: () => {},
    page: () => ({ send: (_: string, s: ExportState) => void sent.push(s) }) as never,
    jobs,
    folderOf: (id) => (id === SESSION && open ? dir : undefined),
    writesDone: async () => true,
    state: {
      get: () => state,
      update: async (change) => {
        await saving();
        const patch = typeof change === "function" ? change(state) : change;
        // as the app's own state does
        state = StateSchema.parse({ ...state, ...patch });
      },
    },
    startHost: () =>
      RenderHost.start({ ...limits, diagnostics: { log, reportCrash: async () => "" } as never }),
    keepAwake: () => {
      awake++;
      return () => void awake--;
    },
    ...{ log, show, play },
    ...o,
  }));
}
const save = (at: string, settings: object = {}, more: object = {}) =>
  writeFileSync(
    join(at, "project.json"),
    JSON.stringify({
      schemaVersion: 3,
      settings: {
        ...{ width: 16, height: 16, fps: 30, durationFrames: FRAMES, background: "#000000" },
        ...settings,
      },
      assets: [],
      tracks: [],
      ...more,
    }),
  );

beforeEach(() => {
  root = realTempDir("kinetic-app-export-");
  dir = join(root, "My Film");
  host.profile = join(root, "profile");
  mkdirSync(dir);
  mkdirSync(host.profile);
  save(dir);
  sent = [];
  state = {};
  saving = async () => {};
  awake = 0;
  open = true;
  limits = {};
  drawing = drawn = () => {};
  host.opened = host.destroyed = 0;
  disk.before = async () => {};
  disk.reading = disk.aside = async () => {};
  disk.free = undefined;
  disk.dev = () => undefined;
  host.loads = async () => {};
  showOpenDialog.mockReset();
  show.mockClear();
  play.mockClear();
  host.run = async (job: Extract<HostJob, { type: "export" }>) => {
    const { jobId, video: spec } = job;
    host.says({ type: "loaded", jobId, components: {}, problems: [] });
    await drawing();
    const bytes = await madeMp4(spec);
    const half = bytes.length >> 1;
    for (const [from, to] of [
      [0, half],
      [half, bytes.length],
    ] as const)
      if ((await host.chunk(jobId, from, bytes.subarray(from, to))) !== true) return;
    for (let n = 1; n <= spec.total; n++)
      host.says({ type: "progress", jobId, done: n, total: spec.total });
    await drawn();
    host.says({ type: "done", jobId, frames: spec.total, clipErrors: [] });
  };
  register();
});
afterEach(async () => {
  await jobs.stop(5000);
  // nothing is left behind, however it ended
  await vi.waitFor(() => expect(awake).toBe(0));
  expect(host.destroyed).toBe(host.opened);
  rmSync(root, { recursive: true, force: true });
});

describe("room for the video", () => {
  const room = (total = 1800, sound = false) =>
    call("exports:room", SESSION, { width: 1080, height: 1920, fps: 30, total, sound });
  it("is said for the folder shown: enough, maybe short, or too little to start", async () => {
    expect(await room()).toBeNull(); // no folder shown yet
    await place();
    disk.free = 1e9;
    expect(await room()).toBeNull();
    disk.free = 510e6;
    expect(await room()).toMatchObject({ refused: false });
    disk.free = 400e6;
    const short = (await room()) as { missing: number; refused: boolean };
    expect(short.refused).toBe(true);
    expect(short.missing).toBeGreaterThan(100e6);
    const missing = async (sound: boolean) =>
      ((await room(1800, sound)) as { missing: number }).missing;
    // a minute at 192 kbit/s
    expect((await missing(true)) - (await missing(false))).toBeCloseTo(1.44e6, -1);
    await expect(call("exports:room", SESSION, { width: 1080 })).rejects.toThrow("expects");
  });
});

describe("a first export", () => {
  it("goes to the project's folder under its name, and says how far it is", async () => {
    expect(await place()).toEqual({ folder: dir, name: "My Film" });
    const end = await exported({ name: "My Film" });
    expect(end).toMatchObject({
      state: "done",
      name: "My Film.mp4",
      project: "My Film",
      ...{
        frames: FRAMES,
        fps: 30,
        width: 16,
        height: 16,
        warnings: [],
        notes: [],
        failedClips: 0,
        sound: null,
      },
      bytes: video("My Film.mp4").length,
    });
    expect(end).not.toHaveProperty("asked");
    expect(files()).toEqual(["My Film.mp4"]);
    expect(sent.map((s) => (s.state === "running" ? s.step : s.state))).toEqual([
      ...["starting", "drawing", "checking", "done"],
    ]);
    expect(await call("exports:state")).toEqual(end);
    expect(noted()).toEqual([]);
  });

  it("tells what is wrong with the sound apart from how the video was made", async () => {
    await place();
    const video = { fps: 30, first: 0, last: 3, frames: 4, seconds: 1, bytes: 9 };
    const broken = [{ clipId: "a", asset: "x", frame: 2 }];
    const unlike = [{ first: 1, last: 2 }];
    const HEARD = { silent: false, wronglySilent: false };
    const LOST = { silent: true, wronglySilent: true };
    const cases = [
      [{ software: true, space: { free: 6e8, estimate: 2e8 } }, [], [/Space/, /graphics/], null],
      [
        { sound: { clips: 1, cut: 7, broken: [], heard: null } },
        ...[[], [/couldn't be read back/], { cut: 7, broken: 0, ...HEARD, unlike: null }],
      ],
      [
        { soundUnchecked: true, sound: { clips: 1, cut: 0, broken: [], heard: null } },
        ...[[], [/no clear answer/], { cut: 0, broken: 0, ...HEARD, unlike: null }],
      ],
      [
        // as silent as the project: nothing is wrong with the video
        {
          sound: {
            clips: 1,
            cut: 0,
            broken: [],
            heard: { silent: true, wronglySilent: false, unlike: [] },
          },
        },
        ...[
          [],
          [/Nothing can be heard/],
          { cut: 0, broken: 0, silent: true, wronglySilent: false, unlike: 0 },
        ],
      ],
      [
        // the comparison missed it, but the mix can be heard
        { sound: { clips: 1, cut: 0, broken: [], heard: { ...LOST, unlike: [] } } },
        ...[[/Nothing can be heard/], [], { cut: 0, broken: 0, ...LOST, unlike: 0 }],
      ],
      [
        { sound: { clips: 1, cut: 0, broken, heard: { ...LOST, unlike } } },
        [/Nothing can be heard/, /isn't what was mixed/, /silent in the video from frame 2/],
        ...[[], { cut: 0, broken: 1, ...LOST, unlike: 1 }],
      ],
    ] as const;
    for (const [n, [found, warnings, notes, sound]] of cases.entries()) {
      const answer = { problems: [], clipErrors: [], unlikeFrames: [], video, ...found };
      const made = vi
        .spyOn(RenderHost.prototype, "exportMp4")
        .mockResolvedValueOnce(answer as never);
      const end = await exported({ name: `v${n}` });
      made.mockRestore();
      const like = (all: readonly RegExp[]) => all.map((w) => expect.stringMatching(w));
      expect(end).toMatchObject({ warnings: like(warnings), notes: like(notes), sound });
    }
  });

  it("remembers the folder and name for that project, while the folder is there", async () => {
    const videos = join(root, "Videos");
    mkdirSync(videos);
    await place();
    showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [videos] });
    expect(await call("exports:chooseFolder", SESSION, "Choose")).toBe(videos);
    await exported({ name: "teaser.mp4" });
    expect(files(videos)).toEqual(["teaser.mp4"]);
    expect(await place()).toEqual({ folder: videos, name: "teaser" });
    rmSync(videos, { recursive: true });
    expect(await place()).toEqual({ folder: dir, name: "teaser" });
  });

  it("exports the frames asked for", async () => {
    await place();
    expect(await exported({ range: { first: 1, last: 2 } })).toMatchObject({ frames: 2 });
    expect(await start({ name: "b", range: { first: 2, last: 9 } })).toMatchObject({
      problem: { code: "export.badRange" },
    });
  });
});

describe("what doesn't start", () => {
  const refused = async (code: string, o: Partial<ExportAsk> = {}) => {
    expect(await start(o)).toMatchObject({ ok: false, problem: { code } });
    expect(host.opened).toBe(0);
    expect(files()).toEqual([]);
  };

  it("an export to a folder that main didn't show, or of a project that isn't open", async () => {
    await refused("export.noPlace");
    await place();
    await refused("export.closed", { sessionId: 8 });
    open = false;
    await refused("export.closed");
  });

  it("a name that is a path, or none", async () => {
    await place();
    for (const name of ["../x", "/tmp/x", "a\\b", "", " .mp4", "..", "a\0b"])
      await refused("export.badName", { name });
    expect(videoName("a:b", "win32")).toBeNull();
    expect(videoName("con", "win32")).toBeNull();
    expect(videoName(" Teaser 1.0.MP4 ", "win32")).toBe("Teaser 1.0.mp4");
  });

  it("a name too long for the files an export makes, by the rule of the command line", async () => {
    await place();
    // 217 bytes with .mp4, as claimPartial allows
    const longest = "x".repeat(213);
    await refused("export.nameTooLong", { name: `${longest}x` });
    await refused("export.nameTooLong", { name: "ж".repeat(120) });
    expect(await exported({ name: longest })).toMatchObject({ state: "done" });
    expect(files()).toEqual([`${longest}.mp4`]);
  });

  it("one whose project can't be saved, drawn or has nothing in it", async () => {
    register({ writesDone: async () => false });
    await place();
    await refused("export.notSaved");
    register();
    await place();
    save(dir, { durationFrames: "fit" });
    await refused("export.nothing");
    writeFileSync(join(dir, "project.json"), "{");
    await refused("export.blocked");
    save(dir, { background: "black" });
    expect(await start()).toMatchObject({
      problem: { code: "export.blocked", message: expect.stringContaining("#RRGGBB") },
    });
    const gone = ["a", "b"].map((id) => ({ id, type: "audio", path: `${id}.wav` }));
    save(dir, {}, { assets: gone });
    expect(await start()).toMatchObject({
      problem: { message: expect.stringMatching(/a\.wav.*; .*b\.wav/) },
    });
  });

  it("one without room, or whose name a folder has", async () => {
    await place();
    disk.free = 1e6;
    await refused("export.noSpace");
    disk.free = undefined;
    mkdirSync(out());
    expect(await start()).toMatchObject({ problem: { code: "export.folderThere" } });
  });

  it("one over a file the project uses, with no question", async () => {
    writeFileSync(out(), "asset");
    save(dir, {}, { assets: [{ id: "a", type: "audio", path: "teaser.mp4" }] });
    await place();
    const r = await start({ replace: true });
    expect(r).toMatchObject({ problem: { code: "export.inUse" } });
    expect(video().toString()).toBe("asset");
    // agents can read Output
    expect(JSON.stringify(r)).toContain("teaser.mp4");
    expect(JSON.stringify(r)).not.toContain("My Film");
  });

  it("one into Kinetic's own folder, or while the project can't be checked, for that reason", async () => {
    // quoted in a sentence, this folder's name is spelled another way
    const own = join(dir, ".kinetic", "Cafe\u0301  cut");
    mkdirSync(own, { recursive: true });
    await place();
    showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [own] });
    await call("exports:chooseFolder", SESSION);
    const r = await start();
    expect(r).toMatchObject({ problem: { code: "export.notHere" } });
    expect(JSON.stringify(r)).toContain("teaser.mp4");
    expect(JSON.stringify(r)).not.toMatch(/My Film|cut/);

    await place();
    showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [dir] });
    await call("exports:chooseFolder", SESSION);
    writeFileSync(out(), "old video");
    let reads = 0;
    let half = Number.POSITIVE_INFINITY;
    disk.reading = async (path) => {
      if (path.endsWith("project.json") && ++reads === half) writeFileSync(path, "{");
    };
    expect(await start()).toMatchObject({ exists: true });
    // the last look at it is the check of its assets
    [reads, half] = [0, reads];
    const stopped = await start();
    expect(stopped).toMatchObject({ problem: { code: "export.cannotCheck" } });
    expect(JSON.stringify(stopped)).not.toContain(root);
  });

  it("one that isn't asked by the app's own page", async () => {
    register({
      requireUi: (_, name) => {
        throw new Error(`${name}: not the app's page`);
      },
    });
    for (const channel of handlers.keys())
      await expect((async () => call(channel, SESSION))()).rejects.toThrow(`${channel}: not`);
    expect(handlers.size).toBe(8);
  });

  it("one whose project closed while its changes were saved", async () => {
    register({
      writesDone: async () => {
        open = false;
        return true;
      },
    });
    await place();
    await refused("export.closed");
  });

  it("one to a folder that was chosen after its project closed", async () => {
    const videos = join(root, "Videos");
    mkdirSync(videos);
    await place();
    showOpenDialog.mockImplementationOnce(async () => {
      open = false;
      return { canceled: false, filePaths: [videos] };
    });
    expect(await call("exports:chooseFolder", SESSION, "Choose")).toBeNull();
    open = true;
    expect(await exported()).toMatchObject({ state: "done" });
    expect([files(), files(videos)]).toEqual([["teaser.mp4"], []]);
  });

  // chmod doesn't stop root, and Windows has no such modes
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "one with a picture that can't be read, and it names the picture",
    async () => {
      writeFileSync(join(dir, "a.png"), "picture");
      save(dir, {}, { assets: [{ id: "logo", type: "image", path: "a.png" }] });
      chmodSync(join(dir, "a.png"), 0);
      await place();
      const answer = await start();
      expect(answer).toMatchObject({ problem: { code: "export.blocked" } });
      const { message } = (answer as { problem: { message: string } }).problem;
      expect(message).toContain("a.png");
      expect(message).toContain("permission denied");
      expect(message).not.toContain("out_file");
      expect(host.opened).toBe(0);
    },
  );

  it("one whose files change each time they are read", async () => {
    const photo = join(dir, "a.png");
    writeFileSync(photo, "0");
    save(dir, {}, { assets: [{ id: "a", type: "image", path: "a.png" }] });
    await place();
    let n = 0;
    disk.reading = async (path) => {
      if (path === photo) writeFileSync(photo, "x".repeat(++n));
    };
    expect(await start()).toMatchObject({
      problem: { code: "export.failed", message: expect.stringContaining("kept changing") },
    });
    expect(n).toBe(3);
    expect(host.opened).toBe(0);
  });

  it("a second one while the first runs, from the first moment on", async () => {
    await place();
    const both = await Promise.all([start(), start({ name: "b" })]);
    expect(both).toMatchObject([{ ok: true }, { problem: { code: "export.running" } }]);
    await ended();
    expect(await exported({ name: "b" })).toMatchObject({ state: "done" });
  });
});

describe("a file of that name", () => {
  beforeEach(async () => {
    writeFileSync(out(), "old video");
    await place();
  });
  /** Asks, as the user is asked, and says yes. */
  const yes = async () => {
    expect(await start()).toEqual({ ok: false, exists: true, name: "teaser.mp4" });
    return exported({ replace: true });
  };

  it("is replaced only after a yes to that very file", async () => {
    // a yes nobody was asked for
    expect(await start({ replace: true })).toMatchObject({ exists: true });
    writeFileSync(out(), "another video since");
    expect(await start({ replace: true })).toMatchObject({ exists: true });
    expect(video().toString()).toBe("another video since");
    expect(await exported({ replace: true })).toMatchObject({ state: "done", name: "teaser.mp4" });
    expect(video().includes("ftyp")).toBe(true);
    expect(files()).toEqual(["teaser.mp4"]);
  });

  it("stays whole until the new one is complete and checked", async () => {
    const seen: string[] = [];
    disk.before = async (step) => void seen.push(`${step} ${video().toString()}`);
    await yes();
    expect(new Set(seen.map((s) => s.slice(s.indexOf(" ") + 1)))).toEqual(new Set(["old video"]));
    expect(seen.at(-1)).toMatch(/^rename/);
  });

  it.each([
    ["another file", () => writeFileSync(out(), "made since")],
    [
      "a link",
      () => {
        writeFileSync(join(root, "precious"), "precious");
        rmSync(out());
        symlinkSync(join(root, "precious"), out());
      },
    ],
    [
      "a folder",
      () => {
        rmSync(out());
        mkdirSync(out());
      },
    ],
  ])("that became %s meanwhile stays, and the video is saved beside it", async (what, change) => {
    drawn = change;
    expect(await yes()).toMatchObject({
      ...{ state: "done", name: "teaser 2.mp4", asked: "teaser.mp4" },
    });
    expect(files()).toEqual(["teaser 2.mp4", "teaser.mp4"]);
    if (what === "a link") {
      expect(readlinkSync(out())).toBe(join(root, "precious"));
      expect(readFileSync(join(root, "precious"), "utf8")).toBe("precious");
    }
  });

  it("that changed meanwhile: a name the project uses is left out beside it too", async () => {
    drawn = () => {
      writeFileSync(out(), "made since");
      // not there yet, but the project's
      save(dir, {}, { assets: [{ id: "a", type: "audio", path: "teaser 2.mp4" }] });
    };
    expect(await yes()).toMatchObject({ name: "teaser 3.mp4", asked: "teaser.mp4" });
    expect(files()).toEqual(["teaser 3.mp4", "teaser.mp4"]);
  });

  it("that the project uses by now stays", async () => {
    drawn = () => save(dir, {}, { assets: [{ id: "a", type: "audio", path: "teaser.mp4" }] });
    expect(await yes()).toMatchObject({ name: "teaser 2.mp4" });
    expect(video().toString()).toBe("old video");
  });
});

it("never takes a name made since, down to the last moment", async () => {
  await place();
  writeFileSync(join(dir, "teaser 2.mp4"), "two");
  disk.before = async (step) => {
    if (step === "link" && !existsSync(out())) writeFileSync(out(), "made since");
  };
  expect(await exported()).toMatchObject({ name: "teaser 3.mp4", asked: "teaser.mp4" });
  expect([video(), video("teaser 2.mp4")].map(String)).toEqual(["made since", "two"]);
  expect(files()).toHaveLength(3);
});

/** Each step of the disk, in order. The last is "link" for a new video. */
const STEPS = ["open", "mark", "write", "sync", "truncate", "rename"];
/** As the system gives it: a failed rename also says what it was to replace. */
const error = (code: string, step = "write") =>
  Object.assign(new Error(code), {
    ...{ code, syscall: step },
    ...(step === "rename" ? { dest: out() } : {}),
  });
const failAt = (at: string, code: string, then = () => {}) => {
  disk.before = async (step) => {
    if (step !== at) return;
    then();
    throw error(code, step);
  };
};

it("fails with Kinetic's own reason when another file is in the way, and leaves that file", async () => {
  await place();
  writeFileSync(`${out()}.partial`, "a video of the user's");
  const end = await exported();
  expect(end).toMatchObject({ state: "failed", problem: { code: "export.nameTaken" } });
  const { message } = (end as Extract<ExportState, { state: "failed" }>).problem;
  expect(message).toContain("already exists and isn't from an export");
  expect(message).not.toContain("out_file");
  expect(files()).toEqual(["teaser.mp4.partial"]);
});

describe("a failure", () => {
  beforeEach(async () => {
    writeFileSync(out(), "old video");
    await place();
    await start();
  });
  const kept = () => {
    expect(video().toString()).toBe("old video");
    expect(files()).toEqual(["teaser.mp4"]);
    expect(noted()).toEqual([]);
  };

  it.each(
    STEPS.flatMap((step) => [
      [step, "ENOSPC", "export.noSpace"],
      [step, "EROFS", "export.cannotWrite"],
    ]),
  )("at %s (%s) leaves the old video and nothing else", async (step, code, says) => {
    failAt(step as string, code as string);
    expect(await exported({ replace: true })).toMatchObject({
      ...{
        state: "failed",
        problem: { code: says, message: expect.not.stringContaining("out_file") },
      },
    });
    kept();
    // and the next one works
    disk.before = async () => {};
    expect(await start()).toMatchObject({ exists: true });
    expect(await exported({ replace: true })).toMatchObject({ state: "done" });
  });

  const failed = async (code: string, message: unknown = expect.any(String)) => {
    expect(await exported({ replace: true })).toMatchObject({
      ...{ state: "failed", problem: { code, message } },
    });
  };

  it.each(["EBUSY", "EPERM", "EACCES"])(
    "because the video is in use when it is replaced (%s), and only then",
    async (code) => {
      failAt("rename", code);
      const said = `The export stopped: the video couldn't be replaced (${code}). The file that is there may be open in another program, or locked. It is unchanged, and the new video was not saved.`;
      await failed("export.videoOpen", said);
      kept();
      // the same error at another step says nothing about that video
      failAt("sync", code);
      await start();
      await failed("export.cannotWrite");
      kept();
    },
  );

  it("because a folder has the video's name by then: that is no video in use", async () => {
    failAt("rename", "EPERM", () => {
      rmSync(out());
      mkdirSync(out());
    });
    await failed("export.cannotWrite", expect.stringContaining("EPERM"));
    expect(files()).toEqual(["teaser.mp4"]);
  });

  // a Mac's lock and Windows' sharing; Linux has neither without root
  it.skipIf(process.platform === "linux")("because the video is really in use", async () => {
    const mac = process.platform === "darwin";
    /** Windows: opened without sharing, as some players do (libuv's UV_FS_O_EXLOCK). */
    const player = mac ? undefined : openSync(out(), 0x10000000);
    if (mac) execFileSync("chflags", ["uchg", out()]);
    try {
      await start();
      await failed("export.videoOpen");
    } finally {
      if (mac) execFileSync("chflags", ["nouchg", out()]);
      if (player !== undefined) closeSync(player);
    }
    kept();
  });

  // Windows moves no folder with an open file in it
  describe.skipIf(process.platform === "win32")("because the folder is gone", () => {
    const away = () => renameSync(dir, `${dir} away`);
    const back = () => renameSync(`${dir} away`, dir);
    const GONE = expect.stringMatching(
      /^The export stopped: the folder for the video is gone\. Its drive was disconnected, or /,
    );

    it.each(STEPS.flatMap((step) => ["EIO", "ENOENT"].map((code) => [step, code])))(
      "at %s (%s): what was there stays, and the next export cleans up",
      async (step, code) => {
        failAt(step as string, code as string, away);
        await failed("export.noFolder", GONE);
        const { message } = (now() as Extract<ExportState, { state: "failed" }>).problem;
        expect(message).not.toMatch(/out_file|My Film/);
        // the unfinished file is noted for the next start too
        expect(noted()).toHaveLength(1);
        back();
        expect(video().toString()).toBe("old video");
        expect(files().sort()).toEqual([
          "teaser.mp4",
          ...(step === "open" ? [] : ["teaser.mp4.partial"]),
        ]);
        disk.before = async () => {};
        const partial = `${out()}.partial`;
        // an empty one counts as another export's for its first 10 seconds
        if (step === "mark") utimesSync(partial, 0, 0);
        await start();
        const next = await exported({ replace: true });
        if (step === "rename") {
          // its mark was off already, so nothing tells it from a file of the user's
          expect(next).toMatchObject({ problem: { code: "export.nameTaken" } });
          expect(message).toContain("or stops when it can't tell that it is Kinetic's");
          rmSync(partial);
        } else expect(next).toMatchObject({ state: "done" });
        expect(files()).toEqual(["teaser.mp4"]);
        expect(noted()).toEqual([]);
      },
    );

    it("a moment after its drive failed", async () => {
      failAt("write", "EIO", () => void setTimeout(away, 150));
      await failed("export.noFolder", GONE);
      back();
    });

    it("and an empty one is in its place, as where a drive was", async () => {
      failAt("write", "EIO", () => {
        disk.dev = (path) => (path === dir ? -1 : undefined);
      });
      await failed("export.noFolder", GONE);
    });
  });

  it("because the drive fails, but its folder stays", async () => {
    failAt("write", "EIO");
    await failed("export.cannotWrite", expect.stringContaining("EIO"));
    kept();
  });

  // chmod doesn't stop root, and Windows has no such modes
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "because its folder became read-only: that video isn't in use",
    async () => {
      disk.before = async (step) => {
        if (step === "rename") chmodSync(dir, 0o500);
      };
      try {
        await failed("export.cannotWrite");
      } finally {
        chmodSync(dir, 0o700);
      }
      expect(video().toString()).toBe("old video");
    },
  );

  it("because the disk filled up while it was written", async () => {
    drawing = () => {
      disk.before = async (step) => {
        if (step === "write") throw error("ENOSPC");
      };
    };
    expect(await exported({ replace: true })).toMatchObject({
      problem: { code: "export.noSpace" },
    });
    kept();
  });

  it("because the render host crashed", async () => {
    drawing = () => host.gone();
    expect(await exported({ replace: true })).toMatchObject({
      ...{ state: "failed", problem: { code: "export.failed" } },
    });
    kept();
  });

  it("because the render host hangs", async () => {
    limits = { heartbeatTimeoutMs: 1, coldHeartbeatTimeoutMs: 1 };
    drawing = () => new Promise<void>(() => {});
    expect(await exported({ replace: true })).toMatchObject({
      ...{ state: "failed", problem: { message: expect.stringContaining("stopped responding") } },
    });
    kept();
  });

  it("because no render host starts", async () => {
    register({ startHost: () => Promise.reject(new Error("no window")) });
    await place();
    await start();
    expect(await exported({ replace: true })).toMatchObject({
      ...{ state: "failed", problem: { code: "export.failed", message: "no window" } },
    });
    kept();
  });

  it("because the host's page doesn't load", async () => {
    host.loads = () => Promise.reject(new Error("no page"));
    expect(await exported({ replace: true })).toMatchObject({
      ...{ state: "failed", problem: { code: "export.failed", message: "no page" } },
    });
    expect([host.opened, host.destroyed]).toEqual([1, 1]);
    kept();
  });

  it("because the computer can't be kept awake: the next one can still start", async () => {
    let fails = true;
    register({
      keepAwake: () => {
        if (fails) throw new Error("no blocker");
        return () => {};
      },
    });
    await place();
    await start();
    expect(await exported({ replace: true })).toMatchObject({
      ...{ state: "failed", problem: { code: "export.failed", message: "no blocker" } },
    });
    kept();
    fails = false;
    expect(await start()).toMatchObject({ exists: true });
    expect(await exported({ replace: true })).toMatchObject({ state: "done" });
  });

  it("because the file written isn't the whole video", async () => {
    host.run = async (job: Extract<HostJob, { type: "export" }>) => {
      const { jobId, video: spec } = job;
      host.says({ type: "loaded", jobId, components: {}, problems: [] });
      await host.chunk(jobId, 0, (await madeMp4({ ...spec, total: 2 })) as Uint8Array);
      for (let n = 1; n <= spec.total; n++)
        host.says({ type: "progress", jobId, done: n, total: spec.total });
      host.says({ type: "done", jobId, frames: spec.total, clipErrors: [] });
    };
    expect(await exported({ replace: true })).toMatchObject({ state: "failed" });
    kept();
  });
});

describe("a cancel, and a quit", () => {
  const stops = {
    user: () => call("exports:cancel", now()?.id),
    ending: () => void jobs.stop(5000),
  };
  it.each(
    (["user", "ending"] as const).flatMap((by) =>
      ["host", "open", "mark", "write", "sync", "truncate"].map((step) => [by, step] as const),
    ),
  )("by the %s at %s leaves the old video and nothing else", async (by, step) => {
    if (step === "host") {
      // one that starts only after the cancel is closed all the same
      const gate = Promise.withResolvers<void>();
      register({
        startHost: async () => {
          stops[by]();
          await gate.promise;
          return RenderHost.start({ diagnostics: { log } as never });
        },
      });
      setTimeout(gate.resolve, 20);
    }
    writeFileSync(out(), "old video");
    await place();
    await start();
    disk.before = async (s) => {
      if (s === step) stops[by]();
    };
    expect(await exported({ replace: true })).toMatchObject({ state: "cancelled", by });
    expect(video().toString()).toBe("old video");
    expect(files()).toEqual(["teaser.mp4"]);
    expect(noted()).toEqual([]);
    if (step === "host") await vi.waitFor(() => expect(host.opened).toBe(1));
  });

  it("that comes once the video has its name changes nothing", async () => {
    await place();
    disk.before = async (step) => {
      if (step === "link") stops.user();
    };
    expect(await exported()).toMatchObject({ state: "done" });
    expect(files()).toEqual(["teaser.mp4"]);
  });

  it("of another export doesn't stop this one", async () => {
    await place();
    drawing = () => void call("exports:cancel", 99);
    expect(await exported()).toMatchObject({ state: "done" });
  });

  it("waits, at the app's end, until nothing is left", async () => {
    await place();
    const reached = Promise.withResolvers<void>();
    drawing = async () => {
      reached.resolve();
      await new Promise<void>(() => {});
    };
    await start();
    await reached.promise;
    expect(files()).toEqual(["teaser.mp4.partial"]);
    await jobs.stop(5000);
    expect(files()).toEqual([]);
  });
});

describe("the project, while it is exported", () => {
  const PHOTO = [{ id: "a", type: "image", path: "a.png" }];
  const dotCode = (word: string) => `import { defineComponent } from "kinetic";
export default defineComponent({ name: "dot-${word}", props: {}, draw() {} });`;
  it("can be edited, closed and exported from again: the video is the copy", async () => {
    await place();
    drawing = () => {
      save(dir, { durationFrames: 90, width: 32 });
      open = false;
    };
    expect(await exported()).toMatchObject({ state: "done", frames: FRAMES, width: 16 });
  });

  it("keeps the computer awake from its start until nothing of it is left", async () => {
    await place();
    const seen: number[] = [];
    disk.before = async () => void seen.push(awake);
    drawing = drawn = () => void seen.push(awake);
    await exported();
    expect(new Set(seen)).toEqual(new Set([1]));
    expect(awake).toBe(0);
  });

  it("gives no sound that was replaced once Export was pressed", async () => {
    const sound = join(dir, "a.wav");
    writeFileSync(sound, wavFile(100));
    save(dir, {}, { assets: [{ id: "a", type: "audio", path: "a.wav" }] });
    // while the host starts, before anything is drawn
    host.loads = async () => writeFileSync(sound, wavFile(200));
    const pieces: unknown[] = [];
    const run = host.run as (job: Extract<HostJob, { type: "export" }>) => void;
    host.run = async (job: Extract<HostJob, { type: "export" }>) => {
      pieces.push(await host.sound(job.jobId, "a", 0, 10));
      run(job);
    };
    await place();
    await exported();
    expect(pieces).toEqual([{ reason: "changed" }]);
    host.loads = async () => {};
    await exported({ name: "b" });
    expect(pieces[1]).toMatchObject({ seconds: 200 / 8000 });
  });

  it("doesn't wait for ever for a sound whose disk is dead: it goes on, and the sound is slow", async () => {
    writeFileSync(join(dir, "a.wav"), wavFile(100));
    save(dir, {}, { assets: [{ id: "a", type: "audio", path: "a.wav" }] });
    await place();
    let piece: unknown;
    const run = host.run as (job: Extract<HostJob, { type: "export" }>) => void;
    host.run = async (job: Extract<HostJob, { type: "export" }>) => {
      piece = await host.sound(job.jobId, "a", 0, 10);
      run(job);
    };
    const { promise, resolve: back } = Promise.withResolvers<void>();
    void inTurn(String(statSync(dir, { bigint: true }).dev), true, () => promise);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    try {
      expect(await fakeTimeIo().run(start(), 60_000)).toMatchObject({ ok: true });
    } finally {
      vi.useRealTimers();
      await vi.waitFor(() => expect(now()?.state).not.toBe("running"));
      back();
    }
    expect(piece).toEqual({ reason: "slow" });
  });

  it("names every sound that stops it, within a limit", async () => {
    await place();
    const say = (n: number) => async (job: Extract<HostJob, { type: "export" }>) => {
      const { jobId } = job;
      host.says({ type: "loaded", jobId, components: {}, problems: [] });
      const problems = Array.from({ length: n }, (_, i) => ({
        severity: "error",
        code: "unreadable-asset-file",
        message: `Sound ${i} ${"is slow".repeat(10)}`,
        path: [],
      }));
      host.says({ type: "fatal", jobId, message: "no", blocked: true, sounds: true, problems });
    };
    host.run = say(40);
    const failed = async () => {
      const end = await exported();
      expect.assert(end.state === "failed");
      expect(end.problem.code).toBe("export.badSounds");
      return end.problem.message;
    };
    const all = await failed();
    for (let i = 0; i < 40; i++) expect(all).toContain(`Sound ${i} `);
    host.run = say(400);
    const some = await failed();
    expect(some.length).toBeLessThanOrEqual(8000);
    expect(some).toMatch(/; and \d+ more$/);
  });

  it("is one version of it, also when another program saves it while it is read", async () => {
    const photo = join(dir, "a.png");
    const assets = [{ id: "a", type: "image", path: "a.png" }];
    writeFileSync(photo, "before");
    save(dir, {}, { assets });
    await place();
    disk.reading = async (path) => {
      if (path !== photo) return;
      disk.reading = async () => {};
      writeFileSync(photo, "after");
      save(dir, { width: 32 }, { assets });
    };
    let load: Extract<HostJob, { type: "export" }>["load"] | undefined;
    const run = host.run as (job: Extract<HostJob, { type: "export" }>) => void;
    host.run = (job: Extract<HostJob, { type: "export" }>) => {
      load = job.load;
      run(job);
    };
    expect(await exported()).toMatchObject({ state: "done", width: 32 });
    expect(load?.assets.map((a) => Buffer.from(a.bytes).toString())).toEqual(["after"]);
  });

  it.each([
    ["project.json", "width", () => save(dir, { width: 32 }, { assets: PHOTO })],
    ["its code", "code", () => writeFileSync(join(dir, "components", "Dot.ts"), dotCode("after"))],
    [
      "a picture, by deleting it first,",
      "picture",
      () => {
        rmSync(join(dir, "a.png"));
        writeFileSync(join(dir, "a.png"), "after");
        throw error("ENOENT");
      },
    ],
  ])("is read again when only %s was saved meanwhile", async (_, what, change) => {
    mkdirSync(join(dir, "components"));
    writeFileSync(join(dir, "components", "Dot.ts"), dotCode("before"));
    writeFileSync(join(dir, "a.png"), "before");
    save(dir, {}, { assets: PHOTO });
    await place();
    disk.reading = async (path) => {
      if (path !== join(dir, "a.png")) return;
      disk.reading = async () => {};
      change();
    };
    let load: Extract<HostJob, { type: "export" }>["load"] | undefined;
    const run = host.run as (job: Extract<HostJob, { type: "export" }>) => void;
    host.run = (job: Extract<HostJob, { type: "export" }>) => {
      load = job.load;
      run(job);
    };
    expect(await exported()).toMatchObject({ state: "done", width: what === "width" ? 32 : 16 });
    expect(load?.componentCode).toContain(what === "code" ? "dot-after" : "dot-before");
    expect(load?.assets.map((a) => Buffer.from(a.bytes).toString())).toEqual([
      what === "picture" ? "after" : "before",
    ]);
  });

  it("draws the pictures as they were when Export was pressed", async () => {
    const photo = join(dir, "a.png");
    writeFileSync(photo, "before");
    save(dir, {}, { assets: [{ id: "a", type: "image", path: "a.png" }] });
    await place();
    let load: Extract<HostJob, { type: "export" }>["load"] | undefined;
    const run = host.run as (job: Extract<HostJob, { type: "export" }>) => void;
    host.run = (job: Extract<HostJob, { type: "export" }>) => {
      load = job.load;
      run(job);
    };
    disk.before = async (step) => {
      if (step === "open") writeFileSync(photo, "after");
    };
    await exported();
    expect(load?.assets.map((a) => Buffer.from(a.bytes).toString())).toEqual(["before"]);
  });

  it.each(["deleted", "moved"])("can be %s when the video goes elsewhere", async (what) => {
    const videos = join(root, "Videos");
    mkdirSync(videos);
    await place();
    showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [videos] });
    await call("exports:chooseFolder", SESSION, "Choose");
    drawn = () =>
      what === "moved" ? renameSync(dir, join(root, "Moved")) : rmSync(dir, { recursive: true });
    expect(await exported()).toMatchObject({ state: "done" });
    expect(files(videos)).toEqual(["teaser.mp4"]);
  });

  // Windows refuses to move a folder that holds an open file, as the unfinished video is
  it.skipIf(process.platform === "win32")(
    "takes the unfinished video along when its folder is moved: that export fails",
    async () => {
      await place();
      const moved = join(root, "Moved");
      drawn = () => renameSync(dir, moved);
      expect(await exported()).toMatchObject({ state: "failed" });
      expect(files(moved).filter((f) => f.endsWith(".mp4"))).toEqual([]);
      expect(existsSync(dir)).toBe(false);
    },
  );

  it.runIf(process.platform === "win32")(
    "can't be moved while the video is written into it, which is then saved",
    async () => {
      await place();
      drawn = () => expect(() => renameSync(dir, join(root, "Moved"))).toThrow("EPERM");
      expect(await exported()).toMatchObject({ state: "done" });
      expect(files()).toEqual(["teaser.mp4"]);
    },
  );
});

describe("after a crash", () => {
  const GONE = 2 ** 30;
  const partial = () => `${out()}.partial`;
  const marked = (pid: number) => `half a video\n${PARTIAL_TAG}${pid}\n`;
  const next = async () => {
    state = { exporting: [{ out: out(), pid: GONE }] };
    register();
    await cleaned;
    expect(noted()).toEqual([]);
  };

  it("removes what that export left, and only that", async () => {
    writeFileSync(partial(), marked(GONE));
    writeFileSync(join(dir, "other.mp4.partial"), marked(GONE));
    writeFileSync(out(), "old video");
    await next();
    expect(files()).toEqual(["other.mp4.partial", "teaser.mp4"]);
    expect(video().toString()).toBe("old video");
  });

  it.each([
    ["a file without the mark", "my own file"],
    ["an empty file", ""],
    ["another export's leftover", marked(GONE + 1)],
    ["the file of an export that runs", marked(process.ppid)],
  ])("leaves %s", async (_, content) => {
    writeFileSync(partial(), content);
    await next();
    expect(readFileSync(partial(), "utf8")).toBe(content);
  });

  it("leaves a link, and what it leads to", async () => {
    writeFileSync(join(root, "precious"), marked(GONE));
    symlinkSync(join(root, "precious"), partial());
    await next();
    expect(readlinkSync(partial())).toBe(join(root, "precious"));
    expect(existsSync(join(root, "precious"))).toBe(true);
  });

  it("drops the second name of a video that was saved", async () => {
    writeFileSync(out(), "video");
    linkSync(out(), partial());
    await next();
    expect(files()).toEqual(["teaser.mp4"]);
    expect(video().toString()).toBe("video");
  });

  it("drops the second name of a video that was saved beside the one asked for", async () => {
    await place();
    writeFileSync(join(dir, "teaser 2.mp4"), "two");
    let left: AppState["exporting"];
    disk.before = async (step) => {
      if (step === "link" && !existsSync(out())) writeFileSync(out(), "made since");
    };
    // the crash: the video has its name, and its second name is still there
    disk.aside = async () => {
      left ??= state.exporting;
      throw new Error("crash");
    };
    expect(await exported()).toMatchObject({ name: "teaser 3.mp4" });
    disk.before = disk.aside = async () => {};
    expect(files()).toContain("teaser.mp4.partial");
    const saved = video("teaser 3.mp4");
    state = { exporting: left?.map((n) => ({ ...n, pid: GONE })) };
    register();
    await cleaned;
    expect(files().sort()).toEqual(["teaser 2.mp4", "teaser 3.mp4", "teaser.mp4"]);
    expect(video("teaser 3.mp4")).toEqual(saved);
    await place();
    await start();
    expect(await exported({ replace: true })).toMatchObject({ state: "done", name: "teaser.mp4" });
  });

  it("the next export to that name waits until it is cleaned up", async () => {
    writeFileSync(partial(), marked(GONE));
    state = { exporting: [{ out: out(), pid: GONE }] };
    const [reached, go] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const steps: string[] = [];
    disk.aside = async () => {
      disk.aside = async () => {};
      reached.resolve();
      await go.promise;
      steps.push("cleaned");
    };
    disk.before = async (step) => void steps.push(step);
    register();
    await reached.promise;
    await place();
    expect(await start()).toMatchObject({ ok: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(host.opened).toBe(0);
    go.resolve();
    expect(await ended()).toMatchObject({ state: "done" });
    expect(steps.slice(0, 2)).toEqual(["cleaned", "open"]);
  });

  it("knows the path before the file is made, and the video's name before it has it", async () => {
    await place();
    saving = () => new Promise((r) => setTimeout(r, 20));
    const at: Record<string, AppState["exporting"]> = {};
    disk.before = async (step) => {
      at[step] = state.exporting;
    };
    await exported();
    const note = { out: out(), pid: process.pid };
    expect(at.open).toEqual([note]);
    expect(at.link).toEqual([{ ...note, saved: out() }]);
  });

  it("keeps the note while the drive is away, and cleans up once it is back", async () => {
    const drive = join(root, "Drive");
    const away = { out: join(drive, "teaser.mp4"), pid: GONE };
    state = { exporting: [away] };
    register();
    await cleaned;
    expect(noted()).toEqual([away]);
    // another export doesn't lose it
    await place();
    await exported();
    expect(noted()).toEqual([away]);
    mkdirSync(drive);
    writeFileSync(`${away.out}.partial`, marked(GONE));
    register();
    await cleaned;
    expect([files(drive), noted()]).toEqual([[], []]);
  });

  it("keeps the note of an export whose drive went away while it ran", async () => {
    // a junction: Windows takes one away under an open file, as it does a drive, but moves no folder
    const videos = join(root, "Videos");
    mkdirSync(join(root, "Drive"));
    symlinkSync(join(root, "Drive"), videos, "junction");
    await place();
    showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [videos] });
    await call("exports:chooseFolder", SESSION, "Choose");
    drawn = () => unlinkSync(videos);
    expect(await exported()).toMatchObject({ state: "failed" });
    expect(noted()).toMatchObject([{ out: join(videos, "teaser.mp4"), pid: process.pid }]);
  });

  it.each([
    ["the unfinished file", "EIO", process.platform],
    ["the unfinished file", "EBUSY", "win32"],
    ["the second name", "EIO", process.platform],
    ["the second name", "EBUSY", "win32"],
  ])("keeps the note while %s can't be removed (%s, %s)", async (what, code, platform) => {
    if (what === "the second name") {
      writeFileSync(out(), "video");
      linkSync(out(), partial());
    } else writeFileSync(partial(), marked(GONE));
    const before = files();
    const note = { out: out(), pid: GONE };
    state = { exporting: [note] };
    disk.aside = async () => {
      throw error(code);
    };
    const real = process.platform;
    Object.defineProperty(process, "platform", { value: platform });
    try {
      register();
      await cleaned;
    } finally {
      Object.defineProperty(process, "platform", { value: real });
    }
    expect([files(), noted()]).toEqual([before, [note]]);
    disk.aside = async () => {};
    register();
    await cleaned;
    expect(existsSync(partial())).toBe(false);
    expect(noted()).toEqual([]);
  });

  it("notes at most ten files, the latest first", async () => {
    const away = (n: number) => ({ out: join(root, "Drive", `${n}.mp4`), pid: GONE });
    state = { exporting: Array.from({ length: 10 }, (_, n) => away(n)) };
    register();
    await cleaned;
    await place();
    let during: AppState["exporting"];
    disk.before = async (step) => {
      if (step === "open") during = state.exporting;
    };
    await exported();
    expect(during).toHaveLength(10);
    expect(during?.[0]).toEqual({ out: out(), pid: process.pid });
    expect(noted()).toEqual(Array.from({ length: 9 }, (_, n) => away(n)));
  });
});

describe("opening the finished video", () => {
  const opened = (id: unknown) =>
    Promise.all([call("exports:show", id), call("exports:play", id)]) as Promise<string[]>;
  beforeEach(() => place());

  it("shows and plays the file it made, by the export's number", async () => {
    const { id } = await exported();
    expect(await opened(id)).toEqual(["ok", "ok"]);
    expect(show.mock.calls).toEqual([[out()]]);
    expect(play.mock.calls).toEqual([[out()]]);
    // a player notes on the file that it was opened: it is still that video
    chmodSync(out(), 0o600);
    expect(await opened(id)).toEqual(["ok", "ok"]);
  });

  it("opens nothing for a path, another number, or an export that made no video", async () => {
    expect(await opened(1)).toEqual(["gone", "gone"]);
    const first = await exported();
    for (const id of [out(), first.id + 1, undefined])
      expect(await opened(id)).toEqual(["gone", "gone"]);
    host.run = () => host.gone();
    const failed = await exported({ name: "b" });
    expect(failed.state).toBe("failed");
    expect(await opened(failed.id)).toEqual(["gone", "gone"]);
    expect(show).not.toHaveBeenCalled();
    expect(play).not.toHaveBeenCalled();
  });

  it("opens no file that took the video's place, and says so", async () => {
    const { id } = await exported();
    renameSync(out(), join(dir, "moved.mp4"));
    expect(await opened(id)).toEqual(["gone", "gone"]);
    writeFileSync(out(), "another video");
    expect(await opened(id)).toEqual(["gone", "gone"]);
    rmSync(out());
    symlinkSync(join(dir, "moved.mp4"), out());
    expect(await opened(id)).toEqual(["gone", "gone"]);
    expect(show).not.toHaveBeenCalled();
    expect(play).not.toHaveBeenCalled();
  });

  it("says when no app plays it", async () => {
    const { id } = await exported();
    play.mockResolvedValueOnce("no application");
    expect(await call("exports:play", id)).toBe("noApp");
  });
});
