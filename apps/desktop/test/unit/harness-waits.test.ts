/**
 * The default bound of the integration harness's `waitFor` and `whenSettled` (#546): one project
 * save longer in the slow-disk mode, INPUT_WAIT_MS on a normal disk, and always an end. The real
 * `launchApp` runs on a fake driver and fake time.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SLOW_IO_MODES } from "../helpers/hang-guards.js";
import {
  INTEGRATION_HOOK_TIMEOUT_MS,
  INTEGRATION_TIMEOUT_MS,
  slowWritesMs,
} from "../helpers/test-timeouts.js";
import { defaultWaitMs, INPUT_WAIT_MS, launchApp } from "../integration/app-harness.js";

type Cmd = { cmd: string; js?: string; timeoutMs?: number };
const fake = vi.hoisted(() => ({ call: (_: unknown): unknown => undefined }));
vi.mock("../integration/electron-harness.js", async (original) => ({
  ...(await original<typeof import("../integration/electron-harness.js")>()),
  startDriver: async () => ({ call: async (c: unknown) => fake.call(c) }),
}));

/** An app on a disk this slow whose page never shows `false` as true and whose main stays busy. */
async function launch(slowMs: number) {
  const bounds: { page: string[]; main: (number | undefined)[] } = { page: [], main: [] };
  fake.call = (c) => {
    const { cmd, js, timeoutMs } = c as Cmd;
    if (cmd === "slowIoMs") return slowMs;
    if (cmd === "eval" && js?.includes("whenSettled")) {
      bounds.page.push(js);
      return { ok: true };
    }
    if (cmd === "eval") return false;
    if (cmd !== "idle") return undefined;
    bounds.main.push(timeoutMs);
    throw new Error(`main still busy after ${timeoutMs}ms: project:applyBatch`);
  };
  const app = await launchApp({ size: [800, 600], userDataDir: "unused" });
  return { app, bounds };
}

/** How long `wait` ran before it failed, and its message. */
async function failed(wait: Promise<void>) {
  const began = Date.now();
  const end = wait.then(
    () => ({ message: "it passed", ms: Date.now() - began }),
    (e: Error) => ({ message: e.message, ms: Date.now() - began }),
  );
  await vi.advanceTimersByTimeAsync(60_000);
  return end;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("KINETIC_SLOW_IO", "");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("the harness's default wait", () => {
  for (const [disk, slowMs, limit] of [
    ["a normal disk", 0, 10_000],
    ["the slow disk", 400, 19_600],
  ] as const) {
    it(`on ${disk}, a condition that never comes true fails at ${limit} ms, naming it`, async () => {
      const { app } = await launch(slowMs);
      const r = await failed(app.waitFor("false", { label: "the save" }));
      expect(r.message).toBe(`waitFor(the save): still false after ${limit}ms`);
      expect(r.ms).toBeGreaterThan(limit);
      expect(r.ms).toBeLessThanOrEqual(limit + 20);
    });

    it(`on ${disk}, whenSettled gives the page and main ${limit} ms, and names it`, async () => {
      const { app, bounds } = await launch(slowMs);
      const r = await failed(app.whenSettled());
      expect(r.message).toContain(`(bound ${limit}ms, `);
      expect(bounds.page).toEqual([expect.stringContaining(`whenSettled(${limit})`)]);
      expect(bounds.main).toEqual([limit]);
    });
  }

  it("a timeout the test gives stays as given on the slow disk", async () => {
    const { app, bounds } = await launch(400);
    const own = INPUT_WAIT_MS + slowWritesMs(2, 400);
    const short = await failed(app.waitFor("false", { label: "x", timeoutMs: 200 }));
    expect(short.message).toBe("waitFor(x): still false after 200ms");
    const settled = await failed(app.whenSettled(own));
    expect(settled.message).toContain(`(bound ${own}ms, `);
    expect(bounds.main).toEqual([own]);
  });

  it("ends well inside the runner's bound for a test and a hook, in every disk mode the runs use", () => {
    const runner = Math.min(INTEGRATION_TIMEOUT_MS, INTEGRATION_HOOK_TIMEOUT_MS);
    // a wait that passes just in time, then one that runs out
    for (const slow of SLOW_IO_MODES) expect(2 * defaultWaitMs(slow)).toBeLessThan(runner);
  });
});
