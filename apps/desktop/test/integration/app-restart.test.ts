/**
 * Settings that apply after a restart, in the real window (design:
 * docs/superpowers/specs/2026-12-03-restart-prompt-design.md): closing Settings' window with such a
 * change prompts once, in Settings, which closes after the answer (P2 A); Later leaves a status bar
 * badge while anything waits; Restart Now saves, then relaunches. The driver records the relaunch
 * instead of doing it (`app.restarts()`). The tests that open Settings need its window to be a
 * real one (extra-windows.ts).
 */
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { listSnapshots } from "../../src/main/snapshots.js";
import { copyExample } from "../helpers/example.js";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  clickOn,
  EXAMPLE_PROJECT,
  editKey,
  INPUT_WAIT_MS,
  launchApp,
  newProfileDir,
  OPEN_WAIT_MS,
  press,
  typeText,
  type WindowDriver,
} from "./app-harness.js";
import { realExtraWindows } from "./extra-windows.js";
import {
  openSettingsOn,
  openSettingsWindow,
  SETTINGS_CLOSED,
  SETTINGS_OPEN,
} from "./settings-window.js";

let app: AppHarness | undefined;
const temps: string[] = [];
afterEach(async () => {
  await app?.quit();
  app = undefined;
  for (const d of temps.splice(0)) {
    chmodSync(d, 0o755);
    rmSync(d, { recursive: true, force: true });
  }
});

const EDITOR = "kinetic.editing.editorCommand";
const EDITOR_FIELD = `[data-setting="${EDITOR}"] input[type=text]`;
const TYPED = "kate {file}";

/** Sets Settings' place until it holds: a window manager may apply a new window's first
    configure late and put its opening size back (app-windows' place test). */
const sizeUntilHeld = (
  s: WindowDriver,
  b: { x: number; y: number; width: number; height: number },
) =>
  vi.waitFor(
    async () => {
      const now = await s.bounds();
      if (now.width !== b.width || now.height !== b.height) await s.setBounds(b);
      expect(now).toMatchObject({ width: b.width, height: b.height });
    },
    { timeout: INPUT_WAIT_MS },
  );

/** Opens the restart prompt from the badge and presses Restart Now. */
/** Opens the restart question from the badge and waits until it has finished opening. */
async function promptFromBadge(a: AppHarness) {
  const shown = a.expectChange(PROMPT);
  await clickOn(a, "[data-status=restart] button");
  await shown;
  await a.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
}

async function restartFromBadge(a: AppHarness) {
  await promptFromBadge(a);
  await clickOn(a, "[data-confirm-ok]");
}

const RUNS = "kinetic.output.runsKept";
const SIZE = "kinetic.output.runSizeMb";
const REPORT = "kinetic.output.reportIncludeOutput"; // applies live

/** The restart question is the kit's confirmation (one open at a time). */
const PROMPT = "!!document.querySelector('[data-confirm-host] dialog[open]')";
const PROMPT_TEXT = "document.querySelector('[data-confirm-host] .k-confirm-text')?.textContent";
const BADGE = "document.querySelector('[data-status=restart] button')";
const OPEN_DIALOGS = "document.querySelectorAll('dialog[open]').length";

/** Closes Settings with Esc and waits until everything it set off has run: Settings closed, or
    asking to restart first (in Settings, P2 A). */
async function closeSettings(a: AppHarness, s: WindowDriver) {
  press(s, "Escape");
  await a.waitFor(`${SETTINGS_CLOSED} || ${SETTINGS_OPEN} && (${inSettings(PROMPT)})`, {
    label: "Settings closed, or asking",
  });
  await a.whenSettled();
}

/** `js` read in Settings' window, from main (false when it is closed). */
const inSettings = (js: string) =>
  `((w) => !!w && ((document, window) => (${js}))(w.document, w))(window.__kineticWindows.get("settings"))`;

/** Answers Settings' restart question with Later (Esc), and waits for Settings to close. */
async function later(a: AppHarness, s: WindowDriver) {
  press(s, "Escape");
  await a.waitFor(SETTINGS_CLOSED, { label: "Settings closed after Later" });
  await a.whenSettled();
}

