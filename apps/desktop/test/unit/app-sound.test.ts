/** The Sound panel measures one saved project, independently of other jobs. */
import { say } from "@kinetic/engine";
import { beforeEach, expect, it, vi } from "vitest";
import {
  type AppSoundHost,
  registerAppSound,
  type SoundRenderer,
} from "../../src/main/app-sound.js";
import { createJobs } from "../../src/main/jobs.js";
import { RenderBlockedError } from "../../src/main/render-host.js";

const read = vi.hoisted(() => vi.fn());
vi.mock("../../src/main/project-folder.js", () => ({ loadProjectFolder: read }));
vi.mock("electron", () => ({ app: undefined }));

const saved = { json: { saved: true }, problems: [{ code: "component-build" }] };
const measured: Awaited<ReturnType<SoundRenderer["measureSound"]>> = {
  key: "from the saved version",
  check: { frames: 0, fps: 30, sound: null },
};
beforeEach(() => {
  read.mockReset().mockResolvedValue(saved);
});

function setup(changes: Partial<AppSoundHost> = {}) {
  const jobs = createJobs();
  const send = vi.fn();
  const started = Promise.withResolvers<void>();
  const result = Promise.withResolvers<typeof measured>();
  const close = vi.fn(async () => {});
  const measureSound = vi.fn(async (_p, options) => {
    started.resolve();
    options.onProgress(1, 2);
    return result.promise;
  });
  const host = { measureSound, close };
  const handlers = new Map<string, (...args: never[]) => unknown>();
  const sound = registerAppSound({
    handle: (name, fn) => handlers.set(name, fn as never),
    jobs,
    requireUi: () => {},
    writesDone: async () => true,
    folderOf: (id) => (id === 7 ? "project" : undefined),
    startHost: async () => host,
    ...changes,
  });
  const call = (name: string, ...args: unknown[]) =>
    (handlers.get(name) as (...args: unknown[]) => unknown)({ sender: { send } }, ...args);
  const run = (id = 1, session = 7) => call("sound:measure", session, id);
  const cancel = (id = 1, session = 7) => call("sound:cancel", session, id);
  return { run, cancel, jobs, host, send, result, started: started.promise, ...sound };
}

it("waits for writes, measures despite a broken picture, and returns the host's own key", async () => {
  const savedNow = Promise.withResolvers<boolean>();
  const s = setup({ writesDone: () => savedNow.promise });
  const other = Promise.withResolvers<void>();
  const exporting = s.jobs.run("export", () => other.promise);
  const done = s.run();
  expect(await s.run(2)).toEqual({ problem: "busy" });
  expect(read).not.toHaveBeenCalled();
  savedNow.resolve(true);
  await s.started;
  expect(read).toHaveBeenCalledWith("project", { limit: expect.any(Number) });
  expect(s.host.measureSound).toHaveBeenCalledWith(saved, expect.anything());
  expect(s.jobs.list()).toMatchObject([{ name: "export" }, { name: "sound", done: 1, total: 2 }]);
  expect(s.send).toHaveBeenCalledWith("sound:progress", 1, 1, 2);
  s.cancel(2);
  s.cancel(1, 8);
  s.result.resolve(measured);
  expect(await done).toEqual(measured);
  expect(s.host.close).toHaveBeenCalledOnce();
  expect(s.jobs.list()).toMatchObject([{ name: "export" }]);
  other.resolve();
  await exporting;
});

