/**
 * Settings that apply after a restart, in the real window (design:
 * docs/superpowers/specs/2026-12-03-restart-prompt-design.md): closing Settings with such a
 * change prompts once; Later leaves a status bar badge while anything waits; Restart Now saves,
 * then relaunches. The driver records the relaunch instead of doing it (`app.restarts()`).
 */
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { copyExample } from "../helpers/example.js";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  EXAMPLE_PROJECT,
  launchApp,
  newProfileDir,
  OPEN_WAIT_MS,
  press,
} from "./app-harness.js";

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

/** Opens the restart prompt from the badge and presses Restart Now. */
/** Opens the restart question from the badge and waits until it has finished opening. */
async function promptFromBadge(a: AppHarness) {
  const shown = a.expectChange(PROMPT);
  await click(a, "[data-status=restart] button");
  await shown;
  await a.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
}

async function restartFromBadge(a: AppHarness) {
  await promptFromBadge(a);
  await click(a, "[data-confirm-ok]");
}

const RUNS = "kinetic.output.runsKept";
const SIZE = "kinetic.output.runSizeMb";
const REPORT = "kinetic.output.reportIncludeOutput"; // applies live

const DIALOG = "!!document.querySelector('[data-settings]')";
/** The restart question is the kit's confirmation (one open at a time). */
const PROMPT = "!!document.querySelector('[data-confirm-host] dialog[open]')";
const PROMPT_TEXT = "document.querySelector('[data-confirm-host] .k-confirm-text')?.textContent";
const BADGE = "document.querySelector('[data-status=restart] button')";
const OPEN_DIALOGS = "document.querySelectorAll('dialog[open]').length";

