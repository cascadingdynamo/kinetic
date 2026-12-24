/**
 * Go to frame (#29, option B) in the real window. The Preview's frame number looks as it always
 * did; double-click, G, or Enter/Space on it with the keyboard turns it into an editor in place.
 * Pinned here: nothing moves (the box, "/ N" and the timecode keep their rects at rest, on hover,
 * while editing and on an invalid entry, and from frame 99 to 100), a single click only shows the
 * tip, every way in and out, the seek, the pause, the names a screen reader hears, and the
 * narrow Preview, where the editor opens over the timecode.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type AppHarness,
  clickOn,
  EXAMPLE_PROJECT,
  INPUT_WAIT_MS,
  launchApp,
  press,
  tabInto,
  typeText,
} from "./app-harness.js";
import { hitAreas } from "./hit-areas.js";
import { layoutSettled } from "./layout-settled.js";

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
});

const STORE = "window.__kineticPreview.store.getState()";
const BOX = "[data-frame-readout] .k-inline-num";
const VALUE = "[data-frame-readout] .k-inline-num-value";
const INPUT = "[data-frame-readout] .k-inline-num-input";
const TOTAL = ".k-timecode-total";
const TIMECODE = "[data-timecode]";

type Rect = [number, number, number, number];
const rect = async (a: AppHarness, sel: string) =>
  (await a.ui(`(() => { const r = document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect();
    return r ? [r.x, r.y, r.width, r.height] : null; })()`)) as Rect;
const centre = async (a: AppHarness, sel: string): Promise<[number, number]> => {
  const r = await rect(a, sel);
  return [Math.round(r[0] + r[2] / 2), Math.round(r[1] + r[3] / 2)];
};
/** The rects that must never move: the number's box, "/ N" and the timecode. */
const layout = async (a: AppHarness) => ({
  box: await rect(a, BOX),
  total: await rect(a, TOTAL),
  timecode: await rect(a, TIMECODE),
});
const frame = async (a: AppHarness) => (await a.ui(`${STORE}.playback.frame`)) as number;
const editing = (a: AppHarness) =>
  a.ui(`document.activeElement?.matches(${JSON.stringify(INPUT)})`);
/** The text of everything the focused element's own aria-describedby names. */
const DESCRIPTION = `(document.activeElement.getAttribute('aria-describedby') ?? '').split(/\\s+/)
  .filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? '').join(' ')`;
const tipText = (a: AppHarness) =>
  a.ui("document.querySelector('[role=tooltip]')?.textContent ?? null");

