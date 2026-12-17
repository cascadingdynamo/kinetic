/**
 * A rebuild keeps the keyboard where it was (#78, U1 and U2): a layout load (Ctrl+B's Focus Mode,
 * a preset) draws every panel anew and the preview's full screen moves its body out of the dock;
 * the focus follows the same control in its new form (`keepFocusAcross`,
 * look/kit/focus-modality.ts), else goes to the window's fallback, never the page's body.
 * The plain cases, then a seeded fuzz: from a random Tab stop, an action that rebuilds (or opens
 * and closes something), and the focus must be back on the same control with nothing left open.
 * `KINETIC_FOCUS_RUNS` sets the fuzz's runs (default 20), `KINETIC_FOCUS_SEED` its seed (default 1).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  EXAMPLE_PROJECT,
  launchApp,
  press,
  tabInto,
} from "./app-harness.js";
import { MOD } from "./key-chars.js";

const RUNS = Number(process.env.KINETIC_FOCUS_RUNS ?? 20);
const SEED = Number(process.env.KINETIC_FOCUS_SEED ?? 1);

/** A seeded random number in [0, 1) (mulberry32), so a failing run can be replayed. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Which control has the focus, as the user knows it: its panel, kind and command or name (a
    command's label may change with its state, as Play's does). */
const ID = `window.__id = (e) => !e || e === document.body ? "BODY" : [
  e.closest("[data-panel-body]")?.dataset.panelBody ?? "", e.tagName, e.getAttribute("role") ?? "",
  e.dataset.command ?? e.getAttribute("aria-label") ?? e.id ?? ""].join("|"); true`;
const NOW = `(() => { const e = document.activeElement; return { id: __id(e),
  open: document.querySelectorAll("dialog[open], [role=menu]").length,
  shown: !!e && e !== document.body && e.getClientRects().length > 0 }; })()`;
type Now = { id: string; open: number; shown: boolean };
const FULL = "!!document.querySelector('body > .k-preview--full')";

let a: AppHarness;
beforeAll(async () => {
  a = await launchApp({ size: [1400, 900], folder: EXAMPLE_PROJECT });
  await a.whenSettled();
  await a.ui(ID);
});
afterAll(async () => {
  await a?.quit("cleanup");
});

const now = async () => (await a.ui(NOW)) as Now;
/** Waits until the rebuild is drawn and the focus has had its frames to follow. */
async function calm() {
  await a.whenSettled();
  await a.waitFor(ANIMATIONS_DONE, { label: "animations done" });
  await a.settle();
}
/** The keyboard on `selector`, reached with Tab from the top of the page. */
async function tabTo(selector: string) {
  await a.ui("document.activeElement?.blur(); true");
  await tabInto(a, selector);
}

describe("a rebuild keeps the keyboard on its control (#78)", () => {
  it("Ctrl+B on and off keeps it on Play", async () => {
    const play = '[data-command="playback.toggle"]';
    await tabTo(play);
    press(a, "b", [MOD]);
    await calm();
    expect(await a.ui("window.__kineticLayout.inFocusMode()")).toBe(true);
    expect(await a.ui(`document.activeElement?.matches(${JSON.stringify(play)})`)).toBe(true);
    press(a, "b", [MOD]);
    await calm();
    expect(await a.ui(`document.activeElement?.matches(${JSON.stringify(play)})`)).toBe(true);
  });

  it("Ctrl+B from a panel Focus Mode leaves out puts it in the window's fallback, not the body", async () => {
    await tabTo("[data-panel-body='timeline']");
    press(a, "b", [MOD]);
    await calm();
    expect((await now()).shown).toBe(true);
    press(a, "b", [MOD]);
    await calm();
    expect((await now()).shown).toBe(true);
  });

  it("Full Screen Preview by Enter, then Escape: on its button in full screen and back", async () => {
    const button = '[data-command="view.previewFullscreen"]';
    await tabTo(button);
    press(a, "Enter");
    await a.waitFor(FULL, { label: "the preview is full screen" });
    await calm();
    expect(await a.ui(`document.activeElement?.matches('body > .k-preview--full ${button}')`)).toBe(
      true,
    );
    press(a, "Escape");
    await a.waitFor(`!${FULL}`, { label: "the preview is back in the dock" });
    await calm();
    expect(await a.ui(`document.activeElement?.matches('[data-dock] ${button}')`)).toBe(true);
  });

  it(`seeded fuzz: ${RUNS} runs from random Tab stops (seed ${SEED})`, {
    timeout: 600_000,
  }, async () => {
    const actions: Record<string, () => Promise<void>> = {
      focusMode: async () => {
        press(a, "b", [MOD]);
        await calm();
        press(a, "b", [MOD]);
      },
      fullScreen: async () => {
        await a.ui("window.__kineticTest.api.runCommand('view.previewFullscreen'), 0");
        await a.waitFor(FULL, { label: "full screen" });
        await calm();
        await a.ui("window.__kineticTest.api.runCommand('view.previewFullscreen'), 0");
        await a.waitFor(`!${FULL}`, { label: "back in the dock" });
      },
      palette: async () => {
        press(a, "k", [MOD]);
        await calm();
        press(a, "Escape");
      },
      shortcuts: async () => {
        press(a, "/", ["shift"]);
        await calm();
        press(a, "Escape");
      },
    };
    const names = Object.keys(actions);
    const r = rng(SEED);
    const bad: unknown[] = [];
    for (let run = 0; run < RUNS; run++) {
      await a.ui("document.activeElement?.blur(); true");
      const tabs = 1 + Math.floor(r() * 46);
      for (let i = 0; i < tabs; i++) press(a, "Tab");
      await a.settle();
      const before = await now();
      const act = names[Math.floor(r() * names.length)] as string;
      await actions[act]?.();
      await calm();
      const after = await now();
      if (after.id !== before.id || after.open > 0 || !after.shown)
        bad.push({ run, tabs, act, before: before.id, after });
      // nothing left open for the next run
      for (let i = 0; i < 3 && (await now()).open > 0; i++) {
        press(a, "Escape");
        await a.settle();
      }
    }
    expect(bad, `seed ${SEED}: replay with KINETIC_FOCUS_SEED=${SEED}`).toEqual([]);
  });
});