it("caps each list before it crosses the bridge, preserving all totals and the peak", async () => {
  const s = setup();
  const stretches = Array.from({ length: 1001 }, (_, i) => ({
    from_frame: 2 * i,
    to_frame: 2 * i,
  }));
  const spans = { count: 1001, frames: 1001, stretches };
  const broken = stretches.map(({ from_frame }, i) => ({
    clip_id: String(i),
    clip_name: "Voice",
    from_frame,
  }));
  const peak = { dbtp: -1, frame: 2001 };
  s.result.resolve({
    key: "version",
    check: {
      fps: 30,
      frames: 3000,
      sound: {
        clips: broken.length,
        loudness_lufs: -16,
        true_peak: peak,
        silent: spans,
        clipped: spans,
        broken,
      },
    },
  });
  const shown = { ...spans, stretches: stretches.slice(0, 1000) };
  expect(await s.run()).toMatchObject({
    key: "version",
    brokenCount: 1001,
    check: {
      sound: {
        true_peak: peak,
        loudness_lufs: -16,
        silent: shown,
        clipped: shown,
        broken: broken.slice(0, 1000),
      },
    },
  });
  expect(stretches).toHaveLength(1001);
  expect(broken).toHaveLength(1001);
});

it("doesn't read on a stale session, invalid request or a write timeout", async () => {
  const s = setup({ writesDone: async () => false });
  expect(await s.run(1, 9)).toBeNull();
  await expect(s.run(1.5)).rejects.toThrow(/number/);
  expect(await s.run()).toEqual({ problem: "unsaved" });
  expect(read).not.toHaveBeenCalled();
});

it.each(["cancel", "end", "quit"])(
  "%s releases a stalled measurement and drops late progress",
  async (how) => {
    const s = setup();
    const done = s.run();
    await s.started;
    if (how === "quit") await s.jobs.stop(100);
    else if (how === "end") s.end();
    else s.cancel();
    expect(await done).toBeNull();
    expect(s.jobs.list()).toEqual([]);
    expect(s.host.close).toHaveBeenCalledOnce();
    const options = s.host.measureSound.mock.calls[0]?.[1];
    expect(options.signal.aborted).toBe(true);
    options.onProgress(2, 2);
    s.result.resolve(measured);
    expect(s.send).toHaveBeenCalledOnce();
    if (how !== "quit") expect(await s.run(2)).toEqual(measured);
  },
);

it("drops the result when quitting during host cleanup", async () => {
  const s = setup();
  const started = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  s.host.close.mockImplementationOnce(() => {
    started.resolve();
    return closed.promise;
  });
  const done = s.run();
  s.result.resolve(measured);
  await started.promise;
  const stopping = s.jobs.stop(100);
  closed.resolve();
  await stopping;
  expect(await done).toBeNull();
});

it.each(["save", "load", "host"])(
  "can end while waiting on %s and closes a late host",
  async (phase) => {
    const waiting = Promise.withResolvers<void>();
    const go = Promise.withResolvers<void>();
    const wait = async (at: string) => {
      if (phase !== at) return;
      waiting.resolve();
      await go.promise;
    };
    read.mockImplementationOnce(async () => {
      await wait("load");
      return saved;
    });
    const closed = vi.fn(async () => {});
    const measure = vi.fn();
    const s = setup({
      writesDone: async () => {
        await wait("save");
        return true;
      },
      startHost: async () => {
        await wait("host");
        return { measureSound: measure, close: closed };
      },
    });
    const done = s.run();
    await waiting.promise;
    s.end();
    expect(await done).toBeNull();
    expect(s.jobs.list()).toEqual([]);
    go.resolve();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(closed).toHaveBeenCalledTimes(phase === "host" ? 1 : 0);
    expect(measure).not.toHaveBeenCalled();
  },
);

it("names every unusable sound, without sending unrelated errors across the bridge", async () => {
  const s = setup();
  const details = [say`Missing one.wav`, say`Can't read two.wav`];
  const done = s.run();
  await s.started;
  s.result.reject(
    new RenderBlockedError(
      details.map((message) => ({
        message,
        path: [],
        code: "missing-asset-file",
        severity: "error",
      })),
      {},
      true,
    ),
  );
  expect(await done).toEqual({ problem: "failed", details });
  expect(s.host.close).toHaveBeenCalledOnce();
  read.mockRejectedValueOnce(new Error("disk error at a private path"));
  expect(await s.run(2)).toEqual({ problem: "failed" });
});
