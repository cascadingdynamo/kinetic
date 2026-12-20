/**
 * Opening a project in the real window: start screen, recent and relaunch, dropping a folder, and
 * a second launch. Set KINETIC_LOOK_SHOTS=<folder> to save screenshots.
 */
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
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
  press,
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
/** When Kinetic Starts: Last Project (the default is the start screen). */
const startWithLast = (a: AppHarness) =>
  a.ui(
    'window.kinetic.settings.set("user", "kinetic.startup.startWith", "lastProject").then(() => 0)',
  );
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

  it("opening hello-short → title 'hello-short – Kinetic', recent has it; a relaunch shows the start screen, or reopens it with Last Project", async () => {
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

    // the default: the start screen, with the project first in Recent
    app = await launchApp({ size: [1280, 800], userDataDir });
    await until(app, START);
    await until(app, "!!document.querySelector('.k-start-recent-item')");
    expect(await app.title()).toBe("Kinetic");
    await startWithLast(app);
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

  it("a restart's mark left by a launch with a folder is cleared: the next plain start shows the start screen", async () => {
    const userDataDir = temp();
    // a restart marked the next start, but a launch with a folder came first
    writeFileSync(
      join(userDataDir, "state.json"),
      JSON.stringify({ recent: [example], lastProject: example, reopenAtStart: true }),
    );
    const dir = join(temp(), "given");
    cpSync(join(desktopDir, "test", "fixtures", "ok"), dir, { recursive: true });
    app = await launchApp({ size: [1280, 800], userDataDir, folder: dir });
    await until(app, `!${START}`);
    await vi.waitFor(async () => expect(await app?.title()).toBe("given – Kinetic"), {
      timeout: INPUT_WAIT_MS,
    });
    await app.whenSettled();
    expect(
      ((await app.ui("window.kinetic.state.get()")) as { reopenAtStart?: boolean }).reopenAtStart,
    ).toBeUndefined();
    await app.quit();
    app = await launchApp({ size: [1280, 800], userDataDir });
    await until(app, START);
    expect(await app.title()).toBe("Kinetic");
  });

  it("Close project returns to the start screen and the next launch starts there", async () => {
    const userDataDir = temp();
    app = await launchApp({ size: [1280, 800], userDataDir, folder: example });
    await until(app, `!${START}`);
    // even with Last Project: a closed project is not the last one
    await startWithLast(app);
    // the close waits for the opening copy: on the slow disk, longer than the waits below
    await app.snapshotsTaken();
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

  const row = "document.querySelector('.k-start-recent-item')";
  const recovery = "document.querySelector('[data-recent-recovery]')";
  const recent = "window.kinetic.state.get().then(s => s.recent)";
  async function expectRecovered(a: AppHarness, dir: string) {
    await until(a, `!${START} && !${recovery}`);
    // Main publishes the open project before it finishes saving the recent list.
    await a.whenSettled();
    expect(await a.ui(recent)).toEqual([dir]);
  }

  async function moveRecent(a: AppHarness, dir: string) {
    await until(a, START);
    cpSync(join(desktopDir, "test", "fixtures", "ok"), dir, { recursive: true });
    await a.ui(`window.kinetic.project.open(${JSON.stringify(dir)}).then(() => 0)`);
    await until(a, `!${START}`);
    await a.ui("window.__kineticTest.api.runCommand('file.close').then(() => 0)");
    // No test-side wait between Close and rename, also on slow storage (#283).
    await a.moveFolder(dir, `${dir}-renamed`, "closed");
    await until(a, `${START} && !!${row}`);
  }

  it("a moved recent keeps its place, announces once and can be located without a duplicate", async () => {
    const dir = join(temp(), "hello-short");
    const moved = `${dir}-renamed`;
    app = await launchApp({ size: [1280, 800], pickedProject: moved });
    await moveRecent(app, dir);
    const before = await app.ui(PLACES);
    await app.ui(`${row}.focus(), ${row}.click(), 0`);
    await until(app, `!!${recovery}`);
    expect(await app.ui("document.querySelector('[data-recent-path]').textContent")).toBe(dir);
    expect(await app.ui(recent)).toEqual([dir]);
    expect(
      await app.ui(
        `${recovery}.closest("dialog").getAttribute("aria-describedby") === ${recovery}.id`,
      ),
    ).toBe(true);
    await app.ui("document.querySelector('[data-recent-retry]').click(), 0");
    const alerts = "[...document.querySelectorAll('dialog[open] [role=alert]')]";
    await until(
      app,
      `${alerts}.some(a => a.textContent.includes("Check that the folder still exists"))`,
    );
    expect(
      await app.ui(
        `${alerts}.filter(a => a.textContent.includes("Check that the folder still exists")).length`,
      ),
    ).toBe(1);
    expect(await app.ui("document.querySelector('.k-start-recent-item [role=alert]')")).toBeNull();
    expect(await app.ui(PLACES)).toBe(before);
    expect(await app.ui(TOASTS)).toBe("");
    await shot(app, "recent-recovery.png");
    await press(app, "Escape");
    await until(app, `!${recovery} && document.activeElement === ${row}`);
    expect(await app.ui(`${ERROR}.closest('.k-start-recent-item') !== null`)).toBe(true);
    await until(app, "!!document.querySelector('[data-recent-missing]')");
    expect(await app.ui(`${row}.textContent`)).not.toContain("Couldn't open");
    await shot(app, "recent-unavailable.png");
    await press(app, "Enter");
    await until(app, `!!${recovery}`);
    await app.ui("document.querySelector('[data-recent-locate]').click(), 0");
    await expectRecovered(app, moved);
  });

  it("a returned drive opens on retry and removing the shortcut leaves its files intact", async () => {
    const dir = join(temp(), "drive");
    app = await launchApp({ size: [1280, 800], pickedProject: "" });
    await moveRecent(app, dir);
    await app.ui(`${row}.click(), 0`);
    await until(app, `!!${recovery}`);
    await app.ui("document.querySelector('[data-recent-locate]').click(), 0");
    await app.whenSettled();
    expect(await app.ui(recent)).toEqual([dir]);
    await app.moveFolder(`${dir}-renamed`, dir);
    await app.ui("document.querySelector('[data-recent-retry]').click(), 0");
    await expectRecovered(app, dir);
    await app.ui("window.__kineticTest.api.runCommand('file.close').then(() => 0)");
    await until(app, "!!document.querySelector('[data-remove-recent]')");
    await app.ui("document.querySelector('[data-remove-recent]').click(), 0");
    await until(app, `!${row}`);
    expect(await app.ui(recent)).toEqual([]);
    expect(existsSync(join(dir, "project.json"))).toBe(true);
  });

  it("the recovery controls and accessible names follow the language, keeping the actual path", async () => {
    const localesDir = temp();
    const userDataDir = temp();
    const dir = join(temp(), "hello-short");
    writeFileSync(
      join(localesDir, "xx.json"),
      JSON.stringify({
        "start.recent.locate": "Xx Locate",
        "start.recent.retry": "Xx Retry",
        "start.recent.remove": "Xx Remove",
        "start.recent.removeFolder": "Xx Forget {folder}",
        "start.recent.missing": "Xx Missing",
      }),
    );
    writeFileSync(
      join(userDataDir, "settings.json"),
      JSON.stringify({ version: 2, values: { "kinetic.appearance.language": "xx" } }),
    );
    app = await launchApp({ size: [1280, 800], localesDir, userDataDir });
    await moveRecent(app, dir);
    const removeName = "document.querySelector('[data-remove-recent]').getAttribute('aria-label')";
    expect(await app.ui(removeName)).toBe(`Xx Forget ${dir}`);
    await app.ui(`${row}.click(), 0`);
    await until(app, `!!${recovery}`);
    for (const [action, text] of [
      ["locate", "Xx Locate"],
      ["retry", "Xx Retry"],
      ["remove", "Xx Remove"],
    ]) {
      expect(await app.ui(`document.querySelector('[data-recent-${action}]').textContent`)).toBe(
        text,
      );
    }
    await shot(app, "recent-language.png");
    await press(app, "Escape");
    await until(app, `!${recovery}`);
    await app.ui(
      'window.__kineticTest.settings.setValue("kinetic.appearance.language", "en").then(() => 0)',
    );
    await app.ui("window.__kineticTest.loadLanguage().then(() => 0)");
    await until(
      app,
      `${removeName}?.includes(${JSON.stringify(dir)}) && !${removeName}.includes('Xx')`,
    );
  });

  it("the last project, gone since last time: the start screen says so", async () => {
    const userDataDir = temp();
    const dir = join(temp(), "last");
    cpSync(join(desktopDir, "test", "fixtures", "ok"), dir, { recursive: true });
    app = await launchApp({ size: [1280, 800], userDataDir, folder: dir });
    await until(app, `!${START}`);
    await startWithLast(app);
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
  // opens the project again with When Kinetic Starts on Last Project (after a crash it waits for
  // "Reopen" instead).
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
        await startWithLast(app);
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
