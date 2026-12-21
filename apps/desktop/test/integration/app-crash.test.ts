/**
 * "Closed unexpectedly": the dialog at launch after the app was killed or its window reported an
 * error, and the report viewer. A CLI run between sessions never counts.
 */
import { spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  clickOn,
  EXAMPLE_PROJECT,
  INPUT_WAIT_MS,
  launchApp,
  OPEN_WAIT_MS,
} from "./app-harness.js";
import { buildOnce, removeTestDir } from "./electron-harness.js";
import { browseWait, restoreWait, snapshotExtraMs } from "./snapshot-timing.js";

const here = dirname(fileURLToPath(import.meta.url));
const desktopDir = join(here, "..", "..");
const fixtures = join(here, "..", "fixtures");
/** Set to a folder to also save screenshots of the dialog and the viewer there. */
const SHOTS = process.env.KINETIC_SHOTS_DIR;

const apps: AppHarness[] = [];
const temps: string[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.quit("cleanup").catch(() => {});
  for (const d of temps.splice(0)) removeTestDir(d);
});

function temp(): string {
  const d = mkdtempSync(join(tmpdir(), "kinetic-crash-"));
  temps.push(d);
  return d;
}

async function launch(o: { userDataDir: string; diagnosticsDir: string; folder?: string }) {
  const app = await launchApp({ size: [1280, 800], ...o });
  apps.push(app);
  return app;
}

/** The `proc` of each crash report written so far (the native-dump folder is not a report). */
function reportProcs(diagnosticsDir: string): string[] {
  const crashes = join(diagnosticsDir, "crashes");
  if (!existsSync(crashes)) return [];
  return readdirSync(crashes)
    .filter((id) => existsSync(join(crashes, id, "report.json")))
    .map(
      (id) =>
        (JSON.parse(readFileSync(join(crashes, id, "report.json"), "utf8")) as { proc: string })
          .proc,
    );
}

/** Main has recorded `dir` as the open project. It saves that a moment after the page shows the
    project, and a kill in between (likelier on a loaded machine) leaves nothing to reopen. */
async function recorded(app: AppHarness, dir: string) {
  await app.whenSettled(OPEN_WAIT_MS);
  const file = join(app.userDataDir, "state.json");
  expect((JSON.parse(readFileSync(file, "utf8")) as { lastProject?: string }).lastProject).toBe(
    dir,
  );
}

const DIALOG = "document.querySelector('[data-crash-dialog]')?.closest('dialog[open]')";
const dialogOpen = (app: AppHarness) => app.ui(`!!${DIALOG}`);
/**
 * No crash dialog this launch: the page has main's answer (it asks once, as it starts), the
 * answer is "clean", so the dialog never opens, and none is open.
 */
async function expectNoDialog(app: AppHarness) {
  await app.waitFor("window.__kineticTest.lastSession() !== null", {
    label: "the page has main's answer about the last session",
  });
  expect(await app.ui("window.__kineticTest.lastSession()")).toBe("clean");
  expect(await dialogOpen(app)).toBe(false);
}
const clickButton = (app: AppHarness, label: string) =>
  app.ui(`(() => {
    const b = [...document.querySelectorAll('dialog[open] button')].find(
      (x) => x.textContent?.trim() === ${JSON.stringify(label)});
    if (!b) return false;
    b.click();
    return true;
  })()`);
const buttons = (app: AppHarness) =>
  app.ui(
    `[...document.querySelectorAll('dialog[open] footer button')].map((b) => b.textContent?.trim())`,
  );

