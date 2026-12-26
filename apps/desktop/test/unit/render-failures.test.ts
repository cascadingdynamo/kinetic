/**
 * Failures the render window reports, from its reply to the crash report of a running server (#424).
 * With a stand-in for Electron; the real window: integration/render-host.test.ts.
 */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { quoted, say } from "@kinetic/engine";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  checkWarnings,
  estimatedBytes,
  madeHow,
  soundWrong,
} from "../../src/main/export-checks.js";
import * as partial from "../../src/main/export-partial.js";
import { FailedCalls } from "../../src/main/failed-calls.js";
import { layoutOf } from "../../src/main/frame-strip.js";
import * as space from "../../src/main/free-space.js";
import { failureOf } from "../../src/main/mcp/export-file.js";
import { refusalText } from "../../src/main/mcp/run-tool.js";
import { exportTool } from "../../src/main/mcp/tools/export.js";
import * as mp4 from "../../src/main/mp4-check.js";
import {
  type LoadedProject,
  loadProjectFolder,
  unreadableAsset,
} from "../../src/main/project-folder.js";
import { RenderHost } from "../../src/main/render-host.js";
import { PreviewRecovery, RenderRecovery, recoveryFile } from "../../src/main/render-recovery.js";
import * as waves from "../../src/main/waveform-files.js";
import { PRINT_BYTES } from "../../src/shared/frame-prints.js";
import { soundKey } from "../../src/shared/sound-check.js";
import { SoundPrinter, unlikeMoments } from "../../src/shared/sound-prints.js";
import { exportSoundProblems } from "../../src/shared/sound-words.js";
import { MAX_REPLY_BYTES } from "../../src/shared/worker-messages.js";
import {
  CHUNK_CHANNEL,
  type EncoderAnswer,
  EXPORT_READS,
  type HostJob,
  type HostReply,
  MAX_FULL_BYTES,
  REPLY_CHANNEL,
  SAMPLE_CHANNEL,
  SOUND_CHANNEL,
} from "../../src/worker/protocol.js";
import { countedShared, SHARED_LEVELS } from "../helpers/shared-refs.js";
import { wavFile } from "../helpers/sound-bytes.js";
import { fakeTimeIo } from "./helpers/fake-time-io.js";

const page = vi.hoisted(() => ({
  says: (_: unknown) => {},
  chunk: async (_job: number, _position: number, _bytes: Uint8Array) => false,
  sample: async (_job: number, _position: number, _length: number): Promise<Uint8Array | null> =>
    null,
  sound: async (..._asked: unknown[]): Promise<unknown> => null,
  run: undefined as
    | ((jobId: number, job: Exclude<HostJob, { type: "cancel" }>) => void)
    | undefined,
  profile: "",
  gone: () => {},
  message: "",
  extra: {} as Record<string, unknown>,
  /** What trying the encoder shows; undefined: the page fails. */
  encoder: undefined as Partial<EncoderAnswer> | "hangs" | undefined,
  childGone: new Set<(e: unknown, d: { type: string }) => void>(),
  tried: [] as unknown[],
}));

vi.mock("electron", () => {
  class BrowserWindow {
    webContents = {
      on: (channel: string, f: (e: unknown, d: unknown) => void) => {
        if (channel === "render-process-gone") page.gone = () => f({}, { reason: "killed" });
      },
      setWindowOpenHandler: () => {},
      isDestroyed: () => false,
      ipc: {
        handle: (
          channel: string,
          f: (e: unknown, id: number, pos: number, b: Uint8Array | number) => Promise<unknown>,
        ) => {
          if (channel === CHUNK_CHANNEL)
            page.chunk = async (id, pos, b) => (await f({}, id, pos, b)) === true;
          if (channel === SOUND_CHANNEL)
            page.sound = (...asked) => (f as (...a: unknown[]) => Promise<unknown>)({}, ...asked);
          if (channel === SAMPLE_CHANNEL)
            page.sample = async (id, pos, length) => {
              const result = await f({}, id, pos, length);
              return result instanceof Uint8Array ? result : null;
            };
        },
        on: (channel: string, f: (e: unknown, msg: unknown) => void) => {
          if (channel === REPLY_CHANNEL) page.says = (msg) => f({}, msg);
        },
      },
      send: (_channel: string, job: HostJob) => {
        if (job.type === "cancel") return;
        if (job.type === "try-encoder") {
          page.tried.push(job.video);
          const { jobId } = job;
          if (page.encoder === "hangs") return;
          return page.encoder
            ? page.says({ type: "encoder", jobId, software: false, errors: [], ...page.encoder })
            : page.says({ type: "fatal", jobId, message: "no answer" });
        }
        if (page.run) return page.run(job.jobId, job);
        page.says({ type: "fatal", jobId: job.jobId, message: page.message, ...page.extra });
      },
    };
    loadURL = async () => page.says({ type: "ready" } satisfies HostReply);
    isDestroyed = () => false;
    destroy = () => {};
  }
  const session = {
    protocol: { handle: () => {} },
    webRequest: { onBeforeRequest: () => {} },
    setPermissionRequestHandler: () => {},
  };
  return {
    app: {
      isReady: () => true,
      whenReady: async () => {},
      getPath: () => page.profile,
      on: (name: string, f: (e: unknown, d: { type: string }) => void) =>
        name === "child-process-gone" && page.childGone.add(f),
      off: (_: string, f: (e: unknown, d: { type: string }) => void) => page.childGone.delete(f),
    },
    BrowserWindow,
    powerMonitor: { on: () => {}, off: () => {} },
    protocol: { registerSchemesAsPrivileged: () => {} },
    session: { fromPartition: () => session },
  };
});

const project = {
  dir: "p",
  json: {
    schemaVersion: 3,
    settings: { width: 16, height: 16, fps: 30, durationFrames: 1, background: "#000000" },
    assets: [],
    tracks: [],
  },
  componentCode: "",
  componentFiles: [],
  problems: [],
  assetFiles: new Map(),
} as unknown as LoadedProject;

const draw = { clipId: 'a"\nb', component: "Rect", frame: 1 };
const scene = {
  ...project,
  json: {
    schemaVersion: 3,
    settings: { width: 16, height: 16, fps: 30, durationFrames: 3, background: "#000000" },
    assets: [],
    tracks: [
      {
        id: "t",
        name: "T",
        kind: "visual",
        clips: [
          { id: draw.clipId, component: "Rect", from: 1, duration: 2, props: { w: 1, h: 1 } },
        ],
      },
    ],
  },
};
const reportCrash = vi.fn(async (_: { message: string }) => "crashes/id");
let host: RenderHost;
let failed: FailedCalls;
const diagLog = vi.fn();
const start = () => RenderHost.start({ diagnostics: { log: diagLog, reportCrash } as never });
/** The video was saved without its comparison, and the log has the cause. */
function expectNoComparison(result: object, compareAgain: boolean, error: unknown) {
  expect(result).toMatchObject({ comparison: null, compareAgain });
  const told = { error, compareAgain };
  expect(diagLog).toHaveBeenCalledWith("warn", "export comparison unavailable", told);
}
beforeEach(async () => {
  page.profile = mkdtempSync(join(tmpdir(), "kinetic-render-profile-"));
  page.extra = {};
  page.run = undefined;
  page.encoder = {};
  page.tried = [];
  reportCrash.mockClear();
  diagLog.mockClear();
  const diagnostics = { log: vi.fn(), reportCrash };
  failed = new FailedCalls(diagnostics);
  host = await start();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await host.close();
  rmSync(page.profile, { recursive: true, force: true });
});

/** The messages that got a report, after a look failed with each of `messages`. */
async function reported(...messages: string[]) {
  for (const message of messages) {
    page.message = message;
    const error = await host.renderFrame(project, 0).catch((e: unknown) => e);
    expect(error).toMatchObject({ message });
    failed.report("look", error);
  }
  return reportCrash.mock.calls.map(([crash]) => crash.message);
}

it("names only the draw reported for that job when the shared process dies", async () => {
  let jobs = 0;
  const unrelated = { ...project, dir: join(page.profile, "other") };
  page.run = (jobId) => {
    page.says({ type: "loaded", jobId, components: {}, problems: [] });
    if (++jobs === 1) page.says({ type: "slow-draw", jobId, draw });
    else page.gone();
  };
  const [drawing, other] = await Promise.allSettled([
    host.renderFrame(scene, 1),
    host.renderFrame(unrelated, 0),
  ]);
  expect(drawing).toMatchObject({
    status: "rejected",
    reason: { message: expect.stringContaining(`clip "a' b" ("Rect") at frame 1`) },
  });
  expect(other).toMatchObject({
    status: "rejected",
    reason: { message: "render host process gone (killed); the job was not completed" },
  });
  expect(jobs).toBe(2);
  expect(new RenderRecovery(page.profile).read(recoveryFile(unrelated.dir, ""))).toBeUndefined();
});

it.each([
  ["cleared", null],
  ["other clip", { ...draw, clipId: "other" }],
  ["wrong component", { ...draw, component: "Other" }],
  ["wrong job frame", { ...draw, frame: 2 }],
] as const)("keeps the generic failure for a %s notice", async (_, notice) => {
  page.run = (jobId) => {
    page.says({ type: "loaded", jobId, components: {}, problems: [] });
    page.says({ type: "slow-draw", jobId, draw });
    page.says({ type: "slow-draw", jobId, draw: notice });
    page.gone();
  };
  await expect(host.renderFrame(scene, 1)).rejects.toThrow(
    "render host process gone (killed); the job was not completed",
  );
});

it("gives an export the sounds of its own project, by job and asset id, until it ends", async () => {
  const withSound = (name: string) => {
    const dir = join(page.profile, name);
    mkdirSync(dir);
    const sound = wavFile(10);
    sound.write(name, 44);
    writeFileSync(join(dir, "tone.wav"), sound);
    const assets = [{ id: name, type: "audio", path: "tone.wav" }];
    return {
      ...scene,
      dir,
      json: { ...scene.json, assets },
      assetFiles: new Map([[name, join(dir, "tone.wav")]]),
    } as unknown as LoadedProject;
  };
  const text = (piece: unknown) =>
    piece && Buffer.from((piece as { bytes?: Uint8Array }).bytes ?? []).toString();
  const jobs: number[] = [];
  const both = Promise.withResolvers<void>();
  page.run = (jobId) => {
    if (jobs.push(jobId) === 2) both.resolve();
  };
  const exports = ["one", "two"].map((name) =>
    host.exportMp4(withSound(name), join(page.profile, `${name}.mp4`)).catch((e: Error) => e),
  );
  await both.promise;
  const drawing = host.renderFrame(withSound("still"), 0).catch((e: Error) => e);
  await vi.waitFor(() => expect(jobs).toHaveLength(3));
  const [a, b, still] = jobs as [number, number, number];
  const [first, second] = text(await page.sound(a, "one", 44, 3)) === "one" ? [a, b] : [b, a];
  expect(await page.sound(first, "one", 45, 2)).toMatchObject({
    size: 64,
    seconds: 10 / 8000,
    bytes: new Uint8Array(Buffer.from("ne")),
  });
  expect(text(await page.sound(second, "two", 44, 3))).toBe("two");
  // another job's sound, no job, a job that isn't an export, and nonsense
  expect(await page.sound(first, "two", 0, 3)).toEqual({ reason: "missing" });
  expect(await page.sound(first, "one", -1, 3)).toEqual({ reason: "read" });
  for (const id of [99, still, String(first), undefined])
    expect(await page.sound(id, "one", 0, 3)).toBeNull();
  const late = page.sound(first, "one", 0, 3);
  for (const jobId of jobs) page.says({ type: "fatal", jobId, message: "stopped" });
  await Promise.all([...exports, drawing]);
  expect(await late).toBeNull();
  expect(await page.sound(first, "one", 0, 3)).toBeNull();
});

it("tracks the current frame of a check", async () => {
  page.run = (jobId) => {
    page.says({ type: "loaded", jobId, components: {}, problems: [] });
    page.says({ type: "checked", jobId, frame: 0, clipErrors: [], ended: false });
    page.says({ type: "slow-draw", jobId, draw });
    page.gone();
  };
  await expect(
    host.checkFrames(scene, { first: 0, last: 2, until: 1e9 }, () => {}),
  ).rejects.toThrow(`clip "a' b" ("Rect") at frame 1`);
});

