/**
 * Playback in the real window: the Preview panel's keys, the status bar and preview full screen
 * (G, go to frame, is app-go-to-frame.test.ts; the safe zones have their own file,
 * app-safe-zones.test.ts). Off-screen (it gets animation frames and input). Set
 * KINETIC_LOOK_SHOTS=<folder> to save screenshots of the paused preview, the TikTok safe zones and
 * the frame editor open (at 1280×800 and 2259×1271).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  clickOn,
  EXAMPLE_PROJECT,
  INPUT_WAIT_MS,
  type KeyModifier,
  launchApp,
  OPEN_WAIT_MS,
  press,
  tabInto,
} from "./app-harness.js";
import { MENU_ROW } from "./menu-bar.js";

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
});

const STORE = "window.__kineticPreview.store.getState()";

const frame = async (a: AppHarness) => (await a.ui(`${STORE}.playback.frame`)) as number;
/** Waits until the page has drawn `n` more animation frames (playback advances on them). */
const pageFrames = (a: AppHarness, n: number) =>
  a.ui(`new Promise((r) => { let k = 0; const t = () => (++k >= ${n} ? r(0) : requestAnimationFrame(t));
    requestAnimationFrame(t); })`);

async function open(size: [number, number] = [1280, 800]): Promise<AppHarness> {
  const a = await launchApp({ size, folder: EXAMPLE_PROJECT });
  app = a;
  await vi.waitFor(async () => expect(await a.ui(`${STORE}.project?.name`)).toBe("hello-short"), {
    timeout: OPEN_WAIT_MS,
  });
  // The preview has drawn its first frame.
  await vi.waitFor(
    async () =>
      expect(await a.ui("document.querySelector('[data-preview-canvas]')?.dataset.shown")).toBe(
        "0",
      ),
    { timeout: OPEN_WAIT_MS },
  );
  return a;
}

