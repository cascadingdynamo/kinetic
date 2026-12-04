/**
 * The owner's Space rule, in the real window: Space and Enter go to a control only when the
 * keyboard put the focus there and the control uses Space; otherwise Space plays or pauses.
 * - A keyboard-focused scrub bar (a slider) or Output log (a scroll region): Space plays, the
 *   arrows still step frames.
 * - A kit Toggle, Checkbox or Select after a mouse click: Space plays and the control is unchanged.
 * - A keyboard-focused Toggle: Space flips it and does not play.
 * - In an open dialog plain shortcuts stay off.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  EXAMPLE_PROJECT,
  INPUT_WAIT_MS,
  launchApp,
  press,
  tabInto,
} from "./app-harness.js";

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit();
  app = undefined;
});

const STORE = "window.__kineticPreview.store.getState()";
const playing = (a: AppHarness) => a.ui(`${STORE}.playback.playing`);

/**
 * Clicks the centre of `sel`, scrolled into view first: on a screen smaller than the window (the
 * Windows CI runner's is 1024x768) Windows shrinks the window, and the kit showcase scrolls, so a
 * control can sit below the fold where a click at its centre lands nowhere. Fails, naming what is
 * there instead, when the point does not hit the control.
 */
async function click(a: AppHarness, sel: string) {
  const s = JSON.stringify(sel);
  await a.ui(`(document.querySelector(${s}).scrollIntoView({ block: "center" }), true)`);
  await a.settle();
  const [x, y, hit] = (await a.ui(`(() => { const el = document.querySelector(${s});
    const r = el.getBoundingClientRect();
    const x = Math.round(r.x + r.width / 2), y = Math.round(r.y + r.height / 2);
    const at = document.elementFromPoint(x, y);
    return [x, y, at === el || el.contains(at) ? "" : (at?.outerHTML.slice(0, 80) ?? "nothing")];
  })()`)) as [number, number, string];
  expect(hit, `a click at the centre of ${sel} (${x}, ${y}) hits it`).toBe("");
  const c = [x, y] as const;
  a.input({ type: "mouseMove", x: c[0], y: c[1] });
  a.input({ type: "mouseDown", x: c[0], y: c[1], button: "left", clickCount: 1 });
  a.input({ type: "mouseUp", x: c[0], y: c[1], button: "left", clickCount: 1 });
  await a.settle();
}
/** Space toggles playback (on, then off again) with the focus where it was. */
async function spacePlays(a: AppHarness) {
  await a.ui("window.__focus = document.activeElement; true");
  expect(await playing(a)).toBe(false);
  press(a, "Space");
  await vi.waitFor(async () => expect(await playing(a)).toBe(true), { timeout: INPUT_WAIT_MS });
  press(a, "Space");
  await vi.waitFor(async () => expect(await playing(a)).toBe(false), { timeout: INPUT_WAIT_MS });
  expect(await a.ui("document.activeElement === window.__focus")).toBe(true);
}

async function open(): Promise<AppHarness> {
  const a = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
  app = a;
  await a.waitFor(`${STORE}.project?.name === "hello-short"`, {
    timeoutMs: 15000,
    label: "the project loaded",
  });
  await a.waitFor("document.querySelector('[data-preview-canvas]')?.dataset.shown === '0'", {
    timeoutMs: 15000,
    label: "the preview drew its first frame",
  });
  return a;
}

describe("Space with keyboard focus on something Space means nothing to", () => {
  it("the scrub bar: Space plays and pauses; the arrows still step the frame", async () => {
    const a = await open();
    // the ruler is off by default (#178)
    await a.ui(
      'window.__kineticTest.settings.setValue("kinetic.preview.scrubBar.show", true).then(() => 0)',
    );
    await a.waitFor("!!document.querySelector('[data-scrub]')", { label: "the ruler shows" });
    await tabInto(a, "[data-scrub]");
    expect(await a.ui("document.activeElement.getAttribute('role')")).toBe("slider");
    await a.ui(`${STORE}.setFrame(10)`);
    await spacePlays(a);
    await a.ui(`${STORE}.setFrame(10)`);
    press(a, "Right");
    await vi.waitFor(async () => expect(await a.ui(`${STORE}.playback.frame`)).toBe(11), {
      timeout: INPUT_WAIT_MS,
    });
  });

  it("the Output log: Space plays and pauses, and does not scroll it", async () => {
    const a = await open();
    await a.ui('window.__kineticLayout.showPanel("output"), 0');
    await a.waitFor("!!document.querySelector('[aria-label=\"Output Log\"]')", {
      label: "the Output log shows",
    });
    await tabInto(a, '[aria-label="Output Log"]');
    const top = await a.ui("document.activeElement.scrollTop");
    await spacePlays(a);
    expect(await a.ui("document.activeElement.scrollTop")).toBe(top);
  });
});