it("keeps a crashed component out of later jobs and exports, even in a new host", async () => {
  const input = { ...scene, dir: page.profile };
  const jobs: Array<string[]> = [];
  page.run = (jobId, job) => {
    if (!("skip" in job)) throw new Error("unexpected strip");
    jobs.push(job.skip);
    page.says({ type: "loaded", jobId, components: {}, problems: [] });
    if (jobs.length === 1) {
      page.says({ type: "slow-draw", jobId, draw });
      page.gone();
    } else if (job.type === "check") {
      // A worker can omit the placeholder's error. Main still knows what it disabled.
      page.says({ type: "checked", jobId, frame: 1, clipErrors: [], ended: true });
    } else page.says({ type: "fatal", jobId, message: "unexpected job" });
  };
  await expect(host.renderFrame(input, 1)).rejects.toThrow(/process gone/);
  expect(jobs).toEqual([[]]);
  await host.close();
  host = await start();
  const changed = structuredClone(input);
  const replacement = changed.json.tracks[0]?.clips[0];
  if (!replacement) throw new Error("missing test clip");
  replacement.id = "replacement";
  const checked = vi.fn();
  const check = (p: LoadedProject) =>
    host.checkFrames(p, { first: 1, last: 1, until: 1e9 }, checked);
  await check(changed);
  expect(jobs[1]).toEqual(["replacement"]);
  expect(checked.mock.calls[0]?.[1]).toMatchObject([
    { clipId: "replacement", component: "Rect", frame: 1, kind: "crashed" },
  ]);
  const out = join(page.profile, "out.mp4");
  writeFileSync(out, "keep");
  await expect(host.exportMp4(changed, out)).rejects.toMatchObject({
    name: "RenderBlockedError",
    problems: [
      expect.objectContaining({ code: "crashed", clipId: "replacement", severity: "error" }),
    ],
  });
  expect(readFileSync(out, "utf8")).toBe("keep");
  expect(existsSync(`${out}.partial`)).toBe(false);
  expect(jobs).toHaveLength(2);
  await check({ ...input, dir: join(page.profile, "other") });
  await check({ ...input, componentCode: "changed" });
  expect(jobs.slice(-2)).toEqual([[], []]);
});

it("a long-lived host releases old timeouts for the component a person retried in another process", async () => {
  const input = { ...structuredClone(scene), dir: page.profile };
  input.json.tracks[0]?.clips.push({
    id: "else",
    component: "Text",
    from: 1,
    duration: 2,
    props: { w: 1, h: 1 },
  });
  const jobs: string[][] = [];
  page.run = (jobId, job) => {
    if (job.type !== "check") throw new Error("unexpected job");
    jobs.push(job.skip);
    page.says({ type: "loaded", jobId, components: {}, problems: [] });
    if (jobs.length === 1) {
      page.says({ type: "skipped", jobId, clipId: draw.clipId });
      page.says({ type: "skipped", jobId, clipId: "else" });
    }
    if (jobs.length === 3) page.says({ type: "skipped", jobId, clipId: draw.clipId });
    page.says({ type: "checked", jobId, frame: 1, clipErrors: [], ended: true });
  };
  const check = () => host.checkFrames(input, { first: 1, last: 1, until: 1e9 }, () => {});
  await check();
  await check();
  expect(jobs[1]).toEqual([draw.clipId, "else"]);
  const other = new RenderRecovery(page.profile);
  const key = recoveryFile(input.dir, input.componentCode ?? "");
  other.lost(key, draw);
  const held = other.read(key);
  if (!held) throw new Error("missing hold");
  expect(other.retry(key, held.revision, draw.component)?.crashes).toEqual([]);
  await check();
  expect(jobs[2]).toEqual(["else"]);
  // A later timeout is a fresh failure. An unrelated write cannot release it.
  other.lost(key, undefined);
  expect(other.retry(key, held.revision)).toBeUndefined();
  await check();
  expect(jobs[3]).toEqual(["else", draw.clipId]);
  // A new crash still blocks export and requires a new human action.
  other.lost(key, draw);
  await expect(host.exportMp4(input, join(page.profile, "result.mp4"))).rejects.toMatchObject({
    name: "RenderBlockedError",
    problems: [expect.objectContaining({ code: "crashed" })],
  });
  const again = other.read(key);
  if (!again) throw new Error("missing hold");
  expect(other.retry(key, again.revision)?.crashes).toEqual([]);
  await check();
  expect(jobs[4]).toEqual([]);
});

it("the palette retries a Preview timeout and an older host timeout without a crash", async () => {
  const input = { ...scene, dir: page.profile };
  const jobs: string[][] = [];
  const delayed = Promise.withResolvers<() => void>();
  page.run = (jobId, job) => {
    if (job.type !== "check") throw new Error("unexpected job");
    page.says({ type: "loaded", jobId, components: {}, problems: [] });
    const finish = () => {
      if (!job.skip.length) page.says({ type: "skipped", jobId, clipId: draw.clipId });
      page.says({ type: "checked", jobId, frame: 1, clipErrors: [], ended: true });
    };
    if (jobId === 1) return delayed.resolve(finish);
    jobs.push(job.skip);
    finish();
  };
  const check = () => host.checkFrames(input, { first: 1, last: 1, until: 1e9 }, () => {});
  const storage = new RenderRecovery(page.profile);
  const preview = new PreviewRecovery(storage, vi.fn());
  const load = preview.attach({
    reason: "open",
    dir: input.dir,
    name: "test",
    problems: [],
    changed: [],
    load: { project: input.json, componentCode: "", assets: [] },
  }).load;
  const older = check();
  const finishOlder = await delayed.promise;
  await check();
  await check();
  const file = recoveryFile(input.dir, "");
  expect(storage.read(file)).toBeUndefined();
  expect(jobs).toEqual([[], [draw.clipId]]);
  const retry = () => preview.retry(load?.previewId, undefined, { timedOut: draw.clipId });
  expect(retry()).toBe(true);
  expect(storage.read(file)).toMatchObject({ crashes: [], unknown: 0 });
  await check();
  // A job from before the retry finishes last. Its timeout cannot replace a fresh one.
  finishOlder();
  await older;
  expect(retry()).toBe(false);
  await check();
  expect(jobs.slice(2)).toEqual([[], [draw.clipId]]);
});

it("gives the requested frame and last verified loading file for a loss before drawing", async () => {
  page.run = (jobId) => {
    page.says({ type: "loading", file: "components/A.ts", jobId });
    page.gone();
  };
  await expect(
    host.renderFrame({ ...scene, componentFiles: ["components/A.ts"] }, 1),
  ).rejects.toThrow(/frame 1.*components\/A\.ts/);
});

it("bounds unknown renderer losses, without treating a forged name as a crash", async () => {
  let jobs = 0;
  page.run = (jobId) => {
    jobs++;
    page.says({ type: "loaded", jobId, components: {}, problems: [] });
    page.says({ type: "slow-draw", jobId, draw: { ...draw, component: "other" } });
    page.gone();
  };
  for (let n = 0; n < 2; n++)
    await expect(host.renderFrame(scene, 1)).rejects.toThrow(/process gone/);
  await expect(host.renderFrame(scene, 1)).rejects.toMatchObject({ name: "RenderBlockedError" });
  expect(jobs).toBe(2);
});

it.each([
  ["outside the clip", 0, null],
  ["watchdog restart", 1, { type: "skipped", clipId: draw.clipId }],
  ["frame finished", 1, { type: "checked", frame: 1, clipErrors: [], ended: false }],
] as const)("ignores a check's irrelevant notice (%s)", async (_, first, next) => {
  page.run = (jobId) => {
    page.says({ type: "loaded", jobId, components: {}, problems: [] });
    page.says({ type: "slow-draw", jobId, draw: { ...draw, frame: first } });
    if (next) page.says({ ...next, jobId });
    page.gone();
  };
  await expect(host.checkFrames(scene, { first, last: 2, until: 1e9 }, () => {})).rejects.toThrow(
    "render host process gone (killed); the job was not completed",
  );
});

it("each cause gets its own report", async () => {
  const causes = [
    "rendering made no progress for 30000 ms while loading the project",
    "rendering made no progress for 30000 ms while encoding the PNG",
    "render worker failed to start: unknown error",
    "Cannot read properties of undefined (reading 'width')",
    "OffscreenCanvas 2D context unavailable",
  ];
  expect(await reported(...causes, ...causes)).toEqual(causes);
});

it("one cause whose message holds a number, a path or a temporary name gets one report", async () => {
  const same = (n: number) => [
    `no picture of frame ${n}`,
    `can't read /tmp/kinetic-${"abc"[n]}xQ/image.png`,
    `can't open C:\\Temp\\${"abc"[n]}xQ\\image.png`,
    `can't load blob:kinetic-host://host/${"abc"[n]}f-0${n}`,
  ];
  expect(await reported(...same(0), ...same(1), ...same(2))).toEqual(same(0));
});

it("a reply built from shared references fails its job, never walked (#78)", async () => {
  const shared = countedShared(SHARED_LEVELS);
  page.message = "x";
  page.extra = { problems: [{ code: "x", message: "y", junk: shared.value }] };
  const error = await host.renderFrame(project, 0).catch((e: unknown) => e);
  expect(shared.reads()).toBeLessThan(1000);
  expect(error).toMatchObject({ message: "The render worker sent a reply too large to use" });
});

it("typed arrays in a reply count what JSON would write of them (#78)", async () => {
  page.message = "x";
  const many = structuredClone(Array(1000).fill(new Uint8Array(1e6)));
  page.extra = { problems: [{ code: "x", message: "y", junk: many }] };
  const error = await host.renderFrame(project, 0).catch((e: unknown) => e);
  expect(error).toMatchObject({ message: "The render worker sent a reply too large to use" });
});

it("a frame's PNG counts its bytes, so a large picture still arrives", async () => {
  const png = new Uint8Array(8 * 1024 * 1024);
  png.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 16, 0, 0, 0, 16]);
  page.extra = { type: "frame", png, clipErrors: [], bounds: {} };
  expect((await host.renderFrame(project, 0)).png.byteLength).toBe(png.byteLength);
});

it("checks the picture size again in main", async () => {
  const png = Uint8Array.of(
    137,
    80,
    78,
    71,
    13,
    10,
    26,
    10,
    0,
    0,
    0,
    13,
    73,
    72,
    68,
    82,
    0,
    0,
    0,
    16,
    0,
    0,
    0,
    15,
  );
  page.extra = { type: "frame", png, clipErrors: [], bounds: {} };
  await expect(host.renderFrame(project, 1)).rejects.toThrow("invalid picture");
});