describe("playback", () => {
  it("Space plays: frame advances over 500 ms; Space pauses", async () => {
    const a = await open();
    press(a, "Space");
    await vi.waitFor(async () => expect(await a.ui(`${STORE}.playback.playing`)).toBe(true), {
      timeout: INPUT_WAIT_MS,
    });
    await a.waitFor(`${STORE}.playback.frame > 5`, { label: "playback advanced past frame 5" });
    press(a, "Space");
    await vi.waitFor(async () => expect(await a.ui(`${STORE}.playback.playing`)).toBe(false), {
      timeout: INPUT_WAIT_MS,
    });
    const f = await frame(a);
    expect(f).toBeGreaterThan(5);
    await pageFrames(a, 10); // playing, ten page frames would move it on by about five
    expect(await frame(a)).toBe(f);
    // The canvas shows the paused frame.
    await vi.waitFor(
      async () =>
        expect(await a.ui("document.querySelector('[data-preview-canvas]').dataset.shown")).toBe(
          String(f),
        ),
      { timeout: INPUT_WAIT_MS },
    );
  });

  it("→ steps 1, Shift+→ steps 30 (fps)", async () => {
    const a = await open();
    press(a, "Right");
    await vi.waitFor(async () => expect(await frame(a)).toBe(1), { timeout: INPUT_WAIT_MS });
    press(a, "Right", ["shift"]);
    await vi.waitFor(async () => expect(await frame(a)).toBe(31), { timeout: INPUT_WAIT_MS });
    press(a, "Left");
    await vi.waitFor(async () => expect(await frame(a)).toBe(30), { timeout: INPUT_WAIT_MS });
    press(a, "Left", ["shift"]);
    await vi.waitFor(async () => expect(await frame(a)).toBe(0), { timeout: INPUT_WAIT_MS });
    press(a, "End");
    await vi.waitFor(async () => expect(await frame(a)).toBe(449), { timeout: INPUT_WAIT_MS });
    press(a, "Home");
    await vi.waitFor(async () => expect(await frame(a)).toBe(0), { timeout: INPUT_WAIT_MS });
  });

  it("holding → keeps stepping (key auto-repeat)", async () => {
    const a = await open();
    // raw-key: a held key, its auto-repeats, then its keyup
    a.input({ type: "keyDown", keyCode: "Right" });
    for (let i = 0; i < 4; i++)
      a.input({ type: "keyDown", keyCode: "Right", modifiers: ["isautorepeat"] });
    a.input({ type: "keyUp", keyCode: "Right" });
    await vi.waitFor(async () => expect(await frame(a)).toBe(5), { timeout: INPUT_WAIT_MS });
  });

  it("L, L → speed 2 shown in status bar; K stops", async () => {
    const a = await open();
    press(a, "L");
    press(a, "L");
    await vi.waitFor(async () => expect(await a.ui(`${STORE}.playback.speed`)).toBe(2), {
      timeout: INPUT_WAIT_MS,
    });
    await vi.waitFor(
      async () =>
        expect(await a.ui("document.querySelector('[data-status=speed]')?.textContent")).toBe("2×"),
      { timeout: INPUT_WAIT_MS },
    );
    press(a, "K");
    await vi.waitFor(async () => expect(await a.ui(`${STORE}.playback.playing`)).toBe(false), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await a.ui("document.querySelector('[data-status=speed]')")).toBe(null);
  });

  it("Enter returns to play start", async () => {
    const a = await open();
    await a.ui(`${STORE}.setFrame(40)`);
    press(a, "Space");
    // Playback has to start and draw a couple of frames: real work, so the harness bound, not
    // vi.waitFor's 1 s (failed at load ~30 once the 400 ms sleep that padded it was gone).
    await a.waitFor(`${STORE}.playback.frame > 41`, { label: "playback moved past 41" });
    press(a, "Enter");
    await vi.waitFor(async () => expect(await a.ui(`${STORE}.playback.playing`)).toBe(false), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await frame(a)).toBe(40);
  });

  it("Space on a focused transport button toggles once", async () => {
    const a = await open();
    const TOGGLE = "document.querySelector('[data-transport=toggle]')";
    // On a focused button the shortcut stands aside and the button's own click (on keyUp) toggles.
    // If this ever fails, the trail says which step went wrong: where each Space key went, where
    // the focus was, the toggle's clicks, and every change of playing.
    await a.ui(`(() => {
      const trail = (window.__trail = []);
      const name = (el) => !el ? "none" : el === ${TOGGLE} ? "toggle" : el.tagName.toLowerCase();
      for (const type of ["keydown", "keyup"])
        window.addEventListener(type, (e) => {
          if (e.key === " ") trail.push(type + " to " + name(e.target) + ", focus on " + name(document.activeElement));
        }, true);
      ${TOGGLE}.addEventListener("click", () => trail.push("click on toggle"));
      window.__kineticPreview.store.subscribe((s, p) => {
        if (s.playback.playing !== p.playback.playing) trail.push("playing " + s.playback.playing);
      });
      return 0; })()`);
    const trail = async () => `trail: ${JSON.stringify(await a.ui("window.__trail"))}`;
    const waitPlaying = async (playing: boolean, label: string) => {
      try {
        await a.waitFor(`${STORE}.playback.playing === ${playing}`, { label });
      } catch (e) {
        throw new Error(`${(e as Error).message}\n${await trail()}`);
      }
    };
    await a.ui(`${TOGGLE}.focus()`);
    press(a, "Space");
    await waitPlaying(true, "the first Space started playback");
    await a.settle(); // the whole press (keyUp too) handled: a second toggle would show now
    expect(await a.ui(`document.activeElement === ${TOGGLE}`), await trail()).toBe(true);
    expect(await a.ui(`${STORE}.playback.playing`), await trail()).toBe(true);
    press(a, "Space");
    await waitPlaying(false, "the second Space paused");
  });

  /** `clickOn` an element found by the expression `js`, then settles. */
  async function click(a: AppHarness, js: string) {
    await clickOn(a, { js });
    await a.settle();
  }

  it("after clicking a panel tab, Space still plays", async () => {
    const a = await open();
    await click(
      a,
      "[...document.querySelectorAll('.dv-tab')].find(t => t.textContent.includes('Live Checks'))",
    );
    press(a, "Space");
    await vi.waitFor(async () => expect(await a.ui(`${STORE}.playback.playing`)).toBe(true), {
      timeout: INPUT_WAIT_MS,
    });
    press(a, "Space");
    await vi.waitFor(async () => expect(await a.ui(`${STORE}.playback.playing`)).toBe(false), {
      timeout: INPUT_WAIT_MS,
    });
  });

  // the row's own: no focus moves in the window when a Mac's menu bar is used
  it.skipIf(!MENU_ROW)(
    "after picking a menu item with the mouse, Space plays and opens no menu",
    async () => {
      const a = await open();
      await click(
        a,
        "[...document.querySelectorAll('.k-menubar-btn')].find(b => b.textContent === 'View')",
      );
      await vi.waitFor(
        async () => expect(await a.ui("!!document.querySelector('[role=menu]')")).toBe(true),
        { timeout: INPUT_WAIT_MS },
      );
      await click(
        a,
        "[...document.querySelectorAll('[role=menuitem]')].find(i => i.textContent.includes('Zoom Preview to Fit'))",
      );
      await vi.waitFor(
        async () => expect(await a.ui("!!document.querySelector('[role=menu]')")).toBe(false),
        { timeout: INPUT_WAIT_MS },
      );
      press(a, "Space");
      await vi.waitFor(async () => expect(await a.ui(`${STORE}.playback.playing`)).toBe(true), {
        timeout: INPUT_WAIT_MS,
      });
      expect(await a.ui("!!document.querySelector('[role=menu]')")).toBe(false);
    },
  );

  it("F shows preview full screen, Esc exits", async () => {
    const a = await open();
    press(a, "F");
    await vi.waitFor(
      async () =>
        expect(await a.ui("document.querySelector('[data-preview-full]') != null")).toBe(true),
      { timeout: INPUT_WAIT_MS },
    );
    // The preview covers the whole window.
    const r = (await a.ui(
      "(() => { const r = document.querySelector('[data-panel-body=preview]').getBoundingClientRect(); return [r.width, r.height, innerWidth, innerHeight]; })()",
    )) as number[];
    expect(r[0]).toBe(r[2]);
    expect(r[1]).toBe(r[3]);
    press(a, "Escape");
    await vi.waitFor(
      async () =>
        expect(await a.ui("document.querySelector('[data-preview-full]') != null")).toBe(false),
      { timeout: INPUT_WAIT_MS },
    );
  });

  it("the preview survives a layout change (remount) and keeps its frame", async () => {
    const a = await open();
    await a.ui(`${STORE}.setFrame(60)`);
    await a.ui("window.__kineticLayout.applyPreset('Compact')");
    await vi.waitFor(
      async () =>
        expect(await a.ui("document.querySelector('[data-preview-canvas]')?.dataset.shown")).toBe(
          "60",
        ),
      { timeout: INPUT_WAIT_MS },
    );
    press(a, "Space");
    await a.waitFor(`${STORE}.playback.frame > 60`, { label: "playback moved on from 60" });
    press(a, "Space");
    await vi.waitFor(async () => expect(await a.ui(`${STORE}.playback.playing`)).toBe(false), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await frame(a)).toBeGreaterThan(60);
    expect(await a.errors()).toEqual([]);
  });
});

