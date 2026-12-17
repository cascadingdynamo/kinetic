/**
 * The palette's ask stage in the real window, where a command asks for an app value when the
 * value's home panel is not on screen (value homes; #132). A test kind, `test.count`, is defined
 * from page script with no home host, so every request asks there. Pinned here: it opens with
 * the command's name as a chip (no ellipsis) and the value formatted and all selected, under the
 * name "<title>, editing"; Enter applies the parsed value, clamped to the bounds read at Enter,
 * and closes; Esc, Ctrl+K and a click outside apply nothing; text that is not a value shows the
 * field's own error and keeps the stage; Space types a space and never plays; focus goes back
 * where it was; a request turns the palette's list into the ask (never a second sheet); it closes
 * when the value goes away (no project); and no panel moves while it is open. The stage's own
 * keys (Back, the Enter button) are pinned in app-palette.test.ts. Set
 * KINETIC_LOOK_SHOTS=<folder> to save screenshots of the open stage, and of its error.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  clickOn,
  EXAMPLE_PROJECT,
  launchApp,
  press,
  typeText,
} from "./app-harness.js";

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
});

const STORE = "window.__kineticPreview.store";
const BOX = "[data-palette-ask]";
const INPUT = `${BOX} input`;
const OPEN = `!!document.querySelector(${JSON.stringify(BOX)})`;
/** The palette shows its list (not the ask stage). */
const LISTING = "!!document.querySelector('[data-palette] [role=listbox]')";
const APPLIED = "window.__qv.applied";
/** The stage's chip: the asking command's name, inside the field's left end. */
const PREFIX = `document.querySelector(${JSON.stringify(BOX)})?.querySelector(".k-field-prefix")?.textContent`;
/** The line under the field: the type's hint, or the error in its place. */
const LINE = `${BOX} .k-field-error--line`;
/** An element's accessible name as the field gets it: its aria-label, else its labels' text. */
const NAME_OF = `(e) => e.getAttribute("aria-label") ?? [...(e.labels ?? [])].map((l) => l.textContent).join(" ")`;
const DESCRIPTION = `(document.querySelector(${JSON.stringify(INPUT)}).getAttribute('aria-describedby') ?? '')
  .split(/\\s+/).filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? '').join(' ')`;

const shots = process.env.KINETIC_LOOK_SHOTS;
async function shot(a: AppHarness, name: string) {
  if (!shots) return;
  await a.waitFor(ANIMATIONS_DONE, { label: "the open animation finished" });
  mkdirSync(shots, { recursive: true });
  writeFileSync(join(shots, name), await a.capture());
}

/** A click at a point, not an element's centre (the page background, a spot on a field's range). */
function click(a: AppHarness, x: number, y: number) {
  a.input({ type: "mouseMove", x, y });
  // raw-click: a point that is no element's centre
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
    hint: () => "Type a whole number",
    range: () => "of " + window.__qv.max,
    format: (n) => String(n).padStart(4, "0"),
    parse: (text) => /^\\s*\\d+\\s*$/.test(text) ? { ok: true, value: Number(text) } : { ok: false },
  });
  v.defineValueKind({ id: "test.count", owner: "test", home: "test.panel", type: "test.count",
    scope: "app", current: () => window.__qv.value });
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
/** Asks for the value; waits until the box's field has the focus with all its text selected (each
    request selects it, after the render it causes: reading at once raced that effect). */
async function request(a: AppHarness) {
  expect(await a.ui(REQUEST)).toBe("ask");
  await a.waitFor(
    `(() => { const i = document.activeElement;
      return !!i?.matches(${JSON.stringify(INPUT)}) && i.selectionStart === 0 && i.selectionEnd === i.value.length; })()`,
    { label: "the box's field has the focus, all selected" },
  );
}