async function failedExport(
  run: (id: number) => void,
  expected: RegExp,
  input: LoadedProject = project,
) {
  const dir = mkdtempSync(join(tmpdir(), "kinetic-export-"));
  const out = join(dir, "out.mp4");
  writeFileSync(out, "keep");
  page.run = (jobId) => {
    page.says({ type: "loaded", jobId, problems: [], components: {} });
    run(jobId);
  };
  try {
    await expect(host.exportMp4({ ...input, dir }, out)).rejects.toThrow(expected);
    expect(readFileSync(out, "utf8")).toBe("keep");
    expect(existsSync(`${out}.partial`)).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const progress = (jobId: number) => page.says({ type: "progress", jobId, done: 1, total: 1 });
const done = (jobId: number) => page.says({ type: "done", jobId, frames: 1, clipErrors: [] });

const forExport = () => ({ ...project, dir: page.profile });
it.each([[], [0, 0], [1], [-1], [0.5], [Number.NaN]].map((frames) => ({ frames })))(
  "refuses an invalid export selection before writing ($frames)",
  async ({ frames }) => {
    const out = join(page.profile, "out.mp4");
    page.run = vi.fn((jobId) => page.says({ type: "fatal", jobId, message: "Started an export" }));
    await expect(
      host.exportMp4(forExport(), out, undefined, undefined, undefined, frames),
    ).rejects.toThrow();
    expect(page.run).not.toHaveBeenCalled();
    expect(existsSync(`${out}.partial`)).toBe(false);
  },
);

it.each([
  [-1, 1],
  [2, 1],
  [0, 3],
  [3, 3],
  [0.5, 1],
])("never starts an export of a range the project hasn't got (%d to %d)", async (first, last) => {
  const out = join(page.profile, "out.mp4");
  page.run = vi.fn();
  const range = { first, last };
  const input = { ...scene, dir: page.profile };
  await expect(
    host.exportMp4(input, out, undefined, undefined, undefined, undefined, range),
  ).rejects.toThrow("range");
  expect(page.run).not.toHaveBeenCalled();
  expect(existsSync(`${out}.partial`)).toBe(false);
});

const paired = layoutOf(2, { width: 16, height: 16 }, 2);
const drawn = new Uint8Array(paired.width * paired.height * 4);
function stripBytes() {
  const png = Buffer.alloc(24);
  png.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  png.writeUInt32BE(paired.width, 16);
  png.writeUInt32BE(paired.height, 20);
  return png;
}

function comparisonPage(
  compare: (job: Extract<HostJob, { type: "compare" }>) => Promise<void>,
  pixels: Uint8Array | undefined = drawn,
  prints?: Uint8Array,
) {
  page.run = async (jobId, job) => {
    if (job.type === "compare") return compare(job);
    page.says({ type: "loaded", jobId, components: {}, problems: [] });
    await page.chunk(jobId, 0, Buffer.from("video"));
    progress(jobId);
    page.says({ type: "done", jobId, frames: 1, clipErrors: [], drawn: pixels, prints });
  };
}

/** The print of the one frame drawn. */
const printed = new Uint8Array(PRINT_BYTES).fill(90);

it.each([
  // the rule itself: frame-prints.test.ts (one frame has no step to compare)
  { decoded: printed, unlike: [] },
])("checks every frame of the file against its print ($unlike)", async ({ decoded, unlike }) => {
  const out = join(page.profile, "out.mp4");
  vi.spyOn(mp4, "checkMp4").mockResolvedValue();
  let request: Extract<HostJob, { type: "compare" }> | undefined;
  comparisonPage(
    async (job) => {
      request = job;
      await page.sample(job.jobId, 0, 5);
      page.says({ type: "strip", jobId: job.jobId, png: null, prints: decoded });
    },
    undefined,
    printed,
  );
  const result = await host.exportMp4(forExport(), out);
  expect(request).toMatchObject({ every: true });
  expect(request).not.toHaveProperty("pairs");
  expect(result).toMatchObject({
    unlikeFrames: unlike,
    video: { width: 16, height: 16, fps: 30, total: 1, bytes: 5 },
  });
  expect(result).not.toHaveProperty("comparison");
  expect(diagLog).toHaveBeenCalledWith("info", "export frame check", {
    frames: 1,
    ms: expect.any(Number),
    unlike: unlike.length,
    drift: 0,
  });
  expect(readFileSync(out, "utf8")).toBe("video");
});

it.each([
  [5, 10],
  [11, 11],
  [0, 0],
  [0, 11],
])("exports frames %i to %i as a file of exactly that many frames", async (first, last) => {
  const settings = { ...scene.json.settings, durationFrames: 12 };
  const input = { ...scene, dir: page.profile, json: { ...scene.json, settings } };
  const out = join(page.profile, "out.mp4");
  const total = last - first + 1;
  const check = vi.spyOn(mp4, "checkMp4").mockResolvedValue();
  const jobs: HostJob[] = [];
  const compared = layoutOf(2, { width: 16, height: 16 }, 2);
  page.run = async (jobId, job) => {
    jobs.push(job);
    if (job.type === "compare") {
      await page.sample(jobId, 0, 5);
      // the last frame of the file isn't as drawn
      const decoded = new Uint8Array(total * PRINT_BYTES).fill(90);
      if (total > 1) decoded.fill(250, (total - 1) * PRINT_BYTES);
      return page.says({ type: "strip", jobId, png: stripBytes(), prints: decoded });
    }
    page.says({ type: "loaded", jobId, components: {}, problems: [] });
    await page.chunk(jobId, 0, Buffer.from("video"));
    for (let done = 1; done <= total; done++) page.says({ type: "progress", jobId, done, total });
    const prints = new Uint8Array(total * PRINT_BYTES).fill(90);
    const drawn = new Uint8Array(compared.width * compared.height * 4);
    page.says({ type: "done", jobId, frames: total, clipErrors: [], drawn, prints });
  };
  const range = { first, last };
  const told = vi.fn();
  const r = await host.exportMp4(input, out, told, undefined, undefined, [last], range);
  const video = { width: 16, height: 16, fps: 30, total };
  expect(jobs).toMatchObject([
    { type: "export", first, video, load: { project: input.json }, pairs: { frames: [last] } },
    { type: "compare", first, video, pairs: { frames: [last] } },
  ]);
  expect(check.mock.calls.every(([, , spec]) => spec.total === total)).toBe(true);
  expect(told).toHaveBeenLastCalledWith(total, total);
  // by the project's numbers, as clip errors and the pairs
  expect(r).toMatchObject({ video, unlikeFrames: total > 1 ? [last] : [] });
});

it("refuses to compare a frame outside the range", async () => {
  page.run = vi.fn();
  const input = { ...scene, dir: page.profile };
  const out = join(page.profile, "out.mp4");
  for (const frame of [0, 2])
    await expect(
      host.exportMp4(input, out, undefined, undefined, undefined, [frame], { first: 1, last: 1 }),
    ).rejects.toThrow("within the export");
  expect(page.run).not.toHaveBeenCalled();
});

it("decodes only the chosen frames of a video too long to check every frame", async () => {
  const out = join(page.profile, "out.mp4");
  vi.spyOn(mp4, "checkMp4").mockResolvedValue();
  let request: Extract<HostJob, { type: "compare" }> | undefined;
  comparisonPage(
    async (job) => {
      request = job;
      await page.sample(job.jobId, 0, 5);
      page.says({ type: "strip", jobId: job.jobId, png: stripBytes() });
    },
    drawn,
    printed,
  );
  const reads = EXPORT_READS.reads;
  EXPORT_READS.reads = 1;
  try {
    const result = await host.exportMp4(forExport(), out, undefined, undefined, undefined, [0]);
    expect(request).toMatchObject({ every: false, pairs: { frames: [0] } });
    expect(result).toMatchObject({ comparison: expect.any(Uint8Array), unlikeFrames: null });
    expect(diagLog).toHaveBeenCalledWith("warn", "export frame check unavailable", {
      error: expect.stringContaining("too large"),
    });
  } finally {
    EXPORT_READS.reads = reads;
  }
});

it("starts no decode when a video too long to check has no chosen frames", async () => {
  const out = join(page.profile, "out.mp4");
  vi.spyOn(mp4, "checkMp4").mockResolvedValue();
  const compare = vi.fn(async () => {});
  comparisonPage(compare, undefined, printed);
  const reads = EXPORT_READS.reads;
  EXPORT_READS.reads = 1;
  try {
    const result = await host.exportMp4(forExport(), out);
    expect(compare).not.toHaveBeenCalled();
    expect(result.unlikeFrames).toBeNull();
    expect(readFileSync(out, "utf8")).toBe("video");
  } finally {
    EXPORT_READS.reads = reads;
  }
});

it.each(["no prints back", "touched", "decoder error"])(
  "saves the video unchecked on %s",
  async (fault) => {
    const out = join(page.profile, "out.mp4");
    vi.spyOn(mp4, "checkMp4").mockResolvedValue();
    comparisonPage(
      async ({ jobId }) => {
        await page.sample(jobId, 0, 5);
        if (fault === "decoder error")
          return page.says({ type: "fatal", jobId, message: "failed" });
        if (fault === "touched") utimesSync(`${out}.partial`, 1, 1);
        page.says({
          type: "strip",
          jobId,
          png: null,
          ...(fault === "touched" ? { prints: printed } : {}),
        });
      },
      undefined,
      printed,
    );
    const result = await host.exportMp4(forExport(), out);
    expect(result.unlikeFrames).toBeNull();
    expect(diagLog).toHaveBeenCalledWith("warn", "export frame check unavailable", {
      error: expect.stringMatching(/decoded|touched|failed/),
    });
    expect(readFileSync(out, "utf8")).toBe("video");
  },
);

it("still tells the frames found unlike the drawn ones when the file is touched afterwards", async () => {
  const total = 12;
  const settings = { ...scene.json.settings, durationFrames: total };
  const input = { ...scene, dir: page.profile, json: { ...scene.json, settings } };
  const out = join(page.profile, "out.mp4");
  vi.spyOn(mp4, "checkMp4").mockResolvedValue();
  const prints = new Uint8Array(total * PRINT_BYTES).fill(90);
  page.run = async (jobId, job) => {
    if (job.type === "compare") {
      await page.sample(jobId, 0, 5);
      const decoded = prints.slice().fill(250, (total - 1) * PRINT_BYTES);
      utimesSync(`${out}.partial`, 1, 1);
      return page.says({ type: "strip", jobId, png: null, prints: decoded });
    }
    page.says({ type: "loaded", jobId, components: {}, problems: [] });
    await page.chunk(jobId, 0, Buffer.from("video"));
    for (let done = 1; done <= total; done++) page.says({ type: "progress", jobId, done, total });
    page.says({ type: "done", jobId, frames: total, clipErrors: [], prints });
  };
  expect((await host.exportMp4(input, out)).unlikeFrames).toEqual([total - 1]);
});

it("gives only the checked video range to a separate comparison job before the final approval", async () => {
  const out = join(page.profile, "out.mp4");
  const order: string[] = [];
  vi.spyOn(mp4, "checkMp4").mockImplementation(async () => {
    order.push("check");
  });
  let request: Extract<HostJob, { type: "compare" }> | undefined;
  let samples: (Uint8Array | null)[] = [];
  let wrote = true;
  const png = stripBytes();
  comparisonPage(async (job) => {
    request = job;
    order.push("compare");
    samples = [await page.sample(job.jobId - 1, 0, 1), await page.sample(job.jobId, 1, 4)];
    wrote = await page.chunk(job.jobId, 0, Uint8Array.of(0));
    page.says({ type: "strip", jobId: job.jobId, png });
  });
  const frames = [0];
  const exporting = host.exportMp4(
    forExport(),
    out,
    undefined,
    undefined,
    async () => {
      order.push("approve");
      return "new";
    },
    frames,
  );
  frames.push(42);
  const result = await exporting;
  expect(order).toEqual(["check", "compare", "approve", "check"]);
  expect(request).toMatchObject({
    size: 5,
    pairs: { frames: [0], width: paired.width, height: paired.height },
  });
  expect(request).not.toHaveProperty("load");
  expect(request).not.toHaveProperty("out");
  expect(samples.map((s) => s && Array.from(s))).toEqual([null, Array.from(Buffer.from("ideo"))]);
  expect(wrote).toBe(false);
  expect(await page.sample(request?.jobId ?? 0, 0, 1)).toBeNull();
  expect(result.comparison).toEqual(new Uint8Array(png));
  expect(readFileSync(out, "utf8")).toBe("video");
});

/** A PNG's first bytes for a picture of this size, `bytes` long. */
function pngOf({ width, height }: { width: number; height: number }, bytes = 24) {
  const png = Buffer.alloc(bytes);
  png.set(stripBytes());
  png.writeUInt32BE(width, 16);
  png.writeUInt32BE(height, 20);
  return png;
}
const fullBytes = (bytes?: number) => pngOf({ width: 16, height: 16 }, bytes);
const MiB = 1024 * 1024;

/** A page that gives each compared frame at full size as `full` says. `sent` runs once an export's
    pictures are all sent, before its comparison ends. */
function fullPage(
  full: (side: "drawn" | "decoded", frame: number) => Uint8Array | undefined,
  sent = async (_jobId: number) => {},
) {
  vi.spyOn(mp4, "checkMp4").mockResolvedValue();
  page.run = async (jobId, job) => {
    if ((job.type !== "export" && job.type !== "compare") || !job.pairs) return;
    const { pairs, video } = job;
    const send = (side: "drawn" | "decoded") => {
      for (const frame of pairs.frames) {
        const png = full(side, frame);
        if (png) page.says({ type: "full", jobId, frame, png });
      }
      // not asked for
      page.says({ type: "full", jobId, frame: 99, png: fullBytes() });
    };
    if (job.type === "compare") {
      await page.sample(jobId, 0, 5);
      send("decoded");
      await sent(jobId);
      page.says({ type: "strip", jobId, png: pngOf(pairs) });
      return;
    }
    page.says({ type: "loaded", jobId, components: {}, problems: [] });
    await page.chunk(jobId, 0, Buffer.from("video"));
    send("drawn");
    for (let done = 1; done <= video.total; done++)
      page.says({ type: "progress", jobId, done, total: video.total });
    const pixels = new Uint8Array(pairs.width * pairs.height * 4);
    page.says({ type: "done", jobId, frames: video.total, clipErrors: [], drawn: pixels });
  };
}

/** Exports three frames with a comparison of `frames`: the video and the smaller pairs are always there. */
async function exportFull(frames: number[], name = "out.mp4") {
  const input = { ...structuredClone(scene), dir: page.profile };
  const out = join(page.profile, name);
  const result = await host.exportMp4(input, out, undefined, undefined, undefined, frames);
  expect(readFileSync(out, "utf8")).toBe("video");
  expect(result.comparison).toBeInstanceOf(Uint8Array);
  return result.full;
}

it("keeps both sides of the pairs at full size", async () => {
  const picture = (side: string, frame: number) =>
    new Uint8Array(fullBytes((side === "drawn" ? 30 : 40) + frame));
  fullPage(picture);
  expect(await exportFull([0, 2])).toEqual({
    width: 16,
    height: 16,
    pairs: [0, 2].map((f) => ({ drawn: picture("drawn", f), decoded: picture("decoded", f) })),
  });
});

it.each([
  ["of another size", stripBytes()],
  ["that never came", undefined],
])(
  "keeps no pairs at full size with a picture %s, and the same frames can be asked again",
  async (_, bad) => {
    fullPage((side, frame) => (side === "decoded" && frame === 1 ? bad : fullBytes()));
    const full = { why: "lost", again: [0, 1] };
    expect(await exportFull([0, 1])).toEqual(full);
    expect(diagLog).toHaveBeenCalledWith("warn", "export comparison: not kept at full size", full);
    fullPage(() => fullBytes());
    expect(await exportFull(full.again)).toHaveProperty("pairs");
  },
);

it.each([
  ["three pairs over the limit together", [30, 30, 30], [0, 1]],
  ["one picture over the size of a reply", [1, 33, 1], [0, 2]],
  ["only pictures over the size of a reply", [33, 33, 33], []],
])("names the frames that fit when they are too large: %s", async (_, sizes, again) => {
  fullPage((_, frame) => fullBytes((sizes[frame] as number) * MiB));
  const full = await exportFull([0, 1, 2]);
  expect(full).toEqual({ why: "large", again });
  if (again.length) expect(await exportFull(again)).toHaveProperty("pairs");
});

it("says that one frame alone is too large, never to give fewer", async () => {
  fullPage((side) => fullBytes(side === "decoded" ? MAX_REPLY_BYTES + 1 : 24));
  expect(await exportFull([0])).toEqual({ why: "large", again: [] });
});

it("holds one limit for all exports that run at the same time, and frees it after each", async () => {
  // 60 MiB each side: one export fits, two don't
  const each = (MAX_FULL_BYTES * 60) / 128 / 3;
  const allSent = Promise.withResolvers<void>();
  let waiting = 0;
  fullPage(
    () => fullBytes(each),
    async () => {
      if (++waiting === 3) allSent.resolve();
      await allSent.promise;
    },
  );
  const names = ["a.mp4", "b.mp4", "c.mp4"];
  const full = await Promise.all(names.map((name) => exportFull([0, 1, 2], name)));
  expect(full.filter((f) => f && "pairs" in f).length).toBe(1);
  const busy = full.find((f) => f && "why" in f);
  expect(busy).toEqual({ why: "busy", again: [0, 1, 2] });
  // a failed export frees its room too
  const input = { ...structuredClone(scene), dir: page.profile };
  vi.spyOn(mp4, "checkMp4").mockRejectedValueOnce(new Error("bad video"));
  await expect(
    host.exportMp4(input, join(page.profile, "d.mp4"), undefined, undefined, undefined, [0, 1, 2]),
  ).rejects.toThrow("bad video");
  expect(await exportFull([0, 1, 2])).toHaveProperty("pairs");
});

it("gives a comparison a second more for each pair", async () => {
  await host.close();
  host = await RenderHost.start({
    diagnostics: { log: diagLog, reportCrash } as never,
    stallTimeoutMs: 100,
  });
  const timers = vi.spyOn(globalThis, "setTimeout");
  const limit = (ms: number) => timers.mock.calls.find(([, delay]) => delay === ms)?.[0];
  fullPage(() => fullBytes());
  expect(await exportFull([0, 1])).toHaveProperty("pairs");
  expect(limit(2100)).toBeDefined();
  expect(limit(1100)).toBeUndefined();
  // one pair: its time is up before the page answers
  fullPage(
    () => fullBytes(),
    async () => limit(1100)?.(),
  );
  await expect(exportFull([0])).rejects.toThrow();
  expect(diagLog).toHaveBeenCalledWith("warn", "export comparison unavailable", {
    error: "The comparison took too long",
    compareAgain: true,
  });
});

it.each(["bad pixels", "marker", "short picture", "decoder error", "no read"])(
  "keeps a verified export and reports its unavailable comparison on %s",
  async (fault) => {
    const out = join(page.profile, "out.mp4");
    vi.spyOn(mp4, "checkMp4").mockResolvedValue();
    const compare = vi.fn(async ({ jobId }: Extract<HostJob, { type: "compare" }>) => {
      if (fault !== "no read") await page.sample(jobId, 0, fault === "marker" ? 6 : 5);
      if (fault === "decoder error") page.says({ type: "fatal", jobId, message: "failed" });
      else
        page.says({
          type: "strip",
          jobId,
          png: fault === "short picture" ? Uint8Array.of(0) : stripBytes(),
        });
    });
    comparisonPage(compare, fault === "bad pixels" ? drawn.subarray(1) : drawn);
    const result = await host.exportMp4(forExport(), out, undefined, undefined, undefined, [0]);
    expectNoComparison(
      result,
      false,
      fault === "decoder error"
        ? "failed"
        : expect.stringMatching(/size|unavailable|picture|Incomplete/),
    );
    expect(compare).toHaveBeenCalledTimes(fault === "bad pixels" ? 0 : 1);
    expect(readFileSync(out, "utf8")).toBe("video");
  },
);

it.each(["touched", "page gone"])(
  "saves the video and says that another try may help (%s)",
  async (fault) => {
    const out = join(page.profile, "out.mp4");
    vi.spyOn(mp4, "checkMp4").mockResolvedValue();
    comparisonPage(async ({ jobId }) => {
      await page.sample(jobId, 0, 5);
      if (fault === "page gone") return page.gone();
      utimesSync(`${out}.partial`, 1, 1);
      page.says({ type: "strip", jobId, png: stripBytes() });
    });
    const result = await host.exportMp4(forExport(), out, undefined, undefined, undefined, [0]);
    expectNoComparison(result, true, expect.stringMatching(/touched|process gone/));
    expect(readFileSync(out, "utf8")).toBe("video");
  },
);

it("never starts decoding a malformed export", async () => {
  const out = join(page.profile, "out.mp4");
  const compare = vi.fn(async () => {});
  comparisonPage(compare);
  await expect(
    host.exportMp4(forExport(), out, undefined, undefined, undefined, [0]),
  ).rejects.toThrow(/failed its own check/);
  expect(compare).not.toHaveBeenCalled();
  expect(existsSync(out)).toBe(false);
});

it("does not let comparison pixels displace an otherwise valid completion reply", async () => {
  const out = join(page.profile, "out.mp4");
  vi.spyOn(mp4, "checkMp4").mockResolvedValue();
  const compare = vi.fn(async () => {});
  comparisonPage(compare, new Uint8Array(MAX_REPLY_BYTES));
  const result = await host.exportMp4(forExport(), out, undefined, undefined, undefined, [0]);
  expectNoComparison(result, true, "The drawn frames didn't arrive");
  expect(compare).not.toHaveBeenCalled();
  expect(readFileSync(out, "utf8")).toBe("video");
});

it("always releases the sample grant when decoding times out", async () => {
  const entered = Promise.withResolvers<number>();
  const out = join(page.profile, "out.mp4");
  vi.spyOn(mp4, "checkMp4").mockResolvedValue();
  comparisonPage(async ({ jobId }) => entered.resolve(jobId));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const exporting = host.exportMp4(forExport(), out, undefined, undefined, undefined, [0]);
    const id = await entered.promise;
    const result = await fakeTimeIo().run(exporting, 60_000);
    expectNoComparison(result, true, "The comparison took too long");
    expect(await page.sample(id, 0, 1)).toBeNull();
    expect(readFileSync(out, "utf8")).toBe("video");
  } finally {
    vi.useRealTimers();
  }
});

it("refuses a strip that races a failed read after a good read", async () => {
  const out = join(page.profile, "out.mp4");
  vi.spyOn(mp4, "checkMp4").mockResolvedValue();
  comparisonPage(async ({ jobId }) => {
    await page.sample(jobId, 0, 1);
    const invalid = page.sample(jobId, 4, 2);
    page.says({ type: "strip", jobId, png: stripBytes() });
    await invalid;
  });
  expect(
    (await host.exportMp4(forExport(), out, undefined, undefined, undefined, [0])).comparison,
  ).toBeNull();
  expect(readFileSync(out, "utf8")).toBe("video");
});

it("revokes a read immediately if canceled at the start of comparison", async () => {
  const out = join(page.profile, "out.mp4");
  const ac = new AbortController();
  vi.spyOn(mp4, "checkMp4").mockResolvedValue();
  const reply = Promise.withResolvers<Uint8Array | null>();
  comparisonPage(async ({ jobId }) => {
    ac.abort();
    reply.resolve(await page.sample(jobId, 0, 1));
    page.says({ type: "strip", jobId, png: stripBytes() });
  });
  await expect(
    host.exportMp4(forExport(), out, undefined, ac.signal, undefined, [0]),
  ).rejects.toMatchObject({ name: "AbortError" });
  // so that a cancel also stops the check
  expect(vi.mocked(mp4.checkMp4).mock.lastCall?.[3]).toEqual({ signal: ac.signal });
  expect(await reply.promise).toBeNull();
  expect(existsSync(out)).toBe(false);
});

it("keeps the handle until an interrupted range read settles and discards an early strip", async () => {
  const out = join(page.profile, "out.mp4");
  const read = Promise.withResolvers<void>();
  let finished = false;
  vi.spyOn(mp4, "checkMp4")
    .mockResolvedValue()
    .mockImplementationOnce(async (file) => {
      vi.spyOn(file, "read").mockImplementationOnce(async () => {
        await read.promise;
        finished = true;
        throw new Error("read failed");
      });
    });
  comparisonPage(async ({ jobId }) => {
    const pending = page.sample(jobId, 0, 1);
    page.says({ type: "strip", jobId, png: stripBytes() });
    setImmediate(() => read.resolve());
    await pending;
  });
  const result = await host.exportMp4(
    forExport(),
    out,
    undefined,
    undefined,
    async () => {
      expect(finished).toBe(true);
      return "new";
    },
    [0],
  );
  expect(result.comparison).toBeNull();
  expect(readFileSync(out, "utf8")).toBe("video");
});

it("cancels publication while comparing even when a picture arrives late", async () => {
  const ac = new AbortController();
  const out = join(page.profile, "out.mp4");
  vi.spyOn(mp4, "checkMp4").mockResolvedValue();
  comparisonPage(async ({ jobId }) => {
    await page.sample(jobId, 0, 5);
    ac.abort();
    page.says({ type: "strip", jobId, png: stripBytes() });
  });
  await expect(
    host.exportMp4(forExport(), out, undefined, ac.signal, undefined, [0]),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(existsSync(out)).toBe(false);
  expect(existsSync(`${out}.partial`)).toBe(false);
});

it("reports the active export frame and discards its partial", async () => {
  await failedExport(
    (jobId) => {
      page.says({ type: "progress", jobId, done: 1, total: 3 });
      page.says({ type: "slow-draw", jobId, draw });
      page.gone();
    },
    /clip "a' b" \("Rect"\) at frame 1/,
    scene,
  );
});

it.each([0, 1])(
  "names the project's frame when the page dies in a range, %i drawn",
  async (done) => {
    page.run = (jobId) => {
      page.says({ type: "loaded", jobId, components: {}, problems: [] });
      if (done) page.says({ type: "progress", jobId, done, total: 2 });
      page.says({ type: "slow-draw", jobId, draw: { ...draw, frame: 1 + done } });
      page.gone();
    };
    const input = { ...scene, dir: page.profile };
    const out = join(page.profile, "out.mp4");
    await expect(
      host.exportMp4(input, out, undefined, undefined, undefined, undefined, { first: 1, last: 2 }),
    ).rejects.toThrow(`clip "a' b" ("Rect") at frame ${1 + done}`);
  },
);

it("checks for a crash in another process before publishing the completed video", async () => {
  const input = { ...scene, dir: page.profile };
  const memory = new RenderRecovery(page.profile);
  const out = join(page.profile, "old.mp4");
  writeFileSync(out, "keep");
  page.run = async (jobId) => {
    page.says({ type: "loaded", jobId, components: {}, problems: [] });
    await page.chunk(jobId, 0, Buffer.from("test output"));
    for (let done = 1; done <= 3; done++) page.says({ type: "progress", jobId, done, total: 3 });
    page.says({ type: "done", jobId, frames: 3, clipErrors: [] });
  };
  const check = vi.fn(async () => {
    memory.lost(recoveryFile(input.dir, ""), draw);
    return "replace" as const;
  });
  await expect(host.exportMp4(input, out, undefined, undefined, check)).rejects.toMatchObject({
    name: "RenderBlockedError",
    problems: [expect.objectContaining({ code: "crashed", clipId: draw.clipId })],
  });
  expect(check).toHaveBeenCalledOnce();
  expect(readFileSync(out, "utf8")).toBe("keep");
  expect(existsSync(`${out}.partial`)).toBe(false);
});

it("rejects unexpected or repeated progress and premature completion", async () => {
  await failedExport(
    (jobId) => page.says({ type: "progress", jobId, done: 1, total: 2 }),
    /progress/,
  );
  await failedExport((jobId) => {
    progress(jobId);
    progress(jobId);
  }, /progress/);
  await failedExport(done, /ended/);
  await failedExport((jobId) => {
    progress(jobId);
    page.says({ type: "done", jobId, frames: 0, clipErrors: [] });
  }, /ended/);
});
it("blocks a load error even if the page then claims completion", async () => {
  await failedExport((jobId) => {
    page.says({
      type: "loaded",
      jobId,
      components: {},
      problems: [{ code: "component-build", severity: "error", message: "bad file", path: [] }],
    });
    progress(jobId);
    done(jobId);
  }, /cannot be rendered/);
});
it("checks the bytes behind even a complete frame count", async () => {
  await failedExport(async (jobId) => {
    await page.chunk(jobId, 0, Buffer.from("incomplete file"));
    progress(jobId);
    done(jobId);
  }, /failed its own check/);
});
it("stops invalid positional writes", async () => {
  for (const position of [-1, 0.1, 128, Number.MAX_SAFE_INTEGER])
    await failedExport((jobId) => {
      void page.chunk(jobId, position, Buffer.from("data")).then(() => done(jobId));
    }, /chunk/);
  await failedExport((jobId) => {
    void page.chunk(jobId, 0, new Uint8Array(16 * 1024 * 1024 + 1));
  }, /chunk/);
});
it("waits for an outstanding write before discarding a premature completion", async () => {
  await failedExport((jobId) => {
    void page.chunk(jobId, 0, Buffer.alloc(1024));
    progress(jobId);
    done(jobId);
  }, /ended/);
});

it.each([
  ["EIO", /cannot write .*EIO/],
  ["ENOSPC", /export stopped: .*no room left \(ENOSPC\)/],
  ["EDQUOT", /export stopped: .*no room left \(EDQUOT\)/],
])("reports a disk error at the failed chunk (%s)", async (code, words) => {
  vi.spyOn(partial, "writeVideoChunk").mockRejectedValueOnce(
    Object.assign(new Error("disk"), { code }),
  );
  await failedExport((jobId) => {
    void page.chunk(jobId, 0, Buffer.alloc(8 * 1024 * 1024));
  }, words);
});

const freeSpace = (...answers: (number | undefined)[]) => {
  const free = vi.spyOn(space, "freeBytes");
  for (const n of answers) free.mockResolvedValueOnce(n);
  return free;
};
/** A page that writes one chunk and finishes. */
const wholePage = (told: (job: HostJob) => void = () => {}) => {
  vi.spyOn(mp4, "checkMp4").mockResolvedValue();
  comparisonPage(async () => {}, undefined);
  const run = page.run;
  page.run = (jobId, job) => {
    told(job);
    run?.(jobId, job);
  };
};

it("starts no export without room or an encoder, and makes no file", async () => {
  const out = join(page.profile, "out.mp4");
  writeFileSync(out, "keep");
  page.run = vi.fn();
  const claim = vi.spyOn(partial, "claimPartial");
  const refused = async (code: string) => {
    for (const start of [() => host.exportMp4(forExport(), out), check(out)])
      await expect(start()).rejects.toMatchObject({ refusal: { code } });
  };
  const check = (to?: string) => () => host.checkExport(forExport(), to);
  freeSpace(499e6, 499e6);
  await refused("export.noSpace");
  expect(page.tried).toEqual([]);
  page.encoder = { failed: true, errors: ["no", "no"] };
  freeSpace(1e12, 1e12);
  await refused("export.noEncoder");
  expect(claim).not.toHaveBeenCalled();
  expect(page.run).not.toHaveBeenCalled();
  expect(readFileSync(out, "utf8")).toBe("keep");
  // a place that may not be looked at yet: only the encoder is asked
  page.encoder = {};
  const free = freeSpace();
  free.mockClear();
  expect(await check()()).toEqual({ software: false });
  expect(free).not.toHaveBeenCalled();
});

/** `forExport`, with other settings. */
const sized = (settings: object) =>
  ({
    ...forExport(),
    json: { ...(project.json as object), settings: { ...scene.json.settings, ...settings } },
  }) as LoadedProject;

it("looks at no path through a name ending in .asar", async () => {
  const free = freeSpace();
  free.mockClear();
  const input = forExport();
  const out = join(input.dir, "x.asar", "out.mp4");
  await expect(host.checkExport(input, out)).rejects.toThrow(".asar");
  expect(free).not.toHaveBeenCalled();
});

it("refuses an odd size without trying an encoder", async () => {
  const out = join(page.profile, "out.mp4");
  await expect(host.exportMp4(sized({ width: 17 }), out)).rejects.toMatchObject({
    refusal: { code: "export.noEncoder", message: expect.stringContaining("even") },
  });
  expect(page.tried).toEqual([]);
});

it.each([undefined, { errors: ["slow", "slow"] }])(
  "exports as usual when neither space nor encoder is known (%j)",
  async (encoder) => {
    page.encoder = encoder;
    freeSpace(undefined);
    let job: HostJob | undefined;
    wholePage((j) => {
      job = j;
    });
    const r = await host.exportMp4(forExport(), join(page.profile, "out.mp4"));
    expect(r).not.toHaveProperty("space");
    expect(job).not.toHaveProperty("software");
  },
);

it("exports without the graphics hardware when only that works, and tells of short space", async () => {
  page.encoder = { software: true, errors: ["no"] };
  freeSpace(500e6, 500e6);
  const out = join(page.profile, "out.mp4");
  const video = { width: 16, height: 16, fps: 30, total: 2 };
  const input = { ...scene, dir: page.profile };
  expect(await host.checkExport(input, out, { first: 1, last: 2 })).toEqual({
    software: true,
    space: { free: 500e6, estimate: estimatedBytes(video) },
  });
  // the real size and rate, and of the range alone
  expect(page.tried).toEqual([video]);
  let job: HostJob | undefined;
  wholePage((j) => {
    job = j;
  });
  expect((await host.exportMp4(forExport(), out)).space).toMatchObject({ free: 500e6 });
  expect(job).toMatchObject({ type: "export", software: true });
});

const goneChild = (type: string) => {
  for (const f of page.childGone) f({}, { type });
};
it.each([{}, { software: true, errors: ["no"] }, { errors: ["slow", "slow"] }, undefined])(
  "asks the encoder once for a request that is looked at before and after a yes (%j)",
  async (encoder) => {
    page.encoder = encoder;
    const free = freeSpace();
    free.mockClear().mockResolvedValue(1e12);
    wholePage();
    const out = join(page.profile, "out.mp4");
    const software = encoder?.software === true;
    for (let look = 0; look < 2; look++)
      expect(await host.checkExport(forExport(), out)).toEqual({ software });
    const r = await host.exportMp4(forExport(), out);
    expect(r.software).toBe(software || undefined);
    expect(page.tried).toHaveLength(1);
    // the room is another matter each time
    expect(free).toHaveBeenCalledTimes(3);
    // and the next request asks anew
    await host.checkExport(forExport(), out);
    expect(page.tried).toHaveLength(2);
  },
);

it("keeps an encoder's answer only for that video, page and GPU process, and not for long", async () => {
  const look = async (tries: number, input = forExport()) => {
    page.tried = [];
    await host.checkExport(input, undefined);
    expect(page.tried).toHaveLength(tries);
  };
  await look(1);
  await look(0);
  goneChild("Utility");
  await look(0);
  for (const other of [{ width: 18 }, { height: 18 }, { fps: 60 }]) await look(1, sized(other));
  goneChild("GPU");
  await look(1);
  page.gone();
  await look(1);
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now + 9 * 60_000);
  await look(0);
  clock.mockReturnValue(now + 11 * 60_000);
  await look(1);
  clock.mockRestore();
  // a no is asked again each time: the fault may have passed
  goneChild("GPU");
  page.encoder = { failed: true, errors: ["no", "no"] };
  await expect(look(1)).rejects.toMatchObject({ refusal: { code: "export.noEncoder" } });
  page.encoder = {};
  await look(1);
  await host.close();
  expect(page.childGone.size).toBe(0);
});

it("doesn't keep an answer that a GPU process gave as it died", async () => {
  page.encoder = "hangs";
  const checking = host.checkExport(forExport(), undefined);
  await vi.waitFor(() => expect(page.tried).toHaveLength(1));
  goneChild("GPU");
  page.says({ type: "encoder", jobId: 1, software: true, errors: ["lost"] });
  expect(await checking).toEqual({ software: true });
  page.encoder = {};
  expect(await host.checkExport(forExport(), undefined)).toEqual({ software: false });
});

it.each([
  ["an export", (out: string, s: AbortSignal) => host.exportMp4(forExport(), out, undefined, s)],
  ["a check", (out: string, s: AbortSignal) => host.checkExport(forExport(), out, undefined, s)],
])("stops %s while the encoder is tried, and makes no file", async (_, start) => {
  page.encoder = "hangs";
  const claim = vi.spyOn(partial, "claimPartial");
  const stop = new AbortController();
  const out = join(page.profile, "out.mp4");
  const running = start(out, stop.signal);
  await vi.waitFor(() => expect(page.tried).toHaveLength(1));
  stop.abort();
  await expect(running).rejects.toMatchObject({ name: "AbortError" });
  expect(claim).not.toHaveBeenCalled();
  page.encoder = {};
  await host.checkExport(forExport(), out);
  expect(page.tried).toHaveLength(2);
});

it.each(["claim", "flush", "rename"])("says the drive is full at the %s", async (step) => {
  const full = Object.assign(new Error("disk"), { code: "ENOSPC" });
  const out = join(page.profile, "out.mp4");
  writeFileSync(out, "keep");
  const { claimPartial } = partial;
  vi.spyOn(partial, "claimPartial").mockImplementation(async (to, o) => {
    if (step === "claim") throw full;
    const rename = async (a: string, b: string) => {
      if (b === to) throw full;
      renameSync(a, b);
    };
    const claimed = await claimPartial(to, step === "rename" ? { ...o, rename } : o);
    if (step === "flush") vi.spyOn(claimed.handle, "sync").mockRejectedValue(full);
    return claimed;
  });
  wholePage();
  await expect(host.exportMp4(forExport(), out)).rejects.toMatchObject({
    refusal: { code: "export.noSpace", message: expect.stringContaining("ENOSPC") },
  });
  expect(readFileSync(out, "utf8")).toBe("keep");
  expect(existsSync(`${out}.partial`)).toBe(false);
});

it.each([
  [499e6, false],
  [500e6, true],
  [undefined, true],
])("looks at the free space again after 64 MB (%s free)", async (left, goesOn) => {
  const free = freeSpace(1e12, left);
  const write = vi
    .spyOn(partial, "writeVideoChunk")
    .mockImplementation(async (_handle, at, bytes, written) =>
      Math.max(at + bytes.length, written),
    );
  let chunks = 0;
  const chunk = Buffer.alloc(16 * 1024 * 1024);
  await failedExport(
    async (jobId) => {
      while (chunks < 5 && (await page.chunk(jobId, chunks * chunk.length, chunk))) chunks++;
      if (chunks === 5) done(jobId);
    },
    goesOn ? /ended/ : /export stopped: .*499 MB free/,
    sized({ width: 1080, height: 1920, durationFrames: 60 }),
  );
  expect(chunks).toBe(goesOn ? 5 : 4);
  expect(write).toHaveBeenCalledTimes(chunks);
  expect(free).toHaveBeenCalledTimes(2);
});
it("discards the partial if the host dies while writing", async () => {
  await failedExport((jobId) => {
    void page.chunk(jobId, 0, Buffer.alloc(2 * 1024 * 1024));
    page.gone();
  }, /render host process gone/);
});

// chmod doesn't stop root, and Windows has no such modes
it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
  "tells a picture it can't read from a video it can't save, with the system's error kept",
  async () => {
    const logo = join(page.profile, "logo.png");
    writeFileSync(logo, "picture");
    chmodSync(logo, 0);
    const p = forExport();
    const assets = [{ id: "logo", type: "image", path: "logo.png" }];
    const shown = {
      ...p,
      json: { ...(p.json as object), assets },
      assetFiles: new Map([["logo", logo]]),
    };
    const out = join(page.profile, "out.mp4");
    const error = await host.exportMp4(shown, out).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "EACCES", message: expect.stringContaining(logo) });
    expect(failureOf(error)).toMatchObject({
      code: "export.blocked",
      wrong: [expect.stringMatching(/logo\.png.*permission denied/)],
    });
    expect(existsSync(`${out}.partial`)).toBe(false);
  },
);

