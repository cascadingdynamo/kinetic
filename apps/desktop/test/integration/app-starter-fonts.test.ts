/**
 * The Inspector's font list in the real window (#439), in a project that had no font: after the
 * project's fonts it offers the starter fonts, each in its own letters, by the mouse and by the
 * keyboard alone. Choosing one copies its file with its licence and draws the words in it; one
 * Undo takes it back, Redo and choosing it again use the file that is there. Its keys are no
 * shortcuts while the list is open, and in a narrow Inspector both field and list stay inside.
 * While a slow disk copies one, the field shows it, and the font before can be chosen again.
 */
import { copyFileSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { INTEGRATION_TIMEOUT_MS, slowWritesMs } from "../helpers/test-timeouts.js";
import { type AppHarness, clickOn, INPUT_WAIT_MS, press, tabInto } from "./app-harness.js";
import { previewCanvas } from "./preview-pixel.js";
import { timelineProject } from "./timeline-project.js";
import { STORE, TL, timelineWindows } from "./timeline-window.js";

const slow = Number(process.env.KINETIC_SLOW_IO || 0);
/** A font's copy (36 file steps) and the change that follows it, on the slow disk. */
const copied = { timeoutMs: INPUT_WAIT_MS + slowWritesMs(3, slow) };
/** Each file step of a copy that is still under way while another font is chosen: about 7 s. */
const COPY_SLOW = 200;
const { project, openTimeline } = timelineWindows();
const DOC = `${STORE}.project.load.project`;
const CONTENT = '[data-panel-body="inspector"] [data-inspector-section="inspector.content"]';
const FIELD = `${CONTENT} select.k-select--pictures`;
const S = `document.querySelector('${FIELD}')`;
const OPEN = `${S}.matches(":open")`;
const FONT = `${DOC}.assets.find((x) => x.id === ${DOC}.tracks[0].clips[0].props.font)?.path`;
const ANTON = "assets/fonts/Anton-Regular.ttf";
const STARTERS = ["Inter Regular", "Anton", "DM Serif Display", "Pacifico", "Space Mono"];
const LABELS = `[...${S}.options].map((o) => o.textContent)`;
const option = (label: string) => ({
  js: `[...${S}.options].find((o) => o.textContent === ${JSON.stringify(label)})`,
});
const run = (a: AppHarness, id: string) =>
  a.ui(`window.__kineticTest.api.runCommand(${JSON.stringify(id)}).then(() => 0)`);

/** The box the words fill in the Preview, against the background at its corner. */
const INK = `(() => {
  const c = ${previewCanvas};
  const px = new OffscreenCanvas(c.width, c.height).getContext("2d");
  px.drawImage(c, 0, 0);
  const { data } = px.getImageData(0, 0, c.width, c.height);
  const box = [c.width, c.height, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    if (Math.abs(data[i] - data[0]) < 64) continue;
    const x = (i / 4) % c.width, y = Math.floor(i / 4 / c.width);
    box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
  }
  return box;
})()`;
/** The words as they are drawn once every asset's bytes are in. */
async function ink(a: AppHarness) {
  await a.waitFor(`(() => { const l = ${STORE}.project.load;
    return l.project.assets.every((x) => l.assets.some((b) => b.id === x.id)); })()`);
  await a.whenSettled();
  const [left, top, right, bottom] = (await a.ui(INK)) as [number, number, number, number];
  expect(right).toBeGreaterThan(left);
  return [left, top, right, bottom];
}

/** A project that had no font, with a text just added: Inter Bold is its only one. */
async function withText(size?: [number, number], font?: string) {
  const doc = timelineProject([{ id: "main", name: "Main", kind: "visual", clips: [] }]);
  const assets = font ? [{ id: "f", type: "font", path: `assets/fonts/${font}` }] : [];
  const dir = project({ ...doc, assets });
  const fonts = join(dir, "assets/fonts");
  if (font) copyFileSync(join(fonts, "Inter-Bold.ttf"), join(fonts, font));
  else rmSync(join(dir, "assets"), { recursive: true, force: true });
  const a = await openTimeline(dir, false, size);
  await run(a, "window.show.inspector");
  await run(a, "clip.addText");
  await a.waitFor(`document.querySelectorAll('${TL} [data-clip]').length === 1`, copied);
  await a.waitFor(`${LABELS}.length === ${1 + STARTERS.length}`);
  await a.whenSettled();
  return { a, dir };
}
const files = (dir: string) => readdirSync(join(dir, "assets/fonts")).sort();
const INTER = ["Inter-Bold.ttf", "Inter-LICENSE.txt"];
const BOTH = ["Anton-OFL.txt", "Anton-Regular.ttf", ...INTER];

describe("the starter fonts in the Inspector", () => {
  it("choosing one draws the words in it; one Undo; no second copy", {
    timeout: INTEGRATION_TIMEOUT_MS + slowWritesMs(10, slow),
  }, async () => {
    const { a, dir } = await withText();
    expect(await a.ui(LABELS)).toEqual(["Inter-Bold.ttf", ...STARTERS]);
    const inter = await ink(a);
    const changes = "window.__kineticTest.history.entries().length";
    const before = (await a.ui(changes)) as number;

    await clickOn(a, FIELD);
    await a.waitFor(OPEN);
    // each in its own letters: no two pictures alike
    await a.waitFor(`(() => { const p = [...${S}.querySelectorAll("option canvas")];
      return p.length === ${1 + STARTERS.length} &&
        new Set(p.map((c) => c.toDataURL())).size === p.length; })()`);
    await clickOn(a, option("Anton"));
    await a.waitFor(`${FONT} === "${ANTON}"`, copied);
    expect(await a.ui(OPEN)).toBe(false);
    const anton = await ink(a);
    expect(anton).not.toEqual(inter);
    expect(await a.ui(changes)).toBe(before + 1);
    expect(files(dir)).toEqual(BOTH);
    // the project's own now, and offered once
    expect(await a.ui(LABELS)).toEqual([
      "Inter-Bold.ttf",
      "Anton-Regular.ttf",
      ...STARTERS.filter((f) => f !== "Anton"),
    ]);
    expect(await a.ui(`${S}.selectedOptions[0].textContent`)).toBe("Anton-Regular.ttf");

    await run(a, "app.undo");
    await a.waitFor(`${DOC}.assets.length === 1`);
    expect(await ink(a)).toEqual(inter);
    expect(files(dir)).toEqual(BOTH);
    await run(a, "app.redo");
    await a.waitFor(`${FONT} === "${ANTON}"`);
    expect(await ink(a)).toEqual(anton);

    await run(a, "app.undo");
    await a.waitFor(`${LABELS}.includes("Anton")`);
    await clickOn(a, FIELD);
    await a.waitFor(OPEN);
    await clickOn(a, option("Anton"));
    await a.waitFor(`${FONT} === "${ANTON}"`, copied);
    expect(await ink(a)).toEqual(anton);
    expect(files(dir)).toEqual(BOTH);
    const saved = JSON.parse(readFileSync(join(dir, "project.json"), "utf8"));
    expect(saved.assets.map((x: { path: string }) => x.path)).toEqual([
      "assets/fonts/Inter-Bold.ttf",
      ANTON,
    ]);
    expect(await a.ui(`${STORE}.clipErrors.length`)).toBe(0);
  });

  it("shows one still being copied as chosen, and the font before can be chosen again", {
    timeout: INTEGRATION_TIMEOUT_MS + slowWritesMs(10, Math.max(slow, COPY_SLOW)),
  }, async () => {
    const text = { id: "c", component: "Text", from: 0, duration: 60 };
    const doc = timelineProject([
      {
        id: "main",
        name: "Main",
        kind: "visual",
        clips: [{ ...text, props: { text: "Hi", font: "f" } }],
      },
    ]);
    const dir = project({
      ...doc,
      assets: [{ id: "f", type: "font", path: "assets/fonts/Inter-Bold.ttf" }],
    });
    vi.stubEnv("KINETIC_SLOW_IO", String(Math.max(slow, COPY_SLOW)));
    const a = await openTimeline(dir).finally(() => vi.unstubAllEnvs());
    await run(a, "window.show.inspector");
    await a.ui(`window.__kineticTest.selection.set({ clips: ["c"], keyframes: [] })`);
    await a.waitFor(`!!${S} && ${LABELS}.includes("Anton")`);
    const shown = `${S}.selectedOptions[0].textContent`;

    await clickOn(a, FIELD);
    await a.waitFor(OPEN);
    await clickOn(a, option("Anton"));
    await a.waitFor(`!${OPEN} && ${shown} === "Anton"`);
    expect(await a.ui(FONT)).toBe("assets/fonts/Inter-Bold.ttf");
    await clickOn(a, FIELD);
    await a.waitFor(OPEN);
    await clickOn(a, option("Inter-Bold.ttf"));
    await a.waitFor(`!${OPEN} && ${shown} === "Inter-Bold.ttf"`);

    // the copy ends, and the clip and the History stay as they were
    await a.whenSettled(INPUT_WAIT_MS + slowWritesMs(3, Math.max(slow, COPY_SLOW)));
    expect(files(dir)).toContain("Anton-Regular.ttf");
    expect(await a.ui(`${DOC}.assets.length`)).toBe(1);
    expect(await a.ui(shown)).toBe("Inter-Bold.ttf");
    expect(await a.ui("window.__kineticTest.history.entries().length")).toBe(0);
  });

  it("by the keyboard alone, its keys no shortcuts while the list is open", {
    timeout: INTEGRATION_TIMEOUT_MS + slowWritesMs(5, slow),
  }, async () => {
    const { a, dir } = await withText();
    const at = `document.activeElement.textContent`;
    await tabInto(a, FIELD);
    press(a, "Space");
    await a.waitFor(OPEN);
    await a.waitFor(`${at} === "Inter-Bold.ttf"`);
    // Esc closes it with nothing chosen
    press(a, "Down");
    await a.waitFor(`${at} === "Inter Regular"`);
    press(a, "Escape");
    await a.waitFor(`!${OPEN} && document.activeElement === ${S}`);
    expect(files(dir)).toEqual(INTER);

    // letters look for a name: T adds no clip, Space plays nothing
    press(a, "Space");
    await a.waitFor(OPEN);
    await a.waitFor(`${at} === "Inter-Bold.ttf"`);
    press(a, "p");
    await a.waitFor(`${at} === "Pacifico"`);
    press(a, "Up");
    press(a, "Up");
    await a.waitFor(`${at} === "Anton"`);
    press(a, "Enter");
    await a.waitFor(`${FONT} === "${ANTON}"`, copied);
    await a.waitFor(`!${OPEN} && document.activeElement === ${S}`);
    expect(await a.ui(`[${STORE}.playback.playing, ${STORE}.playback.frame]`)).toEqual([false, 0]);
    expect(await a.ui(`document.querySelectorAll('${TL} [data-clip]').length`)).toBe(1);
  });

  it("offers them all to a text that has no font, with none chosen", async () => {
    const text = { id: "c", component: "Text", from: 0, duration: 60, props: { text: "Hi" } };
    const dir = project(
      timelineProject([{ id: "main", name: "Main", kind: "visual", clips: [text] }]),
    );
    rmSync(join(dir, "assets"), { recursive: true, force: true });
    const a = await openTimeline(dir);
    await run(a, "window.show.inspector");
    await a.ui(`window.__kineticTest.selection.set({ clips: ["c"], keyframes: [] })`);
    await a.waitFor(`!!${S} && ${LABELS}.includes("Anton")`);
    expect(await a.ui(`${S}.value`)).toBe("");
    await clickOn(a, FIELD);
    await a.waitFor(OPEN);
    // only what can be chosen has a row, and no line above the first
    expect(
      await a.ui(`[...${S}.options].filter((o) => o.checkVisibility()).map((o) => o.textContent)`),
    ).toEqual(["Inter Bold", ...STARTERS]);
    expect(await a.ui(`!!${S}.querySelector("hr, .k-select-check")`)).toBe(false);
    await clickOn(a, option("Inter Bold"));
    await a.waitFor(`${FONT} === "assets/fonts/Inter-Bold.ttf"`, copied);
    await ink(a);
    expect(await a.ui(`${STORE}.clipErrors.length`)).toBe(0);
  });

  it("keeps the field and its list inside a narrow Inspector's window", async () => {
    const { a } = await withText(
      [900, 640],
      "A-Font-With-A-Really-Long-File-Name-ExtraBoldItalic.ttf",
    );
    const inside = (await a.ui(`(() => {
      const f = ${S}.getBoundingClientRect();
      const p = document.querySelector('[data-panel-body="inspector"]');
      const r = p.getBoundingClientRect();
      return f.left >= r.left && f.right <= r.right && p.scrollWidth <= p.clientWidth &&
        ${S}.scrollHeight <= ${S}.clientHeight; // the long name on one line
    })()`)) as boolean;
    expect(inside).toBe(true);
    await clickOn(a, FIELD);
    await a.waitFor(OPEN);
    await a.settle();
    const rows = (await a.ui(`[...${S}.options].map((o) => {
      const r = o.getBoundingClientRect();
      const n = o.querySelector(".k-select-name");
      const pic = o.querySelector(".k-assets-pic").getBoundingClientRect().width;
      return { in: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
        h: r.height, pic, cut: n.scrollWidth > n.clientWidth };
    })`)) as { in: boolean; h: number; pic: number; cut: boolean }[];
    for (const r of rows) {
      expect(r.in).toBe(true);
      expect(r.h).toBeGreaterThanOrEqual(24);
    }
    expect(new Set(rows.map((r) => r.pic)).size).toBe(1);
    // only the long file name is cut: no starter's name is
    expect(rows.map((r) => r.cut)).toEqual([true, ...STARTERS.map(() => false)]);
  });
});
