/**
 * The sandbox badge (Decision B): with --no-sandbox the status bar shows a warning badge, reached
 * by keyboard, and nothing else on the status bar moves. Set KINETIC_SHOTS_DIR to also save
 * sandbox-badge.png (the status bar, badge focused, tooltip open) there.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type AppHarness, EXAMPLE_PROJECT, launchApp, tabInto } from "./app-harness.js";

const SHOTS = process.env.KINETIC_SHOTS_DIR;
const SIZE: [number, number] = [1280, 800];
const LABEL = "Sandbox off. Install the .deb for full protection.";
const BADGE = '[data-status="sandbox"]';

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit();
  app = undefined;
});

async function start(args?: string[]): Promise<AppHarness> {
  app = await launchApp({ size: SIZE, folder: EXAMPLE_PROJECT, ...(args ? { args } : {}) });
  const deadline = Date.now() + 20_000;
  // The project is open once the check count has a number.
  while (!(await app.ui(`!!document.querySelector('[data-status="checks"][data-count]')`))) {
    if (Date.now() > deadline) throw new Error("the project did not open");
    await new Promise((r) => setTimeout(r, 50));
  }
  return app;
}

/** Where every status bar item is (the sandbox badge's own slot left out). */
const layout = (a: AppHarness) =>
  a.ui(`[...document.querySelectorAll('.k-statusbar-left > *, .k-statusbar-right > *')]
    .filter((el) => el.dataset.statusSlot !== 'sandboxStatus.status')
    .map((el) => { const r = el.getBoundingClientRect(); return [r.left, r.width, r.top]; })`);

describe("sandbox badge", () => {
  it("is absent with the sandbox on", async () => {
    const a = await start();
    expect(await a.ui(`!!document.querySelector('${BADGE}')`)).toBe(false);
    expect(await a.ui("window.kinetic.app.sandboxDisabled")).toBe(false);
  });

  it("shows with --no-sandbox, moves nothing, and is reached by keyboard", async () => {
    const before = await layout(await start());
    await app?.quit();
    const a = await start(["--no-sandbox"]);
    expect(await a.ui("window.kinetic.app.sandboxDisabled")).toBe(true);
    expect(
      await a.ui(`document.querySelector('${BADGE} button')?.getAttribute('aria-label')`),
    ).toBe(LABEL);
    expect(
      await a.ui(`!!document.querySelector('${BADGE} [data-badge="sandbox"].k-badge--warn')`),
    ).toBe(true);
    expect(await layout(a)).toEqual(before);

    // Clear any toast (the layout suggestion) so the screenshot shows only the status bar.
    await a.ui(
      `document.querySelectorAll('.k-toast [aria-label="Dismiss"]').forEach((b) => b.click()); true`,
    );
    await tabInto(a, BADGE);
    expect(await a.ui("document.activeElement.matches(':focus-visible')")).toBe(true);
    expect(await a.ui("getComputedStyle(document.activeElement).outlineStyle")).not.toBe("none");
    const tip = async () => (await a.ui("document.querySelector('.k-tip')?.textContent")) as string;
    const deadline = Date.now() + 5000;
    while ((await tip()) !== LABEL && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(await tip()).toBe(LABEL);
    if (SHOTS) {
      await new Promise((r) => setTimeout(r, 200)); // the tooltip's fade-in
      const png = await a.capture({ x: 0, y: SIZE[1] - 72, width: SIZE[0], height: 72 });
      writeFileSync(join(SHOTS, "sandbox-badge.png"), png);
    }
  });
});
