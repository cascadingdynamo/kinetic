/**
 * A rebuild keeps the keyboard where it was (#78). A layout load (Ctrl+B's Focus Mode,
 * a preset) draws every panel anew and the preview's full screen moves its body out of the dock;
 * the focus follows the same control in its new form (`keepFocusAcross`,
 * look/kit/focus-modality.ts), else goes to the window's fallback, never the page's body.
 * The plain cases, then a seeded fuzz: from a random Tab stop, an action that rebuilds (or opens
 * and closes something), and the focus must be back on the same control with nothing left open.
 * `KINETIC_FOCUS_RUNS` sets the fuzz's runs (default 20), `KINETIC_FOCUS_SEED` its seed (default 1).
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  clickOn,
  EXAMPLE_PROJECT,
  launchApp,
  OPEN_WAIT_MS,
  press,
  tabInto,
} from "./app-harness.js";
import { dismissCompact } from "./compact-suggestion.js";
import { MOD } from "./key-chars.js";
import { clipGrid, STORE, timelineWindows } from "./timeline-window.js";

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
/** Full Screen Preview's last control has the focus: Export, with its word. */
const ON_LAST = "document.activeElement.matches('[data-preview-full] [data-export=word] button')";

let a: AppHarness;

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
  beforeAll(async () => {
    a = await launchApp({ size: [1024, 720], folder: EXAMPLE_PROJECT });
    await a.whenSettled();
    // Trigger and close the suggestion before full screen can first raise it on a smaller display.
    await dismissCompact(a);
    await a.ui(ID);
  });
  afterAll(async () => {
    await a?.quit("cleanup");
  });

  it.each(["playback.toggle", "playback.stepForward", "playback.loop", "view.previewFullscreen"])(
    "Ctrl+B on and off keeps it on %s",
    async (command) => {
      await tabTo(`[data-command="${command}"]`);
      const control = await now();
      expect(control.shown).toBe(true);
      for (const on of [true, false]) {
        press(a, "b", [MOD]);
        await calm();
        expect(await a.ui("window.__kineticLayout.inFocusMode()")).toBe(on);
        expect(await now()).toEqual(control);
      }
    },
  );

  it("Ctrl+B and F take it from Export's icon to its button with the word, and back", async () => {
    const [width, height] = (await a.ui("[innerWidth, innerHeight]")) as [number, number];
    const on = (form: string) =>
      a.ui(`!!document.activeElement.closest('[data-export=${form}]:not([data-out])')`);
    await a.emulateViewport(1100, height);
    try {
      await calm();
      await tabTo('[data-command="file.export"]');
      expect(await on("icon")).toBe(true);
      const toggles: [() => void, () => void][] = [
        [() => press(a, "b", [MOD]), () => press(a, "b", [MOD])],
        [() => press(a, "F"), () => press(a, "Escape")],
      ];
      for (const [widen, narrow] of toggles) {
        widen();
        await calm();
        expect(await on("word")).toBe(true);
        narrow();
        await calm();
        expect(await on("icon")).toBe(true);
      }
    } finally {
      await a.emulateViewport(width, height);
      await calm();
    }
  });

  it("Ctrl+B parks focus in Preview and returns it to the Timeline control", async () => {
    await tabTo("[data-panel-body='timeline']");
    const before = await now();
    press(a, "b", [MOD]);
    await calm();
    const parked = await a.ui("!!document.activeElement?.closest('[data-panel-host=preview]')");
    press(a, "b", [MOD]);
    await calm();
    expect(parked).toBe(true);
    expect(await now()).toEqual(before);
  });

  it("leaves the page alone when Tab wraps or a control was blurred before Ctrl+B", async () => {
    await tabTo("[data-panel-body='timeline']");
    await a.ui("document.activeElement.blur()");
    expect((await now()).id).toBe("BODY");
    for (const on of [true, false]) {
      press(a, "b", [MOD]);
      await calm();
      expect(await a.ui("window.__kineticLayout.inFocusMode()")).toBe(on);
      expect((await now()).id).toBe("BODY");
    }
  });

  it("respects a new focus while a panel is absent", async () => {
    await tabTo("[data-panel-body='timeline']");
    press(a, "b", [MOD]);
    await calm();
    await tabInto(a, '[data-command="playback.toggle"]');
    const play = await now();
    press(a, "b", [MOD]);
    await calm();
    expect(await now()).toEqual(play);
  });

  it("leaves the keyboard in an open dialog when the missing panel returns", async () => {
    await tabTo("[data-panel-body='timeline']");
    press(a, "b", [MOD]);
    await calm();
    press(a, "k", [MOD]);
    await a.waitFor("document.activeElement?.matches('[data-palette] input')");
    const field = await now();
    await a.ui("window.__kineticLayout.toggleFocus()");
    await calm();
    const after = await now();
    press(a, "Escape");
    await calm();
    expect(after).toEqual(field);
    expect((await now()).open).toBe(0);
  });

  it("keeps Play through a preset change", async () => {
    await tabTo('[data-command="playback.toggle"]');
    const play = await now();
    for (const name of ["Compact", "Edit"]) {
      expect(await a.ui(`window.__kineticLayout.applyPreset('${name}')`)).toBe(true);
      await calm();
      expect(await now()).toEqual(play);
    }
  });

  it("keeps the keyboard on the Timeline panel itself when switching to Compact", async () => {
    const onHost = "document.activeElement.matches('[data-panel-host=timeline]')";
    await a.ui("window.__kineticTest.api.runCommand('window.show.timeline').then(() => 0)");
    await a.waitFor(onHost);
    expect(await a.ui("window.__kineticLayout.applyPreset('Compact')")).toBe(true);
    await calm();
    const after = await a.ui(onHost);
    await a.ui("window.__kineticLayout.applyPreset('Edit')");
    await calm();
    expect(after).toBe(true);
  });

  it.each([
    ["Enter", "view.previewFullscreen"],
    ["F", "playback.loop"],
  ])("Full Screen Preview by %s, then Escape, keeps focus on %s", async (key, command) => {
    const button = `[data-command="${command}"]`;
    await tabTo(button);
    press(a, key);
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

  it("F from the Timeline parks focus in Preview and Enter cannot activate the hidden control", async () => {
    const magnet = '[data-command="timeline.magnet"]';
    const pressed = `document.querySelector('${magnet}').getAttribute('aria-pressed')`;
    await tabTo(magnet);
    const before = await now();
    const initial = await a.ui(pressed);
    press(a, "F");
    await a.waitFor(FULL);
    await calm();
    const inPreview = await a.ui(
      "document.activeElement.matches('[data-preview-full] [data-viewport]')",
    );
    press(a, "Enter");
    press(a, "Home");
    press(a, "Right");
    await a.waitFor(`${STORE}.playback.frame === 1`, { label: "step forward still works" });
    press(a, "Left");
    await a.waitFor(`${STORE}.playback.frame === 0`);
    press(a, "Escape");
    await a.waitFor(`!${FULL}`);
    await calm();
    expect(await a.ui(pressed)).toBe(initial);
    expect(inPreview).toBe(true);
    expect(await now()).toEqual(before);
  });

  it("leaving the parked focus in Preview cancels the return to a covered control", async () => {
    await tabTo('[data-command="timeline.magnet"]');
    press(a, "F");
    await a.waitFor(FULL);
    await calm();
    await tabInto(a, '[data-command="playback.loop"]');
    const loop = await now();
    press(a, "Escape");
    await a.waitFor(`!${FULL}`);
    await calm();
    expect(await now()).toEqual(loop);
  });

  it("Tab wraps both ways when Ctrl+B redraws Full Screen Preview as it opens", async () => {
    await tabTo('[data-panel-body="preview"] [data-viewport]');
    press(a, "F");
    press(a, "b", [MOD]);
    await a.waitFor(`${FULL} && window.__kineticLayout.inFocusMode()`);
    await calm();
    const viewport = "document.activeElement.matches('[data-preview-full] [data-viewport]')";
    expect(await a.ui(viewport)).toBe(true);
    press(a, "Tab", ["shift"]);
    await a.settle();
    const last = await a.ui(ON_LAST);
    press(a, "Tab");
    await a.settle();
    const first = await a.ui(viewport);
    press(a, "Escape");
    await a.waitFor(`!${FULL}`);
    press(a, "b", [MOD]);
    await calm();
    expect(last).toBe(true);
    expect(first).toBe(true);
  });

  it("Tab stays in Full Screen Preview and a palette takes precedence", async () => {
    await tabTo('[data-panel-body="preview"] [data-viewport]');
    press(a, "F");
    await a.waitFor(FULL);
    await calm();
    // A disabled button with a tabindex can match the kit's Tab selector. Neither it nor the
    // transport's real hidden overflow button should be the first or last stop.
    await a.ui(`(() => {
      const panel = document.querySelector('[data-preview-full]');
      const disabled = document.createElement('button');
      disabled.disabled = true;
      disabled.tabIndex = 0;
      panel.prepend(disabled);
      panel.append(disabled.cloneNode());
      return true;
    })()`);
    press(a, "Tab", ["shift"]);
    await a.settle();
    const last = await a.ui(ON_LAST);
    press(a, "Tab");
    await a.settle();
    const first = await now();
    expect(
      await a.ui("document.activeElement.matches('[data-preview-full] [data-viewport]')"),
    ).toBe(true);
    press(a, "k", [MOD]);
    const inPalette = "document.activeElement?.matches('[data-palette] input')";
    await a.waitFor(inPalette);
    press(a, "Tab");
    press(a, "Tab", ["shift"]);
    await a.settle();
    expect(await a.ui(inPalette)).toBe(true);
    press(a, "Escape");
    await calm();
    expect(await a.ui(FULL)).toBe(true);
    const again = await now();
    press(a, "Escape");
    await a.waitFor(`!${FULL}`);
    await calm();
    expect(last).toBe(true);
    expect(first.shown).toBe(true);
    expect(again).toEqual(first);
    expect(await now()).toEqual(first);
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
      // Chromium visits the page itself when Tab wraps. Continue to the next control.
      if ((await now()).id === "BODY") {
        press(a, "Tab");
        await a.settle();
      }
      const before = await now();
      expect(before.shown, `seed ${SEED}, run ${run}, ${tabs} Tabs`).toBe(true);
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

  it("keeps pointer focus without a keyboard ring on the fallback or on return", async () => {
    // Timeline takes focus from Preview when the user clicks from one viewport to the other.
    for (const panel of ["preview", "timeline"]) {
      const target = `[data-panel-body=${panel}] [data-viewport]`;
      await clickOn(a, target);
      await a.waitFor(`document.activeElement.matches('${target}')`);
    }
    const ring = `[document.activeElement.matches(':focus-visible'),
      getComputedStyle(document.activeElement).outlineStyle]`;
    const viewport = await now();
    expect(await a.ui(ring), "clicked viewport").toEqual([false, "none"]);
    for (const on of [true, false]) {
      await a.ui("window.__kineticLayout.toggleFocus()");
      await calm();
      expect(await a.ui("window.__kineticLayout.inFocusMode()")).toBe(on);
      expect((await now()).shown).toBe(true);
      expect(await a.ui(ring), on ? "fallback" : "restored viewport").toEqual([false, "none"]);
    }
    expect(await now()).toEqual(viewport);
  });

  it("keeps the playing frame readout's focus and spoken number across a redraw", async () => {
    await a.ui(`${STORE}.setFrame(0)`);
    await tabTo("[data-frame-readout]");
    const before = await now();
    await a.ui(`${STORE}.play()`);
    await a.waitFor(`${STORE}.playback.frame > 20`);
    press(a, "F");
    await a.waitFor("!!document.activeElement.closest('[data-preview-full]')");
    const full = await now();
    press(a, "Escape");
    await a.waitFor("!!document.activeElement.closest('[data-dock]')");
    const docked = await now();
    press(a, "Enter");
    await a.settle();
    expect(full).toEqual(before);
    expect(docked).toEqual(before);
    expect(await a.ui("document.activeElement.matches('[data-frame-readout] input')")).toBe(true);
    expect(await a.ui(`${STORE}.playback.playing`)).toBe(false);
    expect(await a.ui("Number(document.activeElement.value)")).toBe(
      await a.ui(`${STORE}.playback.frame`),
    );
  });
});

describe("rebuilding a panel with repeated controls", () => {
  const { project, openTimeline } = timelineWindows();

  it("returns to Lock after a reload but never on another project's matching track", async () => {
    const first = clipGrid(1, 1);
    const folder = project(first);
    const app = await openTimeline(folder);
    const lock = "[data-track=t0] [data-toggle=lock]";
    const track = `${STORE}.project.load.project.tracks[0]`;
    const opens = await app.ui(`${STORE}.opens`);
    const park = async () => {
      press(app, "b", [MOD]);
      await app.waitFor("document.activeElement.matches('[data-panel-host=preview]')");
    };
    await tabInto(app, lock);
    await park();
    for (const lane of first.tracks) lane.name = "Renamed";
    writeFileSync(join(folder, "project.json"), JSON.stringify(first));
    await app.waitFor(`${track}.name === 'Renamed'`, { timeoutMs: OPEN_WAIT_MS });
    expect(await app.ui(`${STORE}.opens`)).toBe(opens);
    press(app, "b", [MOD]);
    await app.waitFor(`document.activeElement.matches('${lock}')`);

    await park();
    const second = clipGrid(1, 1);
    for (const lane of second.tracks) lane.name = "Other";
    await app.launchArrives(project(second));
    await app.waitFor(`${STORE}.opens > ${opens} && ${track}.name === 'Other'`, {
      timeoutMs: OPEN_WAIT_MS,
    });
    expect(await app.ui("window.__kineticLayout.inFocusMode()")).toBe(true);
    press(app, "b", [MOD]);
    await app.waitFor(
      `!!document.querySelector('${lock}') && document.activeElement !== document.body`,
    );
    const fallback = await app.ui(
      "document.activeElement.matches('[data-panel-host], main.k-dock')",
    );
    press(app, "Enter");
    await app.whenSettled();
    expect(await app.ui(`!!${track}.locked`)).toBe(false);
    expect(await app.ui("window.__kineticTest.history.entries().length")).toBe(0);
    expect(fallback).toBe(true);
  });

  it("opening another project parks focus instead of leaving it on the page", async () => {
    const app = await openTimeline(project(clipGrid(1, 1)));
    const opens = await app.ui(`${STORE}.opens`);
    await tabInto(app, "[data-track=t0] [data-toggle=lock]");
    await app.launchArrives(project(clipGrid(1, 1)));
    await app.waitFor(`${STORE}.opens > ${opens}`, { timeoutMs: OPEN_WAIT_MS });
    await app.waitFor("document.activeElement.matches('[data-panel-host], main.k-dock')", {
      label: "focus parked in the new project",
    });
    press(app, "Enter");
    await app.whenSettled();
    expect(await app.ui(`!!${STORE}.project.load.project.tracks[0].locked`)).toBe(false);
    expect(await app.ui("window.__kineticTest.history.entries().length")).toBe(0);
  });

  it.each(["lock", "clip"])(
    "restores a Timeline %s only when its row is still drawn",
    async (kind) => {
      const grid = clipGrid(30, 1);
      for (const track of grid.tracks) track.name = "Overlay";
      const app = await openTimeline(project(grid));
      const rebuildFrom = async (row: number) => {
        const control =
          kind === "lock"
            ? `[data-track=t${row}] [data-toggle=lock]`
            : `[data-clip=c${row}_0] button`;
        await app.waitFor(`!!document.querySelector('${control}')`);
        await app.ui(`document.querySelector('${control}').focus()`);
        await app.waitFor(`document.activeElement.matches('${control}')`);
        press(app, "b", [MOD]);
        await app.waitFor("document.activeElement.matches('[data-panel-host=preview]')");
        press(app, "b", [MOD]);
        await app.waitFor(
          "!!document.querySelector('[data-track=t0]') && document.activeElement !== document.body",
        );
        return control;
      };
      press(app, "Tab");
      const visible = await rebuildFrom(1);
      expect(await app.ui(`document.activeElement.matches('${visible}')`)).toBe(true);
      await app.ui(
        "const scroller = document.querySelector('.k-tl-body'); scroller.scrollTop = scroller.scrollHeight",
      );
      await rebuildFrom(28);
      expect(
        await app.ui("document.activeElement.closest('[data-track], [data-clip]') === null"),
      ).toBe(true);
      press(app, "Enter");
      await app.whenSettled();
      expect(await app.ui("window.__kineticTest.history.entries().length")).toBe(0);
      expect(await app.ui("!!document.querySelector('[data-clip] [aria-pressed=true]')")).toBe(
        false,
      );
    },
  );

  it("returns to the same History row when another change arrives above it", async () => {
    const app = await openTimeline(project(clipGrid(1, 1)));
    const change = (value: number) =>
      app.ui(`window.__kineticTest.history.applyBatch([{ type: 'setProjectPref',
        payload: { id: 'test.focus.setting', value: ${value} } }], { by: 'you' })`);
    await app.ui("window.__kineticLayout.showPanel('history'), 0");
    expect(await change(1)).toBe(true);
    const key = "document.activeElement.closest('[data-history-key]')?.dataset.historyKey";
    await tabInto(app, "[data-history-key]");
    const first = await app.ui(key);
    press(app, "b", [MOD]);
    await app.waitFor("document.activeElement.matches('[data-panel-host=preview]')");
    expect(await change(2)).toBe(true);
    press(app, "b", [MOD]);
    await app.waitFor(
      "document.querySelectorAll('[data-history-key]').length === 2 && document.activeElement !== document.body",
    );
    expect(await app.ui(key)).toBe(first);
    press(app, "Enter");
    await app.waitFor("window.__kineticTest.history.entries().filter(e => !e.done).length === 2");
  });
});

it("Tab reaches the Compact suggestion above Full Screen Preview in both directions", async () => {
  const narrow = await launchApp({ size: [1000, 700], folder: EXAMPLE_PROJECT });
  try {
    await narrow.whenSettled();
    await narrow.waitFor("!!document.querySelector('.k-toast-actions')");
    await tabInto(narrow, '[data-panel-body="preview"] [data-viewport]');
    press(narrow, "F");
    const viewport = "document.activeElement.matches('[data-preview-full] [data-viewport]')";
    await narrow.waitFor(viewport);
    await narrow.waitFor(ANIMATIONS_DONE);
    const step = async (back: boolean) => {
      press(narrow, "Tab", back ? ["shift"] : []);
      await narrow.settle();
      return narrow.ui(`(() => {
        const e = document.activeElement;
        if (!e.checkVisibility({ visibilityProperty: true }) || e.closest('[inert]')) return 'hidden';
        if (e.closest('.k-toasts')) return e.innerText || e.getAttribute('aria-label');
        if (e.closest('[data-export]')) return e.innerText;
        return e.closest('[data-preview-full]') ? e.dataset.command ?? 'Preview' : e.tagName;
      })()`);
    };
    const actions = ["Use Compact", "Don't Ask Again", "Close"];
    for (const name of [...actions].reverse()) expect(await step(true)).toBe(name);
    expect(await step(true)).toBe("Export");
    for (const name of actions) expect(await step(false)).toBe(name);
    expect(await step(false)).toBe("Preview");
    expect(await narrow.ui(viewport)).toBe(true);
  } finally {
    await narrow.quit("cleanup");
  }
});