async function open(size: [number, number] = [1280, 800]): Promise<AppHarness> {
  const a = await launchApp({ size, folder: EXAMPLE_PROJECT });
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
async function setFrame(a: AppHarness, f: number) {
  await a.ui(`${STORE}.setFrame(${f})`);
  await a.waitFor(`document.querySelector(${JSON.stringify(VALUE)})?.textContent === "${f}"`, {
    label: `the readout shows ${f}`,
  });
}

describe("go to frame: the readout", () => {
  it("keeps its box and '/ N' fixed as the number grows (9 → 10, 99 → 100, the last frame)", async () => {
    const a = await open();
    await setFrame(a, 0);
    const rest = await layout(a);
    for (const f of [9, 10, 99, 100, 449]) {
      await setFrame(a, f);
      expect(await layout(a), `frame ${f}`).toEqual(rest);
    }
  });

  it("is a named button in the Tab order; its tip says how to edit; Enter and Space open it", async () => {
    const a = await open();
    await setFrame(a, 42);
    await tabInto(a, "[data-frame-readout]");
    expect(await a.ui(`document.activeElement?.matches(${JSON.stringify(VALUE)})`)).toBe(true);
    expect(await a.ui("document.activeElement.tagName")).toBe("BUTTON");
    expect(await a.ui("document.activeElement.getAttribute('aria-label')")).toBe("Frame 42");
    // Keyboard focus shows the full tip. The control exposes the hint and shortcut separately.
    await vi.waitFor(async () => expect(await tipText(a)).toBe("Double-click to edit (G)"), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await a.ui(DESCRIPTION)).toBe("Double-click to edit");
    expect(await a.ui("document.activeElement.getAttribute('aria-keyshortcuts')")).toBe("G");

    press(a, "Enter");
    await vi.waitFor(async () => expect(await editing(a)).toBe(true), { timeout: INPUT_WAIT_MS });
    expect(await a.ui("document.activeElement.getAttribute('aria-label')")).toBe("Go to Frame");
    expect(await a.ui("document.activeElement.value")).toBe("42");
    press(a, "Escape");
    // Back on the readout, where the keyboard was.
    await vi.waitFor(
      async () =>
        expect(await a.ui(`document.activeElement?.matches(${JSON.stringify(VALUE)})`)).toBe(true),
      { timeout: INPUT_WAIT_MS },
    );
    press(a, "Space");
    await vi.waitFor(async () => expect(await editing(a)).toBe(true), { timeout: INPUT_WAIT_MS });
    // Space opened the editor: it did not start playback.
    expect(await a.ui(`${STORE}.playback.playing`)).toBe(false);
    press(a, "Escape");
    await vi.waitFor(async () => expect(await editing(a)).toBe(false), { timeout: INPUT_WAIT_MS });
  });

  it("hover: an I-beam, then the tip after a pause, and nothing moves", async () => {
    const a = await open();
    const rest = await layout(a);
    expect(
      await a.ui(`getComputedStyle(document.querySelector(${JSON.stringify(VALUE)})).cursor`),
    ).toBe("text");
    const [x, y] = await centre(a, VALUE);
    a.input({ type: "mouseMove", x, y });
    await vi.waitFor(async () => expect(await tipText(a)).toBe("Double-click to edit (G)"), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await layout(a)).toEqual(rest);
    // The tip sits next to the number, not somewhere else in the window.
    const tip = await rect(a, "[role=tooltip]");
    const box = rest.box;
    const gap = Math.min(
      Math.abs(tip[1] - (box[1] + box[3])),
      Math.abs(box[1] - (tip[1] + tip[3])),
    );
    expect(gap).toBeLessThan(16);
    expect(tip[0]).toBeLessThan(box[0] + box[2]);
    expect(tip[0] + tip[2]).toBeGreaterThan(box[0]);
  });

  it("a single click shows the tip at once and changes nothing else", async () => {
    const a = await open();
    await setFrame(a, 30);
    const rest = await layout(a);
    const focused = await a.ui("window.__before = document.activeElement; true");
    expect(focused).toBe(true);
    await clickOn(a, VALUE);
    await a.settle(); // well under the hover delay: only the click can have opened the tip
    expect(await tipText(a)).toBe("Double-click to edit (G)");
    expect(await a.ui("document.querySelector('.k-inline-num-input') === null")).toBe(true);
    expect(await a.ui("document.activeElement === window.__before")).toBe(true);
    expect(await frame(a)).toBe(30);
    expect(await layout(a)).toEqual(rest);
    // A click leaves Space to the player, as the transport's buttons do.
    press(a, "Space");
    await vi.waitFor(async () => expect(await a.ui(`${STORE}.playback.playing`)).toBe(true), {
      timeout: INPUT_WAIT_MS,
    });
    press(a, "Space");
  });
});

describe("dropping frames under the Preview", () => {
  it("shows nothing in the transport (the status bar badge carries it), says it to screen readers, and moves nothing", async () => {
    const a = await open();
    const bar = async () => ({
      ...(await layout(a)),
      controls: await rect(a, ".k-transport-controls"),
      tools: await rect(a, ".k-transport-tools"),
      row: await rect(a, ".k-transport-row"),
    });
    const rest = await bar();
    await a.ui(
      `window.__kineticPreview.store.setState((s) => ({ playback: { ...s.playback, dropping: true } }))`,
    );
    await a.waitFor(
      `document.querySelector('.k-transport-row > [role=status]')?.textContent === "Dropping frames"`,
      { label: "the transport says it to screen readers" },
    );
    expect(await a.ui("document.querySelectorAll('.k-transport .k-notice').length")).toBe(0);
    expect(await a.ui("!!document.querySelector('[data-status=dropping] .k-badge')")).toBe(true);
    expect(await bar()).toEqual(rest);
  });
});

describe("go to frame: the editor", () => {
  it("double-click opens it in place with the number selected, pauses playback, Enter seeks", async () => {
    const a = await open();
    const rest = await layout(a);
    press(a, "Space");
    await a.waitFor(`${STORE}.playback.playing && ${STORE}.playback.frame > 3`, {
      label: "playing",
    });
    await clickOn(a, VALUE, { clickCount: 2 });
    await vi.waitFor(async () => expect(await editing(a)).toBe(true), { timeout: INPUT_WAIT_MS });
    expect(await a.ui(`${STORE}.playback.playing`)).toBe(false);
    const at = await frame(a);
    expect(await a.ui("document.activeElement.value")).toBe(String(at));
    expect(
      await a.ui(
        "document.activeElement.selectionStart === 0 && document.activeElement.selectionEnd === document.activeElement.value.length",
      ),
    ).toBe(true);
    // Same box, same right edge; nothing beside it moved; no tip over the editor.
    expect(await layout(a)).toEqual(rest);
    const input = await rect(a, INPUT);
    expect(input[0] + input[2]).toBeCloseTo(rest.box[0] + rest.box[2], 1);
    expect(input[1]).toBeCloseTo(rest.box[1], 1);
    expect(input[3]).toBeCloseTo(rest.box[3], 1);
    expect(await tipText(a)).toBe(null);

    typeText(a, "120");
    press(a, "Enter");
    await vi.waitFor(async () => expect(await frame(a)).toBe(120), { timeout: INPUT_WAIT_MS });
    await vi.waitFor(
      async () =>
        expect(await a.ui(`!!document.querySelector(${JSON.stringify(INPUT)})`)).toBe(false),
      { timeout: INPUT_WAIT_MS },
    );
    expect(await a.ui(`${STORE}.playback.playing`)).toBe(false);
    expect(await layout(a)).toEqual(rest);
  });

  it("G opens it from anywhere; frames, m:ss.ff and seconds go there, clamped", async () => {
    const a = await open();
    for (const [text, want] of [
      ["0:02.10", 70],
      ["2s", 60],
      ["9999", 449],
      ["15", 15],
    ] as const) {
      press(a, "G");
      await vi.waitFor(async () => expect(await editing(a)).toBe(true), { timeout: INPUT_WAIT_MS });
      typeText(a, text);
      press(a, "Enter");
      await vi.waitFor(async () => expect(await frame(a)).toBe(want), { timeout: INPUT_WAIT_MS });
      await vi.waitFor(async () => expect(await editing(a)).toBe(false), {
        timeout: INPUT_WAIT_MS,
      });
    }
  });

  it("G pauses playback", async () => {
    const a = await open();
    press(a, "Space");
    await a.waitFor(`${STORE}.playback.playing`, { label: "playing" });
    press(a, "G");
    await vi.waitFor(async () => expect(await editing(a)).toBe(true), { timeout: INPUT_WAIT_MS });
    expect(await a.ui(`${STORE}.playback.playing`)).toBe(false);
    press(a, "Escape");
  });

  it("Esc and a click away leave the frame as it was", async () => {
    const a = await open();
    await setFrame(a, 40);
    press(a, "G");
    await vi.waitFor(async () => expect(await editing(a)).toBe(true), { timeout: INPUT_WAIT_MS });
    typeText(a, "5");
    press(a, "Escape");
    await vi.waitFor(async () => expect(await editing(a)).toBe(false), { timeout: INPUT_WAIT_MS });
    expect(await frame(a)).toBe(40);
    expect(await a.ui(`document.querySelector(${JSON.stringify(VALUE)}).textContent`)).toBe("40");

    press(a, "G");
    await vi.waitFor(async () => expect(await editing(a)).toBe(true), { timeout: INPUT_WAIT_MS });
    typeText(a, "5");
    await clickOn(a, "[data-preview-canvas]");
    await vi.waitFor(
      async () =>
        expect(await a.ui(`!!document.querySelector(${JSON.stringify(INPUT)})`)).toBe(false),
      { timeout: INPUT_WAIT_MS },
    );
    expect(await frame(a)).toBe(40);
  });

  it("an invalid entry is shown in place: the field stays open, named invalid, nothing moves", async () => {
    const a = await open();
    await setFrame(a, 12);
    const rest = await layout(a);
    press(a, "G");
    await vi.waitFor(async () => expect(await editing(a)).toBe(true), { timeout: INPUT_WAIT_MS });
    const input = await rect(a, INPUT);
    typeText(a, "1x");
    press(a, "Enter");
    await vi.waitFor(
      async () =>
        expect(await a.ui("document.activeElement.getAttribute('aria-invalid')")).toBe("true"),
      { timeout: INPUT_WAIT_MS },
    );
    expect(await frame(a)).toBe(12);
    expect(await editing(a)).toBe(true);
    const said = (await a.ui(
      "document.getElementById(document.activeElement.getAttribute('aria-describedby'))?.textContent",
    )) as string;
    expect(said).toContain("Not a frame or time.");
    expect(said).toContain("0–449");
    expect(
      await a.ui("document.querySelector('.k-inline-num-error[role=alert]')?.textContent"),
    ).toBe(said);
    expect(await layout(a)).toEqual(rest);
    expect(await rect(a, INPUT)).toEqual(input);
    // Typing again clears the error; a good entry goes there.
    press(a, "Backspace");
    await vi.waitFor(
      async () =>
        expect(await a.ui("document.activeElement.getAttribute('aria-invalid')")).toBe(null),
      { timeout: INPUT_WAIT_MS },
    );
    press(a, "Enter");
    await vi.waitFor(async () => expect(await frame(a)).toBe(1), { timeout: INPUT_WAIT_MS });
  });

  it("a long entry grows left over the timecode, as an overlay", async () => {
    const a = await open();
    const rest = await layout(a);
    press(a, "G");
    await vi.waitFor(async () => expect(await editing(a)).toBe(true), { timeout: INPUT_WAIT_MS });
    typeText(a, "0:02.10");
    await a.settle();
    const input = await rect(a, INPUT);
    expect(input[2]).toBeGreaterThan(rest.box[2]);
    expect(input[0]).toBeLessThan(rest.box[0]);
    expect(input[0] + input[2]).toBeCloseTo(rest.box[0] + rest.box[2], 1);
    expect(await layout(a)).toEqual(rest);
    // The editor is on top: the point left of the box is the input, not the timecode.
    expect(
      await a.ui(
        `document.elementFromPoint(${input[0] + 2}, ${input[1] + input[3] / 2})?.matches(${JSON.stringify(INPUT)})`,
      ),
    ).toBe(true);
    press(a, "Escape");
  });
});

describe("go to frame: review fixes", () => {
  /** The error tip shows what and fix on two lines, inside its bubble. */
  async function errorFits(a: AppHarness) {
    return (await a.ui(`(() => {
      const b = document.querySelector('.k-inline-num-error');
      const r = b.getBoundingClientRect();
      const lines = [...b.querySelectorAll('.k-inline-num-error-text > span')].map((x) => x.getBoundingClientRect());
      return {
        scroll: b.scrollWidth <= b.clientWidth && b.scrollHeight <= b.clientHeight,
        inside: lines.every((l) => l.left >= r.left - 0.5 && l.right <= r.right + 0.5 && l.bottom <= r.bottom + 0.5),
        twoLines: lines.length === 2 && lines[1].top >= lines[0].bottom - 0.5,
      };
    })()`)) as { scroll: boolean; inside: boolean; twoLines: boolean };
  }

  it("the error bubble is in a portal: under the input even in a transformed, clipping container", async () => {
    const a = await open();
    // The readout's panel host becomes what a sliding dock group is: transformed and clipping (a
    // fixed-position child of it would be placed against it and cut off)
    await a.ui(`(() => { const h = document.querySelector(${JSON.stringify(BOX)}).closest('.k-panel-host');
      h.style.transform = 'translate(0px, 0px)'; h.style.overflow = 'hidden'; return 0; })()`);
    press(a, "G");
    await vi.waitFor(async () => expect(await editing(a)).toBe(true), { timeout: INPUT_WAIT_MS });
    typeText(a, "x");
    press(a, "Enter");
    await a.waitFor(
      "!!document.querySelector('.k-inline-num-error') && getComputedStyle(document.querySelector('.k-inline-num-error')).visibility === 'visible'",
      { label: "the error shows" },
    );
    await a.settle();
    const place = (await a.ui(`(() => {
      const b = document.querySelector('.k-inline-num-error');
      const i = document.querySelector(${JSON.stringify(INPUT)}).getBoundingClientRect();
      const r = b.getBoundingClientRect();
      const described = (document.activeElement.getAttribute('aria-describedby') ?? '').split(/\\s+/).includes(b.id);
      return {
        inBody: b.parentElement === document.body,
        described,
        whole: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
        near: Math.abs(r.top - i.bottom) < 20 || Math.abs(r.bottom - i.top) < 20,
      };
    })()`)) as Record<string, boolean>;
    expect(place).toEqual({ inBody: true, described: true, whole: true, near: true });
    press(a, "Escape");
  });

  it("the error tip holds its text on two lines (last frame 449 and 99999)", async () => {
    const a = await open();
    const fits = { scroll: true, inside: true, twoLines: true };
    press(a, "G");
    await vi.waitFor(async () => expect(await editing(a)).toBe(true), { timeout: INPUT_WAIT_MS });
    typeText(a, "x");
    press(a, "Enter");
    await a.waitFor("!!document.querySelector('.k-inline-num-error[role=alert]')", {
      label: "the error shows",
    });
    await a.settle();
    expect(
      await a.ui("document.querySelector('.k-inline-num-error[role=alert]').textContent"),
    ).toContain("0–449");
    expect(await errorFits(a)).toEqual(fits);
    press(a, "Escape");
    await vi.waitFor(async () => expect(await editing(a)).toBe(false), { timeout: INPUT_WAIT_MS });

    await a.ui(
      `window.__kineticPreview.store.setState((s) => ({ project: { ...s.project, length: 100000 } }))`,
    );
    press(a, "G");
    await vi.waitFor(async () => expect(await editing(a)).toBe(true), { timeout: INPUT_WAIT_MS });
    typeText(a, "x");
    press(a, "Enter");
    await a.waitFor(
      "document.querySelector('.k-inline-num-error[role=alert]')?.textContent.includes('0–99999')",
      {
        label: "the error names the longer range",
      },
    );
    await a.settle();
    expect(await errorFits(a)).toEqual(fits);
  });

  it("a fractional frame or a comma shows the invalid state instead of rounding", async () => {
    const a = await open();
    await setFrame(a, 7);
    for (const text of ["12.5", "1,000"]) {
      press(a, "G");
      await vi.waitFor(async () => expect(await editing(a)).toBe(true), { timeout: INPUT_WAIT_MS });
      typeText(a, text);
      press(a, "Enter");
      await vi.waitFor(
        async () =>
          expect(await a.ui("document.activeElement.getAttribute('aria-invalid')")).toBe("true"),
        { timeout: INPUT_WAIT_MS },
      );
      expect(await frame(a)).toBe(7);
      press(a, "Escape");
      await vi.waitFor(async () => expect(await editing(a)).toBe(false), {
        timeout: INPUT_WAIT_MS,
      });
    }
  });

  it("holding G opens the field once: its repeats type no g, and the digits after it go in", async () => {
    const a = await open();
    // raw-key: a held G, its auto-repeats (each typing its g, as a keyboard's do), then its keyup
    a.input({ type: "keyDown", keyCode: "G" });
    a.input({ type: "char", keyCode: "g" });
    for (let i = 0; i < 3; i++) {
      a.input({ type: "keyDown", keyCode: "G", modifiers: ["isautorepeat"] });
      a.input({ type: "char", keyCode: "g", modifiers: ["isautorepeat"] });
    }
    a.input({ type: "keyUp", keyCode: "G" });
    await vi.waitFor(async () => expect(await editing(a)).toBe(true), { timeout: INPUT_WAIT_MS });
    await a.settle();
    expect(await a.ui("document.activeElement.value")).not.toMatch(/g/i);
    typeText(a, "12");
    await a.waitFor("document.activeElement?.value === '12'", { label: "the digits typed" });
    press(a, "Enter");
    await vi.waitFor(async () => expect(await frame(a)).toBe(12), { timeout: INPUT_WAIT_MS });
  });

  it("holding Enter on the readout opens the editor and leaves it open", async () => {
    const a = await open();
    await setFrame(a, 21);
    await tabInto(a, "[data-frame-readout]");
    // raw-key: a held key, its auto-repeats, then its keyup
    a.input({ type: "keyDown", keyCode: "Enter" });
    for (let i = 0; i < 3; i++)
      a.input({ type: "keyDown", keyCode: "Enter", modifiers: ["isautorepeat"] });
    a.input({ type: "keyUp", keyCode: "Enter" });
    await a.settle();
    expect(await editing(a)).toBe(true);
    expect(await a.ui("document.activeElement.value")).toBe("21");
    expect(await frame(a)).toBe(21);
    press(a, "Escape");
  });

  it("the focused readout's name holds still while playing and catches up on pause", async () => {
    const a = await open();
    await tabInto(a, "[data-frame-readout]");
    await a.ui(`window.__labels = 0; new MutationObserver((m) => { window.__labels += m.length; })
      .observe(document.activeElement, { attributes: true, attributeFilter: ['aria-label'] }); true`);
    await a.ui(`${STORE}.play()`);
    await a.waitFor(`${STORE}.playback.frame > 20`, { label: "played on past frame 20" });
    expect(await a.ui("window.__labels")).toBe(0);
    await a.ui(`${STORE}.pause()`);
    const f = await frame(a);
    await vi.waitFor(
      async () =>
        expect(await a.ui("document.activeElement.getAttribute('aria-label')")).toBe(`Frame ${f}`),
      { timeout: INPUT_WAIT_MS },
    );
    // A seek while paused updates it too.
    await a.ui(`${STORE}.setFrame(3)`);
    await vi.waitFor(
      async () =>
        expect(await a.ui("document.activeElement.getAttribute('aria-label')")).toBe("Frame 3"),
      { timeout: INPUT_WAIT_MS },
    );
  });
});

describe("tooltips: what a screen reader hears", () => {
  /** What `sel`'s aria-describedby names, as text ("" when it names nothing). */
  const describedAs = (a: AppHarness, sel: string) =>
    a.ui(`(() => { const e = document.querySelector(${JSON.stringify(sel)});
      return (e.getAttribute('aria-describedby') ?? '').split(/\\s+/).filter(Boolean)
        .map((id) => document.getElementById(id)?.textContent ?? '').join(' '); })()`);
  const attr = (a: AppHarness, sel: string, name: string) =>
    a.ui(`document.querySelector(${JSON.stringify(sel)}).getAttribute(${JSON.stringify(name)})`);

  it("a tip that only repeats the name is not read again; its shortcut is aria-keyshortcuts", async () => {
    const a = await open();
    const play = '.k-transport [aria-label="Play"]';
    expect(await attr(a, play, "aria-describedby")).toBe(null);
    expect(await attr(a, play, "aria-keyshortcuts")).toBe("Space");
    expect(await attr(a, '.k-transport [aria-label="Back 1 Frame"]', "aria-keyshortcuts")).toBe(
      "ArrowLeft",
    );
    expect(await attr(a, '.k-transport [aria-label="Loop Playback"]', "aria-keyshortcuts")).toBe(
      "Shift+L",
    );
    // A caption button's tip is the start of its name ("Safe Zones" of "Safe Zones: None").
    const zones = '.k-transport [aria-label^="Safe Zones:"]';
    expect(await a.ui(`!!document.querySelector(${JSON.stringify(zones)})`)).toBe(true);
    expect(await attr(a, zones, "aria-describedby")).toBe(null);
    const { names, problems } = await a.axNames();
    expect(names).toContain("Play");
    expect(problems).toEqual([]);
  });

  it("a tip that adds something still describes the control, from a copy hidden from browsing", async () => {
    const a = await open();
    expect(await describedAs(a, VALUE)).toBe("Double-click to edit");
    // The zoom gesture is part of the hint itself.
    const zoom = '.k-transport [aria-label^="Zoom:"]';
    expect(await describedAs(a, zoom)).toContain("+wheel");
    expect(await attr(a, zoom, "aria-keyshortcuts")).toBe(null);
    // The copy is read through aria-describedby only, never as page text of its own.
    expect(
      await a.ui(`[...document.querySelectorAll('.k-tip-anchor > .k-visually-hidden')]
        .every((e) => e.getAttribute('aria-hidden') === 'true')`),
    ).toBe(true);
  });

  it("keeps the description when the control rewrites its own aria-describedby", async () => {
    const a = await open();
    // As a wrapped field with its own hint does when it re-renders.
    await a.ui(
      `document.querySelector(${JSON.stringify(VALUE)}).setAttribute('aria-describedby', 'own-hint'), true`,
    );
    await vi.waitFor(
      async () => expect(await attr(a, VALUE, "aria-describedby")).toMatch(/^own-hint \S+-desc$/),
      { timeout: INPUT_WAIT_MS },
    );
  });

  it("a long tip wraps inside its maximum width", async () => {
    const a = await open();
    const fits = await a.ui(`(() => {
      const t = document.createElement('div');
      t.className = 'k-tip';
      t.textContent = 'A tip long enough to need more than one line, because it explains rather more than a tip usually should';
      document.body.append(t);
      const max = parseFloat(getComputedStyle(t).maxWidth);
      const r = { w: t.getBoundingClientRect().width, h: t.getBoundingClientRect().height,
        line: parseFloat(getComputedStyle(t).lineHeight), over: t.scrollWidth > t.clientWidth };
      t.remove();
      return { ...r, max };
    })()`);
    const f = fits as { w: number; h: number; line: number; over: boolean; max: number };
    expect(f.over).toBe(false);
    expect(f.w).toBeLessThanOrEqual(f.max);
    expect(f.h).toBeGreaterThan(f.line * 1.5);
  });
});

const setWidth = (a: AppHarness, n: number) =>
  a.ui(`document.querySelector('[data-transport-bar]').style.width = "${n}px"`);

/** For the page: the transport row, the names of what it shows, and the wait until these stay the
    same. The row refits some frames after its width changes, later on a busy machine (#407). */
const ROW = `
    const row = document.querySelector('.k-transport-row');
    const frame = () => new Promise(requestAnimationFrame);
    const shown = () => [...row.querySelectorAll('button, [data-timecode]')].filter(e=>e.checkVisibility({visibilityProperty:true})).map(e=>e.getAttribute("aria-label")).join();
    const settled = async () => {
      for (let same = 0, last = shown(), n = 0; same < 10 && n < 300; n++) {
        await frame();
        const now = shown();
        same = now === last ? same + 1 : 0;
        last = now;
      }
    };`;
const rowSettled = (a: AppHarness) =>
  a.ui(`(async () => {${ROW}
    await settled();
    return 0;
  })()`);

describe("go to frame: a narrow Preview", () => {
  it("hides the frame number; G opens the editor over the timecode without moving anything", async () => {
    const a = await open();
    await a.whenSettled();
    // The window minimum and dock layout can leave the transport too wide to fold.
    await setWidth(a, 330);
    await rowSettled(a);
    // The readout can hide while the dock is resizing and when the clock also disappears.
    const { x, y, width, height } = await layoutSettled(
      a,
      `.k-transport-row[data-compact]:not([data-tiny]) ${TIMECODE}`,
    );
    expect(width).toBeGreaterThan(0);
    expect(
      await a.ui(`getComputedStyle(document.querySelector('[data-frame-readout]')).visibility`),
    ).toBe("hidden");
    const timecode: Rect = [x, y, width, height];
    const controls = await rect(a, ".k-transport-controls");
    press(a, "G");
    await vi.waitFor(async () => expect(await editing(a)).toBe(true), { timeout: INPUT_WAIT_MS });
    const input = await rect(a, INPUT);
    // Over the timecode: it overlaps the timecode's box and stays left of the play controls.
    expect(input[0]).toBeLessThan(timecode[0] + timecode[2]);
    expect(input[0] + input[2]).toBeGreaterThan(timecode[0]);
    expect(input[0] + input[2]).toBeLessThanOrEqual(controls[0]);
    expect(input[2]).toBeGreaterThan(0);
    expect(await rect(a, TIMECODE)).toEqual(timecode);
    expect(await rect(a, ".k-transport-controls")).toEqual(controls);
    typeText(a, "00:00:01:03");
    await a.waitFor("document.activeElement?.value === '00:00:01:03'", { label: "long timecode" });
    await setWidth(a, 120);
    await a.waitFor("!!document.querySelector('.k-transport-row[data-tiny]')", {
      label: "tiny while editing",
    });
    expect((await rect(a, INPUT))[0]).toBeGreaterThanOrEqual(
      (await rect(a, ".k-transport-row"))[0],
    );
    press(a, "Enter");
    await vi.waitFor(async () => expect(await frame(a)).toBe(33), { timeout: INPUT_WAIT_MS });
    await vi.waitFor(
      async () =>
        expect(
          await a.ui(`getComputedStyle(document.querySelector('[data-frame-readout]')).visibility`),
        ).toBe("hidden"),
      { timeout: INPUT_WAIT_MS },
    );
  });
});

/** Even a desktop that constrains the launch size must actually fit our widest probe. */
async function openForResize() {
  const a = await open([1024, 720]);
  // Reproduce the Windows desktop and dismiss just the Compact suggestion before hit testing.
  const hint = `[...document.querySelectorAll('.k-toast')].find(t => t.textContent.includes("Use Compact"))`;
  await a.waitFor(`!!${hint}`, { label: "Compact suggestion" });
  await clickOn(a, { js: `${hint}.querySelector('[aria-label="Close"]')` });
  await a.waitFor(`!${hint}`, { label: "Compact suggestion dismissed" });
  await a.ui('window.__kineticLayout.maximize("preview")');
  await a.waitFor("document.querySelector('.k-preview').getBoundingClientRect().width >= 720", {
    label: "Preview fits 720 px",
  });
  return a;
}

it("keeps Preview hit targets clear in both resize directions (#375)", async () => {
  const a = await openForResize();
  const widths = [60, 120, 220, 330, 460, 461, 520, 600, 640, 720];
  const sweep = () =>
    a.ui(`(async () => {
    ${ROW}
    const hit = ${hitAreas};
    const seen = new Map();
    for (const w of ${JSON.stringify([...widths].reverse().concat(widths))}) {
      row.parentElement.style.width = w + "px";
      await settled();
      const errors = hit(row, 'button, input, [data-timecode], .k-timecode-total');
      if (errors.length) return [w, errors];
      const visible = shown();
      if (seen.has(w) && seen.get(w)!==visible) return [w, seen.get(w), visible];
      seen.set(w, visible);
    }
    return [];
  })()`);
  expect(await sweep()).toEqual([]);
  await a.ui(
    `${STORE}.setZoom(2); window.__kineticTest.settings.setValue("kinetic.editing.timeFormat", "frames").then(() => 0)`,
  );
  expect(await sweep()).toEqual([]);
  const play = "[data-transport=toggle]";
  const before = await rect(a, play);
  await a.ui(
    `const s = ${STORE}; s.setFrame(449); s.setLoop(true); s.shuttle(-1); s.shuttle(-1); s.shuttle(-1); 0`,
  );
  await a.waitFor("document.querySelector('.k-transport-speed').textContent === '-4×'", {
    label: "fast reverse playback",
  });
  expect(await rect(a, play)).toEqual(before);
  expect(
    await a.ui(
      "(() => { const s=document.querySelector('.k-transport-speed');return s.scrollWidth<=s.clientWidth })()",
    ),
  ).toBe(true);
  await a.ui(`${STORE}.pause(); 0`);
});

it("keeps folded controls reachable and follows keyboard focus through resize (#375)", async () => {
  const a = await openForResize();
  const more = ".k-transport-tools .k-morebtn";
  const focused = (selector: string) =>
    `document.activeElement?.matches(${JSON.stringify(selector)})`;
  const menu = ".k-transport-tools [role=menu]";
  const asking = "document.activeElement?.matches('[data-palette-ask] input')";
  await a.ui(`${STORE}.setLoop(true); 0`);
  await setWidth(a, 720);
  await tabInto(a, "[data-transport=loop]");
  // With four tools still on the bar, folded jumps have their own menu entries.
  await a.ui(`(() => {const bar=document.querySelector('[data-transport-bar]');
    bar.style.setProperty('--k-text-lg','17px');
    bar.style.setProperty('--k-text-sm','14px');})()`);
  await setWidth(a, 520);
  await a.waitFor(`document.querySelector('${more}')?.checkVisibility({visibilityProperty:true})`, {
    label: "the jumps moved to More",
  });
  // a refit closes More, so it is opened only once the row is still
  await rowSettled(a);
  expect(await a.ui(focused("[data-transport=loop]"))).toBe(true);
  // #407: did the key arrive, and did the menu open and close again (a refit, a blur)?
  await a.ui(`(() => {
    const log = [];
    const row = document.querySelector('.k-transport-row');
    const note = (s) => log.push(Math.round(performance.now()) + ' ' + s);
    const name = (n) => n?.className || n?.nodeName || 'window';
    // measures the row, so only before the input and after a failure
    const state = () => note('row ' + row.getBoundingClientRect().width + ' ' + JSON.stringify(row.dataset)
      + ' folded ' + row.querySelectorAll('[data-out]').length + ' focus ' + name(document.activeElement));
    for (const type of ['keydown', 'keypress', 'click', 'pointerdown', 'focusin', 'blur'])
      window.addEventListener(type, (e) => note(type + ' ' + (e.key ?? '') + ' on ' + name(e.target)), true);
    new MutationObserver((all) => {
      for (const m of all) {
        if (m.type === 'attributes')
          note(m.attributeName + '=' + m.target.getAttribute(m.attributeName) + ' on ' + name(m.target));
        for (const n of m.addedNodes) note('added ' + name(n));
        for (const n of m.removedNodes) note('removed ' + name(n));
      }
    }).observe(row, { subtree: true, childList: true, attributes: true,
      attributeFilter: ['data-out', 'data-lean', 'data-tiny', 'data-compact', 'aria-expanded'] });
    state();
    window.__moreLog = () => (state(), log.join('\\n'));
    return 0;
  })()`);
  const withLog = async (e: Error): Promise<never> => {
    throw new Error(`${e.message}\n${await a.ui("window.__moreLog()").catch(String)}`, {
      cause: e,
    });
  };
  await tabInto(a, more);
  press(a, "Enter");
  await a.waitFor(`!!document.querySelector('${menu}')`, { label: "jump menu" }).catch(withLog);
  expect(await a.ui(`document.querySelector('${menu}').textContent`).catch(withLog)).toContain(
    "Go to End",
  );
  expect(await a.ui(`document.querySelector('${menu}').textContent`)).not.toContain(
    "Loop Playback",
  );
  press(a, "Escape");
  await a.waitFor(focused(more), { label: "back to More" });
  await a.ui("document.querySelector('[data-transport=loop]').focus()");
  await setWidth(a, 60);
  await a.waitFor(focused(more), { label: "Loop folded into More" });
  await rowSettled(a);
  press(a, "Enter");
  await a.waitFor(`!!document.querySelector('${menu}')`, { label: "More is open" });
  expect(
    await a.ui(`[...document.querySelectorAll('${menu} .k-menu-label')].map(e=>e.textContent)`),
  ).toEqual([
    "Go to Frame…",
    "Back 1 Frame",
    "Forward 1 Frame",
    "Go to Start",
    "Go to End",
    "Mute Preview Sound",
    "Loop Playback",
    "Safe Zones",
    "Zoom",
    "Full Screen Preview",
    "Export Video…",
  ]);
  expect(
    await a.ui(
      `Object.fromEntries([...document.querySelectorAll('${menu} [role=menuitemcheckbox]')].map(e=>[e.querySelector('.k-menu-label').textContent,e.getAttribute('aria-checked')]))`,
    ),
  ).toMatchObject({ "Mute Preview Sound": "false", "Loop Playback": "true" });
  press(a, "Escape");
  await a.waitFor(focused(more), { label: "Escape returns to More" });
  press(a, "Enter");
  await a.waitFor(`!!document.querySelector('${menu}')`, { label: "chooser entries" });
  await clickOn(a, {
    js: `[...document.querySelectorAll('${menu} .k-menu-label')].find(e=>e.textContent==="Zoom")`,
  });
  await a.waitFor(`!!document.querySelector('${menu}[aria-label="Zoom"]')`, {
    label: "Zoom via More",
  });
  await setWidth(a, 520);
  await a.waitFor(
    `document.querySelector('[data-transport=loop]').checkVisibility({visibilityProperty:true}) && !document.querySelector('${menu}')`,
    { label: "More no longer owns Zoom" },
  );
  await setWidth(a, 60);
  await a.waitFor("!!document.querySelector('.k-transport-row[data-tiny]')", {
    label: "folded again",
  });
  await rowSettled(a);
  await tabInto(a, more);
  press(a, "Enter");
  await a.waitFor(`!!document.querySelector('${menu}')`, { label: "More reopened from keyboard" });
  await setWidth(a, 460);
  await a.waitFor(`!document.querySelector('${menu}') && ${focused(more)}`, {
    label: "More still fits, menu contents changed",
  });
  await setWidth(a, 60);
  await a.waitFor("!!document.querySelector('.k-transport-row[data-tiny]')", {
    label: "tiny again",
  });
  await rowSettled(a);
  await clickOn(a, more);
  await a.waitFor(`!!document.querySelector('${menu}')`, { label: "More opens on click" });
  await clickOn(a, `${menu} .k-menu-item`);
  await a.waitFor(asking, { label: "Go to Frame remains available" });
  typeText(a, "42");
  press(a, "Enter");
  await a.waitFor(`${STORE}.playback.frame === 42`, { label: "seek" });
  press(a, "G");
  await a.waitFor(asking, { label: "G uses the same field" });
  press(a, "Escape");
  await a.waitFor(`!document.querySelector('[data-palette-ask]')`, { label: "ask closed" });
  await clickOn(a, more);
  await a.waitFor(`!!document.querySelector('${menu}')`, { label: "More reopened" });
  await setWidth(a, 720);
  await a.waitFor(`!document.querySelector('${menu}')`, {
    label: "no duplicate menu after widening",
  });
});