describe("Space after a mouse click on a kit control", () => {
  async function kit(): Promise<AppHarness> {
    const a = await open();
    await a.ui("location.hash = '#kit'");
    await a.waitFor("!!document.querySelector('.k-kit [role=switch]')", { label: "the showcase" });
    return a;
  }

  it("a Toggle: Space plays, the Toggle is unchanged; a keyboard-focused Toggle flips instead", async () => {
    const a = await kit();
    const sw = ".k-kit [role=switch]";
    const state = () =>
      a.ui(`document.querySelector(${JSON.stringify(sw)}).getAttribute('aria-checked')`);
    await click(a, sw);
    const after = await state();
    // The click flipped it and focused it, as a mouse does.
    expect(
      await a.ui(`document.activeElement === document.querySelector(${JSON.stringify(sw)})`),
    ).toBe(true);
    await spacePlays(a);
    expect(await state()).toBe(after);

    // By keyboard (Shift+Tab away and Tab back): Space flips it and does not play.
    press(a, "Tab", ["shift"]);
    press(a, "Tab");
    await a.settle();
    expect(
      await a.ui(`document.activeElement === document.querySelector(${JSON.stringify(sw)})`),
    ).toBe(true);
    press(a, "Space");
    await vi.waitFor(async () => expect(await state()).not.toBe(after), { timeout: INPUT_WAIT_MS });
    expect(await playing(a)).toBe(false);
  });

  it("a Checkbox: Space plays, the box stays as the click left it", async () => {
    const a = await kit();
    const box = ".k-kit input[type=checkbox]:not(:disabled)";
    const checked = () => a.ui(`document.querySelector(${JSON.stringify(box)}).checked`);
    await click(a, box);
    const after = await checked();
    expect(
      await a.ui(`document.activeElement === document.querySelector(${JSON.stringify(box)})`),
    ).toBe(true);
    await spacePlays(a);
    expect(await checked()).toBe(after);
  });

  it("a Select: Space plays and the list stays shut", async () => {
    const a = await kit();
    const sel = ".k-kit select";
    // A real click would open the native list; a pointer press elsewhere, then focus, is the
    // same to the app: the focus did not come from the keyboard.
    await click(a, ".k-kit-head");
    await a.ui(`document.querySelector(${JSON.stringify(sel)}).focus(), true`);
    const value = await a.ui(`document.querySelector(${JSON.stringify(sel)}).value`);
    await spacePlays(a);
    expect(await a.ui(`document.querySelector(${JSON.stringify(sel)}).value`)).toBe(value);
    expect(
      await a.ui(`document.activeElement === document.querySelector(${JSON.stringify(sel)})`),
    ).toBe(true);
  });
});

describe("dialogs", () => {
  it("in an open dialog, Space does not play, whatever has the focus", async () => {
    const a = await open();
    press(a, ",", ["control"]);
    await a.waitFor("!!document.querySelector('dialog[open] .k-dialog-title')", {
      label: "Settings opened",
    });
    // its open animation moves the title: a click measured mid-way can miss it
    await a.waitFor(ANIMATIONS_DONE, { label: "the dialog finished opening" });
    // A pointer press inside the dialog: nothing in it was focused by keyboard since.
    await click(a, "dialog[open] .k-dialog-title");
    press(a, "Space");
    await a.settle();
    expect(await a.ui("!!document.querySelector('dialog[open]')")).toBe(true);
    expect(await playing(a)).toBe(false);
  });
});

describe("focus given back keeps how it was reached (reached with the mouse: Space plays)", () => {
  it("a dialog opened with the mouse and closed with Esc: focus is back on its opener, Space plays", async () => {
    const a = await open();
    await a.ui("location.hash = '#kit'");
    const opener = ".k-kit .k-btn:not(.k-btn--primary):not(.k-btn--ghost):not(.k-btn--danger)";
    await a.waitFor(`!!document.querySelector(${JSON.stringify(opener)})`, {
      label: "the showcase",
    });
    await click(a, opener);
    await a.waitFor("!!document.querySelector('dialog:modal')", { label: "the dialog opened" });
    press(a, "Escape");
    await a.waitFor("!document.querySelector('dialog:modal')", { label: "the dialog closed" });
    expect(
      await a.ui(`document.activeElement === document.querySelector(${JSON.stringify(opener)})`),
    ).toBe(true);
    await spacePlays(a);
    expect(await a.ui("!!document.querySelector('dialog:modal')")).toBe(false);
  });

  it("a menu opened with the mouse and closed with Esc: focus is back on its opener, Space plays", async () => {
    const a = await open();
    await a.ui("location.hash = '#kit'");
    // the View menu's button (the Lists row's MoreButton before it opens nothing on this page)
    const opener = ".k-kit [data-kit=view-menu]";
    const expanded = `document.querySelector(${JSON.stringify(opener)})?.getAttribute('aria-expanded')`;
    await a.waitFor(`!!document.querySelector(${JSON.stringify(opener)})`, {
      label: "the showcase",
    });
    await click(a, opener);
    await a.waitFor(`${expanded} === 'true'`, { label: "the menu opened" });
    press(a, "Escape");
    await a.waitFor(`${expanded} === 'false'`, { label: "the menu closed" });
    expect(
      await a.ui(`document.activeElement === document.querySelector(${JSON.stringify(opener)})`),
    ).toBe(true);
    await spacePlays(a);
    expect(await a.ui(expanded)).toBe("false");
  });

  it("a mouse-focused Loop button, then G and Enter in the frame editor: focus is back on it, Space plays", async () => {
    const a = await open();
    // A transport button takes no focus from a click (so Space keeps playing), and nothing in
    // the main window that does opens nothing. As in the Select case: a pointer press elsewhere,
    // then focus. Keyboard-focused, Space would press Loop; reached this way it must play.
    const loopButton = '.k-transport [aria-label="Loop Playback"]';
    const isLoopButton = `document.activeElement === document.querySelector(${JSON.stringify(loopButton)})`;
    const loop = () => a.ui(`${STORE}.playback.loop`);
    await click(a, '.dv-groupview[aria-label="Inspector"] .dv-content-container');
    await a.ui(`document.querySelector(${JSON.stringify(loopButton)}).focus(), true`);
    expect(await a.ui(isLoopButton)).toBe(true);
    const loopBefore = await loop();
    press(a, "G");
    await a.waitFor("document.activeElement?.matches('.k-inline-num-input')", {
      label: "the frame editor opened",
    });
    press(a, "Enter");
    await a.waitFor(isLoopButton, { label: "focus went back to the Loop button" });
    await spacePlays(a);
    expect(await loop()).toBe(loopBefore);
  });
});
