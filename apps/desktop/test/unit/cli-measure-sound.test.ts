import { resolve } from "node:path";
import { say } from "@kinetic/engine";
import type { Problem } from "@kinetic/project";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Diagnostics } from "../../src/diagnostics/index.js";
import { STALL_MS } from "../../src/main/export-checks.js";
import type { SoundCheck } from "../../src/shared/sound-check.js";

const { load, measureSound, close } = vi.hoisted(() => ({
  load: vi.fn(),
  measureSound: vi.fn(),
  close: vi.fn(),
}));
vi.mock("electron", () => ({ app: {} }));
vi.mock("../../src/main/project-folder.js", () => ({ loadProjectFolder: load }));
vi.mock("../../src/main/render-host.js", () => ({
  RenderHost: { start: async () => ({ measureSound, close }) },
  RenderBlockedError: class extends Error {},
}));
const { RenderBlockedError } = await import("../../src/main/render-host.js");
const { runCli } = await import("../../src/main/cli.js");
const diag = { log: vi.fn(), reportCrash: vi.fn(async () => undefined) } as unknown as Diagnostics;
const loaded = { componentCode: null, problems: [{ code: "component-build" }] };
const empty = { count: 0, frames: 0, stretches: [] };
const check = {
  frames: 120,
  fps: 30,
  sound: {
    clips: 2,
    loudness_lufs: -13.4,
    true_peak: { dbtp: 1, frame: 4 },
    clipped: {
      count: 2,
      frames: 4,
      stretches: [
        { from_frame: 3, to_frame: 5 },
        { from_frame: 11, to_frame: 11 },
      ],
    },
    silent: { count: 1, frames: 30, stretches: [{ from_frame: 90, to_frame: 119 }] },
    broken: [{ clip_id: "c1", clip_name: 'Beat"\n\u007f\u009bnext', from_frame: 90 }],
  },
} satisfies SoundCheck;

let printed = "";
const run = (...args: string[]) => {
  printed = "";
  return runCli(["measure-sound", "project", ...args], diag);
};
beforeEach(() => {
  load.mockResolvedValue(loaded);
  measureSound.mockResolvedValue({ check, key: "internal" });
  const keep = (text: unknown, done?: unknown) => {
    printed += String(text);
    if (typeof done === "function") done();
    return true;
  };
  vi.spyOn(process.stdout, "write").mockImplementation(keep as typeof process.stdout.write);
  vi.spyOn(process.stderr, "write").mockImplementation(keep as typeof process.stderr.write);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it("prints only the shared reading as JSON, even with clipping and a component error", async () => {
  expect(await run("--json"), printed).toBe(0);
  expect(JSON.parse(printed)).toEqual(check);
  expect(printed.trimEnd()).not.toMatch(/\p{Cc}/u);
  expect(load).toHaveBeenCalledWith(resolve("project"), { limit: STALL_MS });
  expect(measureSound).toHaveBeenCalledWith(
    loaded,
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  expect(close).toHaveBeenCalledOnce();
});

it("keeps progress on the terminal, on its own line even when stopped", async () => {
  const tty = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");
  Object.defineProperty(process.stdout, "isTTY", { value: true, configurable: true });
  try {
    measureSound.mockImplementation(async (_, { onProgress }) => {
      onProgress(1, 4);
      return { check, key: "internal" };
    });
    expect(await run("--json")).toBe(0);
    expect(JSON.parse(printed)).toEqual(check);
    measureSound.mockImplementationOnce(async (_, { onProgress, signal }) => {
      onProgress(1, 4);
      process.emit("SIGINT");
      signal.throwIfAborted();
    });
    expect(await run()).toBe(130);
    expect(printed).toMatch(/25%\n.*SIGINT/);
    expect(printed).not.toContain("LUFS");
  } finally {
    if (tty) Object.defineProperty(process.stdout, "isTTY", tty);
    else Reflect.deleteProperty(process.stdout, "isTTY");
  }
});

it("stops while loading without starting a measurement", async () => {
  load.mockImplementationOnce(async () => {
    process.emit("SIGTERM");
    return loaded;
  });
  expect(await run("--json")).toBe(143);
  expect(measureSound).not.toHaveBeenCalled();
});

it("prints levels, every inclusive frame range and the safely named clip that broke off", async () => {
  expect(await run(), printed).toBe(0);
  expect(printed).toContain("120 frames at 30 fps");
  expect(printed).toContain("2 audio clips");
  expect(printed).toContain("-13.4 LUFS");
  expect(printed).toContain("1.0 dBTP at frame 4");
  expect(printed).toMatch(/Clipped.*frames 3 to 5, frame 11/);
  expect(printed).toMatch(/Silent.*frames 90 to 119/);
  expect(printed).toMatch(/"Beat' next".*c1.*silent from frame 90/);
  expect(printed).not.toContain("internal");
});

it("distinguishes no audible clips, digital silence and a peak without a loudness", async () => {
  const none = { frames: 0, fps: 24, sound: null };
  measureSound.mockResolvedValue({ check: none });
  expect(await run("--json")).toBe(0);
  expect(JSON.parse(printed)).toEqual(none);
  expect(await run()).toBe(0);
  expect(printed).toContain("No audible clips");
  const sound = { clips: 1, loudness_lufs: null, true_peak: null, clipped: empty, silent: empty };
  measureSound.mockResolvedValue({ check: { frames: 3, fps: 24, sound } });
  expect(await run()).toBe(0);
  expect(printed).toContain("digital silence");
  expect(printed).not.toContain("No audible clips");
  const short = { ...sound, true_peak: { dbtp: 0, frame: 0 } };
  measureSound.mockResolvedValue({ check: { frames: 3, fps: 24, sound: short } });
  expect(await run()).toBe(0);
  expect(printed).toMatch(/too short or too quiet/);
  expect(printed).toContain("0.0 dBTP at frame 0");
  expect(printed).not.toContain("digital silence");
});

it("gives only the host's problems when it cannot measure", async () => {
  const problems: Problem[] = [
    { severity: "error", code: "missing-asset-file", path: [], message: say`Missing beat.wav` },
  ];
  measureSound.mockRejectedValue(
    Object.assign(new RenderBlockedError(problems, null, true), { problems }),
  );
  expect(await run("--json")).toBe(1);
  expect(JSON.parse(printed)).toMatchObject({ ok: false, problems });
  expect(JSON.parse(printed)).not.toHaveProperty("sound");
  expect(await run()).toBe(1);
  expect(printed).toContain("Missing beat.wav");
  expect(printed).not.toMatch(/rendered|export|LUFS|dBTP/);
  expect(diag.reportCrash).not.toHaveBeenCalled();
});

it.each([
  ["SIGINT", 130],
  ["SIGTERM", 143],
  ["SIGHUP", 129],
] as const)(
  "passes %s to the job, drops any reading and removes its listener",
  async (signal, code) => {
    const before = process.listenerCount(signal);
    measureSound.mockImplementationOnce(async (_, options) => {
      process.emit(signal);
      options.signal.throwIfAborted();
      return { check };
    });
    expect(await run("--json")).toBe(code);
    expect(JSON.parse(printed)).toMatchObject({
      ok: false,
      error: expect.stringContaining(signal),
    });
    expect(JSON.parse(printed)).not.toHaveProperty("sound");
    expect(process.listenerCount(signal)).toBe(before);
    expect(close).toHaveBeenCalledOnce();
    expect(diag.reportCrash).not.toHaveBeenCalled();
  },
);
