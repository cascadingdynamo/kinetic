/**
 * The ending hides the window first (`hideWindow` in end-run.ts, #165): the page then saves while
 * hidden, and a quit that turns back shows the window again. The harness's windows are never
 * shown, so `mode: "shown"` marks this one shown (it still draws off-screen) for the hide to act.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { flushBoundMs } from "../../src/main/store-flush.js";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  launchApp,
  newProfileDir,
  OPEN_WAIT_MS,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";

const desktopDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const repoRoot = join(desktopDir, "..", "..");

let app: AppHarness | undefined;
const dirs: string[] = [];
afterEach(async () => {
  await app?.quit();
  app = undefined;
  for (const d of dirs.splice(0)) removeTestDir(d);
});

const L = "window.__kineticLayout";
const ASKING = "!!document.querySelector('[data-confirm-ok]')";

describe("the ending's hidden window", () => {
  it("a layout change only the ending can write lands on disk, saved by a page already hidden", async () => {
    // a profile of the test's own, so it is still there to read after the quit
    const dir = newProfileDir();
    dirs.push(dir);
    const a = await launchApp({ size: [1280, 800], mode: "shown", userDataDir: dir });
    app = a;
    expect(await a.windowShown()).toEqual({ visible: true, hides: 0 });
    await a.whenSettled();
    // the autosave is held, so only the ending's page save (after the hide) can write this
    await a.ui(`(${L}.holdAutosave(true), ${L}.closePanel("inspector"))`);
    app = undefined;
    // the quit throws when a write is still running at its bound, so the files are final here
    expect(await a.quit()).toEqual({ windowHides: 1 });
    const saved = JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) as {
      layout?: { panels?: Record<string, unknown> };
    };
    expect(saved.layout?.panels).toBeDefined();
    expect(saved.layout?.panels?.inspector).toBeUndefined();
  });

  it("a question that opens while the ending runs cancels the quit and shows the window again", async () => {
    app = await launchApp({ size: [1280, 800], mode: "shown" });
    await app.whenSettled();
    // as the page saves (the window already hidden) a question opens: the close it would
    // cancel means the app runs on (holdQuitForWrites, `resumed`)
    await app.ui(`void window.__kineticTest.onEnding(async () => {
      void window.__kineticTest.confirm({ title: "Keep working?", action: "Keep" });
    })`);
    // the OS's close button: the quit's ending starts at once, so the window is still open here
    expect(await app.closeWindow()).toBe(true);
    await app.waitFor(ASKING, { label: "the question opened during the ending" });
    await app.waitFor(ANIMATIONS_DONE, { label: "the question finished opening" });
    const a = app;
    // the ending's last writes and the log come first (fast here: nothing is pending)
    await expect
      .poll(async () => await a.windowShown(), { timeout: OPEN_WAIT_MS })
      .toEqual({ visible: true, hides: 1 });
    expect(await app.ui(ASKING)).toBe(true);
    await app.ui("document.querySelector('[data-confirm-cancel]').click()");
    await app.waitFor(`!${ASKING}`, { label: "the question closed" });
  });

  it("a write held past the shown bound lands in the hidden wait, and a launch meanwhile starts again after the exit (#182, #147)", async () => {
    const dir = newProfileDir();
    dirs.push(dir);
    const a = await launchApp({ size: [1280, 800], mode: "shown", userDataDir: dir });
    app = a;
    await a.whenSettled();
    const shownBoundMs = flushBoundMs(await a.slowIoMs());
    // the disk stalls: a change's write waits at the gate until the test lets it go
    await a.holdWrites(true);
    await a.ui('void window.kinetic.state.update({ recent: ["/held/at/quit"] })');
    // the page's calls are answered in order: once this one is, main has the update queued
    await a.ui("window.kinetic.state.get()");
    app = undefined;
    const quitting = a.quit();
    // the shown bound has passed with the write still held: the old ending gave up here (the
    // open bound covers it, the slow-disk mode on Windows included)
    expect(shownBoundMs).toBeLessThan(OPEN_WAIT_MS);
    await expect
      .poll(async () => (await a.endingNotes()).join("\n"), { timeout: OPEN_WAIT_MS })
      .toContain("Settings writes outlived the shown bound");
    // a launch now hands its folder to the ending app and exits by itself (code 0)
    const folder = join(repoRoot, "examples", "hello-short");
    const electron = createRequire(import.meta.url)("electron") as unknown as string;
    const code = await new Promise<number | null>((resolve) => {
      const c = spawn(electron, [join(desktopDir, "dist", "main.cjs"), folder], {
        stdio: "ignore",
        env: { ...process.env, KINETIC_USER_DATA: dir },
      });
      c.on("exit", resolve);
    });
    expect(code).toBe(0);
    await a.holdWrites(false);
    // the quit throws when a write is still running at its bound: it landed
    const answer = await quitting;
    expect(answer.windowHides).toBe(1);
    // the launch is started again once the app has exited, with its folder
    expect(answer.relaunched).toHaveLength(1);
    expect(answer.relaunched?.[0]?.args.at(-1)).toBe(folder);
    const saved = JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) as {
      recent?: string[];
    };
    expect(saved.recent).toContain("/held/at/quit");
  });
});