/**
 * The scrub bar (the kit Scrubber, #53) and the time format setting in the real window: the
 * pointer, the keys, Esc, nothing moving while dragging or relabelling, and Go to frame reading
 * every format.
 */
describe("the scrub bar and the time format", () => {
  /** The window with the Show Time Ruler setting on (it is off by default, #178). */
  const openRuler = async (): Promise<AppHarness> => {
    const a = await open();
    await a.ui(
      'window.__kineticTest.settings.setValue("kinetic.preview.scrubBar.show", true).then(() => 0)',
    );
    await a.waitFor("!!document.querySelector('[data-scrub] .k-scrubber-ruler')", {
      label: "the ruler shows",
    });
    return a;
  };
  const RULER = "[data-scrub] .k-scrubber-ruler";
  type Rect = [number, number, number, number];
  const rect = async (a: AppHarness, sel: string) =>
    (await a.ui(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();
      return [r.x, r.y, r.width, r.height]; })()`)) as Rect;
  /** The rects nothing may move: the ruler, the time, the frame number and the play button. */
  const layout = async (a: AppHarness) => ({
    ruler: await rect(a, RULER),
    time: await rect(a, "[data-timecode]"),
    number: await rect(a, "[data-frame-readout]"),
    play: await rect(a, "[data-transport=toggle]"),
  });
  /** The frame under x on the ruler, as the page maps it (frameAt, 450 frames). */
  const frameAtX = (r: Rect, x: number) =>
    Math.round(Math.min(1, Math.max(0, (x - r[0]) / r[2])) * 449);
  const setFormat = (a: AppHarness, format: string) =>
    a.ui(
      `window.__kineticTest.settings.setValue("kinetic.editing.timeFormat", ${JSON.stringify(format)}).then(() => 0)`,
    );
  const labels = (a: AppHarness) =>
    a.ui(
      `[...document.querySelectorAll("${RULER} .k-scrubber-label:not(.k-scrubber-probe)")].map((l) => l.textContent)`,
    ) as Promise<string[]>;
  const ticks = (a: AppHarness) =>
    a.ui(
      `[...document.querySelectorAll("${RULER} .k-scrubber-tick")].map((t) => t.getBoundingClientRect().x)`,
    ) as Promise<number[]>;

  it("a press goes to the frame under it, a drag follows and holds playback; nothing moves", async () => {
    const a = await openRuler();
    await a.ui("window.__focusBefore = document.activeElement; true");
    press(a, "Space");
    await a.waitFor(`${STORE}.playback.playing`, { label: "playing" });
    const rest = await layout(a);
    const r = rest.ruler;
    const y = Math.round(r[1] + r[3] / 2);
    const x1 = Math.round(r[0] + r[2] * 0.25);
    a.press([x1, y]);
    await a.waitFor(`!${STORE}.playback.playing`, { label: "the drag holds playback" });
    expect(await frame(a)).toBe(frameAtX(r, x1));
    const x2 = Math.round(r[0] + r[2] * 0.6);
    a.moveHeld([x2, y]);
    await a.waitFor(`${STORE}.playback.frame === ${frameAtX(r, x2)}`, { label: "it follows" });
    expect(await layout(a)).toEqual(rest);
    // past the end: the last frame, never beyond; then back, and let go there
    a.moveHeld([Math.round(r[0] + r[2] + 40), y]);
    await a.waitFor(`${STORE}.playback.frame === 449`, { label: "clamped to the last frame" });
    a.moveHeld([x2, y]);
    await a.waitFor(`${STORE}.playback.frame === ${frameAtX(r, x2)}`, { label: "back" });
    a.release([x2, y]);
    await a.waitFor(`${STORE}.playback.playing`, { label: "playback carries on after the drag" });
    expect(await layout(a)).toEqual(rest);
    // the press took no focus: Space still plays and pauses
    expect(await a.ui("document.activeElement === window.__focusBefore")).toBe(true);
    press(a, "Space");
    await a.waitFor(`!${STORE}.playback.playing`, { label: "Space pauses" });
  });

  it("Esc ends a drag: the frame goes back, and moving on and letting go seek nothing", async () => {
    const a = await openRuler();
    await a.ui(`${STORE}.setFrame(40)`);
    const r = await rect(a, RULER);
    const y = Math.round(r[1] + r[3] / 2);
    const x = Math.round(r[0] + r[2] * 0.75);
    a.press([x, y]);
    await a.waitFor(`${STORE}.playback.frame === ${frameAtX(r, x)}`, { label: "the press seeks" });
    a.moveHeld([Math.round(r[0] + r[2] * 0.5), y], { steps: 3 });
    await a.waitFor(`${STORE}.playback.frame === ${frameAtX(r, Math.round(r[0] + r[2] * 0.5))}`, {
      label: "the drag follows",
    });
    press(a, "Escape");
    await a.waitFor(`${STORE}.playback.frame === 40`, { label: "Esc puts frame 40 back" });
    // every seek from here on is counted: the drag is over, so there must be none
    await a.ui(`(() => {
      window.__seeks = 0;
      window.__unseek = ${STORE.replace(".getState()", "")}.subscribe((s, p) => {
        if (s.playback.frame !== p.playback.frame) window.__seeks++;
      });
      return true;
    })()`);
    a.moveHeld([Math.round(r[0] + r[2] * 0.2), y], { steps: 5 });
    a.release([Math.round(r[0] + r[2] * 0.2), y]);
    await a.settle();
    expect(await frame(a)).toBe(40);
    expect(await a.ui("(window.__unseek(), window.__seeks)")).toBe(0);
    expect(await a.ui(`${STORE}.playback.playing`)).toBe(false);
  });

  it("keys on the focused ruler: arrows a frame, Shift and PageUp/Down a second, Home and End", async () => {
    const a = await openRuler();
    await tabInto(a, "[data-scrub]");
    await a.ui(`${STORE}.setFrame(100)`);
    // a second is 30 frames here, as the app's Shift+Right steps
    for (const [key, mods, want] of [
      ["Right", [], 101],
      ["Right", ["shift"], 131],
      ["Left", ["shift"], 101],
      ["PageUp", [], 131],
      ["PageDown", [], 101],
      ["Left", [], 100],
      ["End", [], 449],
      ["Home", [], 0],
    ] as [string, KeyModifier[], number][]) {
      press(a, key, mods);
      await a.waitFor(`${STORE}.playback.frame === ${want}`, { label: `${key} gives ${want}` });
    }
    expect(await a.ui("document.activeElement.getAttribute('aria-valuenow')")).toBe("0");
  });

  it("a key on the focused ruler pauses playback first, as the step commands do", async () => {
    const a = await openRuler();
    await tabInto(a, "[data-scrub]");
    // Space on the focused ruler plays (the Space rule: it is a slider, not a control)
    press(a, "Space");
    await a.waitFor(`${STORE}.playback.playing`, { label: "playing" });
    press(a, "Right");
    await a.waitFor(`!${STORE}.playback.playing`, { label: "the key paused playback" });
    const at = await frame(a);
    press(a, "Right", ["shift"]);
    await a.waitFor(`${STORE}.playback.frame === ${Math.min(449, at + 30)}`, {
      label: "then Shift+Right steps a second from there",
    });
    expect(await a.ui(`${STORE}.playback.playing`)).toBe(false);
  });

  /**
   * The time's width against the room it holds for the chosen format: its reserved characters
   * (`--k-timecode-ch`, timeChars for the last frame) and the width of a probe inside it that is
   * sized by the same expression as the time (`calc(chars * 1ch)`, in the time's own font), so
   * both are rounded to the layout grid the same way. (Measuring one `1ch` and multiplying by
   * the characters leaves up to a layout unit's rounding times the characters, which differs
   * from one machine's font to the next.) `fits`: the text inside does not overflow that room
   * (the box has a fixed width, so a wider text would spill out without moving the box).
   */
  const timeRoom = (a: AppHarness) =>
    a.ui(`(() => {
      const el = document.querySelector("[data-timecode]");
      const probe = document.createElement("span");
      probe.style.cssText =
        "position:absolute;visibility:hidden;width:calc(var(--k-timecode-ch) * 1ch)";
      el.appendChild(probe); // in the time's own font, with its --k-timecode-ch
      const reserved = probe.getBoundingClientRect().width;
      probe.remove();
      const chars = Number(getComputedStyle(el).getPropertyValue("--k-timecode-ch"));
      const fits = el.scrollWidth <= Math.ceil(el.clientWidth);
      return { chars, width: el.getBoundingClientRect().width, reserved, fits };
    })()`) as Promise<{ chars: number; width: number; reserved: number; fits: boolean }>;
  /** The time at the last frame (the widest it gets) fits its room too. */
  const lastFrameFits = async (a: AppHarness, text: string) => {
    await a.ui(`${STORE}.setFrame(449)`);
    await a.waitFor(`document.querySelector("[data-timecode]").textContent === "${text}"`, {
      label: `the last frame's time, ${text}`,
    });
    expect((await timeRoom(a)).fits).toBe(true);
    await a.ui(`${STORE}.setFrame(45)`);
    await a.waitFor(`${STORE}.playback.frame === 45`, { label: "back at frame 45" });
  };

  it("keeps the Preview tools tabbable and Play steady with wider transport text (#378)", async () => {
    const a = await openRuler();
    await a.ui(`(() => {
      const bar = document.querySelector('[data-transport-bar]');
      bar.style.setProperty('--k-text-lg', '17px');
      bar.style.setProperty('--k-text-sm', '14px');
    })()`);
    // The real default dock, then a little less room as on a narrower host.
    for (const width of ["", "520px", "600px"]) {
      await a.ui(`document.querySelector('[data-transport-bar]').style.width = "${width}"`);
      let play: Rect | undefined;
      for (const format of ["seconds", "timecode", "frames"]) {
        await setFormat(a, format);
        await pageFrames(a, 3);
        const current = await rect(a, "[data-transport=toggle]");
        const room = (await rect(a, ".k-transport-row"))[2];
        play ??= current;
        expect.soft(current, format).toEqual(play);
        expect
          .soft(
            await a.ui(
              `[...document.querySelectorAll('.k-transport-options button')].filter(b => b.checkVisibility({ visibilityProperty: true })).map(b=>b.getAttribute('aria-label'))`,
            ),
            format + " at " + room,
          )
          .toEqual([
            "Loop Playback",
            expect.stringContaining("Safe Zones"),
            expect.stringContaining("Zoom"),
            expect.stringContaining("Full Screen"),
          ]);
      }
      await a.ui("document.querySelector('[data-transport=toggle]').focus()");
      await tabInto(a, "[data-transport=loop]");
    }
  });

  // Changing the time format is a deliberate settings change, not something done mid-use: the
  // time beside the frame number may take a different width then (the reflow is accepted). What
  // must hold: the ruler, its ticks and the play button stay put, and the time is exactly as wide
  // as the room it holds for the chosen format (so within a format it never moves).
  it("the time format relabels the ruler; the ruler and play stay put, the time keeps its format's room", async () => {
    const a = await openRuler();
    await a.ui(`${STORE}.setFrame(45)`);
    await a.waitFor(`document.querySelector("[data-timecode]").textContent === "1.50s"`, {
      label: "seconds by default",
    });
    const rest = await layout(a);
    const before = await ticks(a);
    // the label step depends on the ruler's width and the font, so check the format, not the step
    const evenlySpaced = (ns: number[]) =>
      ns.length >= 2 && ns.every((n, i) => i === 0 || n - (ns[i - 1] as number) === ns[1]);
    const secondLabels = await labels(a);
    expect(secondLabels[0]).toBe("0s");
    for (const l of secondLabels) expect(l).toMatch(/^\d+s$/);
    expect(evenlySpaced(secondLabels.map((l) => Number.parseInt(l, 10)))).toBe(true);
    // seconds: the room is an hour's time, "3600.00s", eight characters, though this project's
    // widest is "14.97s", so a length that follows the clips never widens it (review r3 m1)
    const seconds = await timeRoom(a);
    expect(seconds.chars).toBe(8);
    expect(seconds.width).toBeCloseTo(seconds.reserved, 1);
    expect(seconds.fits).toBe(true);
    await lastFrameFits(a, "14.97s");
    await setFormat(a, "timecode");
    await a.waitFor(`document.querySelector("[data-timecode]").textContent === "00:00:01:15"`, {
      label: "timecode",
    });
    expect((await labels(a))[0]).toBe("00:00:00:00");
    expect(await ticks(a)).toEqual(before);
    expect((await layout(a)).ruler).toEqual(rest.ruler);
    expect((await layout(a)).play).toEqual(rest.play);
    // timecode: an hour's "01:00:00:00", eleven characters (wider than seconds: the accepted
    // reflow)
    const timecode = await timeRoom(a);
    expect(timecode.chars).toBe(11);
    expect(timecode.width).toBeCloseTo(timecode.reserved, 1);
    expect(timecode.fits).toBe(true);
    await lastFrameFits(a, "00:00:14:29");
    expect(await a.ui(`document.querySelector("${RULER}").getAttribute("aria-valuetext")`)).toBe(
      "Frame 45, 00:00:01:15",
    );
    await setFormat(a, "frames");
    await a.waitFor(`document.querySelector("[data-timecode]").offsetParent === null`, {
      label: "frames: the time beside the frame number is not shown twice",
    });
    const frameLabels = await labels(a);
    expect(frameLabels[0]).toBe("0");
    for (const l of frameLabels) expect(l).toMatch(/^\d+$/);
    expect(evenlySpaced(frameLabels.map(Number))).toBe(true);
    expect(Number(frameLabels[1]) % 30).toBe(0); // on whole seconds, at 30 fps
    expect(await ticks(a)).toEqual(before);
    expect((await layout(a)).ruler).toEqual(rest.ruler);
    expect((await layout(a)).play).toEqual(rest.play);
    // frames: the frame number says it, so at this width the time holds no room at all
    expect((await timeRoom(a)).width).toBe(0);
    // and a screen reader hears the frame once, not "Frame 45, 45"
    expect(await a.ui(`document.querySelector("${RULER}").getAttribute("aria-valuetext")`)).toBe(
      "Frame 45",
    );
    expect(await a.ui("document.querySelector('[data-status=frame]').textContent")).toBe(
      "Frame 45",
    );
  });

  it("Go to frame reads seconds, timecode and frames, whatever the setting", async () => {
    const a = await openRuler();
    for (const text of ["1.5s", "00:00:01:15", "45"]) {
      await a.ui(`${STORE}.setFrame(0)`);
      press(a, "G");
      await a.waitFor(
        "document.activeElement?.matches('[data-frame-readout] .k-inline-num-input')",
        {
          label: "the frame editor is open",
        },
      );
      for (const ch of text) press(a, ch);
      press(a, "Enter");
      await a.waitFor(`${STORE}.playback.frame === 45`, { label: `${text} goes to frame 45` });
    }
  });
});