describe("the palette asks for a value", () => {
  it("opens titled with the command, the value formatted and selected; Enter applies and closes; no panel moves", async () => {
    const a = await open();
    const before = await a.ui(RECTS);
    await request(a);
    expect(
      await a.ui(`(() => { const i = document.querySelector(${JSON.stringify(INPUT)});
        return [i.value, i.selectionStart, i.selectionEnd, (${NAME_OF})(i)]; })()`),
    ).toEqual(["0042", 0, 4, "Set Count, editing"]);
    expect(await a.ui(PREFIX)).toBe("Set Count");
    // the palette asking a question: no header bar, no close X (its two buttons, the chip and the
    // Enter cap, are pointer-only); the dialog keeps its name
    const shell =
      await a.ui(`(() => { const d = document.querySelector(${JSON.stringify(BOX)}).closest("dialog");
      return [d.querySelector("h2, header, .k-dialog-head") === null,
        [...d.querySelectorAll("button")].map((b) => [b.tabIndex, b.getAttribute("aria-hidden")]),
        d.getAttribute("aria-label"), d.getBoundingClientRect().width,
        getComputedStyle(document.querySelector(${JSON.stringify(INPUT)})).textAlign]; })()`);
    expect(shell).toEqual([
      true,
      [
        [-1, "true"],
        [-1, "true"],
      ],
      "Command Palette",
      expect.any(Number),
      "start",
    ]);
    // the palette's width
    expect((shell as unknown[])[3]).toBe(
      await a.ui(`(() => { const d = document.createElement("dialog"); d.className = "k-dialog";
        d.open = true; document.body.append(d); const w = d.getBoundingClientRect().width; d.remove(); return w; })()`),
    );
    // the right end: the range, quietly, and the Enter key; the hint below, describing the field
    expect(
      await a.ui(
        `document.querySelector(${JSON.stringify(BOX)}).querySelector(".k-field-end").textContent`,
      ),
    ).toBe("of 500Enter");
    expect(await a.ui(DESCRIPTION)).toBe("Type a whole number of 500");
    // one field, no list
    expect(
      await a.ui(`document.querySelectorAll('${BOX} input, ${BOX} [role=listbox]').length`),
    ).toBe(1);
    expect(await a.ui(RECTS)).toBe(before);
    await shot(a, "palette-ask.png");

    typeText(a, "7");
    await shot(a, "palette-ask-typing.png");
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
    typeText(a, "9");
    press(a, "Escape");
    await a.waitFor(`!${OPEN}`, { label: "Esc closed the box" });
    expect(await a.ui("document.activeElement === window.__before")).toBe(true);

    await request(a);
    typeText(a, "9");
    click(a, 8, 400);
    await a.waitFor(`!${OPEN}`, { label: "a click outside closed the box" });
    expect(await a.ui("document.activeElement === window.__before")).toBe(true);
    expect(await a.ui(APPLIED)).toEqual([]);
    expect(await a.ui("document.querySelectorAll('dialog[open]').length")).toBe(0);
  });

  // The close guard (kit/close-guard.ts) on the box: while a question is open, nothing closes the
  // box. Keys and presses go to the question, the top dialog; the box's own ways to close (its
  // Esc, which the browser sends as `cancel`, and a press on its backdrop) are sent to it as the
  // browser would were it on top, and they bring the question forward instead.
  it("a question open over the box: Esc, a backdrop press and Enter never close or apply the box", async () => {
    const a = await open();
    await request(a);
    typeText(a, "7");
    const ASKING = "!!document.querySelector('[data-confirm-host] dialog[open]')";
    await a.ui(`(window.__answer = window.__kineticTest.confirm({
      title: "Discard the take?", body: "The take is not saved.", action: "Discard", cancel: "Keep",
    }), 0)`);
    await a.waitFor(ASKING, { label: "the question is open" });
    const inQuestion = "!!document.activeElement?.closest('[data-confirm-host]')";
    await a.waitFor(inQuestion, { label: "the question has the focus" });
    const DIALOG = `document.querySelector(${JSON.stringify(BOX)}).closest("dialog")`;
    // the box's Esc and its light dismiss, as the browser sends them to its dialog
    await a.ui(`(() => {
      ${DIALOG}.dispatchEvent(new Event("cancel", { cancelable: true }));
      ${DIALOG}.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      return true;
    })()`);
    await a.settle();
    expect(await a.ui(OPEN)).toBe(true);
    expect(await a.ui(ASKING)).toBe(true);
    expect(await a.ui(inQuestion)).toBe(true);
    // a real press outside both sheets lands on the question's backdrop: it asks for an answer
    click(a, 8, 400);
    await a.settle();
    expect(await a.ui(OPEN)).toBe(true);
    expect(await a.ui(ASKING)).toBe(true);
    // Enter answers the question, not the box (the press on its backdrop left the focus on the
    // question itself: put it back on the safe button, where the question opened with it)
    await a.ui("(document.querySelector('[data-confirm-cancel]').focus(), 0)");
    press(a, "Enter");
    await a.waitFor(`!${ASKING}`, { label: "Enter answered the question" });
    expect(await a.ui("window.__answer")).toBe(false); // Keep, the safe answer
    expect(await a.ui(OPEN)).toBe(true);
    expect(await a.ui(`document.querySelector(${JSON.stringify(INPUT)}).value`)).toBe("7");
    expect(await a.ui(APPLIED)).toEqual([]);
    // the box takes the keys again: its own Esc closes it, still with nothing applied
    await a.waitFor(`document.activeElement?.matches(${JSON.stringify(INPUT)})`, {
      label: "the focus is back in the box",
    });
    press(a, "Escape");
    await a.waitFor(`!${OPEN}`, { label: "Esc closed the box" });
    expect(await a.ui(APPLIED)).toEqual([]);
  });

  it("a click inside the box keeps it open", async () => {
    const a = await open();
    await request(a);
    // on the range, between the value and the Enter cap
    const [x, y] = (await a.ui(`(() => { const r = document.querySelector(${JSON.stringify(BOX)})
      .querySelector(".k-palette-range").getBoundingClientRect();
      return [Math.round(r.x + 4), Math.round(r.y + r.height / 2)]; })()`)) as [number, number];
    click(a, x, y);
    await a.settle();
    expect(await a.ui(OPEN)).toBe(true);
    expect(await a.ui(`document.activeElement?.matches(${JSON.stringify(INPUT)})`)).toBe(true);
  });

  it("text that is not a value shows the field's error and keeps the box open; Space types, never plays", async () => {
    const a = await open();
    await request(a);
    typeText(a, "1 2");
    expect(await a.ui(`document.querySelector(${JSON.stringify(INPUT)}).value`)).toBe("1 2");
    expect(await a.ui(`${STORE}.getState().playback.playing`)).toBe(false);
    press(a, "Enter");
    await a.waitFor(
      `document.querySelector(${JSON.stringify(INPUT)}).getAttribute("aria-invalid") === "true"`,
      {
        label: "the field is marked invalid",
      },
    );
    expect(await a.ui(DESCRIPTION)).toBe("Not a count. Type a whole number. of 500");
    // said once, as the home field's error is
    await a.waitFor(
      `[...document.querySelectorAll('[role=alert]')].some((e) => e.textContent === "Not a count. Type a whole number.")`,
      { label: "the error is announced" },
    );
    await shot(a, "palette-ask-error.png");
    expect(await a.ui(OPEN)).toBe(true);
    expect(await a.ui(APPLIED)).toEqual([]);
    for (let i = 0; i < 3; i++) press(a, "Backspace");
    typeText(a, "12");
    press(a, "Enter");
    await a.waitFor(`!${OPEN}`, { label: "the box closed" });
    expect(await a.ui(APPLIED)).toEqual([12]);
  });

  it("the hint line turns into the error in the same spot: nothing moves", async () => {
    const a = await open();
    await request(a);
    const RECTS_BOX = `JSON.stringify([${JSON.stringify(BOX)}, ${JSON.stringify(LINE)}, ${JSON.stringify(INPUT)}]
      .map((s) => document.querySelector(s).getBoundingClientRect()).map((r) => [r.x, r.y, r.width, r.height])
      .concat([document.querySelector(${JSON.stringify(BOX)}).closest(".k-dialog-sheet").getBoundingClientRect()]
      .map((r) => [r.x, r.y, r.width, r.height])))`;
    await a.whenSettled();
    const rest = await a.ui(RECTS_BOX);
    expect(await a.ui(`document.querySelector(${JSON.stringify(LINE)}).textContent`)).toBe(
      "Type a whole number",
    );
    typeText(a, "x");
    press(a, "Enter");
    await a.waitFor(
      `document.querySelector(${JSON.stringify(INPUT)}).getAttribute("aria-invalid") === "true"`,
      {
        label: "the field is marked invalid",
      },
    );
    await a.whenSettled();
    expect(await a.ui(`document.querySelector(${JSON.stringify(LINE)}).textContent`)).toBe(
      "Not a count. Type a whole number.",
    );
    expect(await a.ui(RECTS_BOX)).toBe(rest);
    press(a, "Backspace");
    await a.whenSettled();
    expect(await a.ui(`document.querySelector(${JSON.stringify(LINE)}).textContent`)).toBe(
      "Type a whole number",
    );
    expect(await a.ui(RECTS_BOX)).toBe(rest);
  });

  it("follows the value while open: typing the value it opened with still applies it", async () => {
    const a = await open();
    await request(a);
    // the value moved on (playback, an agent) while the box was open; the typed text stays
    await a.ui(`window.__qv.value = 50; ${STORE}.setState({}); true`);
    await a.settle();
    expect(await a.ui(`document.querySelector(${JSON.stringify(INPUT)}).value`)).toBe("0042");
    typeText(a, "42");
    press(a, "Enter");
    await a.waitFor(`!${OPEN}`, { label: "the box closed" });
    expect(await a.ui(APPLIED)).toEqual([42]);
  });

  it("Tab and Shift+Tab stay in the field; Esc is the keyboard's way out", async () => {
    const a = await open();
    await request(a);
    press(a, "Tab");
    press(a, "Tab", ["shift"]);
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
    typeText(a, "300");
    press(a, "Enter");
    await a.waitFor(`!${OPEN}`, { label: "the box closed" });
    expect(await a.ui(APPLIED)).toEqual([10]);

    await request(a);
    await a.ui(`window.__qv.value = null; ${STORE}.setState({}); true`);
    await a.waitFor(`!${OPEN}`, { label: "the box closed with no value left" });
    expect(await a.ui(APPLIED)).toEqual([10]);
  });

  it("never shows with the palette's list: a request turns the list into the ask; Ctrl+K closes it", async () => {
    const a = await open();
    press(a, "K", ["control"]);
    await a.waitFor(LISTING, { label: "the palette lists" });
    await request(a);
    expect(await a.ui(LISTING)).toBe(false);
    expect(await a.ui("document.querySelectorAll('dialog[open]').length")).toBe(1);
    press(a, "K", ["control"]);
    await a.waitFor("document.querySelectorAll('dialog[open]').length === 0", {
      label: "Ctrl+K closed the palette",
    });
    expect(await a.ui(APPLIED)).toEqual([]);
  });

  it("asked again while it asks: the same field, all selected again", async () => {
    const a = await open();
    await request(a);
    typeText(a, "5");
    await request(a);
    expect(await a.ui("document.querySelectorAll('dialog[open]').length")).toBe(1);
    expect(
      await a.ui(`(() => { const i = document.querySelector(${JSON.stringify(INPUT)});
        return [i.value, i.selectionStart, i.selectionEnd]; })()`),
    ).toEqual(["5", 0, 1]);
  });
});

