/**
 * Settings in its own window (plan Task 6, #120; owner's picks P1 B, P2 A, P3 A): one test per
 * #120 "Done when" line. The window is a real one only on the private display or GitHub's Windows
 * runner (extra-windows.ts); elsewhere these skip.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { type AppHarness, INPUT_WAIT_MS, launchApp, press } from "./app-harness.js";
import { realExtraWindows } from "./extra-windows.js";

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit();
  app = undefined;
});

const W = "window.__kineticWindows";
const SETTINGS = "settings";
const OPEN = `${W}.keys().includes("settings")`;
const SHOWN = "!!document.querySelector('[data-settings]')";

/** Opens Settings with Ctrl+, in main and waits for its window to show it. */
async function openSettings(a: AppHarness) {
  press(a, ",", ["control"]);
  await a.waitFor(OPEN, { label: "Settings' window" });
  const s = a.win(SETTINGS);
  await vi.waitFor(async () => expect(await s.ui(SHOWN)).toBe(true), { timeout: INPUT_WAIT_MS });
  return s;
}

describe.skipIf(!realExtraWindows())("Settings in its own window (#120)", () => {
  it("Ctrl+, opens Settings in its own window; again brings that one forward, never docked", async () => {
    app = await launchApp({ size: [900, 650] });
    const s = await openSettings(app);
    expect(await s.title()).toBe("Settings");
    // nothing of Settings in the main window: no dialog, no dock tab
    expect(await app.ui(SHOWN)).toBe(false);
    expect(await app.ui("window.__kineticLayout?.openPanels?.() ?? []")).not.toContain("settings");
    // again, from main: the one window comes forward
    await app.ui("window.focus(); true");
    press(app, ",", ["control"]);
    await vi.waitFor(async () => expect(await s.focused()).toBe(true), { timeout: INPUT_WAIT_MS });
    expect(await app.ui(`${W}.keys().filter((k) => k === "settings").length`)).toBe(1);
  });

  it("no Done: the footer keeps its feedback slot only (P1 B)", async () => {
    app = await launchApp({ size: [900, 650] });
    const s = await openSettings(app);
    expect(await s.ui("!!document.querySelector('[data-settings-done]')")).toBe(false);
    expect(await s.ui("!!document.querySelector('.k-settings-said')")).toBe(true);
  });

  it("Escape empties the search field first, then closes the window", async () => {
    app = await launchApp({ size: [900, 650] });
    const s = await openSettings(app);
    press(s, "F", ["control"]);
    await vi.waitFor(
      async () =>
        expect(await s.ui("!!document.activeElement?.closest('[data-settings-search]')")).toBe(
          true,
        ),
      { timeout: INPUT_WAIT_MS },
    );
    press(s, "Z");
    await vi.waitFor(
      async () =>
        expect(await s.ui("document.querySelector('[data-settings-search] input').value")).toBe(
          "z",
        ),
      { timeout: INPUT_WAIT_MS },
    );
    press(s, "Escape");
    await vi.waitFor(
      async () =>
        expect(await s.ui("document.querySelector('[data-settings-search] input').value")).toBe(""),
      { timeout: INPUT_WAIT_MS },
    );
    expect(await app.ui(OPEN)).toBe(true);
    press(s, "Escape");
    await app.waitFor(`!${OPEN}`, { label: "Settings closed" });
  });
});
