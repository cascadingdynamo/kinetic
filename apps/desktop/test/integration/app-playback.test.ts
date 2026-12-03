/**
 * Playback in the real window: the Preview panel's keys, the status bar, the G prompt, preview
 * full screen and the safe-area overlays. Off-screen (it gets animation frames and input). Set
 * KINETIC_LOOK_SHOTS=<folder> to save screenshots of the paused preview, a safe area and the G
 * prompt (at 1280×800 and 2259×1271).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  EXAMPLE_PROJECT,
  INPUT_WAIT_MS,
  launchApp,
  OPEN_WAIT_MS,
} from "./app-harness.js";

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit();
  app = undefined;
});

const STORE = "window.__kineticPreview.store.getState()";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Mod = "shift" | "control";
function press(a: AppHarness, keyCode: string, modifiers: Mod[] = []) {
  a.input({ type: "keyDown", keyCode, modifiers });
  if (keyCode.length === 1) a.input({ type: "char", keyCode, modifiers });
  a.input({ type: "keyUp", keyCode, modifiers });
}
function type(a: AppHarness, text: string) {
  for (const ch of text) press(a, ch);
}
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

  it("G then 120 Enter → frame 120", async () => {
    const a = await open();
    press(a, "G");
    await vi.waitFor(
      async () =>
        expect(await a.ui("document.activeElement?.closest('[data-goto]') != null")).toBe(true),
      { timeout: INPUT_WAIT_MS },
    );
    type(a, "120");
    press(a, "Enter");
    await vi.waitFor(async () => expect(await frame(a)).toBe(120), { timeout: INPUT_WAIT_MS });
    await vi.waitFor(
      async () => expect(await a.ui("!!document.querySelector('[data-goto]')")).toBe(false),
      { timeout: INPUT_WAIT_MS },
    );
    // Esc closes the prompt without moving.
    press(a, "G");
    await vi.waitFor(
      async () =>
        expect(await a.ui("document.activeElement?.closest('[data-goto]') != null")).toBe(true),
      { timeout: INPUT_WAIT_MS },
    );
    type(a, "5");
    press(a, "Escape");
    await vi.waitFor(
      async () => expect(await a.ui("!!document.querySelector('[data-goto]')")).toBe(false),
      { timeout: INPUT_WAIT_MS },
    );
    expect(await frame(a)).toBe(120);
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

  /** A real mouse click at the centre of the element `selector` finds. */
  async function click(a: AppHarness, selector: string) {
    const [x, y] = (await a.ui(
      `(() => { const r = ${selector}.getBoundingClientRect(); return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]; })()`,
    )) as [number, number];
    a.input({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
    a.input({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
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

  it("after picking a menu item with the mouse, Space plays and opens no menu", async () => {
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
      "[...document.querySelectorAll('[role=menuitem]')].find(i => i.textContent.includes('Zoom preview to fit'))",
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
  });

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

  it("safe-area overlay toggles from View menu", async () => {
    const a = await open();
    const openView = async () => {
      // A click on a title right after its menu closed is taken as "close", not "reopen".
      await sleep(400);
      await a.ui(
        "[...document.querySelectorAll('.k-menubar-btn')].find(b => b.textContent === 'View').click()",
      );
      await vi.waitFor(
        async () => expect(await a.ui("!!document.querySelector('[role=menu]')")).toBe(true),
        { timeout: INPUT_WAIT_MS },
      );
    };
    const pick = (label: string) =>
      a.ui(
        `[...document.querySelectorAll('[role=menuitem]')].find(i => i.textContent.includes(${JSON.stringify(label)})).click()`,
      );
    await openView();
    await pick("TikTok safe area");
    await vi.waitFor(
      async () =>
        expect(await a.ui("document.querySelector('[data-safe-area]')?.dataset.safeArea")).toBe(
          "tiktok",
        ),
      { timeout: INPUT_WAIT_MS },
    );
    await openView();
    await pick("TikTok safe area");
    await vi.waitFor(
      async () => expect(await a.ui("document.querySelector('[data-safe-area]')")).toBe(null),
      { timeout: INPUT_WAIT_MS },
    );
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
      await a.ui(`${STORE}.setSafeArea("tiktok")`);
      await save("safe-area");
      await a.ui(`${STORE}.setSafeArea("none")`);
      await a.ui("window.__kineticPreview.goTo()");
      await save("goto");
    });
  }
});
