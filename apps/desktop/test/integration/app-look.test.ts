/**
 * The shared look: design tokens, interface size (Electron zoom from settings), visible keyboard
 * focus, and the shell frame. Set KINETIC_LOOK_SHOTS=<folder> to also save screenshots of the
 * kit showcase (#kit) at 1280x800 and 4K, for reviewing the look.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type AppHarness, launchApp } from "./app-harness.js";

let app: AppHarness | undefined;
afterEach(async () => {
  await app?.quit();
  app = undefined;
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("look", () => {
  it("tokens are defined", async () => {
    app = await launchApp({ size: [1280, 800] });
    const accent = await app.ui(
      "getComputedStyle(document.documentElement).getPropertyValue('--k-accent').trim()",
    );
    expect(accent).not.toBe("");
    const names = [
      "--k-bg",
      "--k-panel",
      "--k-panel-2",
      "--k-line",
      "--k-text",
      "--k-dim",
      "--k-faint",
      "--k-accent-fill",
      "--k-ok",
      "--k-warn",
      "--k-bad",
      "--k-space-1",
      "--k-space-6",
      "--k-text-xs",
      "--k-text-xl",
      "--k-radius",
      "--k-focus",
      "--k-dur-fast",
      "--k-dur",
    ];
    const missing = await app.ui(
      `(${JSON.stringify(names)}).filter(n => !getComputedStyle(document.documentElement).getPropertyValue(n).trim())`,
    );
    expect(missing).toEqual([]);
  });

  it("interface size applies", async () => {
    const userDataDir = mkdtempSync(join(tmpdir(), "kinetic-userdata-"));
    try {
      const first = await launchApp({ size: [1280, 800], userDataDir });
      let base: number;
      try {
        base = (await first.ui("window.devicePixelRatio")) as number;
        await first.ui("window.kinetic.settings.update({ uiScale: 1.5 })");
      } finally {
        await first.quit();
      }
      app = await launchApp({ size: [1280, 800], userDataDir });
      const scaled = (await app.ui("window.devicePixelRatio")) as number;
      expect(scaled / base).toBeCloseTo(1.5, 1);
    } finally {
      await app?.quit();
      app = undefined;
      rmSync(userDataDir, { recursive: true, force: true });
    }
  });

  it("setZoom changes the interface size at once", async () => {
    app = await launchApp({ size: [1280, 800] });
    const base = (await app.ui("window.devicePixelRatio")) as number;
    await app.ui("window.kinetic.window.setZoom(1.25)");
    await vi.waitFor(
      async () =>
        expect(((await app?.ui("window.devicePixelRatio")) as number) / base).toBeCloseTo(1.25, 1),
      { timeout: 5000 },
    );
    await expect(app.ui("window.kinetic.window.setZoom(9)")).rejects.toThrow();
  });

  it("focus ring visible", async () => {
    app = await launchApp({ size: [1280, 800] });
    app.input({ type: "keyDown", keyCode: "Tab" });
    app.input({ type: "keyUp", keyCode: "Tab" });
    await vi.waitFor(
      async () => expect(await app?.ui("document.activeElement?.tagName")).toBe("BUTTON"),
      { timeout: 5000 },
    );
    const ring = (await app.ui(
      "(() => { const s = getComputedStyle(document.activeElement); return [s.outlineStyle, s.outlineWidth]; })()",
    )) as [string, string];
    expect(ring).toEqual(["solid", "2px"]);
  });

  it("the shell frame has a menu bar slot, a dock area, a status bar and toasts", async () => {
    app = await launchApp({ size: [1280, 800] });
    const parts = await app.ui(
      "['.k-menubar', '.k-dock', '.k-statusbar', '.k-toasts'].map(s => !!document.querySelector(s))",
    );
    expect(parts).toEqual([true, true, true, true]);
  });

  it("tooltips show the shortcut", async () => {
    app = await launchApp({ size: [1280, 800] });
    app.input({ type: "keyDown", keyCode: "Tab" });
    app.input({ type: "keyUp", keyCode: "Tab" });
    await vi.waitFor(
      async () =>
        expect(await app?.ui("document.querySelector('[role=tooltip]')?.textContent")).toBe(
          "Open project (Ctrl+O)",
        ),
      { timeout: 5000 },
    );
  });
});

const shots = process.env.KINETIC_LOOK_SHOTS;
describe.skipIf(!shots).each([
  [1280, 800, 1],
  [2259, 1271, 1], // a 4K screen at the OS's 1.7 scale
  [2259, 1271, 1.7], // the same, with the interface size at 170%
] as const)("kit showcase screenshot at %ix%i, interface size %d", (width, height, scale) => {
  it("captures", async () => {
    const userDataDir = mkdtempSync(join(tmpdir(), "kinetic-userdata-"));
    try {
      const first = await launchApp({ size: [width, height], userDataDir });
      await first.ui(`window.kinetic.settings.update({ uiScale: ${scale} })`);
      await first.quit();
      app = await launchApp({ size: [width, height], userDataDir });
      await app.ui("location.hash = '#kit'");
      await vi.waitFor(async () =>
        expect(await app?.ui("!!document.querySelector('.k-kit')")).toBe(true),
      );
      // Keyboard focus on the first control (Play): shows the focus ring and its tooltip.
      app.input({ type: "keyDown", keyCode: "Tab" });
      app.input({ type: "keyUp", keyCode: "Tab" });
      await vi.waitFor(async () =>
        expect(await app?.ui("!!document.querySelector('[role=tooltip]')")).toBe(true),
      );
      await sleep(400);
      mkdirSync(shots as string, { recursive: true });
      writeFileSync(
        join(
          shots as string,
          `kit-${width}x${height}${scale === 1 ? "" : `-interface-${Math.round(scale * 100)}`}.png`,
        ),
        await app.capture(),
      );
    } finally {
      await app?.quit();
      app = undefined;
      rmSync(userDataDir, { recursive: true, force: true });
    }
  });
});
