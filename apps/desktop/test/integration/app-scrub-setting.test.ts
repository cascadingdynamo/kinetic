/**
 * The Show Time Ruler setting (#178) in the real window: off by default (no ruler row, the picture
 * has the height), on shows it, off again takes it away at once, and the transport's controls
 * never move. The step commands scrub with the ruler gone.
 */
import { afterEach, describe, expect, it } from "vitest";
import { type AppHarness, EXAMPLE_PROJECT, launchApp, tabInto } from "./app-harness.js";

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
});

const STORE = "window.__kineticPreview.store.getState()";
const ID = "kinetic.preview.scrubBar.show";
type Rect = [number, number, number, number];
const rect = async (a: AppHarness, sel: string) =>
  (await a.ui(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();
    return [r.x, r.y, r.width, r.height]; })()`)) as Rect;
const present = (a: AppHarness) => a.ui("document.querySelector('[data-scrub]') !== null");
const setRuler = (a: AppHarness, on: boolean) =>
  a.ui(`window.__kineticTest.settings.setValue(${JSON.stringify(ID)}, ${on}).then(() => 0)`);
/** What must not move: the transport's row and the controls in it. */
const controls = async (a: AppHarness) => ({
  row: await rect(a, ".k-transport-row"),
  time: await rect(a, "[data-timecode]"),
  play: await rect(a, "[data-transport=toggle]"),
  tools: await rect(a, ".k-transport-tools"),
});

describe("the Show Time Ruler setting", () => {
  it("is off by default, shows on, goes at once when off again, and nothing else shifts", async () => {
    const a = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
    app = a;
    await a.waitFor(`${STORE}.project?.name === "hello-short"`, { label: "the project loaded" });
    await a.waitFor("document.querySelector('[data-preview-canvas]')?.dataset.shown === '0'", {
      label: "the preview drew",
    });
    // the settings have loaded, so "off" is what was read, not the default before the read (#149)
    await a.whenSettled();
    expect(await present(a)).toBe(false);
    const hidden = { controls: await controls(a), view: await rect(a, ".k-preview-viewport") };

    await setRuler(a, true);
    await a.waitFor("document.querySelector('[data-scrub] .k-scrubber-ruler') !== null", {
      label: "the ruler shows",
    });
    await a.settle();
    const shown = { controls: await controls(a), view: await rect(a, ".k-preview-viewport") };
    expect(shown.controls).toEqual(hidden.controls);
    expect(shown.view[3]).toBeLessThan(hidden.view[3]);

    await setRuler(a, false);
    await a.waitFor("document.querySelector('[data-scrub]') === null", { label: "the ruler goes" });
    await a.settle();
    expect(await controls(a)).toEqual(hidden.controls);
    expect(await rect(a, ".k-preview-viewport")).toEqual(hidden.view);
    expect(await a.errors()).toEqual([]);
  });

  it("keeps the step and Go to Frame commands working with the ruler off", async () => {
    const a = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
    app = a;
    await a.waitFor(`${STORE}.project?.name === "hello-short"`, { label: "the project loaded" });
    await a.whenSettled();
    expect(await present(a)).toBe(false);
    await a.ui(`window.__kineticTest.api.runCommand("playback.stepForward").then(() => 0)`);
    await a.waitFor(`${STORE}.playback.frame === 1`, { label: "stepped" });
    await a.ui(`window.__kineticTest.api.runCommand("playback.end").then(() => 0)`);
    await a.waitFor(`${STORE}.playback.frame === 449`, { label: "at the end" });
  });

  it("moves the keyboard to the Preview panel when the ruler goes while it has the focus", async () => {
    const a = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
    app = a;
    await a.waitFor(`${STORE}.project?.name === "hello-short"`, { label: "the project loaded" });
    await a.whenSettled();
    await setRuler(a, true);
    await a.waitFor("document.querySelector('[data-scrub]') !== null", {
      label: "the ruler shows",
    });
    await tabInto(a, "[data-scrub]");
    expect(await a.ui("document.activeElement.getAttribute('role')")).toBe("slider");
    await setRuler(a, false);
    await a.waitFor("document.querySelector('[data-scrub]') === null", { label: "the ruler goes" });
    await a.waitFor(
      "(() => { const e = document.activeElement, bar = document.querySelector('[data-transport-bar]'); return e !== document.body && !!bar && (e.contains(bar) || bar.contains(e)); })()",
      { label: "the focus is in the Preview panel, not on the page" },
    );
    expect(await a.errors()).toEqual([]);
  });
});
