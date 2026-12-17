/**
 * The sandbox badge (Decision B): with --no-sandbox the status bar shows a warning badge, reached
 * by keyboard, and nothing else on the status bar moves. Set KINETIC_SHOTS_DIR to also save
 * sandbox-badge.png (the status bar, badge focused, tooltip open) there.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ANIMATIONS_DONE,
  type AppHarness,
  EXAMPLE_PROJECT,
  launchApp,
  OPEN_WAIT_MS,
  tabInto,
} from "./app-harness.js";

const SHOTS = process.env.KINETIC_SHOTS_DIR;
const SIZE: [number, number] = [1280, 800];
const LABEL = "Sandbox off: the window runs unconfined; install the .deb to turn it on";
const BADGE = '[data-status="sandbox"]';

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
});

async function start(args?: string[]): Promise<AppHarness> {
  app = await launchApp({ size: SIZE, folder: EXAMPLE_PROJECT, ...(args ? { args } : {}) });
  // The project is open once the check count has a number. Opening the example project (first
  // build and draw) takes longer than an input's effect, hence the project-open bound.
  await app.waitFor(`!!document.querySelector('[data-status="checks"][data-count]')`, {
    label: "the project opened",
    timeoutMs: OPEN_WAIT_MS,
  });
  return app;
}

/** Where every status bar item is: the sandbox badge's own slot left out, and so is every empty
    one (zero wide: nothing there to move, such as an item with nothing to show). */
const layout = (a: AppHarness) =>
  a.ui(`[...document.querySelectorAll('.k-statusbar-left > *, .k-statusbar-right > *')]
    .filter((el) => el.dataset.statusSlot !== 'sandbox-status.status')
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0)
    .map((r) => [r.left, r.width, r.top])`);

describe("sandbox badge", () => {
  it("is absent with the sandbox on", async () => {
    const a = await start();
    expect(await a.ui(`!!document.querySelector('${BADGE}')`)).toBe(false);
    expect(await a.ui("window.kinetic.app.facts.sandbox")).toBe("on");
    // a test run is not packaged
    expect(await a.ui("window.kinetic.app.facts.install")).toBe("dev");
  });

  it("shows with --no-sandbox, moves nothing, and is reached by keyboard", async () => {
    const before = await layout(await start());
    await app?.quit("cleanup");
    const a = await start(["--no-sandbox"]);
    expect(await a.ui("window.kinetic.app.facts.sandbox")).toBe("off");
    expect(
      await a.ui(`document.querySelector('${BADGE} button')?.getAttribute('aria-label')`),
    ).toBe(LABEL);
    expect(
      await a.ui(`!!document.querySelector('${BADGE} [data-badge="sandbox"].k-badge--warn')`),
    ).toBe(true);
    expect(await layout(a)).toEqual(before);

    // Clear any toast (the layout suggestion) so the screenshot shows only the status bar.
    await a.ui(
      `document.querySelectorAll('.k-toast [aria-label="Close"]').forEach((b) => b.click()); true`,
    );
    await tabInto(a, BADGE);
    expect(await a.ui("document.activeElement.matches(':focus-visible')")).toBe(true);
    expect(await a.ui("getComputedStyle(document.activeElement).outlineStyle")).not.toBe("none");
    const tip = async () => (await a.ui("document.querySelector('.k-tip')?.textContent")) as string;
    await a.waitFor(`document.querySelector('.k-tip')?.textContent === ${JSON.stringify(LABEL)}`, {
      label: "the badge's tooltip",
    });
    expect(await tip()).toBe(LABEL);
    if (SHOTS) {
      await a.waitFor(ANIMATIONS_DONE, { label: "the tooltip's fade-in finished" });
      const png = await a.capture({ x: 0, y: SIZE[1] - 72, width: SIZE[0], height: 72 });
      writeFileSync(join(SHOTS, "sandbox-badge.png"), png);
    }
  });
});