it("names an export's missing folder before the project's, and before both a name ending in .asar", async () => {
  const missing = join(page.profile, "missing", "a.mp4");
  await expect(host.exportMp4(project, missing)).rejects.toThrow("is missing or not writable");
  writeFileSync(join(page.profile, "file.asar"), "a file");
  const through = join(page.profile, "file.asar", "a.mp4");
  await expect(host.exportMp4(project, through)).rejects.toThrow("without “.asar”");
});

/** `scene` with a sound on all its frames. */
const sounding = (settings: object = { durationFrames: 1 }) => {
  const clip = { id: "c", asset: "s", from: 0, duration: 3 };
  const json = {
    ...scene.json,
    settings: { ...scene.json.settings, ...settings },
    assets: [{ id: "s", type: "audio", path: "s.wav" }],
    tracks: [{ id: "a", name: "A", kind: "audio", clips: [clip] }],
  };
  writeFileSync(join(page.profile, "s.wav"), wavFile(10));
  return { ...scene, dir: page.profile, json } as unknown as LoadedProject;
};

it("asks the page for the sound, checks the file for it and says what went into it", async () => {
  const check = vi.spyOn(mp4, "checkMp4").mockResolvedValue();
  const out = join(page.profile, "out.mp4");
  let mixed: object | undefined = { delay: 2112, cut: 3, silent: false, broken: [] };
  const asked: unknown[] = [];
  page.run = async (jobId, job) => {
    if (job.type !== "export") return page.says({ type: "strip", jobId, png: null });
    asked.push(job.sound, job.soundAddOn);
    page.says({ type: "loaded", jobId, problems: [], components: {} });
    await page.chunk(jobId, 0, Buffer.from("video"));
    page.says({ type: "progress", jobId, done: 1, total: 1 });
    page.says({
      type: "done",
      jobId,
      frames: 1,
      clipErrors: [],
      ...(mixed && { sound: mixed }),
    } as never);
  };
  const r = await host.exportMp4(sounding(), out);
  expect(asked).toEqual([
    { start: 0, length: 1600, items: [expect.objectContaining({ clipId: "c", asset: "s" })] },
    undefined,
  ]);
  expect(check.mock.lastCall?.[3]).toMatchObject({ sound: { delay: 2112 } });
  expect(r.sound).toEqual({ clips: 1, cut: 3, broken: [], heard: null });
  // the encoder that passed the try makes the file
  page.encoder = { sound: "works", soundAddOn: true, errors: ["sound: no"] };
  await host.exportMp4(sounding(), out);
  expect(asked.at(-1)).toBe(true);
  page.encoder = undefined;
  // a page that forgot it is no silent video
  mixed = undefined;
  await expect(host.exportMp4(sounding(), out)).rejects.toThrow("unexpected reply");
});