/** Clicks the middle of `selector` as a pointer would (window coordinates: zoomed). */
async function click(a: AppHarness, selector: string) {
  const css = (await a.ui(`(() => {
    const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
    return r ? [r.x + r.width / 2, r.y + r.height / 2] : null;
  })()`)) as [number, number] | null;
  if (!css) throw new Error(`nothing to click: ${selector}`);
  const zoom = await a.zoom();
  const [x, y] = [css[0] * zoom, css[1] * zoom];
  a.input({ type: "mouseMove", x, y });
  a.input({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
  a.input({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
}

async function openSettings(a: AppHarness) {
  const open = a.expectChange(DIALOG);
  press(a, ",", ["control"]);
  await open;
  await a.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
}

/** Closes Settings with Esc and waits until everything it set off has run. */
async function closeSettings(a: AppHarness) {
  const closed = a.expectChange(`!${DIALOG}`);
  press(a, "Escape");
  await closed;
  await a.whenSettled();
}

const set = (a: AppHarness, id: string, value: unknown) =>
  a.ui(
    `window.__kineticTest.settings.setValue(${JSON.stringify(id)}, ${JSON.stringify(value)}).then(() => 0)`,
  );

/** Types `text` over the number field of a setting's row and presses Enter (it saves on Enter). */
async function typeNumber(a: AppHarness, section: string, id: string, text: string) {
  await click(a, `[data-settings] .k-seclist-item[data-value=${section}]`);
  await a.waitFor(`document.querySelector('.k-settings-pane')?.dataset.section === '${section}'`, {
    label: `the ${section} section is shown`,
  });
  await click(a, `[data-settings] [data-setting="${id}"] input[type=text]`);
  press(a, "A", ["control"]);
  for (const ch of text) press(a, ch);
  press(a, "Enter");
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
  it("a restart setting changed in Settings: one prompt on close; Later leaves the badge; set back, it goes", async () => {
    app = await launchApp({ size: [1280, 800] });
    const before = await app.ui(RECTS);
    await openSettings(app);
    // one change through the row's own field, one more through the runtime: still one prompt
    await typeNumber(app, "output", RUNS, "20");
    expect(await app.ui(`window.__kineticTest.settings.getValue("${RUNS}")`)).toBe(20);
    await set(app, SIZE, 5);
    await closeSettings(app);
    expect(await app.ui(PROMPT)).toBe(true);
    expect(await app.ui(OPEN_DIALOGS)).toBe(1);
    expect(await app.ui(PROMPT_TEXT)).toContain(
      "Runs Kept and Run Size Limit apply after a restart.",
    );
    // the safe choice has the focus
    expect(await app.ui("document.activeElement?.hasAttribute('data-confirm-cancel')")).toBe(true);
    expect(await app.ui("document.activeElement?.textContent")).toBe("Later");
    expect(await app.ui(RECTS)).toBe(before);

    const gone = app.expectChange(`!${PROMPT}`);
    await click(app, "[data-confirm-cancel]");
    await gone;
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
  });

  it("closing Settings with nothing waiting, or only live changes, gives no prompt; nor does a visit after Later that changed nothing", async () => {
    app = await launchApp({ size: [1280, 800] });
    await openSettings(app);
    await closeSettings(app);
    expect(await app.ui(OPEN_DIALOGS)).toBe(0);

    await openSettings(app);
    await set(app, REPORT, false);
    await closeSettings(app);
    expect(await app.ui(OPEN_DIALOGS)).toBe(0);

    // changed, then set back while Settings was open: nothing waits
    await openSettings(app);
    await set(app, RUNS, 30);
    await set(app, RUNS, 10);
    await closeSettings(app);
    expect(await app.ui(OPEN_DIALOGS)).toBe(0);

    await openSettings(app);
    await set(app, RUNS, 30);
    await closeSettings(app);
    expect(await app.ui(PROMPT)).toBe(true);
    press(app, "Escape"); // Esc is Later
    await app.waitFor(`!${PROMPT}`, { label: "the prompt closed" });
    await app.whenSettled();
    await openSettings(app);
    await closeSettings(app);
    expect(await app.ui(OPEN_DIALOGS)).toBe(0);
    expect(await app.ui(`!!${BADGE}`)).toBe(true);
  });

  it("the badge opens the prompt; Restart Now saves everything, then relaunches and exits", async () => {
    app = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
    await app.waitFor("!!window.__kineticPreview.store.getState().project", {
      label: "the project opened",
      timeoutMs: OPEN_WAIT_MS,
    });
    await set(app, RUNS, 20);
    await app.waitFor(`!!${BADGE}`, { label: "the badge" });
    await app.whenSettled();

    await promptFromBadge(app);
    expect(await app.ui(PROMPT_TEXT)).toContain(
      "Kinetic saves hello-short, then closes and opens it again. Undo history starts fresh.",
    );
    await click(app, "[data-confirm-ok]");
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
        "Couldn't save before restarting, so Kinetic is still running",
      );
      // nothing lost: the value in use, on disk, and still waiting
      expect(await app.ui(`window.__kineticTest.settings.getValue("${RUNS}")`)).toBe(20);
      expect(JSON.parse(readFileSync(join(profile, "settings.json"), "utf8")).values[RUNS]).toBe(
        20,
      );
      expect(await app.ui(`!!${BADGE}`)).toBe(true);

      // writable again: the same restart goes through
      chmodSync(profile, 0o755);
      await app.ui("window.__kineticTest.api.runCommand('app.restart').then(() => 0)");
      expect((await app.restarts()).map((s) => s.step)).toEqual(["relaunch", "exit"]);
    },
  );

  it("an edit sent while main saves for the restart is written before the exit", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kinetic-restart-"));
    temps.push(dir);
    const proj = join(dir, "hello-short");
    copyExample(proj);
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
  });
});

describe("Restart Kinetic Afterwards on the import and Reset All questions", () => {
  const ASKING = "!!document.querySelector('[data-confirm-host] dialog[open] [data-confirm-ok]')";
  const NOT_ASKING = "!document.querySelector('[data-confirm-host] dialog[open]')";
  const BOX = "[data-confirm-host] dialog[open] input[type=checkbox]";
  /** The question's checkbox label, or null when it has none. */
  const boxLabel = (a: AppHarness) =>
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
  async function ask(a: AppHarness, words: string) {
    await click(a, "[data-settings-more]");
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
    await click(a, "[data-test-pick]");
    await a.waitFor(ASKING, { label: "the question" });
    await a.waitFor(ANIMATIONS_DONE, { label: "the question finished opening" });
  }

  it("an import that changes Runs Kept offers the box, unticked; ticked, it imports, then restarts", async () => {
    const p = profile({ [RUNS]: 20 }, { [RUNS]: 30 });
    app = await launchApp({ size: [1280, 800], userDataDir: p.dir, settingsFile: p.settingsFile });
    await openSettings(app);
    await ask(app, "Import Settings");
    expect(await boxLabel(app)).toBe("Restart Kinetic Afterwards");
    expect(await app.ui(`document.querySelector(${JSON.stringify(BOX)}).checked`)).toBe(false);
    await click(app, BOX);
    await app.waitFor(`document.querySelector(${JSON.stringify(BOX)}).checked`, {
      label: "the box is ticked",
    });
    await click(app, "[data-confirm-ok]");
    await app.whenSettled();
    // the restart ended (relaunch and exit), or it failed and said why
    const FAILED = "Couldn't save before restarting, so Kinetic is still running";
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
  });

  it("Reset All that changes Runs Kept offers the box; unticked, it resets, doesn't restart, and closing Settings asks nothing", async () => {
    const p = profile({ [RUNS]: 20 });
    app = await launchApp({ size: [1280, 800], userDataDir: p.dir });
    await openSettings(app);
    await ask(app, "Reset All");
    expect(await boxLabel(app)).toBe("Restart Kinetic Afterwards");
    const closed = app.expectChange(NOT_ASKING);
    await click(app, "[data-confirm-ok]");
    await closed;
    await app.whenSettled();
    expect(await app.ui(`window.__kineticTest.settings.getValue("${RUNS}")`)).toBe(10);
    expect(await app.restarts()).toEqual([]);
    // the change waits: the badge says so, and the user already chose, so no question on close
    expect(await app.ui(`!!${BADGE}`)).toBe(true);
    await closeSettings(app);
    expect(await app.ui(OPEN_DIALOGS)).toBe(0);
    expect(await app.restarts()).toEqual([]);
  });

  it("an import or Reset All that changes only settings that apply at once has no box", async () => {
    const p = profile({ [REPORT]: false }, { [REPORT]: true });
    app = await launchApp({ size: [1280, 800], userDataDir: p.dir, settingsFile: p.settingsFile });
    await openSettings(app);
    await ask(app, "Import Settings");
    expect(await boxLabel(app)).toBe(null);
    let closed = app.expectChange(NOT_ASKING);
    await click(app, "[data-confirm-cancel]");
    await closed;
    await ask(app, "Reset All");
    expect(await boxLabel(app)).toBe(null);
    closed = app.expectChange(NOT_ASKING);
    await click(app, "[data-confirm-cancel]");
    await closed;
  });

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
    await click(app, BOX);
    await app.waitFor(`document.querySelector(${JSON.stringify(BOX)}).checked`, {
      label: "the box is ticked",
    });
    await click(app, "[data-confirm-ok]");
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

  it("the import's result is said once the question has closed, where it is not inert", async () => {
    const p = profile({ [REPORT]: false }, { [REPORT]: true });
    app = await launchApp({ size: [1280, 800], userDataDir: p.dir, settingsFile: p.settingsFile });
    await openSettings(app);
    const REGION = ".k-settings-said [role=status]";
    // when the footer first gets words (its notice, then its polite region): was the question,
    // a modal that makes the footer inert, still open?
    await app.ui(`(() => {
      window.__saidWhile = [];
      const region = document.querySelector(".k-settings-said");
      new MutationObserver(() => {
        if (region.textContent !== "")
          window.__saidWhile.push(!!document.querySelector('[data-confirm-host] dialog:modal'));
      }).observe(region, { childList: true, characterData: true, subtree: true });
      return 0;
    })()`);
    await ask(app, "Import Settings");
    // the method sees inertness: behind the open question the footer is out of the tree
    // (Chromium names it: the footer is outside the active modal dialog)
    expect(await app.axNode(REGION)).toMatchObject({
      ignored: true,
      reasons: ["activeModalDialog"],
    });
    const closed = app.expectChange(NOT_ASKING);
    await click(app, "[data-confirm-ok]");
    await closed;
    await app.waitFor("window.__saidWhile.length > 0", { label: "the footer said it" });
    expect(await app.ui("window.__saidWhile[0]")).toBe(false);
    const node = await app.axNode(REGION);
    expect(node?.ignored).toBe(false);
    expect(await app.ui(`document.querySelector(${JSON.stringify(REGION)}).textContent`)).toContain(
      "Settings imported",
    );
  });
});