const set = (a: AppHarness, id: string, value: unknown) =>
  a.ui(
    `window.__kineticTest.settings.setValue(${JSON.stringify(id)}, ${JSON.stringify(value)}).then(() => 0)`,
  );

/** Types `text` over the number field of a setting's row in Settings and presses Enter (it saves
    on Enter). */
async function typeNumber(
  a: AppHarness,
  s: WindowDriver,
  section: string,
  id: string,
  text: string,
) {
  await clickOn(s, `[data-settings] .k-seclist-item[data-value=${section}]`);
  await s.waitFor(`document.querySelector('.k-settings-pane')?.dataset.section === '${section}'`, {
    label: `the ${section} section is shown`,
  });
  await clickOn(s, `[data-settings] [data-setting="${id}"] input[type=text]`);
  await editKey(s, "selectAll");
  for (const ch of text) press(s, ch);
  press(s, "Enter");
  await a.whenSettled();
}

/** Every thing on screen the prompt and the badge must not move: the dock, the menu bar and each
    other status bar item, as rounded rects. */
const RECTS = `(() => {
  const r = (e) => { const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map((v) => Math.round(v * 10) / 10).join(","); };
  const out = {};
  for (const e of document.querySelectorAll("[data-dock], .k-menubar-items, .k-statusbar, .k-statusbar-left > *, [data-status-slot]"))
    if (e.getAttribute("data-status-slot") !== "settings.restart")
      out[e.getAttribute("data-status-slot") ?? e.className] = r(e);
  const version = document.querySelector(".k-statusbar-right").lastElementChild;
  out.version = r(version);
  return JSON.stringify(out);
})()`;