/** An export whose page answers the read-back of the sound with `listen`. */
function listeningPage(
  listen: (job: Extract<HostJob, { type: "listen" }>) => Promise<void>,
  silent = false,
) {
  vi.spyOn(mp4, "checkMp4").mockResolvedValue();
  page.encoder = { sound: "works" };
  page.run = async (jobId, job) => {
    if (job.type === "listen") return listen(job);
    page.says({ type: "loaded", jobId, problems: [], components: {} });
    await page.chunk(jobId, 0, Buffer.from("video"));
    page.says({ type: "progress", jobId, done: 1, total: 1 });
    const sound = { delay: 0, cut: 0, silent, broken: [] };
    const mixed = Uint8Array.of(1, 2);
    page.says({ type: "done", jobId, frames: 1, clipErrors: [], sound, mixed });
  };
}

it("reads the saved sound back once, by the project's frames", async () => {
  const jobs: HostJob[] = [];
  listeningPage(async (job) => {
    jobs.push(job);
    await page.sample(job.jobId, 0, 5);
    page.says({ type: "heard", jobId: job.jobId, silent: false, unlike: [0] });
  });
  const out = join(page.profile, "out.mp4");
  const range = { first: 2, last: 2 };
  const none = undefined;
  const { sound } = await host.exportMp4(sounding({}), out, none, none, none, none, range);
  expect(sound).toMatchObject({ heard: { silent: false, unlike: [{ first: 2, last: 2 }] } });
  expect(jobs).toEqual([
    {
      type: "listen",
      jobId: expect.any(Number),
      size: 5,
      samples: 1600,
      mixed: Uint8Array.of(1, 2),
    },
  ]);
  expect(readFileSync(out, "utf8")).toBe("video");
});

