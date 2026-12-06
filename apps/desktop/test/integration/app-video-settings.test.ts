/**
 * Editable Video settings in the real window (#107, plan Task 23 Part 1): in Settings → Project →
 * Video, a typed width and a scrubbed frame rate each reach project.json as one `updateSettings`
 * entry that one Ctrl+Z in the main window takes back; no row of the dialog moves meanwhile. The
 * project is a copy of hello-short in a temp folder, upgraded to the current format first. Set
 * KINETIC_LOOK_SHOTS=<folder> to save a screenshot of the section.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateText } from "@kinetic/project";
import { afterEach, describe, expect, it } from "vitest";
import { copyExample } from "../helpers/example.js";
import { ANIMATIONS_DONE, type AppHarness, clickOn, launchApp, press } from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";

let app: AppHarness | undefined;
const temps: string[] = [];
afterEach(async () => {
  await app?.quit();
  app = undefined;
  for (const d of temps.splice(0)) removeTestDir(d);
});

/** A copy of hello-short, opened in a fresh window, with Settings open on its Project tab. */
async function openVideo(): Promise<{ file: string; a: AppHarness }> {
  const dir = mkdtempSync(join(tmpdir(), "kinetic-video-"));
  temps.push(dir);
  const proj = join(dir, "hello-short");
  copyExample(proj);
  const file = join(proj, "project.json");
  const up = migrateText(readFileSync(file, "utf8"));
  if ("problem" in up) throw new Error(up.problem.message);
  writeFileSync(file, up.text);
  const a = await launchApp({ size: [1280, 800] });
  app = a;
  await a.ui(`window.kinetic.project.open(${JSON.stringify(proj)}).then(() => 0)`);
  await a.waitFor("!!window.__kineticPreview.store.getState().project", {
    label: "the project opened",
  });
  await a.ui("window.__kineticTest.openSettings({ tab: 'project' })");
  await a.waitFor(
    "document.querySelectorAll('[data-settings] .k-settings-pane [role=spinbutton]').length === 3",
    { label: "the Video section's boxes showed" },
  );
  await a.waitFor(ANIMATIONS_DONE, { label: "the dialog finished opening" });
  return { file, a };
}

const settingsIn = (file: string) =>
  (JSON.parse(readFileSync(file, "utf8")) as { settings: Record<string, number> }).settings;
/** Every row of the pane and every box in it, as rectangles: what must not move. */
const ROWS = `[...document.querySelectorAll('.k-settings-pane .k-settings-row, .k-settings-pane .k-inline-num-box')]
  .map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(','); })`;
const BOX = (i: number) => ({
  js: `document.querySelectorAll('.k-settings-pane .k-inline-num-box')[${i}]`,
});
const DIALOG_GONE = "!document.querySelector('[data-settings]')";

/** Saves the window as <KINETIC_LOOK_SHOTS>/video-<name>.png, when that is set. */
async function shot(a: AppHarness, name: string) {
  const shots = process.env.KINETIC_LOOK_SHOTS;
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  writeFileSync(join(shots, `video-${name}.png`), await a.capture());
}

async function closeAndUndo(a: AppHarness) {
  await clickOn(a, "[data-settings-done]");
  await a.waitFor(DIALOG_GONE, { label: "Settings closed" });
  await a.settle();
  press(a, "Z", ["control"]);
  await a.whenSettled();
}

describe("Video settings in Settings", () => {
  it("a typed width is one entry: written, nothing moves, one Ctrl+Z takes it back", async () => {
    const { file, a } = await openVideo();
    await a.whenSettled(); // nothing written since the open
    const before = settingsIn(file);
    const rows = await a.ui(ROWS);
    await clickOn(a, BOX(0));
    await a.waitFor(
      "document.activeElement === document.querySelectorAll('.k-settings-pane [role=spinbutton]')[0]",
      { label: "the width box took the focus" },
    );
    for (const ch of "1280") press(a, ch);
    press(a, "Enter");
    await a.whenSettled();
    expect(settingsIn(file)).toEqual({ ...before, width: 1280 });
    expect(await a.ui(ROWS)).toEqual(rows);
    await shot(a, "typed");
    await closeAndUndo(a);
    expect(settingsIn(file)).toEqual(before);
  });

  it("a scrubbed frame rate is written once at the end, and one Ctrl+Z takes it back", async () => {
    const { file, a } = await openVideo();
    await a.whenSettled(); // nothing written since the open
    const before = settingsIn(file);
    const rows = await a.ui(ROWS);
    const at = (await a.ui(`(() => {
      const r = document.querySelectorAll('.k-settings-pane .k-inline-num-box')[2].getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2].map(Math.round);
    })()`)) as [number, number];
    const zoom = await a.zoom();
    const from: [number, number] = [Math.round(at[0] * zoom), Math.round(at[1] * zoom)];
    await a.drag(from, [from[0] + 80, from[1]], { steps: 8 });
    await a.whenSettled();
    const after = settingsIn(file);
    expect(after.fps).toBeGreaterThan(before.fps as number);
    expect({ ...after, fps: before.fps }).toEqual(before);
    expect(await a.ui(ROWS)).toEqual(rows);
    await closeAndUndo(a);
    expect(settingsIn(file)).toEqual(before);
  });
});