describe("the restart prompt and badge", () => {
  it.skipIf(!realExtraWindows())(
    "a restart setting changed in Settings: one prompt on close, in Settings; Later closes it and leaves the badge; set back, it goes",
    async () => {
      app = await launchApp({ size: [1280, 800] });
      const before = await app.ui(RECTS);
      const s = await openSettingsWindow(app);
      // one change through the row's own field, one more through the runtime: still one prompt
      await typeNumber(app, s, "output", RUNS, "20");
      expect(await app.ui(`window.__kineticTest.settings.getValue("${RUNS}")`)).toBe(20);
      await set(app, SIZE, 5);
      await closeSettings(app, s);
      // asked in Settings, which stays open until the answer (P2 A); nothing asked in main
      expect(await s.ui(PROMPT)).toBe(true);
      expect(await s.ui(OPEN_DIALOGS)).toBe(1);
      expect(await app.ui(OPEN_DIALOGS)).toBe(0);
      expect(await s.ui(PROMPT_TEXT)).toContain(
        "Runs Kept and Run Size Limit apply after a restart.",
      );
      // the safe choice has the focus
      expect(await s.ui("document.activeElement?.hasAttribute('data-confirm-cancel')")).toBe(true);
      expect(await s.ui("document.activeElement?.textContent")).toBe("Later");
      expect(await app.ui(RECTS)).toBe(before);

      await clickOn(s, "[data-confirm-cancel]");
      await app.waitFor(SETTINGS_CLOSED, { label: "Settings closed after Later" });
      await app.whenSettled();
      // no second prompt
      expect(await app.ui(OPEN_DIALOGS)).toBe(0);
      expect(await app.ui(`${BADGE}?.getAttribute('aria-label')`)).toBe(
        "Runs Kept and Run Size Limit apply after a restart",
      );
      expect(await app.ui(RECTS)).toBe(before);
      expect(await app.restarts()).toEqual([]);
      // the prompt said it; the badge's live region didn't say it again
      expect(
        await app.ui("document.querySelector('[data-status=restart] [role=status]').textContent"),
      ).toBe("");

      // set back: one waits, then none, and the badge goes
      await set(app, SIZE, 2);
      await app.waitFor(
        `${BADGE}?.getAttribute('aria-label') === "Runs Kept applies after a restart"`,
        { label: "the badge names the one left" },
      );
      await set(app, RUNS, 10);
      await app.waitFor(`!${BADGE}`, {
        label: "the badge is gone",
      });
      expect(await app.ui(RECTS)).toBe(before);
    },
  );

  it.skipIf(!realExtraWindows())(
    "closing Settings with nothing waiting, or only live changes, gives no prompt; nor does a visit after Later that changed nothing",
    async () => {
      app = await launchApp({ size: [1280, 800] });
      let s = await openSettingsWindow(app);
      await closeSettings(app, s);
      expect(await app.ui(SETTINGS_CLOSED)).toBe(true);
      expect(await app.ui(OPEN_DIALOGS)).toBe(0);

      s = await openSettingsWindow(app);
      await set(app, REPORT, false);
      await closeSettings(app, s);
      expect(await app.ui(SETTINGS_CLOSED)).toBe(true);
      expect(await app.ui(OPEN_DIALOGS)).toBe(0);

      // changed, then set back while Settings was open: nothing waits
      s = await openSettingsWindow(app);
      await set(app, RUNS, 30);
      await set(app, RUNS, 10);
      await closeSettings(app, s);
      expect(await app.ui(SETTINGS_CLOSED)).toBe(true);
      expect(await app.ui(OPEN_DIALOGS)).toBe(0);

      s = await openSettingsWindow(app);
      await set(app, RUNS, 30);
      await closeSettings(app, s);
      expect(await s.ui(PROMPT)).toBe(true);
      await later(app, s); // Esc is Later
      s = await openSettingsWindow(app);
      await closeSettings(app, s);
      expect(await app.ui(SETTINGS_CLOSED)).toBe(true);
      expect(await app.ui(OPEN_DIALOGS)).toBe(0);
      expect(await app.ui(`!!${BADGE}`)).toBe(true);
    },
  );

  it("the badge opens the prompt; Restart Now saves everything, then relaunches and exits", async () => {
    app = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
    await app.waitFor("!!window.__kineticPreview.store.getState().project", {
      label: "the project opened",
      timeoutMs: OPEN_WAIT_MS,
    });
    await set(app, RUNS, 20);
    await app.waitFor(`!!${BADGE}`, { label: "the badge" });
    await app.whenSettled();
    // the restart waits for the opening copy: on the slow disk, longer than the settle below
    await app.snapshotsTaken();

    await promptFromBadge(app);
    expect(await app.ui(PROMPT_TEXT)).toContain(
      "Kinetic saves hello-short, then closes and opens it again. Undo history is cleared.",
    );
    await clickOn(app, "[data-confirm-ok]");
    // the restart is one call to main, which whenSettled waits for
    await app.whenSettled();
    // until the app exits (here the exit is only recorded), the prompt stays, busy
    expect(await app.ui(PROMPT)).toBe(true);
    expect(
      await app.ui(
        "[...document.querySelectorAll('[data-confirm-cancel], [data-confirm-ok]')].map((b) => b.disabled)",
      ),
    ).toEqual([true, true]);
    expect(
      await app.ui(
        "document.querySelector('[data-confirm-host] dialog').getAttribute('aria-busy')",
      ),
    ).toBe("true");
    expect(await app.ui("document.querySelector('[data-confirm-ok]').textContent")).toContain(
      "Saving…",
    );
    // the X does nothing while it saves (it is disabled, as are both buttons)
    expect(
      await app.ui("document.querySelector('[data-confirm-host] .k-dialog-head button')?.disabled"),
    ).toBe(true);
    const steps = await app.restarts();
    expect(steps.map((s) => s.step)).toEqual(["relaunch", "exit"]);
    const at = steps[0];
    // saved before the relaunch: the setting, the project to reopen and the layout
    const files = at?.files as {
      settings: { values: Record<string, unknown> };
      state: { values?: Record<string, unknown> } & Record<string, unknown>;
    };
    expect(files.settings.values[RUNS]).toBe(20);
    const state = (files.state.values ?? files.state) as Record<string, unknown>;
    expect(state.lastProject).toBe(EXAMPLE_PROJECT);
    // reopened by the next start whatever When Kinetic Starts says
    expect(state.reopenAtStart).toBe(true);
    expect(state.layout).toBeTruthy();
    expect(at?.plan).toMatchObject({ by: "self" });
    expect(steps[1]?.code).toBe(0);
  });

  it("a layout change made just before Restart Now is saved before the relaunch", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.whenSettled();
    // the autosave is held, so only the restart's ending (endRun asks the page) can write it
    await app.ui(`(window.__kineticLayout.holdAutosave(true),
      window.__kineticLayout.closePanel("inspector"),
      window.__kineticTest.api.runCommand('app.restart').then(() => 0))`);
    const steps = await app.restarts();
    expect(steps.map((s) => s.step)).toEqual(["relaunch", "exit"]);
    const state = steps[0]?.files?.state as { layout?: { panels: Record<string, unknown> } };
    expect(state.layout?.panels).toBeTruthy();
    expect(state.layout?.panels.inspector).toBeUndefined();
  });

  it.skipIf(!realExtraWindows())(
    "Restart Now closes the question and returns to the invalid field (#286)",
    async () => {
      app = await launchApp({ size: [900, 650] });
      const s = await openSettingsOn(app, EDITOR);
      const field = `document.querySelector('${EDITOR_FIELD}')`;
      await clickOn(s, EDITOR_FIELD);
      typeText(s, "kate");
      press(s, "Tab");
      await s.waitFor(
        `${field}.getAttribute("aria-invalid") === "true" && document.activeElement !== ${field}`,
        {
          label: "the error after leaving the field",
        },
      );
      await set(app, RUNS, 20);
      // Clicking the badge switches back to main. The off-screen driver needs that focus step.
      await app.focusMain();
      await app.waitFor('window.__kineticWindows.current() === "main"', {
        label: "main is current",
      });
      await restartFromBadge(app);
      await app.waitFor(`!${PROMPT}`, { label: "the restart question closed" });
      await s.waitFor(`document.activeElement === ${field} && ${field}.value === "kate"`, {
        label: "the invalid command focused again",
      });
      expect(await app.restarts()).toEqual([]);
      await set(app, RUNS, 10);
      press(s, "Escape");
      await app.waitFor(SETTINGS_CLOSED, { label: "Escape abandoned the invalid edit" });
    },
  );

  it.skipIf(!realExtraWindows())(
    "restart with Settings open keeps a typed value and Settings' place; Settings is not reopened (Task 7)",
    async () => {
      const profile = newProfileDir();
      temps.push(profile);
      app = await launchApp({ size: [1280, 800], userDataDir: profile });
      const system = (await app.ui("window.kinetic.app.facts.windowPlace")) === "system";
      const s = await openSettingsOn(app, EDITOR);
      const to = { x: 60, y: 40, width: 820, height: 600 };
      await sizeUntilHeld(s, to);
      await clickOn(s, EDITOR_FIELD);
      typeText(s, TYPED);
      await s.waitFor(
        `document.querySelector('${EDITOR_FIELD}').value === ${JSON.stringify(TYPED)}`,
        { label: "the command typed" },
      );
      // never blurred, never Enter: only the restart's ending can save it
      expect(await app.ui(`window.__kineticTest.settings.getValue("${EDITOR}")`)).toBe("");
      await app.ui("window.__kineticTest.api.runCommand('app.restart').then(() => 0)");
      const steps = await app.restarts();
      expect(steps.map((x) => x.step)).toEqual(["relaunch", "exit"]);
      const machine = JSON.parse(readFileSync(join(profile, "machine.json"), "utf8")) as {
        values: Record<string, unknown>;
      };
      expect(machine.values[EDITOR]).toBe(TYPED);
      const state = steps[0]?.files?.state as {
        windows?: Record<string, { width: number; height: number; x?: number; y?: number }>;
      };
      expect(state.windows?.settings).toMatchObject({ width: to.width, height: to.height });
      if (system) expect(state.windows?.settings?.x).toBeUndefined();
      else expect(state.windows?.settings).toMatchObject({ x: to.x, y: to.y });
      await app.quit();
      app = await launchApp({ size: [1280, 800], userDataDir: profile });
      expect(await app.ui(`window.__kineticTest.settings.getValue("${EDITOR}")`)).toBe(TYPED);
      // not reopened: Settings is no part of the layout (its place is kept, below)
      await app.whenSettled();
      expect(await app.windows()).toEqual([]);
      const back = await (await openSettingsWindow(app)).bounds();
      expect(back).toMatchObject({ width: to.width, height: to.height });
      if (!system) expect(back).toMatchObject({ x: to.x, y: to.y });
    },
  );

  it("is a command: app.restart in the palette's Settings group runs the same restart", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.ui("window.__kineticTest.api.runCommand('app.restart').then(() => 0)");
    expect((await app.restarts()).map((s) => s.step)).toEqual(["relaunch", "exit"]);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "a save that fails stops the restart: Kinetic stays up, a toast says so, nothing is lost",
    async () => {
      const profile = newProfileDir();
      temps.push(profile);
      app = await launchApp({ size: [1280, 800], userDataDir: profile });
      await set(app, RUNS, 20);
      await app.waitFor(`!!${BADGE}`, { label: "the badge" });
      await app.whenSettled();
      // the settings folder can't be written any more
      chmodSync(profile, 0o555);
      await restartFromBadge(app);
      await app.waitFor(`!${PROMPT}`, { label: "the busy prompt closed" });
      await app.whenSettled();
      expect(await app.restarts()).toEqual([]);
      expect(await app.ui("window.__kineticTest.toasts()")).toContain(
        "Couldn't finish saving, so Kinetic didn't restart",
      );
      // with Settings closed, main's own notice of the failed write still shows (owner ruling)
      expect(await app.ui("window.__kineticTest.toasts()")).toContain(
        "Couldn't save settings; unsaved changes revert on restart",
      );
      // nothing lost: the value in use, on disk, and still waiting
      expect(await app.ui(`window.__kineticTest.settings.getValue("${RUNS}")`)).toBe(20);
      expect(JSON.parse(readFileSync(join(profile, "settings.json"), "utf8")).values[RUNS]).toBe(
        20,
      );
      expect(await app.ui(`!!${BADGE}`)).toBe(true);

      // writable again: the app runs on, so it isn't ending: a Settings window gone without its
      // close still asks in main (R8; review I5)
      chmodSync(profile, 0o755);
      if (realExtraWindows()) {
        const s = await openSettingsWindow(app);
        await set(app, SIZE, 5);
        await app.whenSettled();
        await s.destroy();
        await app.waitFor(SETTINGS_CLOSED, { label: "Settings gone" });
        await app.waitFor(PROMPT, { label: "main asks to restart" });
        press(app, "Escape"); // Later
        await app.waitFor(`!${PROMPT}`, { label: "the question closed" });
        await app.whenSettled();
      }
      await app.ui("window.__kineticTest.api.runCommand('app.restart').then(() => 0)");
      expect((await app.restarts()).map((s) => s.step)).toEqual(["relaunch", "exit"]);
    },
  );

  it.skipIf(!realExtraWindows() || process.platform === "win32" || process.getuid?.() === 0)(
    "Restart Now on Settings' close that fails keeps Settings open, its footer saying so; no toast (review I2)",
    async () => {
      const profile = newProfileDir();
      temps.push(profile);
      app = await launchApp({ size: [1280, 800], userDataDir: profile });
      const s = await openSettingsWindow(app);
      await typeNumber(app, s, "output", RUNS, "20");
      await app.whenSettled();
      // the settings folder can't be written any more: the restart's save fails
      chmodSync(profile, 0o555);
      try {
        await closeSettings(app, s);
        expect(await s.ui(PROMPT)).toBe(true);
        await clickOn(s, "[data-confirm-ok]");
        await s.waitFor(
          "document.querySelector('[data-settings-said]')?.textContent?.startsWith(\"Couldn't finish saving\")",
          { label: "the footer says the restart failed" },
        );
        await app.whenSettled();
        // still open, the one notice in its footer
        expect(await app.ui(SETTINGS_OPEN)).toBe(true);
        expect(await s.ui(PROMPT)).toBe(false);
        // the restart's failure is said once, there: no toast in main, neither the restart's nor
        // main's once-a-session "couldn't save settings" for the write that failed it (owner
        // ruling: one notice per event, in one place)
        expect(await app.ui("window.__kineticTest.toasts()")).toEqual([]);
        expect(await app.restarts()).toEqual([]);
      } finally {
        chmodSync(profile, 0o755);
      }
      // the next close asks again
      await closeSettings(app, s);
      expect(await s.ui(PROMPT)).toBe(true);
      await later(app, s);
    },
  );

  it("an edit sent while main saves for the restart is written before the exit", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kinetic-restart-"));
    temps.push(dir);
    const proj = join(dir, "hello-short");
    copyExample(proj);
    const original = readFileSync(join(proj, "project.json"));
    app = await launchApp({ size: [1280, 800], folder: proj });
    await app.waitFor("!!window.__kineticPreview.store.getState().project", {
      label: "the project opened",
      timeoutMs: OPEN_WAIT_MS,
    });
    await app.ui(`window.__kineticTest.settings.registerSetting({
      id: "test.restart.flag", section: "video", scope: "project",
      kind: { type: "boolean" }, default: false, title: "settings.section.video", since: "0.7.0",
    }) && 0`);
    await app.whenSettled();
    // main takes the restart first, then the edit, while it saves
    await app.ui(`Promise.all([
      window.kinetic.app.restart(),
      window.kinetic.project.applyBatch([{
        type: "setProjectPref", payload: { id: "test.restart.flag", value: true },
      }], { by: "you" }),
    ]).then(() => 0)`);
    const steps = await app.restarts();
    expect(steps.map((s) => s.step)).toEqual(["relaunch", "exit"]);
    const files = steps[0]?.files as { project: { prefs?: Record<string, unknown> } };
    expect(files.project.prefs).toEqual({ "test.restart.flag": true });
    const copies = await listSnapshots(proj);
    expect(copies).toHaveLength(1);
    expect(
      readFileSync(join(proj, ".kinetic", "snapshots", copies[0] ?? "", "project.json")),
    ).toEqual(original);
  });
});

