/**
 * Failures the render window reports, from its reply to the crash report of a running server (#424).
 * With a stand-in for Electron; the real window: integration/render-host.test.ts.
 */
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FailedCalls } from "../../src/main/failed-calls.js";
import type { LoadedProject } from "../../src/main/project-folder.js";
import { RenderHost } from "../../src/main/render-host.js";
import { type HostJob, type HostReply, REPLY_CHANNEL } from "../../src/worker/protocol.js";
import { countedShared, SHARED_LEVELS } from "../helpers/shared-refs.js";

const page = vi.hoisted(() => ({
  says: (_: unknown) => {},
  message: "",
  extra: {} as Record<string, unknown>,
}));

vi.mock("electron", () => {
  class BrowserWindow {
    webContents = {
      on: () => {},
      setWindowOpenHandler: () => {},
      isDestroyed: () => false,
      ipc: {
        on: (channel: string, f: (e: unknown, msg: unknown) => void) => {
          if (channel === REPLY_CHANNEL) page.says = (msg) => f({}, msg);
        },
      },
      send: (_channel: string, job: HostJob) =>
        page.says({ type: "fatal", jobId: job.jobId, message: page.message, ...page.extra }),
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
    app: { isReady: () => true, whenReady: async () => {} },
    BrowserWindow,
    powerMonitor: { on: () => {}, off: () => {} },
    protocol: { registerSchemesAsPrivileged: () => {} },
    session: { fromPartition: () => session },
  };
});

const project = {
  dir: "p",
  json: {},
  componentCode: "",
  problems: [],
  assetFiles: new Map(),
} as unknown as LoadedProject;
const reportCrash = vi.fn(async (_: { message: string }) => "crashes/id");
let host: RenderHost;
let failed: FailedCalls;
beforeEach(async () => {
  page.extra = {};
  reportCrash.mockClear();
  const diagnostics = { log: vi.fn(), reportCrash };
  failed = new FailedCalls(diagnostics);
  host = await RenderHost.start({ diagnostics: diagnostics as never });
});
afterEach(() => host.close());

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
  page.extra = { problem: { code: "x", message: "y", junk: shared.value } };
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
  page.extra = { type: "frame", png, clipErrors: [], bounds: {} };
  expect((await host.renderFrame(project, 0)).png.byteLength).toBe(png.byteLength);
});

it("an export's MP4 is never measured as JSON, so a long video still arrives", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kinetic-export-"));
  try {
    // over the reply limit itself: only what a page could walk is bounded, never the video
    const mp4 = new Uint8Array(40 * 1024 * 1024);
    page.extra = { type: "done", mp4, clipErrors: [] };
    const json = {
      schemaVersion: 3,
      settings: { width: 16, height: 16, fps: 30, durationFrames: 1, background: "#000" },
      assets: [],
      tracks: [],
    };
    await host.exportMp4({ ...project, dir, json } as LoadedProject, join(dir, "out.mp4"));
    expect(statSync(join(dir, "out.mp4")).size).toBe(mp4.byteLength);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