it.each(["decoder error", "no read", "touched", "too slow"])(
  "saves a video whose sound can't be read back: %s",
  async (fault) => {
    const out = join(page.profile, "out.mp4");
    const late = new AbortController();
    const limit = vi.spyOn(AbortSignal, "timeout").mockReturnValue(late.signal);
    listeningPage(async ({ jobId }) => {
      if (fault !== "no read") await page.sample(jobId, 0, 5);
      if (fault === "too slow") late.abort();
      if (fault === "touched") utimesSync(`${out}.partial`, 1, 1);
      page.says(
        fault === "decoder error"
          ? { type: "fatal", jobId, message: "no decoder" }
          : { type: "heard", jobId, silent: false, unlike: [] },
      );
    });
    const r = await host.exportMp4(sounding(), out);
    expect(r.sound).toMatchObject({ clips: 1, heard: null });
    expect(checkWarnings(r)).toEqual([expect.stringContaining("couldn't be read back")]);
    expect(diagLog).toHaveBeenCalledWith("warn", "export sound check unavailable", {
      error: fault === "too slow" ? "It took too long" : expect.any(String),
    });
    // 50 ms for each second of sound, here 1/30 s
    expect(limit).toHaveBeenCalledWith(30_002);
    expect(readFileSync(out, "utf8")).toBe("video");
  },
);

/** What the real page finds of `mix` in a file with `file` on both sides. */
function printsOf(mix: Float32Array, file: Float32Array) {
  const [mixed, made] = [mix, file].map((side) => {
    const print = new SoundPrinter(side.length);
    print.add(side, side);
    return print;
  }) as [SoundPrinter, SoundPrinter];
  const unlike = [...unlikeMoments(mixed.bytes, made.bytes)].flat();
  return { mixSilent: mixed.silent, found: { silent: made.silent, unlike } };
}
const every = (samples: number, f: (i: number) => number) =>
  Float32Array.from({ length: 48_000 }, (_, i) => f(i % samples));
const NOTHING = new Float32Array(48_000);

it.each([
  // each too short or too high for the print, though anyone hears it
  ["clicks", every(12_000, (i) => (i < 24 ? 0.158 * Math.sin((Math.PI * i) / 24) : 0)), true],
  [
    "hi-hats",
    every(12_000, (i) => (i < 960 ? 0.25 * Math.exp(-i / 150) * Math.sin((Math.PI * i) / 2.4) : 0)),
    true,
  ],
  ["silence", NOTHING, false],
])("calls a silent video of %s wrong only when the mix isn't silent", async (_, mix, wrong) => {
  const { mixSilent, found } = printsOf(mix, NOTHING);
  expect(found).toEqual({ silent: true, unlike: [] });
  listeningPage(async ({ jobId }) => {
    await page.sample(jobId, 0, 5);
    page.says({ type: "heard", jobId, ...found });
  }, mixSilent);
  const r = await host.exportMp4(sounding(), join(page.profile, "out.mp4"));
  const told = [expect.stringContaining("Nothing can be heard")];
  expect(soundWrong(r)).toEqual(wrong ? told : []);
  expect(madeHow(r)).toEqual(wrong ? [] : told);
  expect(r.sound?.heard).toEqual({ silent: true, wronglySilent: wrong, unlike: [] });
});

it.each([
  [{ silent: true, unlike: [] }, false, true],
  [{ silent: false, unlike: [0] }, false, true],
  // as silent as its project: a clean result
  [{ silent: true, unlike: [] }, true, false],
])(
  "keeps only a fault found in the sound when the file is touched after: %o, silent mix %s",
  async (found, mixSilent, kept) => {
    const out = join(page.profile, "out.mp4");
    listeningPage(async ({ jobId }) => {
      await page.sample(jobId, 0, 5);
      utimesSync(`${out}.partial`, 1, 1);
      page.says({ type: "heard", jobId, ...found });
    }, mixSilent);
    const { sound } = await host.exportMp4(sounding(), out);
    const unlike = found.unlike.map(() => ({ first: 0, last: 0 }));
    expect(sound).toMatchObject({ heard: kept ? { silent: found.silent, unlike } : null });
  },
);

it("lets a long sound take more reads and bytes than a job may, but not without end", async () => {
  const limits = { ...EXPORT_READS };
  Object.assign(EXPORT_READS, { bytes: 1, reads: 1 });
  try {
    // a second of sound: 4 reads, and twice the file's 5 bytes
    const project = sounding({ fps: 1, durationFrames: 1 });
    const heardAfter = async (...lengths: number[]) => {
      listeningPage(async ({ jobId }) => {
        for (const length of lengths) await page.sample(jobId, 0, length);
        page.says({ type: "heard", jobId, silent: false, unlike: [] });
      });
      return (await host.exportMp4(project, join(page.profile, "out.mp4"))).sound?.heard;
    };
    const heard = { silent: false, wronglySilent: false, unlike: [] };
    expect(await heardAfter(5, 5)).toEqual(heard);
    expect(await heardAfter(5, 5, 1)).toBeNull();
    expect(await heardAfter(1, 1, 1, 1)).toEqual(heard);
    expect(await heardAfter(1, 1, 1, 1, 1)).toBeNull();
  } finally {
    Object.assign(EXPORT_READS, limits);
  }
});

