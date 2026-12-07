/**
 * Opening a project in the real window: start screen, recent and relaunch, dropping a folder, and
 * a second launch. Set KINETIC_LOOK_SHOTS=<folder> to save screenshots.
 */
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  EXAMPLE_PROJECT,
  INPUT_WAIT_MS,
  launchApp,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";

const desktopDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** This file's copy of the example (the app writes .kinetic/ into what it opens). */
const example = EXAMPLE_PROJECT;

let app: AppHarness | undefined;
const temps: string[] = [];
afterEach(async () => {
  await app?.quit();
  app = undefined;
  for (const d of temps.splice(0)) removeTestDir(d);
});
const temp = (): string => {
  const d = mkdtempSync(join(tmpdir(), "kinetic-open-"));
  temps.push(d);
  return d;
};

const START = "!!document.querySelector('[data-start-screen]')";
const DROP = "!!document.querySelector('[data-drop-overlay]')";
const shots = process.env.KINETIC_LOOK_SHOTS;
async function shot(a: AppHarness, name: string) {
  if (!shots) return;
  await a.waitFor(ANIMATIONS_DONE, { label: "animations finished" });
  mkdirSync(shots, { recursive: true });
  writeFileSync(join(shots, name), await a.capture());
}
const until = (a: AppHarness, js: string) =>
  vi.waitFor(async () => expect(await a.ui(js)).toBeTruthy(), { timeout: INPUT_WAIT_MS });
const buttons =
  "[...document.querySelectorAll('[data-start-screen] button')].map(b => b.textContent)";

describe("opening a project", () => {
  it("no last project → start screen with Open and Recent, and no example button", async () => {
    app = await launchApp({ size: [1280, 800] });
    await until(app, START);
    expect(await app.ui(buttons)).toEqual(["New Project…", "Open Project…"]);
    expect(
      await app.ui(
        "[...document.querySelectorAll('[data-start-screen] button, [data-start-screen] a')].filter(b => /example/i.test(b.textContent + ' ' + (b.getAttribute('aria-label') ?? '') + ' ' + (b.title ?? ''))).length",
      ),
    ).toBe(0);
    expect(await app.ui("document.querySelector('.k-start-recent-title')?.textContent")).toBe(
      "Recent",
    );
    expect(await app.title()).toBe("Kinetic");
    await shot(app, "task-9-start-screen.png");
  });

  it("opening hello-short → title 'hello-short – Kinetic', recent has it, relaunch reopens it", async () => {
    const userDataDir = temp();
    app = await launchApp({ size: [1280, 800], userDataDir });
    await until(app, START);
    await app.ui(`window.kinetic.project.open(${JSON.stringify(example)}).then(() => 0)`);
    await until(app, `!${START}`);
    await vi.waitFor(async () => expect(await app?.title()).toBe("hello-short – Kinetic"), {
      timeout: INPUT_WAIT_MS,
    });
    const settings = (await app.ui("window.kinetic.state.get()")) as {
      recent: string[];
      lastProject: string;
    };
    expect(settings.recent[0]).toBe(example);
    expect(settings.lastProject).toBe(example);
    expect(await app.ui("document.querySelector('.k-statusbar')?.textContent")).toContain(
      "hello-short",
    );
    await shot(app, "task-9-project-open.png");
    await app.quit();

    app = await launchApp({ size: [1280, 800], userDataDir });
    await until(app, `!${START}`);
    await vi.waitFor(async () => expect(await app?.title()).toBe("hello-short – Kinetic"), {
      timeout: INPUT_WAIT_MS,
    });
  });

  it("a folder without project.json shows the message and stays on the start screen", async () => {
    app = await launchApp({ size: [1280, 800] });
    await until(app, START);
    const empty = temp();
    const r = await app.ui(`window.kinetic.project.open(${JSON.stringify(empty)})`);
    expect(r).toEqual({
      ok: false,
      message: "No project.json in this folder",
      project: true,
      dir: empty,
      cause: "noProjectJson",
    });
    expect(await app.ui(START)).toBe(true);
  });

  it("Close project returns to the start screen and the next launch starts there", async () => {
    const userDataDir = temp();
    app = await launchApp({ size: [1280, 800], userDataDir, folder: example });
    await until(app, `!${START}`);
    // Through the File menu, as a user would.
    await app.ui(
      "[...document.querySelectorAll('.k-menubar-btn')].find(b => b.textContent === 'File').click()",
    );
    await until(app, "!!document.querySelector('[role=menu]')");
    await app.ui(
      "[...document.querySelectorAll('[role=menuitem]')].find(i => i.textContent.startsWith('Close Project')).click()",
    );
    await until(app, START);
    expect(await app.title()).toBe("Kinetic");
    await app.quit();
    app = await launchApp({ size: [1280, 800], userDataDir });
    await until(app, START);
  });
});