describe("Restart Kinetic Afterwards on the import and Reset All questions", () => {
  const ASKING = "!!document.querySelector('[data-confirm-host] dialog[open] [data-confirm-ok]')";
  const NOT_ASKING = "!document.querySelector('[data-confirm-host] dialog[open]')";
  const BOX = "[data-confirm-host] dialog[open] input[type=checkbox]";
  /** The question's checkbox label, or null when it has none. */
  const boxLabel = (a: Pick<AppHarness, "ui">) =>
    a.ui(`document.querySelector(${JSON.stringify(BOX)})?.closest("label")?.textContent ?? null`);

  /** A profile whose user settings are `values`, and a settings file holding `file`. */
  function profile(values: Record<string, unknown>, file?: Record<string, unknown>) {
    const dir = newProfileDir();
    temps.push(dir);
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ version: 2, values }));
    const out = mkdtempSync(join(tmpdir(), "kinetic-import-"));
    temps.push(out);
    const settingsFile = join(out, "kinetic-settings.json");
    if (file)
      writeFileSync(
        settingsFile,
        JSON.stringify({ kind: "kinetic-settings", version: 1, values: file }),
      );
    return { dir, settingsFile };
  }

  /** Picks the Settings ⋯ menu item that starts with `words`, and waits for the question. */
  async function ask(a: WindowDriver, words: string) {
    await clickOn(a, "[data-settings-more]");
    await a.waitFor("!!document.querySelector('[role=menu] [role=menuitem]')", {
      label: "the ⋯ menu",
    });
    await a.ui(`(() => {
      const item = [...document.querySelectorAll('[role=menu] [role=menuitem]')].find(
        (e) => e.textContent.startsWith(${JSON.stringify(words)}),
      );
      item?.setAttribute('data-test-pick', '');
      return 0;
    })()`);
    await clickOn(a, "[data-test-pick]");
    await a.waitFor(ASKING, { label: "the question" });
    await a.waitFor(ANIMATIONS_DONE, { label: "the question finished opening" });
  }

  it.skipIf(!realExtraWindows())(
    "an import that changes Runs Kept offers the box, unticked; ticked, it imports, then restarts",
    async () => {
      const p = profile({ [RUNS]: 20 }, { [RUNS]: 30 });
      app = await launchApp({
        size: [1280, 800],
        userDataDir: p.dir,
        settingsFile: p.settingsFile,
      });
      const s = await openSettingsWindow(app);
      await ask(s, "Import Settings");
      expect(await boxLabel(s)).toBe("Restart Kinetic Afterwards");
      expect(await s.ui(`document.querySelector(${JSON.stringify(BOX)}).checked`)).toBe(false);
      await clickOn(s, BOX);
      await s.waitFor(`document.querySelector(${JSON.stringify(BOX)}).checked`, {
        label: "the box is ticked",
      });
      await clickOn(s, "[data-confirm-ok]");
      await app.whenSettled();
      // the restart ended (relaunch and exit), or it failed and said why
      const FAILED = "Couldn't finish saving, so Kinetic didn't restart";
      const a = app;
      await expect
        .poll(
          async () =>
            (await a.restarts()).length >= 2
              ? "restarted"
              : (await a.ui(`window.__kineticTest.toasts().includes(${JSON.stringify(FAILED)})`))
                ? "failed"
                : "waiting",
          { timeout: OPEN_WAIT_MS },
        )
        .not.toBe("waiting");
      expect(await app.ui("window.__kineticTest.toasts()")).not.toContain(FAILED);
      const steps = await app.restarts();
      expect(steps.map((s) => s.step)).toEqual(["relaunch", "exit"]);
      // imported before the restart saved
      const files = steps[0]?.files as { settings: { values: Record<string, unknown> } };
      expect(files.settings.values[RUNS]).toBe(30);
    },
  );

  it.skipIf(!realExtraWindows())(
    "Reset All that changes Runs Kept offers the box; unticked, it resets, doesn't restart, and closing Settings asks nothing",
    async () => {
      const p = profile({ [RUNS]: 20 });
      app = await launchApp({ size: [1280, 800], userDataDir: p.dir });
      const s = await openSettingsWindow(app);
      await ask(s, "Reset All");
      expect(await boxLabel(s)).toBe("Restart Kinetic Afterwards");
      await clickOn(s, "[data-confirm-ok]");
      await s.waitFor(NOT_ASKING, { label: "the question closed" });
      await app.whenSettled();
      expect(await app.ui(`window.__kineticTest.settings.getValue("${RUNS}")`)).toBe(10);
      expect(await app.restarts()).toEqual([]);
      // the change waits: the badge says so, and the user already chose, so no question on close
      expect(await app.ui(`!!${BADGE}`)).toBe(true);
      await closeSettings(app, s);
      expect(await app.ui(SETTINGS_CLOSED)).toBe(true);
      expect(await app.ui(OPEN_DIALOGS)).toBe(0);
      expect(await app.restarts()).toEqual([]);
    },
  );

  it.skipIf(!realExtraWindows())(
    "an import or Reset All that changes only settings that apply at once has no box",
    async () => {
      const p = profile({ [REPORT]: false }, { [REPORT]: true });
      app = await launchApp({
        size: [1280, 800],
        userDataDir: p.dir,
        settingsFile: p.settingsFile,
      });
      const s = await openSettingsWindow(app);
      await ask(s, "Import Settings");
      expect(await boxLabel(s)).toBe(null);
      await clickOn(s, "[data-confirm-cancel]");
      await s.waitFor(NOT_ASKING, { label: "the question closed" });
      await ask(s, "Reset All");
      expect(await boxLabel(s)).toBe(null);
      await clickOn(s, "[data-confirm-cancel]");
      await s.waitFor(NOT_ASKING, { label: "the question closed" });
    },
  );

  it("the action button keeps one width through every busy word (Import, Importing…, Saving…)", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.ui(`(() => {
      window.__ask = () => window.__kineticTest.confirm({
        title: "Import settings?", action: "Import", busy: "Importing…",
        run: () => new Promise((resolve) => { window.__finishRun = () => resolve(true); }),
        afterwards: {
          label: "Restart Kinetic Afterwards", busy: "Saving…",
          run: () => new Promise((resolve) => { window.__finishAfter = resolve; }),
        },
      });
      return 0;
    })()`);
    await app.ui("(window.__ask(), 0)");
    await app.waitFor(ASKING, { label: "the question" });
    await app.waitFor(ANIMATIONS_DONE, { label: "the question finished opening" });
    /** The action's width, Cancel's left edge and the word shown. */
    const look = () =>
      app?.ui(`(() => {
        const ok = document.querySelector('[data-confirm-ok]').getBoundingClientRect();
        const cancel = document.querySelector('[data-confirm-cancel]').getBoundingClientRect();
        const shown = [...document.querySelectorAll('[data-confirm-ok] .k-confirm-swap > :not([data-off])')];
        return JSON.stringify([ok.width, cancel.x, shown.map((e) => e.textContent)]);
      })()`);
    const idle = JSON.parse((await look()) as string);
    expect(idle[2]).toEqual(["Import"]);
    await clickOn(app, BOX);
    await app.waitFor(`document.querySelector(${JSON.stringify(BOX)}).checked`, {
      label: "the box is ticked",
    });
    await clickOn(app, "[data-confirm-ok]");
    await app.waitFor("document.querySelector('[data-confirm-ok]').disabled", { label: "busy" });
    const running = JSON.parse((await look()) as string);
    await app.ui("(window.__finishRun(), 0)");
    await app.waitFor(
      "document.querySelector('[data-confirm-ok] .k-confirm-swap > :not([data-off])')?.textContent === 'Saving…'",
      { label: "the follow-up's busy words" },
    );
    const following = JSON.parse((await look()) as string);
    expect(running[2]).toEqual(["Importing…"]);
    expect(following[2]).toEqual(["Saving…"]);
    // nothing moves: the same width and the same Cancel position in all three
    expect([running[0], running[1]]).toEqual([idle[0], idle[1]]);
    expect([following[0], following[1]]).toEqual([idle[0], idle[1]]);
    await app.ui("(window.__finishAfter(), 0)");
    await app.waitFor(NOT_ASKING, { label: "the question closed" });
  });

  it.skipIf(!realExtraWindows())(
    "the import's result is said once the question has closed, where it is not inert",
    async () => {
      const p = profile({ [REPORT]: false }, { [REPORT]: true });
      app = await launchApp({
        size: [1280, 800],
        userDataDir: p.dir,
        settingsFile: p.settingsFile,
      });
      const s = await openSettingsWindow(app);
      const REGION = ".k-settings-said [role=status]";
      // when the footer first gets words (its notice, then its polite region): was the question,
      // a modal that makes the footer inert, still open?
      await s.ui(`(() => {
      window.__saidWhile = [];
      const region = document.querySelector(".k-settings-said");
      new MutationObserver(() => {
        if (region.textContent !== "")
          window.__saidWhile.push(!!document.querySelector('[data-confirm-host] dialog:modal'));
      }).observe(region, { childList: true, characterData: true, subtree: true });
      return 0;
    })()`);
      await ask(s, "Import Settings");
      // the method sees inertness: behind the open question the footer is out of the tree
      // (Chromium names it: the footer is outside the active modal dialog)
      expect(await s.axNode(REGION)).toMatchObject({
        ignored: true,
        reasons: ["activeModalDialog"],
      });
      await clickOn(s, "[data-confirm-ok]");
      await s.waitFor(NOT_ASKING, { label: "the question closed" });
      await s.waitFor("window.__saidWhile.length > 0", { label: "the footer said it" });
      expect(await s.ui("window.__saidWhile[0]")).toBe(false);
      const node = await s.axNode(REGION);
      expect(node?.ignored).toBe(false);
      expect(await s.ui(`document.querySelector(${JSON.stringify(REGION)}).textContent`)).toContain(
        "Settings imported",
      );
    },
  );
});
