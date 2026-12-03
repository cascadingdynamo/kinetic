/**
 * Settings that apply after a restart, in the real window (design:
 * docs/superpowers/specs/2026-12-03-restart-prompt-design.md): closing Settings with such a
 * change prompts once; Later leaves a status bar badge while anything waits; Restart Now saves,
 * then relaunches. The driver records the relaunch instead of doing it (`app.restarts()`).
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  EXAMPLE_PROJECT,
  launchApp,
  OPEN_WAIT_MS,
} from "./app-harness.js";

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit();
  app = undefined;
});

const RUNS = "kinetic.output.runsKept";
const SIZE = "kinetic.output.runSizeMb";
const REPORT = "kinetic.output.reportIncludeOutput"; // applies live

const DIALOG = "!!document.querySelector('[data-settings]')";
const PROMPT = "!!document.querySelector('[data-restart-prompt]')";
const BADGE = "document.querySelector('[data-status=restart] button')";
const OPEN_DIALOGS = "document.querySelectorAll('dialog[open]').length";

function press(a: AppHarness, keyCode: string, modifiers: ("control" | "shift")[] = []) {
  a.input({ type: "keyDown", keyCode, modifiers });
  if (keyCode.length === 1) a.input({ type: "char", keyCode, modifiers });
  a.input({ type: "keyUp", keyCode, modifiers });
}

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
    expect(await app.ui("document.querySelector('[data-restart-prompt]').textContent")).toContain(
      "Runs Kept and Run Size Limit apply after Kinetic restarts.",
    );
    // the safe choice has the focus
    expect(await app.ui("document.activeElement?.hasAttribute('data-restart-later')")).toBe(true);
    expect(await app.ui(RECTS)).toBe(before);

    const gone = app.expectChange(`!${PROMPT}`);
    await click(app, "[data-restart-later]");
    await gone;
    await app.whenSettled();
    // no second prompt
    expect(await app.ui(OPEN_DIALOGS)).toBe(0);
    expect(await app.ui(`${BADGE}?.getAttribute('aria-label')`)).toBe(
      "Runs Kept and Run Size Limit apply after Kinetic restarts",
    );
    expect(await app.ui(RECTS)).toBe(before);
    expect(await app.restarts()).toEqual([]);

    // set back: one waits, then none, and the badge goes
    await set(app, SIZE, 2);
    await app.waitFor(
      `${BADGE}?.getAttribute('aria-label') === "Runs Kept applies after Kinetic restarts"`,
      { label: "the badge names the one left" },
    );
    await set(app, RUNS, 10);
    await app.waitFor(`!document.querySelector('[data-status=restart]')`, {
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

    const shown = app.expectChange(PROMPT);
    await click(app, "[data-status=restart] button");
    await shown;
    expect(await app.ui("document.querySelector('[data-restart-prompt]').textContent")).toContain(
      "Kinetic saves first and reopens hello-short as you left it.",
    );
    await click(app, "[data-restart-now]");
    // the restart is one call to main, which whenSettled waits for
    await app.whenSettled();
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

  it("is a command: app.restart in the palette's Settings group runs the same restart", async () => {
    app = await launchApp({ size: [1280, 800] });
    await app.ui("window.__kineticTest.api.runCommand('app.restart').then(() => 0)");
    expect((await app.restarts()).map((s) => s.step)).toEqual(["relaunch", "exit"]);
  });
});