/**
 * Go to frame (G) through value homes (Task 4): the `playhead` kind's home is the Preview's frame
 * number. With the Preview on screen G edits it in place, with one quiet cue (the ring fades in,
 * opacity only); otherwise the palette asks, and the layout is left exactly as it was. Nothing
 * opens the Preview. KINETIC_LOOK_SHOTS saves the readout before and after G, the cue's mid
 * point, and the box G opens with the Preview closed.
 */
describe("go to frame: the Preview's frame number is the playhead's home", () => {
  const L = "window.__kineticLayout";
  const HOME = "[data-frame-readout] .k-inline-num";
  const HOME_INPUT = `${HOME} .k-inline-num-input`;
  const FRAME = `${STORE}.getState().playback.frame`;
  const HOME_EDITING = `document.activeElement?.matches(${JSON.stringify(HOME_INPUT)}) ?? false`;
  /** Records every change of the home field's cue class, with its time (ms since the page started). */
  const WATCH_CUE = `(() => {
    window.__cue = [];
    window.__cueWatch?.disconnect();
    const el = document.querySelector(${JSON.stringify(HOME)});
    const note = () => window.__cue.push([el.classList.contains("k-inline-num--cue"), performance.now()]);
    window.__cueWatch = new MutationObserver(note);
    window.__cueWatch.observe(el, { attributes: true, attributeFilter: ["class"] });
    return true;
  })()`;
  /** The cue's spans: [on, off] times for each time the class came and went. */
  const CUE_SPANS = `(() => { const out = []; let on = null;
    for (const [c, t] of window.__cue) {
      if (c && on === null) on = t; else if (!c && on !== null) { out.push(t - on); on = null; }
    }
    return { spans: out, open: on !== null }; })()`;

  async function openProject(): Promise<AppHarness> {
    const a = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
    app = a;
    await a.waitFor(`${STORE}.getState().project?.name === "hello-short"`, {
      timeoutMs: 15000,
      label: "the project loaded",
    });
    await a.waitFor(`!!document.querySelector(${JSON.stringify(HOME)})`, {
      label: "the frame number shows",
    });
    await a.reducedMotion(false);
    await a.whenSettled();
    return a;
  }
  async function boxOpens(a: AppHarness) {
    await a.waitFor(`document.activeElement?.matches(${JSON.stringify(INPUT)}) ?? false`, {
      label: "the box's field has the focus",
    });
  }

  it("on screen: G edits the frame number in place, cued once and briefly; Enter goes there", async () => {
    const a = await openProject();
    await a.ui(`${STORE}.getState().setFrame(12)`);
    await a.whenSettled();
    if (shots) {
      const r =
        (await a.ui(`(() => { const r = document.querySelector('.k-transport-row').getBoundingClientRect();
        return { x: Math.floor(r.x), y: Math.floor(r.y) - 8, width: Math.ceil(r.width / 2), height: Math.ceil(r.height) + 16 }; })()`)) as {
          x: number;
          y: number;
          width: number;
          height: number;
        };
      mkdirSync(shots, { recursive: true });
      writeFileSync(join(shots, "go-to-frame-before.png"), await a.capture(r));
      await a.ui(WATCH_CUE);
      press(a, "G");
      await a.waitFor(`window.__cue.some(([c]) => c)`, { label: "the cue came" });
      writeFileSync(join(shots, "go-to-frame-cue.png"), await a.capture(r));
      await a.waitFor(`${CUE_SPANS}.spans.length >= 1`, { label: "the cue went" });
      await a.whenSettled();
      writeFileSync(join(shots, "go-to-frame-after.png"), await a.capture(r));
      press(a, "Escape");
      await a.waitFor(`!document.querySelector(${JSON.stringify(HOME_INPUT)})`, {
        label: "the editor closed",
      });
    }
    await a.ui(WATCH_CUE);
    press(a, "G");
    await a.waitFor(HOME_EDITING, {
      label: "the frame number is being edited",
    });
    expect(await a.ui(OPEN)).toBe(false);
    expect(
      await a.ui(`(() => { const i = document.activeElement;
        return [i.value, i.selectionStart, i.selectionEnd, i.getAttribute("aria-label")]; })()`),
    ).toEqual(["12", 0, 2, "Go to Frame, editing"]);
    // while cued: only the ring is drawn by the cue, fading in with the kit's fade
    await a.waitFor(`${CUE_SPANS}.spans.length >= 1`, { label: "the cue came and went" });
    const cue = (await a.ui(CUE_SPANS)) as { spans: number[]; open: boolean };
    expect(cue.open).toBe(false);
    expect(cue.spans).toHaveLength(1);
    // it ran its course: ended by its own end (the fade's animationend, or its fallback timer),
    // not cut short, so it lasted at least the fade it draws. No upper bound on the clock (#121):
    // load can only make it later.
    expect(await a.ui(`document.querySelector(${JSON.stringify(HOME)}).dataset.cueEnd`)).toMatch(
      /^(animationend|timer)$/,
    );
    const fadeMs = (await a.ui(
      `parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--k-dur"))`,
    )) as number;
    expect(fadeMs).toBeGreaterThan(0);
    // timing-budget: a lower bound the code itself makes (the cue ends no sooner than its fade)
    expect(cue.spans[0]).toBeGreaterThanOrEqual(fadeMs - 1);
    typeText(a, "45");
    press(a, "Enter");
    await a.waitFor(`${FRAME} === 45`, { label: "went to frame 45" });
    await a.waitFor(`!document.querySelector(${JSON.stringify(HOME_INPUT)})`, {
      label: "the editor closed",
    });
  });

  it("the cue is the ring alone: same colour, width and place as the editing ring; its fade animates only opacity", async () => {
    const a = await openProject();
    press(a, "G");
    await a.waitFor(`!!document.querySelector(${JSON.stringify(HOME_INPUT)})`, {
      label: "the editor opened",
    });
    await a.waitFor(
      `!document.querySelector(${JSON.stringify(HOME)}).classList.contains("k-inline-num--cue")`,
      { label: "G's own cue is over" },
    );
    // A probe with the cue class held on, to read the cue's styles without racing its timer.
    const read = (await a.ui(`(() => {
      const home = document.querySelector(${JSON.stringify(HOME)});
      const input = home.querySelector('.k-inline-num-input');
      const ring = getComputedStyle(input);
      const want = [ring.outlineColor, ring.outlineStyle, ring.outlineWidth, ring.outlineOffset];
      home.classList.add('k-inline-num--cue');
      const cue = getComputedStyle(home, '::after');
      const inputDuring = getComputedStyle(input);
      const r = home.getBoundingClientRect();
      const out = {
        ring: want,
        cue: [cue.outlineColor, cue.outlineStyle, cue.outlineWidth, cue.outlineOffset],
        name: cue.animationName,
        iterations: cue.animationIterationCount,
        fill: [cue.backgroundColor, cue.boxShadow, cue.transform, cue.filter],
        inputRing: inputDuring.outlineColor,
        inputFill: [inputDuring.backgroundColor, inputDuring.boxShadow],
        place: [parseFloat(cue.right), parseFloat(cue.top), parseFloat(cue.bottom), parseFloat(cue.width)],
        inputPlace: [r.right - input.getBoundingClientRect().right, input.getBoundingClientRect().width],
      };
      home.classList.remove('k-inline-num--cue');
      out.inputFillAfter = [getComputedStyle(input).backgroundColor, getComputedStyle(input).boxShadow];
      const props = new Set();
      for (const sheet of document.styleSheets) for (const rule of sheet.cssRules)
        if (rule instanceof CSSKeyframesRule && rule.name === out.name)
          for (const k of rule.cssRules) for (let i = 0; i < k.style.length; i++) props.add(k.style[i]);
      out.props = [...props];
      return out;
    })()`)) as Record<string, unknown>;
    expect(read.cue).toEqual(read.ring);
    expect(read.name).not.toBe("none");
    expect(read.iterations).toBe("1");
    expect(read.props).toEqual(["opacity"]);
    expect(read.fill).toEqual(["rgba(0, 0, 0, 0)", "none", "none", "none"]);
    // the field's own ring steps aside while the cue draws it; its fill is untouched
    expect(read.inputRing).toBe("rgba(0, 0, 0, 0)");
    expect(read.inputFill).toEqual(read.inputFillAfter);
    // over the field's own box: same right edge, top and bottom, same width
    const [right, top, bottom, width] = read.place as [number, number, number, number];
    const [inputRight, inputWidth] = read.inputPlace as [number, number];
    expect([right, top, bottom]).toEqual([inputRight, 0, 0]);
    expect(width).toBeCloseTo(inputWidth, 1);
    press(a, "Escape");
  });

  it("a double-click opens the editor without the cue", async () => {
    const a = await openProject();
    await a.ui(WATCH_CUE);
    await clickOn(a, `${HOME} .k-inline-num-value`, { clickCount: 2 });
    await a.waitFor(HOME_EDITING, {
      label: "the frame number is being edited",
    });
    await a.whenSettled();
    expect(await a.ui("window.__cue.filter(([c]) => c).length")).toBe(0);
    // a click names the field as before; the request's words are for a command's opening
    expect(await a.ui("document.activeElement.getAttribute('aria-label')")).toBe("Go to Frame");
    press(a, "Escape");
  });

  it("with reduced motion the ring just appears: no cue, no animation", async () => {
    const a = await openProject();
    await a.reducedMotion(true);
    await a.ui(WATCH_CUE);
    press(a, "G");
    await a.waitFor(HOME_EDITING, {
      label: "the frame number is being edited",
    });
    await a.whenSettled();
    expect(await a.ui("window.__cue.filter(([c]) => c).length")).toBe(0);
    expect(
      await a.ui(`[getComputedStyle(document.querySelector(${JSON.stringify(HOME)}), '::after').animationName,
        getComputedStyle(document.activeElement).outlineStyle]`),
    ).toEqual(["none", "solid"]);
    press(a, "Escape");
  });

  it("the box and the home field are named the same: '<title>, editing'", async () => {
    const a = await openProject();
    press(a, "G");
    await a.waitFor(HOME_EDITING, {
      label: "the frame number is being edited",
    });
    const home = await a.ui(`(${NAME_OF})(document.activeElement)`);
    press(a, "Escape");
    await a.ui(`${L}.closePanel("preview")`);
    await a.waitFor(`!${L}.openPanels().includes("preview")`, { label: "the Preview closed" });
    press(a, "G");
    await boxOpens(a);
    expect(await a.ui(`(${NAME_OF})(document.activeElement)`)).toBe(home);
    expect(home).toBe("Go to Frame, editing");
    press(a, "Escape");
  });

  const notOnScreen: [string, (a: AppHarness) => Promise<void>][] = [
    [
      "closed",
      async (a) => {
        await a.ui(`${L}.closePanel("preview")`);
        await a.waitFor(`!${L}.openPanels().includes("preview")`, { label: "the Preview closed" });
      },
    ],
    [
      "a background tab",
      async (a) => {
        expect(await a.ui(`${L}.applyPreset('Compact')`)).toBe(true);
        await a.whenSettled();
        const group = `(() => { const find = (n) => n.type === "leaf" ? (n.data.views.includes("checks") ? n.data.id : null)
          : n.data.map(find).find(Boolean); return find(${L}.serialize().grid.root); })()`;
        const drop = `${L}.targets("preview").filter((t) => t.drop.k === "tab" && t.drop.group === ${group}).at(-1).drop`;
        expect(await a.ui(`${L}.applyDrop("preview", ${drop})`)).toBe(true);
        await a.ui(`${L}.showPanel("checks")`);
        await a.waitFor(`${L}.isPanelOnScreen("preview") === false`, {
          label: "the Preview's tab is behind",
        });
      },
    ],
    [
      "behind another maximized group",
      async (a) => {
        await a.ui(`${L}.maximize("timeline")`);
        await a.waitFor(`${L}.isMaximized("timeline")`, { label: "the Timeline is maximized" });
      },
    ],
  ];
  // Focus mode keeps the Preview alone on screen, so it never hides it; closed covers the rest.
  for (const [how, hide] of notOnScreen) {
    it(`Preview ${how}: G asks in the box, the layout stays exactly as it was, Enter goes to the frame`, async () => {
      const a = await openProject();
      await hide(a);
      await a.whenSettled();
      const before = await a.ui(`JSON.stringify(${L}.serialize())`);
      press(a, "G");
      await boxOpens(a);
      expect(await a.ui(PREFIX)).toBe("Go to Frame");
      expect(await a.ui(`document.querySelector(${JSON.stringify(HOME_INPUT)}) === null`)).toBe(
        true,
      );
      typeText(a, "45");
      press(a, "Enter");
      await a.waitFor(`${FRAME} === 45`, { label: "went to frame 45" });
      await a.waitFor(`!${OPEN}`, { label: "the box closed" });
      await a.whenSettled();
      expect(await a.ui(`JSON.stringify(${L}.serialize())`)).toBe(before);
      expect(await a.ui(`${L}.isPanelOnScreen("preview")`)).toBe(false);
    });
  }

  // Review Focus 1: an agent's request while the palette lists is not the palette's run: it goes
  // to the home if on screen, else the list turns into the ask; never a second sheet
  const AGENT_ASKS = `window.__kineticTest.values.requestValue("playhead", { title: "Go to Frame…", apply: (f) => ${STORE}.getState().setFrame(f) })`;
  const ASKING = `!!document.querySelector(${JSON.stringify(BOX)}) && !${LISTING} && document.querySelectorAll('dialog[open]').length === 1`;
  async function paletteLists(a: AppHarness) {
    press(a, "K", ["control"]);
    await a.waitFor("!!document.querySelector('[data-palette] [role=option]')", {
      label: "the palette lists",
    });
  }

  it("an agent's request while the palette lists, Preview closed: the palette asks in its place (Review Focus 1)", async () => {
    const a = await openProject();
    await a.ui(`${L}.closePanel("preview")`);
    await a.waitFor(`!${L}.openPanels().includes("preview")`, { label: "the Preview closed" });
    await paletteLists(a);
    expect(await a.ui(AGENT_ASKS)).toBe("ask");
    await a.waitFor(ASKING, { label: "the palette is in its ask stage, one dialog open" });
    await boxOpens(a);
    typeText(a, "45");
    press(a, "Enter");
    await a.waitFor(`${FRAME} === 45`, { label: "went to frame 45" });
    await a.waitFor("document.querySelectorAll('dialog[open]').length === 0", {
      label: "nothing open",
    });
  });

  it("an agent's request while the palette lists, Preview on screen: the frame number edits in place and the palette closes (Review Focus 1)", async () => {
    const a = await openProject();
    await a.ui(`${STORE}.getState().setFrame(12)`);
    await paletteLists(a);
    expect(await a.ui(AGENT_ASKS)).toBe("home");
    await a.waitFor(HOME_EDITING, { label: "the frame number is being edited, with the keyboard" });
    expect(await a.ui("document.querySelectorAll('dialog[open]').length")).toBe(0);
    expect(await a.ui(OPEN)).toBe(false);
    typeText(a, "45");
    press(a, "Enter");
    await a.waitFor(`${FRAME} === 45`, { label: "went to frame 45" });
  });

  it("Go to Frame picked in the palette asks in the palette, even with the Preview on screen", async () => {
    const a = await openProject();
    await paletteLists(a);
    typeText(a, "go to frame");
    await a.waitFor(
      "document.querySelector('[data-palette] .k-menu-row--active .k-menu-row-name')?.textContent === 'Go to Frame…'",
      { label: "Go to Frame… is highlighted" },
    );
    press(a, "Enter");
    await a.waitFor(ASKING, { label: "the palette is in its ask stage, one dialog open" });
    await boxOpens(a);
    expect(await a.ui(`document.querySelector(${JSON.stringify(HOME_INPUT)}) === null`)).toBe(true);
    press(a, "Escape");
    await a.waitFor("document.querySelectorAll('dialog[open]').length === 0", {
      label: "nothing open",
    });
  });

  it("Preview closed: G pauses playback before asking; a second G in the box types a letter", async () => {
    const a = await openProject();
    await a.ui(`${L}.closePanel("preview")`);
    await a.waitFor(`!${L}.openPanels().includes("preview")`, { label: "the Preview closed" });
    await a.ui(`${STORE}.getState().play()`);
    await a.waitFor(`${STORE}.getState().playback.playing`, { label: "playing" });
    press(a, "G");
    await boxOpens(a);
    expect(await a.ui(`${STORE}.getState().playback.playing`)).toBe(false);
    if (shots) {
      await a.whenSettled();
      mkdirSync(shots, { recursive: true });
      writeFileSync(join(shots, "go-to-frame-box.png"), await a.capture());
    }
    press(a, "G");
    await a.settle();
    // the harness types the key's character, as a keyboard does ("g"): a letter in the field,
    // not a request
    expect(await a.ui(`document.querySelector(${JSON.stringify(INPUT)}).value`)).toBe("g");
    expect(await a.ui("document.querySelectorAll('dialog[open]').length")).toBe(1);
    press(a, "Escape");
  });

  it("Preview closed: a held G opens the box once, and its repeats type no g into it", async () => {
    const a = await openProject();
    await a.ui(`${L}.closePanel("preview")`);
    await a.waitFor(`!${L}.openPanels().includes("preview")`, { label: "the Preview closed" });
    // raw-key: a held G, its auto-repeats (each typing its g, as a keyboard's do), then its keyup
    a.input({ type: "keyDown", keyCode: "G" });
    a.input({ type: "char", keyCode: "g" });
    for (let i = 0; i < 3; i++) {
      a.input({ type: "keyDown", keyCode: "G", modifiers: ["isautorepeat"] });
      a.input({ type: "char", keyCode: "g", modifiers: ["isautorepeat"] });
    }
    a.input({ type: "keyUp", keyCode: "G" });
    await boxOpens(a);
    await a.settle();
    expect(await a.ui(`document.querySelector(${JSON.stringify(INPUT)}).value`)).not.toMatch(/g/i);
    expect(await a.ui("document.querySelectorAll('dialog[open]').length")).toBe(1);
    typeText(a, "12");
    await a.waitFor(`document.querySelector(${JSON.stringify(INPUT)}).value === "12"`, {
      label: "the digits typed",
    });
    press(a, "Enter");
    await a.waitFor(`!${OPEN}`, { label: "the box closed" });
    await a.waitFor(`${STORE}.getState().playback.frame === 12`, { label: "went to frame 12" });
  });

  it("Preview fullscreen: G edits the frame number in place when the fullscreen Preview shows it", async () => {
    const a = await openProject();
    await a.ui("window.__kineticTest.api.runCommand('view.previewFullscreen'), 0");
    await a.waitFor("!!document.querySelector('body > .k-preview--full')", {
      label: "the Preview is fullscreen",
    });
    await a.whenSettled();
    const shown =
      await a.ui(`(() => { const e = document.querySelector('body > .k-preview--full ${HOME}');
      if (!e) return false; const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; })()`);
    expect(shown).toBe(true);
    press(a, "G");
    await a.waitFor(HOME_EDITING, {
      label: "the frame number is being edited",
    });
    expect(await a.ui(OPEN)).toBe(false);
    press(a, "Escape");
  });

  it("with a dialog open G does nothing", async () => {
    const a = await openProject();
    // a question in main (Settings is its own window now, not a dialog over main)
    await a.ui("void window.__kineticTest.confirm({ title: 'Discard?', action: 'Discard' }); true");
    await a.waitFor("document.querySelectorAll('dialog[open]').length === 1", {
      label: "the question opened",
    });
    await a.whenSettled();
    press(a, "G");
    await a.settle();
    expect(await a.ui(OPEN)).toBe(false);
    expect(await a.ui(`document.querySelector(${JSON.stringify(HOME_INPUT)}) === null`)).toBe(true);
    expect(await a.ui("document.querySelectorAll('dialog[open]').length")).toBe(1);
  });

  it("with no project G does nothing, and a request for the playhead opens nothing", async () => {
    const a = await launchApp({ size: [1280, 800] });
    app = a;
    await a.whenSettled();
    press(a, "G");
    await a.settle();
    expect(await a.ui(OPEN)).toBe(false);
    expect(await a.ui("document.querySelectorAll('dialog[open]').length")).toBe(0);
    expect(
      await a.ui(
        `window.__kineticTest.values.requestValue("playhead", { title: "Go to Frame…", apply: () => {} })`,
      ),
    ).toBe("none");
  });

  it("box open, then the Preview is shown: only the box edits", async () => {
    const a = await openProject();
    await a.ui(`${L}.closePanel("preview")`);
    await a.waitFor(`!${L}.openPanels().includes("preview")`, { label: "the Preview closed" });
    press(a, "G");
    await boxOpens(a);
    typeText(a, "45");
    await a.ui(`${L}.showPanel("preview")`);
    await a.waitFor(`!!document.querySelector(${JSON.stringify(HOME)})`, {
      label: "the Preview shows",
    });
    await a.whenSettled();
    expect(await a.ui(OPEN)).toBe(true);
    expect(await a.ui(`document.querySelector(${JSON.stringify(HOME_INPUT)}) === null`)).toBe(true);
    expect(await a.ui(`document.activeElement?.matches(${JSON.stringify(INPUT)}) ?? false`)).toBe(
      true,
    );
    press(a, "Enter");
    await a.waitFor(`${FRAME} === 45`, { label: "went to frame 45" });
    await a.waitFor(`!${OPEN}`, { label: "the box closed" });
    expect(await a.ui(`document.querySelector(${JSON.stringify(HOME_INPUT)}) === null`)).toBe(true);
  });

  it("box open, then the project closes: the box goes and nothing is applied", async () => {
    const a = await openProject();
    await a.ui(`${L}.closePanel("preview")`);
    await a.waitFor(`!${L}.openPanels().includes("preview")`, { label: "the Preview closed" });
    press(a, "G");
    await boxOpens(a);
    typeText(a, "45");
    await a.ui(
      `window.__sets = []; ${STORE}.subscribe((s, p) => { if (s.playback.frame !== p.playback.frame) window.__sets.push(s.playback.frame); }); ${STORE}.getState().closeProject(); 0`,
    );
    await a.waitFor(`!${OPEN}`, { label: "the box closed" });
    press(a, "Enter");
    await a.whenSettled();
    expect(await a.ui("window.__sets.includes(45)")).toBe(false);
    expect(await a.ui(`${STORE}.getState().project`)).toBe(null);
  });
});