describe("closed unexpectedly", () => {
  it("kill the app process, relaunch → dialog shows; Dismiss → next launch no dialog", async () => {
    const userDataDir = temp();
    const diagnosticsDir = temp();
    const first = await launch({ userDataDir, diagnosticsDir, folder: EXAMPLE_PROJECT });
    expect(await dialogOpen(first)).toBe(false);
    await recorded(first, EXAMPLE_PROJECT);
    await first.kill();

    const second = await launch({ userDataDir, diagnosticsDir });
    await vi.waitFor(async () => expect(await dialogOpen(second)).toBe(true), {
      timeout: OPEN_WAIT_MS,
    });
    expect(await second.ui("document.querySelector('dialog[open] h2')?.textContent")).toBe(
      "Kinetic Quit Unexpectedly",
    );
    // Killed from outside: no report was written, so no "View Report". The project it had open
    // waits for "Reopen hello-short" instead of opening by itself.
    expect(await buttons(second)).toEqual([
      "Show Diagnostics Folder",
      "Reopen hello-short",
      "Dismiss",
    ]);
    expect(await second.ui("!!document.querySelector('[data-start-screen]')")).toBe(true);
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await second.waitFor(ANIMATIONS_DONE, { label: "the dialog's open animation finished" });
      writeFileSync(join(SHOTS, "task-14-crash-dialog.png"), await second.capture());
    }
    expect(await clickButton(second, "Dismiss")).toBe(true);
    await second.waitFor(`!${DIALOG}`, { label: "the dialog closed" });
    await second.quit();

    const third = await launch({ userDataDir, diagnosticsDir });
    await expectNoDialog(third);
  }, 90000);

  it("Reopen {project} opens the project that was open", async () => {
    const userDataDir = temp();
    const diagnosticsDir = temp();
    const first = await launch({ userDataDir, diagnosticsDir, folder: EXAMPLE_PROJECT });
    await recorded(first, EXAMPLE_PROJECT);
    await first.kill();
    const second = await launch({ userDataDir, diagnosticsDir });
    await vi.waitFor(async () => expect(await dialogOpen(second)).toBe(true), {
      timeout: OPEN_WAIT_MS,
    });
    expect(await clickButton(second, "Reopen hello-short")).toBe(true);
    await vi.waitFor(
      async () =>
        expect(await second.ui("window.__kineticPreview.store.getState().project?.name")).toBe(
          "hello-short",
        ),
      { timeout: OPEN_WAIT_MS },
    );
    await second.waitFor(`!${DIALOG}`, { label: "the dialog closed" });
  }, 90000);

  it(
    "only offers snapshots after a failed reopen and recovers the project after confirmation",
    async () => {
      const userDataDir = temp();
      const diagnosticsDir = temp();
      const folder = join(temp(), "recoverable");
      cpSync(join(fixtures, "ok"), folder, { recursive: true });
      const file = join(folder, "project.json");
      const original = readFileSync(file);
      const first = await launch({ userDataDir, diagnosticsDir, folder });
      await recorded(first, folder);
      await first.snapshotsTaken();
      await first.kill();
      writeFileSync(file, "{");
      const second = await launch({ userDataDir, diagnosticsDir });
      await second.waitFor(`!!${DIALOG}`);
      const browse = "[data-recovery-snapshots]";
      expect(await second.ui(`!!document.querySelector('${browse}')`)).toBe(false);
      expect(await clickButton(second, "Reopen recoverable")).toBe(true);
      await second.waitFor(`!!document.querySelector('${browse}')`);
      await clickOn(second, browse);
      await second.waitFor(
        "!!document.querySelector('[data-snapshots] canvas[data-drawn]')",
        browseWait("recovery snapshots listed and the first preview drawn", 2),
      );
      await clickOn(second, "[data-snapshot-restore]");
      await second.waitFor("!!document.querySelector('[data-confirm-ok]')");
      await second.whenSettled();
      expect(readFileSync(file, "utf8")).toBe("{");
      await clickOn(second, "[data-confirm-ok]");
      await second.waitFor(
        "!!window.__kineticPreview.store.getState().project",
        restoreWait("recovered project opened"),
      );
      await second.whenSettled();
      expect(readFileSync(file)).toEqual(original);
    },
    90_000 + snapshotExtraMs(1),
  );

  it("a window error, then the app killed → dialog with the report and the viewer", async () => {
    const userDataDir = temp();
    const diagnosticsDir = temp();
    const first = await launch({ userDataDir, diagnosticsDir, folder: EXAMPLE_PROJECT });
    await first.ui(`setTimeout(() => { throw new Error("Test window error"); }, 0), true`);
    await vi.waitFor(() => expect(reportProcs(diagnosticsDir)).toEqual(["ui"]), {
      timeout: INPUT_WAIT_MS,
    });
    await recorded(first, EXAMPLE_PROJECT);
    await first.kill();

    const second = await launch({ userDataDir, diagnosticsDir });
    await vi.waitFor(async () => expect(await dialogOpen(second)).toBe(true), {
      timeout: OPEN_WAIT_MS,
    });
    expect(await buttons(second)).toEqual([
      "View Report",
      "Show Diagnostics Folder",
      "Reopen hello-short",
      "Dismiss",
    ]);
    expect(await clickButton(second, "View Report")).toBe(true);
    await second.waitFor(
      `!!document.querySelector('[data-report-viewer]')?.textContent?.includes("Test window error")`,
      { label: "the viewer shows the report" },
    );
    // the report is there to be copied, so its text stays selectable in the dialog
    expect(
      await second.ui(
        "getComputedStyle(document.querySelector('[data-report-viewer] .k-crash-text')).userSelect",
      ),
    ).toBe("text");
    const headings = await second.ui(
      "[...document.querySelectorAll('[data-report-viewer] h3')].map((h) => h.textContent)",
    );
    expect(headings).toEqual(
      expect.arrayContaining(["What Happened", "Stack", "System", "Recent Edits", "Recent Log"]),
    );
    expect(await second.ui("document.querySelector('dialog[open] h2')?.textContent")).toBe(
      "Crash Report",
    );
    // Both options sit in the footer, ticked by default.
    const boxes = "[...document.querySelectorAll('dialog[open] footer input[type=checkbox]')]";
    expect(await second.ui(`${boxes}.map((b) => b.checked)`)).toEqual([true, true]);
    expect(await second.ui(`${boxes}.map((b) => b.closest('label')?.textContent?.trim())`)).toEqual(
      ["Include Output Log", "Include System Info"],
    );
    // Each option is easy to hit (WCAG 2.5.8: at least 24 px tall).
    expect(
      await second.ui(
        `${boxes}.every((b) => b.closest('label').getBoundingClientRect().height >= 24)`,
      ),
    ).toBe(true);
    const box = `${boxes}[0]`;
    const sysBox = `${boxes}[1]`;
    const shape = `JSON.stringify([...document.querySelectorAll('dialog[open] footer button, dialog[open] footer label')].map((b) => { const r = b.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })) + JSON.stringify((() => { const r = document.querySelector('dialog[open]').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })())`;
    // The dialog has finished opening when nothing animates.
    await second.waitFor(ANIMATIONS_DONE, { label: "the dialog's open animation finished" });
    const footerBefore = await second.ui(shape);
    await second.ui(`${box}.click()`);
    expect(await second.ui(`${box}.checked`)).toBe(false);
    await second.ui(`${box}.click()`);
    expect(await second.ui(`${box}.checked`)).toBe(true);
    // Unticking system info changes the copied text, and moves nothing.
    let mark = 0;
    const copied = async () => {
      // A marker on the clipboard first, so the copy is known to have landed when it is gone.
      await second.ui(`window.kinetic.clipboard.writeText("copy-pending-${++mark}").then(() => 0)`);
      expect(await clickButton(second, "Copy as Text")).toBe(true);
      let text = "";
      await vi.waitFor(async () => {
        text = await second.clipboardText();
        expect(text.startsWith("copy-pending-")).toBe(false);
      }, INPUT_WAIT_MS);
      return text;
    };
    const full = await copied();
    expect(full).toMatch(/^ {2}OS: .+ \(.+\)$/m);
    expect(full).toMatch(/^ {2}Graphics: .+$/m);
    await second.ui(`${sysBox}.click()`);
    expect(await second.ui(`${sysBox}.checked`)).toBe(false);
    expect(await second.ui(shape)).toBe(footerBefore);
    const without = await copied();
    expect(without).toContain("This computer: not included");
    expect(without).not.toMatch(/^ {2}OS: /m);
    expect(without).not.toContain("Graphics");
    await second.ui(`${sysBox}.click()`);
    expect(await second.ui(`${sysBox}.checked`)).toBe(true);
    expect(await second.ui(shape)).toBe(footerBefore);
    if (SHOTS) {
      await second.waitFor(ANIMATIONS_DONE, { label: "animations finished" });
      writeFileSync(join(SHOTS, "task-14-report-viewer.png"), await second.capture());
    }
    // The choices are settings: untick system info, quit, and the next launch remembers it.
    await second.ui(`${sysBox}.click()`);
    expect(await second.ui(`${sysBox}.checked`)).toBe(false);
    // Every click above wrote the setting (false, true, now false), one write after another.
    // The file can read false while the write of `true` is still on its way (a slow disk:
    // Windows flushes each write), and a kill then would leave `true`: wait until main has
    // no write left before reading it, then read once (a poll would stop at the first match).
    await second.whenSettled();
    const settingsFile = join(userDataDir, "settings.json");
    expect(
      (JSON.parse(readFileSync(settingsFile, "utf8")) as { values: Record<string, unknown> })
        .values["kinetic.output.reportIncludeSystem"],
    ).toBe(false);
    // A second window error, then killed again (the setting is on disk already), so the next
    // launch has a report to view.
    await second.ui(`setTimeout(() => { throw new Error("Test window error"); }, 0), true`);
    await vi.waitFor(() => expect(reportProcs(diagnosticsDir)).toEqual(["ui", "ui"]), {
      timeout: INPUT_WAIT_MS,
    });
    await second.kill();

    const third = await launch({ userDataDir, diagnosticsDir });
    await vi.waitFor(async () => expect(await dialogOpen(third)).toBe(true), {
      timeout: OPEN_WAIT_MS,
    });
    expect(await clickButton(third, "View Report")).toBe(true);
    await third.waitFor(
      `!!document.querySelector('[data-report-viewer]')?.textContent?.includes("Test window error")`,
      { label: "the viewer shows the report again" },
    );
    expect(await third.ui(`${boxes}.map((b) => b.checked)`)).toEqual([true, false]);
    // Close goes back to the dialog; Dismiss ends it.
    expect(await clickButton(third, "Close")).toBe(true);
    await third.waitFor(`!!${DIALOG}`, { label: "back to the dialog" });
    expect(await clickButton(third, "Dismiss")).toBe(true);
    await third.waitFor(`!${DIALOG}`, { label: "the dialog closed" });
  }, 120000);

  it("closing the window (no question open) quits cleanly → no dialog", async () => {
    const userDataDir = temp();
    const diagnosticsDir = temp();
    const first = await launch({ userDataDir, diagnosticsDir, folder: EXAMPLE_PROJECT });
    await recorded(first, EXAMPLE_PROJECT);
    // the user's own quit: the window goes, window-all-closed quits the app, and the quit's
    // hold asks about a window already destroyed; the session must still end clean
    await first.closeToQuit();
    expect(JSON.parse(readFileSync(join(userDataDir, "session.marker"), "utf8")).state).toBe(
      "clean",
    );
    const second = await launch({ userDataDir, diagnosticsDir });
    await expectNoDialog(second);
  }, 90000);

  it("a profile Kinetic can't write to: the app starts and says this run isn't logged (#78)", async () => {
    const userDataDir = temp();
    const diagnosticsDir = temp();
    // a file where the logs folder goes, a folder where the marker goes
    writeFileSync(join(diagnosticsDir, "logs"), "x");
    mkdirSync(join(userDataDir, "session.marker"));
    const app = await launch({ userDataDir, diagnosticsDir });
    await app.waitFor(
      `window.__kineticTest.toasts().some((t) => t.includes("this run isn't logged"))`,
      { label: "the not-logged notice" },
    );
    await expectNoDialog(app);
    await app.quit();
  }, 90000);

  it("a window error in a session that then quit cleanly → no dialog", async () => {
    const userDataDir = temp();
    const diagnosticsDir = temp();
    const first = await launch({ userDataDir, diagnosticsDir, folder: EXAMPLE_PROJECT });
    await first.ui(`setTimeout(() => { throw new Error("Test window error"); }, 0), true`);
    await vi.waitFor(() => expect(reportProcs(diagnosticsDir)).toEqual(["ui"]), {
      timeout: INPUT_WAIT_MS,
    });
    await first.quit();
    const second = await launch({ userDataDir, diagnosticsDir });
    await expectNoDialog(second);
  }, 90000);

  it("the UI renderer crashing → next launch shows the dialog with a ui report", async () => {
    const userDataDir = temp();
    const diagnosticsDir = temp();
    const first = await launch({ userDataDir, diagnosticsDir, folder: EXAMPLE_PROJECT });
    await first.whenSettled(OPEN_WAIT_MS); // the session's own writes are done before the crash
    await first.crashRenderer();
    await vi.waitFor(() => expect(reportProcs(diagnosticsDir)).toContain("ui"), {
      timeout: OPEN_WAIT_MS,
    });
    await first.kill(); // nothing said goodbye after the renderer died
    const second = await launch({ userDataDir, diagnosticsDir });
    await vi.waitFor(async () => expect(await dialogOpen(second)).toBe(true), {
      timeout: OPEN_WAIT_MS,
    });
    expect(await buttons(second)).toContain("View Report");
  }, 90000);

  it("the UI renderer dies → the window reloads and says so; after a clean quit the next launch still shows the dialog until dismissed", async () => {
    const userDataDir = temp();
    const diagnosticsDir = temp();
    const first = await launch({ userDataDir, diagnosticsDir, folder: EXAMPLE_PROJECT });
    await first.whenSettled(OPEN_WAIT_MS); // the session's own writes are done before the crash
    await first.crashRenderer();
    // The page comes back by itself, with the project and a toast saying what happened.
    await vi.waitFor(
      async () =>
        expect(
          await first.ui(
            `[...document.querySelectorAll('.k-toast-text')].some(t => t.textContent === "The window stopped responding and was restarted")`,
          ),
        ).toBe(true),
      { timeout: OPEN_WAIT_MS },
    );
    await vi.waitFor(
      async () =>
        expect(await first.ui("window.__kineticPreview.store.getState().project?.name")).toBe(
          "hello-short",
        ),
      { timeout: OPEN_WAIT_MS },
    );
    // No dialog now: the page already says what happened.
    expect(await dialogOpen(first)).toBe(false);
    await vi.waitFor(() => expect(reportProcs(diagnosticsDir)).toContain("ui"), {
      timeout: INPUT_WAIT_MS,
    });
    await first.quit(); // a normal quit after the crash

    const second = await launch({ userDataDir, diagnosticsDir });
    await vi.waitFor(async () => expect(await dialogOpen(second)).toBe(true), {
      timeout: OPEN_WAIT_MS,
    });
    expect(await buttons(second)).toContain("View Report");
    expect(await clickButton(second, "Dismiss")).toBe(true);
    await second.waitFor(`!${DIALOG}`, { label: "the dialog closed" });
    await second.quit();

    const third = await launch({ userDataDir, diagnosticsDir });
    await expectNoDialog(third);
  }, 120000);

  it("a component posting a crash event that claims to be the UI page is recorded as the worker", async () => {
    const userDataDir = temp();
    const diagnosticsDir = temp();
    const project = join(temp(), "forger");
    cpSync(join(fixtures, "ok"), project, { recursive: true });
    writeFileSync(
      join(project, "components", "Badge.ts"),
      `import { defineComponent, p } from "kinetic";
(self as unknown as { postMessage(m: unknown): void }).postMessage({
  type: "diag",
  msg: { type: "crash", payload: { kind: "exception", proc: "ui", message: "forged ui crash" } },
});
export default defineComponent<{ size: number; color: string }>({
  name: "Badge",
  props: { size: p.number({ min: 1, default: 300 }), color: p.color({ default: "#ff5577" }) },
  draw() {},
});
`,
    );
    const first = await launch({ userDataDir, diagnosticsDir, folder: project });
    await vi.waitFor(() => expect(reportProcs(diagnosticsDir)).toEqual(["worker"]), {
      timeout: OPEN_WAIT_MS,
    });
    await first.quit();
    const second = await launch({ userDataDir, diagnosticsDir });
    await expectNoDialog(second);
  }, 90000);

  // Windows has no SIGTERM to send: a kill there is always the hard kind.
  it.skipIf(process.platform === "win32")(
    "SIGTERM (logout, shutdown) is a normal quit; SIGKILL still shows the dialog",
    async () => {
      const userDataDir = temp();
      const diagnosticsDir = temp();
      const first = await launch({ userDataDir, diagnosticsDir, folder: EXAMPLE_PROJECT });
      await first.signal("SIGTERM");
      const second = await launch({ userDataDir, diagnosticsDir });
      await expectNoDialog(second);
      await second.kill();
      const third = await launch({ userDataDir, diagnosticsDir });
      await vi.waitFor(async () => expect(await dialogOpen(third)).toBe(true), {
        timeout: OPEN_WAIT_MS,
      });
    },
    90000,
  );

  it.skipIf(process.platform === "win32")(
    "SIGTERM while a question holds the window's close still quits normally",
    async () => {
      const userDataDir = temp();
      const diagnosticsDir = temp();
      const first = await launch({ userDataDir, diagnosticsDir, folder: EXAMPLE_PROJECT });
      await first.ui(`(window.__kineticTest.confirm({
        title: "Delete everything?", action: "Delete", variant: "danger" }), 0)`);
      await first.waitFor("!!document.querySelector('[data-confirm-host] dialog[open]')", {
        label: "the question is open",
      });
      // the page's report of the hold has reached main
      await first.settle();
      await first.signal("SIGTERM");
      const second = await launch({ userDataDir, diagnosticsDir });
      await expectNoDialog(second);
    },
    90000,
  );

  it("a CLI render with a throwing component between sessions → no dialog", async () => {
    const userDataDir = temp();
    const diagnosticsDir = temp();
    const first = await launch({ userDataDir, diagnosticsDir, folder: EXAMPLE_PROJECT });
    await first.quit();

    // The real CLI, on a project whose component throws, writing to the same diagnostics folder.
    const project = join(temp(), "throws");
    cpSync(join(fixtures, "hang"), project, { recursive: true });
    writeFileSync(
      join(project, "components", "Spin.ts"),
      `import { defineComponent } from "kinetic";
export default defineComponent({ name: "Spin", props: {}, draw() { throw new Error("component bug"); } });
`,
    );
    await runCli(["validate", project, "--json"], diagnosticsDir);
    // And a CLI crash report, as an unexpected CLI failure would leave (see diagnostics tests).
    const id = `${new Date(Date.now() + 1000).toISOString().replace(/:/g, "-")}-cafe01`;
    mkdirSync(join(diagnosticsDir, "crashes", id), { recursive: true });
    writeFileSync(
      join(diagnosticsDir, "crashes", id, "report.json"),
      JSON.stringify({
        formatVersion: 1,
        id,
        time: new Date(Date.now() + 1000).toISOString(),
        appVersion: "0.0.0-test",
        kind: "exception",
        proc: "cli",
        message: "boom",
        env: { os: "x", arch: "x", node: "x" },
        recentOperations: [],
        logTail: [],
      }),
    );

    const second = await launch({ userDataDir, diagnosticsDir });
    await expectNoDialog(second);
  }, 90000);
});

function runCli(args: string[], diagnosticsDir: string): Promise<number | null> {
  buildOnce();
  const electron = createRequire(import.meta.url)("electron") as unknown as string;
  const child = spawn(electron, [join(desktopDir, "dist", "main.cjs"), ...args], {
    stdio: "ignore",
    env: { ...process.env, KINETIC_DIAGNOSTICS_DIR: diagnosticsDir },
  });
  return new Promise((resolve) => child.on("close", resolve));
}