const shots = process.env.KINETIC_LOOK_SHOTS;
describe.skipIf(!shots)("preview screenshots", () => {
  for (const size of [
    [1280, 800],
    [2259, 1271],
  ] as [number, number][]) {
    it(`saves the preview at ${size[0]}×${size[1]}`, async () => {
      const a = await launchApp({ size, folder: EXAMPLE_PROJECT });
      app = a;
      await vi.waitFor(
        async () => expect(await a.ui(`${STORE}.project?.name`)).toBe("hello-short"),
        { timeout: OPEN_WAIT_MS },
      );
      const save = async (name: string) => {
        await a.settle(); // the change before the shot has rendered
        await a.waitFor(ANIMATIONS_DONE, { label: "animations finished" });
        mkdirSync(shots as string, { recursive: true });
        writeFileSync(join(shots as string, `task-12-${name}-${size[0]}.png`), await a.capture());
      };
      await a.ui(`${STORE}.setFrame(200)`);
      await vi.waitFor(
        async () =>
          expect(await a.ui("document.querySelector('[data-preview-canvas]')?.dataset.shown")).toBe(
            "200",
          ),
        { timeout: INPUT_WAIT_MS },
      );
      await save("preview");
      await a.ui(`${STORE}.setSafeZones({ set: "tiktok" })`);
      await save("safe-zones");
      await a.ui(`${STORE}.setSafeZones({ set: null })`);
      press(a, "G");
      await a.waitFor("document.activeElement?.matches('.k-inline-num-input')", {
        label: "the frame editor opened",
      });
      await save("goto");
    });
  }
});
