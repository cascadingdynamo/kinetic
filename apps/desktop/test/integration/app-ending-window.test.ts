/**
 * The ending hides the window first (`hideWindow` in end-run.ts, #165): the page then saves while
 * hidden, and a quit that turns back shows the window again. The harness's windows are never
 * shown, so `mode: "shown"` marks this one shown (it still draws off-screen) for the hide to act.
 */
import { chmodSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { flushBoundMs } from "../../src/main/store-flush.js";
import { copyExample } from "../helpers/example.js";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  EXAMPLE_PROJECT,
  launchApp,
  newProfileDir,
  OPEN_WAIT_MS,
} from "./app-harness.js";
import { launchSecond, removeTestDir } from "./electron-harness.js";

let app: AppHarness | undefined;
const dirs: string[] = [];
afterEach(async () => {
  await app?.quit();
  app = undefined;
  for (const d of dirs.splice(0)) removeTestDir(d);
});

const L = "window.__kineticLayout";
const ASKING = "!!document.querySelector('[data-confirm-ok]')";
/** chmod does not stop root, and Windows has no POSIX modes for folders. */
const noChmod = process.platform === "win32" || process.getuid?.() === 0;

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

  it.skipIf(noChmod)(
    "Quit Without Saving writes neither the typing nor the project change, though the disk takes them again",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "kinetic-ending-"));
      dirs.push(dir);
      const proj = join(dir, "hello-short");
      copyExample(proj);
      const components = join(proj, "components");
      const project = join(proj, "project.json");
      const a = await launchApp({ size: [1280, 800], mode: "shown", folder: proj });
      app = a;
      await a.waitFor("!!window.__kineticPreview.store.getState().project", { label: "opened" });
      await a.ui(
        `(window.__kineticPreview.store.setState({ selection: { clips: ["title"], keyframes: [] } }), 0)`,
      );
      await a.ui(`window.__kineticTest.api.runCommand("code.edit").then(() => 0)`);
      const view = `document.querySelector("[data-code-editor] .cm-content")?.cmTile?.root?.view`;
      const editor = a.win("code-editor");
      await editor.waitFor(`(${view}?.state.doc.length ?? 0) > 0`, { label: "the code shown" });
      await a.whenSettled();
      const files = [project, join(components, "TitleSlam.ts")];
      const before = files.map((f) => readFileSync(f, "utf8"));
      try {
        chmodSync(components, 0o555);
        chmodSync(project, 0o444);
        // the view's own change, as typing makes it: this window may have no size, so no real keys
        await editor.ui(`(${view}.dispatch({ changes: { from: 0, insert: "// typed" } }), 0)`);
        await editor.waitFor(
          `document.querySelector("[data-code-editor] [data-save]")?.dataset.save === "failed"`,
          { label: "the typing refused" },
        );
        await a.ui(
          `window.__kineticTest.history.applyBatch([{ type: "setProjectPref", payload: { id: "test.ending.n", value: 7 } }], { by: "you" }).then(() => 0)`,
        );
        expect(await a.ui("window.__kineticTest.history.unsavedCount()")).toBe(1);
        // the editor had the focus last, as on Linux, where its window is a real one: the question
        // is the main window's all the same
        await editor.ui("(window.dispatchEvent(new Event('focus')), 0)");
        expect(await a.ui("window.__kineticWindows.current()")).toBe("code-editor");
        expect(await a.closeWindow()).toBe(true);
        await a.waitFor(ASKING, { label: "the quit asks" });
      } finally {
        // the disk takes writes again before the answer
        chmodSync(components, 0o755);
        chmodSync(project, 0o644);
      }
      await a.endsBy("(document.querySelector('[data-confirm-ok]').click(), 0)");
      app = undefined;
      expect(files.map((f) => readFileSync(f, "utf8"))).toEqual(before);
    },
  );

  it("a launch during a quit's hidden wait turns the quit back: the window comes back with its folder open (#147)", async () => {
    const dir = newProfileDir();
    dirs.push(dir);
    const a = await launchApp({ size: [1280, 800], mode: "shown", userDataDir: dir });
    app = a;
    await a.whenSettled();
    const shownBoundMs = flushBoundMs(await a.slowIoMs());
    // the disk stalls: a change's write waits at the gate until the test lets it go
    await a.holdWrites(true);
    await a.ui('void window.kinetic.state.update({ lastNewProjectParent: "/held/at/quit" })');
    // the page's calls are answered in order: once this one is, main has the update queued
    await a.ui("window.kinetic.state.get()");
    // the user's quit (the OS's close button): the ending starts, the window hides
    expect(await a.closeWindow()).toBe(true);
    // the shown bound has passed with the write still held: the quit waits on, hidden (the open
    // bound covers the shown bound, the slow-disk mode on Windows included)
    expect(shownBoundMs).toBeLessThan(OPEN_WAIT_MS);
    await expect
      .poll(async () => (await a.endingNotes()).join("\n"), { timeout: OPEN_WAIT_MS })
      .toContain("Settings writes outlived the shown bound");
    expect((await a.windowShown()).visible).toBe(false);
    // a launch now: it hands its folder over and exits, and the quit turns back
    const folder = EXAMPLE_PROJECT;
    expect(await launchSecond({ userDataDir: dir, folder })).toBe(0);
    await expect
      .poll(async () => await a.windowShown(), { timeout: OPEN_WAIT_MS })
      .toEqual({ visible: true, hides: 1 });
    await expect.poll(async () => await a.folders(), { timeout: OPEN_WAIT_MS }).toContain(folder);
    // the held write still lands once the disk lets it go, and the app runs on
    await a.holdWrites(false);
    await a.whenSettled();
    const saved = JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) as {
      lastNewProjectParent?: string;
    };
    expect(saved.lastNewProjectParent).toBe("/held/at/quit");
    expect(await a.ui("1 + 1")).toBe(2);
  });

  it("a launch during a restart's ending turns it back: no failure said, the window back with its folder open (#147)", async () => {
    const dir = newProfileDir();
    dirs.push(dir);
    const a = await launchApp({ size: [1280, 800], mode: "shown", userDataDir: dir });
    app = a;
    await a.whenSettled();
    // the user settings file's write stalls (state.json, which the restart's start writes, doesn't)
    await a.holdWrites(true, "settings.json");
    await a.ui('void window.kinetic.settings.set("user", "kinetic.output.runsKept", 21)');
    await a.ui("window.kinetic.state.get()");
    // Restart Now, as the page asks it: its answer is kept for the test
    await a.ui(
      "void window.kinetic.app.restart().then((v) => { window.__restartAnswer = String(v); }, (e) => { window.__restartAnswer = 'failed: ' + e; })",
    );
    // its ending has started (the window hides first) and waits on the held write
    await expect.poll(async () => (await a.windowShown()).hides, { timeout: OPEN_WAIT_MS }).toBe(1);
    const folder = EXAMPLE_PROJECT;
    await a.launchArrives(folder);
    // answered as cancelled, not as a failure to save: nothing is said
    await expect
      .poll(async () => await a.ui("window.__restartAnswer ?? null"), { timeout: OPEN_WAIT_MS })
      .toBe("cancelled");
    expect(await a.windowShown()).toEqual({ visible: true, hides: 1 });
    await expect.poll(async () => await a.folders(), { timeout: OPEN_WAIT_MS }).toContain(folder);
    expect(await a.restarts()).toEqual([]);
    expect(await a.ui("window.__kineticTest.toasts()")).toEqual([]);
    // the held write lands, and what the turned-back ending's writes said is no quit's
    await a.holdWrites(false);
    await a.whenSettled();
    expect((await a.endingNotes()).join("\n")).not.toContain("still running at quit");
    const saved = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8")) as {
      values?: Record<string, unknown>;
    };
    expect(saved.values?.["kinetic.output.runsKept"]).toBe(21);
    // no restart came: the next start follows When Kinetic Starts
    const state = JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) as {
      reopenAtStart?: boolean;
    };
    expect(state.reopenAtStart).toBeUndefined();
  });
});