describe("a project that won't open, with the start screen up", () => {
  const ERROR = "document.querySelector('[data-start-error]')";
  /**
   * Toasts about the failed open ever raised on this page (the Compact layout suggestion may be
   * there; it is not one): from the page's record, so one that already timed out still counts.
   */
  const TOASTS =
    "window.__kineticTest.toasts().filter(t => /exist|internal error|project/i.test(t)).join('|')";
  /** Where everything on the start screen is: equal before and after means nothing moved. */
  const PLACES = `JSON.stringify([...document.querySelectorAll('[data-start-screen] h1, [data-start-screen] p, [data-start-screen] button, [data-start-screen] h2, .k-start-recent-name')].map(e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); }))`;

  it("from the command line: the error shows on the start screen, in Output, and in no toast", async () => {
    app = await launchApp({ size: [1280, 800], folder: join(temp(), "gone") });
    await until(app, START);
    await until(app, `${ERROR}?.textContent.includes("Check that the folder still exists")`);
    expect(await app.ui(`${ERROR}.getAttribute('role')`)).toBe("alert");
    expect(await app.ui(TOASTS)).toBe("");
    // Not seen yet: Output is behind the start screen.
    expect(await app.ui("document.querySelector('[data-status=output]')?.dataset.count")).toBe("1");
  });

  it("from a recent project that is gone: the error takes that row's place and nothing moves", async () => {
    app = await launchApp({ size: [1280, 800] });
    await until(app, START);
    const dir = join(temp(), "moved-away");
    cpSync(join(desktopDir, "test", "fixtures", "ok"), dir, { recursive: true });
    await app.ui(`window.kinetic.project.open(${JSON.stringify(dir)}).then(() => 0)`);
    await until(app, `!${START}`);
    await app.ui("window.__kineticTest.api.runCommand('file.close').then(() => 0)");
    await until(app, `${START} && !!document.querySelector('.k-start-recent-item')`);
    // the open's snapshot runs on after the close: on Windows its open files hold the folder
    await app.snapshotsTaken();
    renameSync(dir, `${dir}-renamed`);
    const before = await app.ui(PLACES);
    await app.ui("document.querySelector('.k-start-recent-item').focus(), 0");
    await app.ui("document.querySelector('.k-start-recent-item').click(), 0");
    await until(app, `!!${ERROR}`);
    expect(await app.ui(`${ERROR}.closest('.k-start-recent-item') !== null`)).toBe(true);
    expect(await app.ui(`${ERROR}.textContent`)).toContain("Check that the folder still exists");
    expect(await app.ui(PLACES)).toBe(before);
    expect(await app.ui("document.activeElement?.classList.contains('k-start-recent-item')")).toBe(
      true,
    );
    expect(await app.ui(TOASTS)).toBe("");
  });

  it("a failed open from a recent row announces once, outside the row button", async () => {
    app = await launchApp({ size: [1280, 800] });
    await until(app, START);
    const dir = join(temp(), "moved-away-2");
    cpSync(join(desktopDir, "test", "fixtures", "ok"), dir, { recursive: true });
    await app.ui(`window.kinetic.project.open(${JSON.stringify(dir)}).then(() => 0)`);
    await until(app, `!${START}`);
    await app.ui("window.__kineticTest.api.runCommand('file.close').then(() => 0)");
    await until(app, `${START} && !!document.querySelector('.k-start-recent-item')`);
    // the open's snapshot runs on after the close: on Windows its open files hold the folder
    await app.snapshotsTaken();
    renameSync(dir, `${dir}-renamed`);
    const RECTS = `JSON.stringify(['.k-start-recent-item', '.k-start-recent-list'].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); }))`;
    const before = await app.ui(RECTS);
    await app.ui("document.querySelector('.k-start-recent-item').click(), 0");
    await until(app, `!!${ERROR}`);
    const ALERTS = "[...document.querySelectorAll('[data-start-screen] [role=alert]')]";
    await until(
      app,
      `${ALERTS}.some(a => a.textContent.includes("Check that the folder still exists"))`,
    );
    expect(await app.ui("document.querySelector('.k-start-recent-item [role=alert]')")).toBeNull();
    expect(
      await app.ui(
        `${ALERTS}.filter(a => a.textContent.includes("Check that the folder still exists")).length`,
      ),
    ).toBe(1);
    expect(await app.ui(`${ERROR}.closest('.k-start-recent-item') !== null`)).toBe(true);
    expect(await app.ui(`${ERROR}.textContent`)).toContain("Check that the folder still exists");
    expect(await app.ui(RECTS)).toBe(before);
  });

  it("the last project, gone since last time: the start screen says so", async () => {
    const userDataDir = temp();
    const dir = join(temp(), "last");
    cpSync(join(desktopDir, "test", "fixtures", "ok"), dir, { recursive: true });
    app = await launchApp({ size: [1280, 800], userDataDir, folder: dir });
    await until(app, `!${START}`);
    // no settle first: quit() itself waits for the open's last-project write (flushStores); on a
    // slow disk that write was once lost, and the next start had nothing to restore
    await app.quit();
    removeTestDir(dir);
    app = await launchApp({ size: [1280, 800], userDataDir });
    await until(app, START);
    await until(app, `${ERROR}?.textContent.includes("Check that the folder still exists")`);
    expect(await app.ui(TOASTS)).toBe("");
  });
});