it("cancels while the sound is read back, and leaves no file", async () => {
  const ac = new AbortController();
  const out = join(page.profile, "out.mp4");
  listeningPage(async ({ jobId }) => {
    await page.sample(jobId, 0, 5);
    ac.abort();
    page.says({ type: "heard", jobId, silent: false, unlike: [] });
  });
  await expect(host.exportMp4(sounding(), out, undefined, ac.signal)).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(existsSync(out)).toBe(false);
  expect(existsSync(`${out}.partial`)).toBe(false);
});

it("goes on when the test of the sound gave no answer, and says so", async () => {
  const out = join(page.profile, "out.mp4");
  vi.spyOn(mp4, "checkMp4").mockResolvedValue();
  let addOn: boolean | undefined;
  // the page can't read this one back
  let mixed = new Uint8Array(0);
  page.run = async (jobId, job) => {
    if (job.type === "listen") {
      if (job.mixed.length === 0) return page.says({ type: "fatal", jobId, message: "no decoder" });
      await page.sample(jobId, 0, 5);
      return page.says({ type: "heard", jobId, silent: false, unlike: [] });
    }
    if (job.type !== "export") return page.says({ type: "strip", jobId, png: null });
    addOn = job.soundAddOn;
    page.says({ type: "loaded", jobId, problems: [], components: {} });
    await page.chunk(jobId, 0, Buffer.from("video"));
    page.says({ type: "progress", jobId, done: 1, total: 1 });
    const sound = { delay: 0, cut: 0, silent: false, broken: [] };
    page.says({ type: "done", jobId, frames: 1, clipErrors: [], sound, mixed });
  };
  const warned = async () => checkWarnings(await host.exportMp4(sounding(), out));
  // undefined: the whole test failed, so the sound wasn't tried either
  for (const sound of ["unclear", undefined] as const) {
    page.encoder = sound && { sound, errors: ["sound: slow"] };
    expect(await warned()).toEqual([expect.stringContaining("sound wasn't checked")]);
    // also when the answer is one kept from a look before
    await host.checkExport(sounding(), out);
    expect(await warned()).toHaveLength(1);
  }
  // once the file itself was heard, the test says nothing more
  mixed = Uint8Array.of(1, 2);
  expect(await warned()).toEqual([]);
  page.encoder = { sound: "works" };
  expect(await warned()).toEqual([]);
  mixed = new Uint8Array(0);
  // the computer's own said no and Kinetic's gave no answer: Kinetic's makes the file
  page.encoder = { sound: "unclear", soundAddOn: true, errors: ["sound: no", "sound: slow"] };
  expect(await warned()).toHaveLength(1);
  expect(addOn).toBe(true);
  mixed = Uint8Array.of(1, 2);
  // the computer's own gave no answer, but Kinetic's passed and makes the file
  page.encoder = { sound: "works", soundAddOn: true, errors: ["sound: slow"] };
  expect(await warned()).toEqual([]);
  expect(addOn).toBe(true);
});

it("tries the sound though the same video was tried without any", async () => {
  page.encoder = {};
  const silent = sounding();
  (silent.json as { tracks: object[] }).tracks = [];
  await host.checkExport(silent, undefined);
  await host.checkExport(silent, undefined);
  expect(page.tried).toHaveLength(1);
  page.encoder = { sound: "failed", errors: ["sound: no"] };
  await expect(host.checkExport(sounding(), undefined)).rejects.toMatchObject({
    refusal: { code: "export.noSoundEncoder" },
  });
  expect(page.tried).toHaveLength(2);
});

it("tries the sound again for another length of it: some encoders can't end a short one", async () => {
  page.encoder = { sound: "works" };
  const before = page.tried.length;
  await host.checkExport(sounding({ durationFrames: 3 }), undefined);
  await host.checkExport(sounding({ durationFrames: 3 }), undefined);
  expect(page.tried).toHaveLength(before + 1);
  await host.checkExport(sounding(), undefined);
  expect(page.tried).toHaveLength(before + 2);
  page.encoder = undefined;
});

it("refuses an export whose sound this computer can't encode, before a file is made", async () => {
  page.encoder = { sound: "failed", errors: ["sound: no"] };
  const out = join(page.profile, "none.mp4");
  await expect(host.exportMp4(sounding(), out)).rejects.toMatchObject({
    refusal: { code: "export.noSoundEncoder", message: expect.stringContaining("AAC") },
  });
  expect(existsSync(out)).toBe(false);
  page.encoder = undefined;
});

it("is stopped while the sounds are looked up, though their disk never answers", async () => {
  page.encoder = { sound: "works" };
  const looking = vi.spyOn(waves, "exportSounds").mockReturnValue(new Promise(() => {}));
  page.run = vi.fn();
  const stop = new AbortController();
  const out = join(page.profile, "out.mp4");
  const running = host.exportMp4(sounding(), out, undefined, stop.signal);
  running.catch(() => {});
  await vi.waitFor(() => expect(looking).toHaveBeenCalled());
  stop.abort();
  await expect(running).rejects.toMatchObject({ name: "AbortError" });
  expect(page.run).not.toHaveBeenCalled();
  expect(existsSync(`${out}.partial`)).toBe(false);
  page.encoder = undefined;
});

/** What an agent is told when these sounds stop the export. */
const stoppedBy = async (sounds: [string, Parameters<typeof exportSoundProblems>[1]][]) => {
  page.encoder = { sound: "works" };
  const assets = sounds.map(([id]) => ({ id, path: `assets/${id}.wav` }));
  const bad = new Map(sounds.flatMap(([, problems]) => [...problems]));
  const problems = exportSoundProblems(assets, bad, 30);
  page.run = (jobId) => {
    page.says({ type: "loaded", jobId, problems: [], components: {} });
    page.says({ type: "fatal", jobId, message: "no", blocked: true, sounds: true, problems });
  };
  const out = join(page.profile, "out.mp4");
  const error = await host.exportMp4(sounding(), out).catch((e: unknown) => e);
  page.encoder = undefined;
  const refusal = failureOf(error);
  expect.assert(refusal !== null);
  return refusalText(exportTool as never, refusal);
};

it("names every sound that stops an export, each with what helps", async () => {
  const kinds = ["slow", "changed", "missing", "unreadable"] as const;
  const text = await stoppedBy(kinds.map((kind) => [kind, new Map([[kind, kind]])]));
  const [, told = ""] = text.split("What is wrong:\n");
  const lines = told.split("\n");
  expect(lines).toHaveLength(4);
  expect(lines[0]).toMatch(/slow\.wav.*30 seconds.*export again/i);
  expect(lines[1]).toMatch(/changed\.wav.*export again/i);
  for (const line of lines.slice(2)) expect(line).not.toMatch(/export again/i);
  expect(lines[2]).toMatch(/missing\.wav.*gone/);
  expect(lines[3]).toMatch(/unreadable\.wav.*can't be read as a sound/);
  expect(text).toMatch(/\nFix: .*each sound.*check/);
  expect(text).not.toContain("Fix what is wrong first");
});

it("keeps a long list of such sounds, and long names, in the limits, advice included", async () => {
  const names = Array.from({ length: 300 }, (_, i) => `${i}-${"long".repeat(50)}`);
  const text = await stoppedBy(names.map((name) => [name, new Map([[name, "slow" as const]])]));
  expect(text.length).toBeLessThanOrEqual(8000);
  expect(text).toMatch(/\n- and \d+ more$/);
  for (const line of text.split("\n- ").slice(1, -1)) expect(line).toMatch(/export again/i);
});

it("tells an agent of at most 20 such sounds, and how many more there are", async () => {
  const text = await stoppedBy(
    Array.from({ length: 30 }, (_, i) => [`${i}`, new Map([[`${i}`, "slow" as const]])]),
  );
  expect(text.split("\n- ")).toHaveLength(1 + 20 + 1);
  expect(text).toMatch(/\n- and 10 more$/);
});

it("names all that is wrong when a project can't be drawn, as three missing files", async () => {
  const problems = ["a", "b", "c"].map((name) => ({
    severity: "error" as const,
    code: "missing-asset-file" as const,
    message: say`${quoted(name)} is gone`,
    path: [],
  }));
  const error = await host
    .exportMp4({ ...forExport(), problems }, join(page.profile, "out.mp4"))
    .catch((e: unknown) => e);
  expect(failureOf(error)).toMatchObject({
    code: "export.blocked",
    wrong: ['"a" is gone', '"b" is gone', '"c" is gone'],
    fix: expect.stringContaining("Call check"),
  });
});

const READING = {
  loudness: -20.04,
  truePeak: { level: -3.21, frame: 1 },
  silent: [],
  clipped: [1, 3],
};
/** A page that measures, and the jobs it got. */
const measuringPage = () => {
  const jobs: Extract<HostJob, { type: "measure" }>[] = [];
  page.run = (jobId, job) => {
    if (job.type !== "measure") throw new Error(`unexpected ${job.type}`);
    jobs.push(job);
    page.says({ type: "measured", jobId, reading: READING, broken: [] } satisfies HostReply);
  };
  return jobs;
};
type Doc = { settings: object; assets: object[]; tracks: { clips: object[] }[] };
/** `sounding`, with its document changed. */
const changed = (change: (json: Doc) => object, more: object = {}) => {
  const p = sounding({ durationFrames: 3 });
  const assetFiles = new Map([["s", join(page.profile, "s.wav")]]);
  return { ...p, assetFiles, json: change(p.json as Doc), ...more } as LoadedProject;
};
const same = (json: Doc) => json;

it("measures what is heard, with progress, and says what it measured", async () => {
  const jobs = measuringPage();
  const answers = page.run;
  const read: unknown[] = [];
  page.run = async (jobId, job) => {
    page.says({ type: "measuring", jobId, done: 0.05, total: 0.1 } satisfies HostReply);
    read.push(await page.sound(jobId, "s", 44, 2));
    answers?.(jobId, job);
  };
  const p = changed(same);
  const onProgress = vi.fn();
  const { check, key } = await host.measureSound(p, { onProgress });
  expect(check).toEqual({
    frames: 3,
    fps: 30,
    sound: {
      clips: 1,
      loudness_lufs: -20,
      true_peak: { dbtp: -3.2, frame: 1 },
      silent: { count: 0, frames: 0, stretches: [] },
      clipped: { count: 1, frames: 2, stretches: [{ from_frame: 1, to_frame: 2 }] },
    },
  });
  expect(onProgress.mock.calls).toEqual([[0.05, 0.1]]);
  expect(jobs).toMatchObject([
    {
      sound: { start: 0, length: 4800, items: [{ clipId: "c" }] },
      fps: 30,
      stallTimeoutMs: 30_000,
    },
  ]);
  expect(JSON.stringify(jobs)).not.toContain(page.profile);
  expect(read).toMatchObject([{ size: 64, bytes: expect.any(Uint8Array) }]);
  // the page of the app makes the same key from the tokens its waveforms have
  const app = new waves.WaveformFiles();
  const tokens = await app.refresh(new Map([["s", join(page.profile, "s.wav")]]));
  app.close();
  expect(key).toBe(soundKey(p.json as never, tokens));
});

it.each<[string, (json: Doc) => object, object?]>([
  [
    "a missing picture",
    (json) => ({
      ...json,
      assets: [...json.assets, { id: "i", type: "image", path: "i.png" }],
    }),
    { problems: [{ severity: "error", code: "missing-asset-file", message: "i.png", path: [] }] },
  ],
  [
    "a component that doesn't build",
    same,
    {
      componentCode: null,
      problems: [{ severity: "error", code: "component-build", message: "no", path: [] }],
    },
  ],
  [
    "a component nobody knows, and an unheard clip without its sound",
    (json) => ({
      ...json,
      tracks: [
        ...json.tracks,
        {
          id: "v",
          name: "V",
          kind: "visual",
          clips: [{ id: "x", component: "Nobody", from: 0, duration: 1, props: {} }],
        },
        {
          id: "m",
          name: "M",
          kind: "audio",
          muted: true,
          clips: [{ id: "y", asset: "nowhere", from: 0, duration: 1 }],
        },
      ],
    }),
  ],
])("measures a project with %s", async (_, change, more) => {
  measuringPage();
  expect((await host.measureSound(changed(change, more))).check.sound).toMatchObject({ clips: 1 });
});

it("sends no job when nothing is heard", async () => {
  const jobs = measuringPage();
  const sound = async (change: (json: Doc) => object) =>
    (await host.measureSound(changed(change))).check;
  const tracks = (json: Doc, more: object) => ({
    ...json,
    tracks: json.tracks.map((track) => ({ ...track, ...more })),
  });
  expect(await sound((json) => tracks(json, { muted: true }))).toEqual({
    frames: 3,
    fps: 30,
    sound: null,
  });
  const empty = (json: Doc) => ({
    ...json,
    settings: { ...json.settings, durationFrames: "fit" },
    tracks: [],
  });
  expect(await sound(empty)).toMatchObject({ frames: 0, sound: null });
  expect(jobs).toEqual([]);
});

const refusal = async (p: LoadedProject) => {
  const error = await host.measureSound(p).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toMatchObject({
    name: "RenderBlockedError",
    message: expect.stringMatching(/^The sound can't be measured: /),
  });
  return error as { sounds: boolean; problems: { code: string; message: string }[] };
};

it.each<[string, LoadedProject | ((json: Doc) => object), RegExp]>([
  [
    "can't be read",
    {
      ...project,
      json: null,
      problems: [
        { severity: "error", code: "schema", message: say`project.json not found`, path: [] },
      ],
    },
    /not found/,
  ],
  ["is from a newer Kinetic", () => ({ schemaVersion: 999 }), /newer/i],
  [
    "isn't valid",
    (json) => ({ ...json, settings: { ...json.settings, fps: "x" } }),
    /expected number/,
  ],
])("refuses a project that %s", async (_, given, words) => {
  const jobs = measuringPage();
  const { sounds, problems } = await refusal(typeof given === "function" ? changed(given) : given);
  expect(sounds).toBe(false);
  expect(
    problems.some(({ message }) => words.test(message)),
    JSON.stringify(problems),
  ).toBe(true);
  expect(jobs).toEqual([]);
});

it.each([
  ["isn't declared", "unknown-asset", []],
  ["isn't a sound", "asset-kind-mismatch", [{ id: "s", type: "image", path: "s.wav" }]],
])("refuses a heard clip whose asset %s, with only that problem", async (_, code, assets) => {
  const jobs = measuringPage();
  const { sounds, problems } = await refusal(changed((json) => ({ ...json, assets })));
  expect(sounds).toBe(true);
  expect(problems.map((x) => x.code)).toEqual([code]);
  expect(jobs).toEqual([]);
});

/** What `loadProjectFolder` reads of a folder with this project.json. */
const loadedFrom = (json: unknown) => {
  const dir = join(page.profile, "project");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "project.json"), JSON.stringify(json));
  return loadProjectFolder(dir, {
    bundle: async () => ({ code: "", files: [], problems: [] }),
  });
};

