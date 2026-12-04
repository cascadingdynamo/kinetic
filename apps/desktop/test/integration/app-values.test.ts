/**
 * The quick value box in the real window: the place a command asks for a value when the value's
 * home panel is not on screen (value homes, Task 3). A test kind, `test.count`, is defined from
 * page script with no home host, so every request opens the box. Pinned here: it opens titled
 * with the command (no ellipsis) and holding the value formatted and all selected, under the
 * name "<title>, editing"; Enter applies the parsed value, clamped to the bounds read at Enter,
 * and closes; Esc and a click outside apply nothing; text that is not a value shows the field's
 * own error and keeps the box open; Space types a space and never plays; focus goes back where
 * it was; the box and the palette never show together; it closes when the value goes away (no
 * project); and no panel moves while it is open. Set KINETIC_LOOK_SHOTS=<folder> to save
 * screenshots of the open box, and of its error.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ANIMATIONS_DONE, type AppHarness, EXAMPLE_PROJECT, launchApp } from "./app-harness.js";

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit();
  app = undefined;
});

const STORE = "window.__kineticPreview.store";
const BOX = "[data-quick-value]";
const INPUT = `${BOX} input`;
const OPEN = `!!document.querySelector(${JSON.stringify(BOX)})`;
const PALETTE = "!!document.querySelector('[data-palette]')";
const APPLIED = "window.__qv.applied";
/** The text of what the field's aria-describedby names: its error, once shown. */
const DESCRIPTION = `(document.querySelector(${JSON.stringify(INPUT)}).getAttribute('aria-describedby') ?? '')
  .split(/\\s+/).filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? '').join(' ')`;

const shots = process.env.KINETIC_LOOK_SHOTS;
async function shot(a: AppHarness, name: string) {
  if (!shots) return;
  await a.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
  mkdirSync(shots, { recursive: true });
  writeFileSync(join(shots, name), await a.capture());
}