describe("quitting saves the last project", () => {
  // The OS asking the app to quit goes through the real before-quit hold, with no settle first:
  // the open's last-project write still lands, and the session ends clean, so the next start
  // opens the project again (after a crash it waits for "Reopen" instead).
  // - SIGTERM is the logout path on Linux and macOS. Windows has no SIGTERM to send: a kill
  //   there is always the hard kind (TerminateProcess), which is a crash.
  // - The window's close is the user's quit on every platform, and Windows' graceful one (the
  //   close button, or WM_CLOSE as `taskkill` without /F sends it).
  const quits = [
    {
      by: "a SIGTERM",
      skip: process.platform === "win32",
      quit: (a: AppHarness) => a.signal("SIGTERM"),
    },
    { by: "closing the window", skip: false, quit: (a: AppHarness) => a.closeToQuit() },
  ];
  for (const q of quits) {
    it.skipIf(q.skip)(
      `after ${q.by} with no settle first, the next start opens the last project`,
      async () => {
        const userDataDir = temp();
        const dir = join(temp(), "last-term");
        cpSync(join(desktopDir, "test", "fixtures", "ok"), dir, { recursive: true });
        app = await launchApp({ size: [1280, 800], userDataDir, folder: dir });
        await until(app, `!${START}`);
        await q.quit(app);
        app = await launchApp({ size: [1280, 800], userDataDir });
        await until(app, `!${START}`);
        expect(await app.title()).toBe("last-term – Kinetic");
      },
    );
  }
});

describe("dropping a folder", () => {
  it("dropping exactly one folder shows 'Open Project' overlay and opens it; a file shows nothing", async () => {
    app = await launchApp({ size: [1280, 800] });
    await until(app, START);

    // What the page has drawn once it has handled a drag over it: a native drag is not in the
    // barrier's input queue, so count the page's own dragover events, then wait two frames.
    const a = app;
    await a.ui(
      "window.__drags = 0; addEventListener('dragover', () => window.__drags++, true); true",
    );
    const dragOver = async (files: string[]) => {
      const seen = (await a.ui("window.__drags")) as number;
      await a.dragFiles("dragEnter", files);
      await a.dragFiles("dragOver", files);
      await a.waitFor(`window.__drags > ${seen}`, { label: "the page handled the dragover" });
      await a.ui(
        "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(0))))",
      );
      return (await a.ui(DROP)) as boolean;
    };

    const file = join(temp(), "notes.txt");
    writeFileSync(file, "hi");
    expect(await dragOver([file])).toBe(false);
    await app.dragFiles("dragCancel", [file]);

    const two = [temp(), temp()];
    expect(await dragOver(two)).toBe(false);
    await app.dragFiles("dragCancel", two);

    // The control: the same wait shows the overlay for one folder, so "false" above was read
    // after the page had drawn what the drag made.
    expect(await dragOver([example])).toBe(true);
    expect(await app.ui("document.querySelector('.k-drop-title')?.textContent")).toBe(
      "Open Project",
    );
    await shot(app, "task-9-drop-overlay.png");
    await app.dragFiles("drop", [example]);
    await until(app, `!${DROP}`);
    await until(app, `!${START}`);
    await vi.waitFor(async () => expect(await app?.title()).toBe("hello-short – Kinetic"), {
      timeout: INPUT_WAIT_MS,
    });
  });
});

describe("second launch", () => {
  it("second launch with a folder focuses the first window and opens that folder", async () => {
    app = await launchApp({ size: [1280, 800] });
    await until(app, START);
    const electron = createRequire(import.meta.url)("electron") as unknown as string;
    const code = await new Promise<number | null>((resolve) => {
      const c = spawn(electron, [join(desktopDir, "dist", "main.cjs"), example], {
        stdio: "ignore",
        env: { ...process.env, KINETIC_USER_DATA: app?.userDataDir ?? "" },
      });
      c.on("exit", resolve);
    });
    expect(code).toBe(0);
    await until(app, `!${START}`);
    await vi.waitFor(async () => expect(await app?.title()).toBe("hello-short – Kinetic"), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await app.folders()).toEqual([example]);
  });
});