it("says of a project.json that is only null what is wrong with it", async () => {
  const { problems } = await refusal(await loadedFrom(null));
  expect(problems.map((x) => x.message)).toEqual(["Project must be a JSON object"]);
});

it("reports a literal null even when a component also fails to build", async () => {
  const p = await loadProjectFolder(page.profile, {
    bytes: Buffer.from("null"),
    bundle: async () => ({
      code: null,
      files: [],
      problems: [{ severity: "error", code: "component-build", message: say`bad build`, path: [] }],
    }),
  });
  expect((await refusal(p)).problems.map((x) => x.message)).toEqual([
    "Project must be a JSON object",
  ]);
});

it("keeps the parser's own error when project.json is invalid", async () => {
  const p = await loadProjectFolder(page.profile, { bytes: Buffer.from("{") });
  expect((await refusal(p)).problems).toMatchObject([{ code: "json-syntax" }]);
});

it.each([[0], [0, 0], [-1, 1], [1, 0], [0, 1.5], [0, 4], [1, 2, 0, 3]].map((clipped) => [clipped]))(
  "rejects malformed frame pairs before using a measurement (%j)",
  async (clipped) => {
    page.run = (jobId) =>
      page.says({ type: "measured", jobId, reading: { ...READING, clipped }, broken: [] });
    await expect(host.measureSound(changed(same))).rejects.toThrow(/invalid.*stretch/i);
  },
);

it("still caps the entire measurement before reading the stretches", async () => {
  const { value, reads } = countedShared(SHARED_LEVELS);
  page.run = (jobId) =>
    page.says({ type: "measured", jobId, reading: { ...READING, clipped: value }, broken: [] });
  await expect(host.measureSound(changed(same))).rejects.toThrow(/reply too large/);
  expect(reads()).toBeLessThan(1000);
});

it.each(["missing", "s"])(
  "refuses a heard clip's duplicate id, ignoring the muted clip's asset %s",
  async (asset) => {
    const jobs = measuringPage();
    const other = { id: "c", name: "Unheard", asset, from: 0, duration: 1 };
    const muted = { id: "m", name: "M", kind: "audio", muted: true, clips: [other] };
    const p = changed((json) => ({ ...json, tracks: [muted, ...json.tracks] }));
    expect((await refusal(p)).problems).toMatchObject([
      { code: "duplicate-id", message: expect.stringContaining('"c"') },
    ]);
    expect(jobs).toEqual([]);
  },
);

it("refuses duplicate heard assets, ignoring unrelated image duplicates", async () => {
  const jobs = measuringPage();
  const image = { id: "i", type: "image", path: "i.png" };
  const p = changed((json) => ({
    ...json,
    assets: [image, image, ...json.assets, { id: "s", type: "audio", path: "other.wav" }],
  }));
  expect((await refusal(p)).problems).toMatchObject([
    { code: "duplicate-id", message: expect.stringContaining('"s"') },
  ]);
  expect(jobs).toEqual([]);
});

it("asks the page about remaining sounds and keeps the loader's reason for an unsafe path", async () => {
  const json = sounding({ durationFrames: 2 }).json as Doc;
  const assets = ["../outside.wav", "bad.wav"].map((path, i) => ({
    id: `s${i}`,
    type: "audio",
    path,
  }));
  const clips = assets.map(({ id: asset }, from) => ({ id: `c${from}`, asset, from, duration: 1 }));
  const tracks = [{ ...json.tracks[0], clips }];
  const dir = join(page.profile, "project");
  mkdirSync(dir);
  writeFileSync(join(dir, "bad.wav"), "not a sound");
  const p = await loadedFrom({ ...json, assets, tracks });
  const seen: unknown[] = [];
  page.run = async (jobId, job) => {
    if (job.type !== "measure") throw new Error("unexpected job");
    seen.push(await page.sound(jobId, "s0", 0, 0), await page.sound(jobId, "s1", 0, 0));
    const bad = new Map([["s1", "unreadable"]] as const);
    const problems = exportSoundProblems(job.assets, bad, 30, "measure");
    page.says({ type: "fatal", jobId, message: "no", blocked: true, sounds: true, problems });
  };
  const { problems } = await refusal(p);
  expect(problems).toMatchObject([
    { code: "schema", message: expect.stringContaining("../outside.wav") },
    { code: "unreadable-asset-file", message: expect.stringContaining("bad.wav") },
  ]);
  expect(seen).toEqual([{ reason: "missing" }, { reason: "read" }]);
});

it("says that a heard sound is outside the project folder, and no more", async () => {
  const jobs = measuringPage();
  const { json } = sounding();
  const asset = (path: string, id = "s") => ({ id, type: "audio", path });
  // no clip uses the second one
  const assets = [asset("../s.wav"), asset("../unheard.wav", "u")];
  const { sounds, problems } = await refusal(await loadedFrom({ ...(json as Doc), assets }));
  expect(sounds).toBe(true);
  expect(problems.map((x) => x.message)).toEqual([
    'asset path must stay inside the project folder: "../s.wav" (asset "s")',
  ]);
  expect(jobs).toEqual([]);
});

it("names a missing sound alongside one outside the folder, leaving out unheard files", async () => {
  const jobs = measuringPage();
  const json = sounding({ durationFrames: 2 }).json as Doc;
  const assets = ["../outside.wav", "gone.wav", "unused.wav"].map((path, i) => ({
    id: `s${i}`,
    type: "audio",
    path,
  }));
  const clips = [0, 1].map((from) => ({ id: `c${from}`, asset: `s${from}`, from, duration: 1 }));
  const tracks = [{ ...json.tracks[0], clips }];
  const { problems } = await refusal(await loadedFrom({ ...json, assets, tracks }));
  expect(problems).toMatchObject([
    { code: "schema", asset: "s0", message: expect.stringContaining("../outside.wav") },
    { code: "missing-asset-file", asset: "s1", message: expect.stringContaining("gone.wav") },
  ]);
  expect(jobs).toEqual([]);
});

it("keeps the loader's permission error and names only the stalled sounds that are heard", async () => {
  const jobs = measuringPage();
  const denied = unreadableAsset({ index: 0, id: "s", path: "s.wav" }, "EACCES");
  const p = sounding();
  const json = p.json as Doc;
  const silentSounds = new Set(["late", "unused"]);
  const assets = [
    ...json.assets,
    ...[...silentSounds].map((id) => ({ id, type: "audio", path: `${id}.wav` })),
  ];
  const clips = [{ id: "voice", asset: "late", from: 0, duration: 1 }];
  const tracks = [...json.tracks, { id: "b", name: "B", kind: "audio", clips }];
  const { problems } = await refusal({
    ...p,
    json: { ...json, assets, tracks },
    problems: [denied],
    silentSounds,
  });
  expect(problems).toMatchObject([
    denied,
    { code: "unreadable-asset-file", message: expect.stringMatching(/late\.wav.*measure again/) },
  ]);
  expect(jobs).toEqual([]);
});

// making a link needs a right that Windows accounts may lack
it.skipIf(process.platform === "win32")("says the same of a link that leads out", async () => {
  const { json } = sounding();
  mkdirSync(join(page.profile, "project"));
  symlinkSync(join(page.profile, "s.wav"), join(page.profile, "project", "s.wav"));
  const { problems } = await refusal(await loadedFrom(json));
  expect(problems.map((x) => x.message)).toEqual([
    'asset path must stay inside the project folder: "s.wav" (asset "s")',
  ]);
});

it("names a sound that the page can't use, and nothing else that is wrong", async () => {
  const bad = exportSoundProblems(
    [{ id: "s", path: "s.wav" }],
    new Map([["s", "slow"]]),
    30,
    "measure",
  );
  page.run = (jobId) =>
    page.says({ type: "fatal", jobId, message: "no", blocked: true, sounds: true, problems: bad });
  const other = { severity: "error", code: "missing-asset-file", message: "i.png", path: [] };
  const { sounds, problems } = await refusal(changed(same, { problems: [other] }));
  expect(sounds).toBe(true);
  expect(problems).toEqual(bad);
  expect(problems[0]?.message).toMatch(/s\.wav.*30 seconds, so measure again once/);
});

it("measures though a component crashed the page twice before", async () => {
  const p = changed(same);
  page.run = () => page.gone();
  for (let i = 0; i < 2; i++) await host.renderFrame(p, 0).catch(() => {});
  await expect(host.renderFrame(p, 0)).rejects.toMatchObject({ name: "RenderBlockedError" });
  measuringPage();
  expect((await host.measureSound(p)).check.sound).toMatchObject({ clips: 1 });
});

it("stops measuring at once, before the job and in it", async () => {
  page.run = vi.fn();
  await expect(
    host.measureSound(changed(same), { signal: AbortSignal.abort() }),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(page.run).not.toHaveBeenCalled();
  const stop = new AbortController();
  const running = host.measureSound(changed(same), { signal: stop.signal });
  running.catch(() => {});
  await vi.waitFor(() => expect(page.run).toHaveBeenCalled());
  stop.abort();
  await expect(running).rejects.toMatchObject({ name: "AbortError" });
});