function press(a: AppHarness, keyCode: string, modifiers: "control"[] = []) {
  a.input({ type: "keyDown", keyCode, modifiers });
  if (keyCode.length === 1) a.input({ type: "char", keyCode, modifiers });
  if (keyCode === "Space") a.input({ type: "char", keyCode: " " });
  a.input({ type: "keyUp", keyCode, modifiers });
}
const type = (a: AppHarness, text: string) => {
  for (const ch of text) press(a, ch === " " ? "Space" : ch);
};
function click(a: AppHarness, x: number, y: number) {
  a.input({ type: "mouseMove", x, y });
  a.input({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
  a.input({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
}

/** Every dock group's and panel host's rect: none may move while the box is open. */
const RECTS = `JSON.stringify([...document.querySelectorAll('[data-dock] .dv-groupview, [data-dock] .k-panel-host')]
  .map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }))`;

/** Defines the test type and kind: value 42, bounds 0..max, shown four figures wide ("0042"). */
const DEFINE = `(() => {
  window.__qv = { value: 42, max: 500, applied: [] };
  const v = window.__kineticTest.values;
  v.defineValueType({
    id: "test.count",
    field: () => ({ min: 0, max: window.__qv.max, digits: 4,
      error: { what: "Not a count.", fix: "Type a whole number." } }),
    format: (n) => String(n).padStart(4, "0"),
    parse: (text) => /^\\s*\\d+\\s*$/.test(text) ? { ok: true, value: Number(text) } : { ok: false },
  });
  v.defineValueKind({ id: "test.count", owner: "test", home: "test.panel", type: "test.count",
    current: () => window.__qv.value });
  return true;
})()`;
const REQUEST = `window.__kineticTest.values.requestValue("test.count",
  { title: "Set Count…", apply: (n) => window.__qv.applied.push(n) })`;

async function open(): Promise<AppHarness> {
  const a = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
  app = a;
  await a.waitFor(`${STORE}.getState().project?.name === "hello-short"`, {
    timeoutMs: 15000,
    label: "the project loaded",
  });
  expect(await a.ui(DEFINE)).toBe(true);
  return a;
}
async function request(a: AppHarness) {
  expect(await a.ui(REQUEST)).toBe("box");
  await a.waitFor(`document.activeElement?.matches(${JSON.stringify(INPUT)})`, {
    label: "the box's field has the focus",
  });
}

describe("the quick value box", () => {
  it("opens titled with the command, the value formatted and selected; Enter applies and closes; no panel moves", async () => {
    const a = await open();
    const before = await a.ui(RECTS);
    await request(a);
    expect(
      await a.ui(`(() => { const i = document.querySelector(${JSON.stringify(INPUT)});
        return [i.value, i.selectionStart, i.selectionEnd, i.getAttribute("aria-label")]; })()`),
    ).toEqual(["0042", 0, 4, "Set Count, editing"]);
    expect(
      await a.ui(`document.querySelector(${JSON.stringify(BOX)}).closest("dialog")
      .querySelector("h2").textContent`),
    ).toBe("Set Count");
    // one field, no list
    expect(
      await a.ui(`document.querySelectorAll('${BOX} input, ${BOX} [role=listbox]').length`),
    ).toBe(1);
    expect(await a.ui(RECTS)).toBe(before);
    await shot(a, "quick-value.png");

    type(a, "7");
    press(a, "Enter");
    await a.waitFor(`!${OPEN}`, { label: "the box closed" });
    expect(await a.ui(APPLIED)).toEqual([7]);
    expect(await a.ui("document.querySelectorAll('dialog[open]').length")).toBe(0);
    await a.whenSettled();
    expect(await a.ui(RECTS)).toBe(before);
  });

  it("Esc and a click outside apply nothing; focus goes back where it was", async () => {
    const a = await open();
    await a.ui(`(() => { const b = document.querySelector('[data-dock] button'); window.__before = b;
      b.focus(); return true; })()`);
    await request(a);
    type(a, "9");
    press(a, "Escape");
    await a.waitFor(`!${OPEN}`, { label: "Esc closed the box" });
    expect(await a.ui("document.activeElement === window.__before")).toBe(true);

    await request(a);
    type(a, "9");
    click(a, 8, 400);
    await a.waitFor(`!${OPEN}`, { label: "a click outside closed the box" });
    expect(await a.ui("document.activeElement === window.__before")).toBe(true);
    expect(await a.ui(APPLIED)).toEqual([]);
    expect(await a.ui("document.querySelectorAll('dialog[open]').length")).toBe(0);
  });

  it("a click inside the box keeps it open", async () => {
    const a = await open();
    await request(a);
    const [x, y] = (await a.ui(`(() => { const r = document.querySelector(${JSON.stringify(BOX)})
      .closest("dialog").querySelector("h2").getBoundingClientRect();
      return [Math.round(r.x + 4), Math.round(r.y + r.height / 2)]; })()`)) as [number, number];
    click(a, x, y);
    await a.settle();
    expect(await a.ui(OPEN)).toBe(true);
    expect(await a.ui(`document.activeElement?.matches(${JSON.stringify(INPUT)})`)).toBe(true);
  });

  it("text that is not a value shows the field's error and keeps the box open; Space types, never plays", async () => {
    const a = await open();
    await request(a);
    type(a, "1 2");
    expect(await a.ui(`document.querySelector(${JSON.stringify(INPUT)}).value`)).toBe("1 2");
    expect(await a.ui(`${STORE}.getState().playback.playing`)).toBe(false);
    press(a, "Enter");
    await a.waitFor(
      `document.querySelector(${JSON.stringify(INPUT)}).getAttribute("aria-invalid") === "true"`,
      {
        label: "the field is marked invalid",
      },
    );
    expect(await a.ui(DESCRIPTION)).toBe("Not a count.Type a whole number.");
    await shot(a, "quick-value-error.png");
    expect(await a.ui(OPEN)).toBe(true);
    expect(await a.ui(APPLIED)).toEqual([]);
    for (let i = 0; i < 3; i++) press(a, "Backspace");
    type(a, "12");
    press(a, "Enter");
    await a.waitFor(`!${OPEN}`, { label: "the box closed" });
    expect(await a.ui(APPLIED)).toEqual([12]);
  });

  it("follows the value while open: typing the value it opened with still applies it", async () => {
    const a = await open();
    await request(a);
    // the value moved on (playback, an agent) while the box was open; the typed text stays
    await a.ui(`window.__qv.value = 50; ${STORE}.setState({}); true`);
    await a.settle();
    expect(await a.ui(`document.querySelector(${JSON.stringify(INPUT)}).value`)).toBe("0042");
    type(a, "42");
    press(a, "Enter");
    await a.waitFor(`!${OPEN}`, { label: "the box closed" });
    expect(await a.ui(APPLIED)).toEqual([42]);
  });

  it("Tab and Shift+Tab stay in the field; Esc is the keyboard's way out", async () => {
    const a = await open();
    await request(a);
    press(a, "Tab");
    a.input({ type: "keyDown", keyCode: "Tab", modifiers: ["shift"] });
    a.input({ type: "keyUp", keyCode: "Tab", modifiers: ["shift"] });
    await a.settle();
    expect(await a.ui(OPEN)).toBe(true);
    expect(await a.ui(`document.activeElement?.matches(${JSON.stringify(INPUT)})`)).toBe(true);
    press(a, "Escape");
    await a.waitFor(`!${OPEN}`, { label: "Esc closed the box" });
    expect(await a.ui(APPLIED)).toEqual([]);
  });

  it("reads the bounds at Enter, and closes when the value goes away", async () => {
    const a = await open();
    await request(a);
    // the project got shorter while the box was open
    await a.ui("window.__qv.max = 10; true");
    type(a, "300");
    press(a, "Enter");
    await a.waitFor(`!${OPEN}`, { label: "the box closed" });
    expect(await a.ui(APPLIED)).toEqual([10]);

    await request(a);
    await a.ui(`window.__qv.value = null; ${STORE}.setState({}); true`);
    await a.waitFor(`!${OPEN}`, { label: "the box closed with no value left" });
    expect(await a.ui(APPLIED)).toEqual([10]);
  });

  it("never shows with the palette: a request replaces the palette; Ctrl+K in the box does nothing", async () => {
    const a = await open();
    press(a, "K", ["control"]);
    await a.waitFor(PALETTE, { label: "the palette opened" });
    await request(a);
    expect(await a.ui(PALETTE)).toBe(false);
    expect(await a.ui("document.querySelectorAll('dialog[open]').length")).toBe(1);
    press(a, "K", ["control"]);
    await a.settle();
    expect(await a.ui(PALETTE)).toBe(false);
    expect(await a.ui(OPEN)).toBe(true);
    // asked again while open: the same box, selected again
    type(a, "5");
    await request(a);
    expect(await a.ui("document.querySelectorAll('dialog[open]').length")).toBe(1);
    expect(
      await a.ui(`(() => { const i = document.querySelector(${JSON.stringify(INPUT)});
        return [i.value, i.selectionStart, i.selectionEnd]; })()`),
    ).toEqual(["5", 0, 1]);
  });
});
