/**
 * Component bounds and modifiers through the real render path (RenderHost → worker): a
 * component's declared bounds match what it draws, and a disabled modifier draws nothing.
 */
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Driver, startDriver } from "./electron-harness.js";
import { fixtureWithFont } from "./fixture-with-font.js";

const here = dirname(fileURLToPath(import.meta.url));
const example = join(here, "..", "..", "..", "..", "examples", "hello-short");
const modifiersFixture = fixtureWithFont("modifiers");

interface Rendered {
  png: string;
  problems: unknown[];
  clipErrors: unknown[];
  bounds: Record<string, { x: number; y: number; width: number; height: number } | null>;
}

let d: Driver;
let tmp: string;
beforeAll(async () => {
  d = await startDriver();
  tmp = mkdtempSync(join(tmpdir(), "kinetic-bounds-"));
});
afterAll(async () => {
  await d?.quit();
  if (tmp) rmSync(tmp, { recursive: true, force: true });
  modifiersFixture.dispose();
});

/** The smallest rect (pixel edges) holding every pixel `hit` accepts. */
function inkRect(png: PNG, hit: (r: number, g: number, b: number) => boolean) {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const i = (y * png.width + x) * 4;
      if (!hit(png.data[i] ?? 0, png.data[i + 1] ?? 0, png.data[i + 2] ?? 0)) continue;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x + 1);
      y1 = Math.max(y1, y + 1);
    }
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** A project folder in tmp: the example's components and font, and these clips. */
function titleProject(name: string, clips: object[], extraComponents: Record<string, string> = {}) {
  const dir = join(tmp, name);
  cpSync(join(example, "components"), join(dir, "components"), { recursive: true });
  cpSync(join(example, "assets"), join(dir, "assets"), { recursive: true });
  for (const [file, code] of Object.entries(extraComponents)) {
    writeFileSync(join(dir, "components", file), code);
  }
  const project = {
    schemaVersion: 2,
    settings: { width: 1080, height: 1920, fps: 30, durationFrames: 90, background: "#000000" },
    assets: [{ id: "inter", type: "font", path: "assets/fonts/Inter-Bold.ttf" }],
    tracks: clips.map((clip, i) => ({ id: `t${i}`, name: `T${i}`, kind: "visual", clips: [clip] })),
  };
  writeFileSync(join(dir, "project.json"), JSON.stringify(project));
  return dir;
}

const title = (props: object = {}) => ({
  id: "title",
  component: "TitleSlam",
  from: 0,
  duration: 90,
  props: { font: "inter", ...props },
});

// Frame 30: landed (slam 8 + shake 12 frames, squash over), before the exit (frame 76).
const LANDED = 30;

describe("component bounds", () => {
  it("TitleSlam's bounds at its defaults: the title's ink across, its line box down", async () => {
    const dir = titleProject("title", [title()]);
    const r = await d.call<Rendered>({ cmd: "render", dir, frame: LANDED });
    expect(r.problems).toEqual([]);
    expect(r.clipErrors).toEqual([]);
    const b = r.bounds.title;
    if (!b) throw new Error(`no bounds for the title clip: ${JSON.stringify(r.bounds)}`);
    // Every pixel the title touches: it is near-white (#f5f2eb), and the glow behind it never
    // gets above green 21 (accent green 90 at under 0.25 alpha).
    const ink = inkRect(PNG.sync.read(Buffer.from(r.png, "base64")), (_r, g) => g > 30);
    const why = `bounds ${JSON.stringify(b)}, ink ${JSON.stringify(ink)}`;
    // Across: TextMetrics' glyph boxes, a few pixels loose on curved letters (Chromium takes
    // them from the outlines' control points); within 1.5 % of the 330 px type size.
    const slack = 330 * 0.015;
    expect(ink.x - b.x, why).toBeGreaterThanOrEqual(-1);
    expect(ink.x - b.x, why).toBeLessThanOrEqual(slack);
    expect(b.x + b.width - (ink.x + ink.width), why).toBeGreaterThanOrEqual(-1);
    expect(b.x + b.width - (ink.x + ink.width), why).toBeLessThanOrEqual(slack);
    // Down: the font's line box (ascent + descent, about 1.2 em for Inter) around the baseline
    // at 45 % of the height; it holds the ink with room above and below.
    const baseline = 1920 * 0.45;
    expect(b.y, why).toBeLessThan(ink.y);
    expect(b.y + b.height, why).toBeGreaterThan(ink.y + ink.height);
    expect(baseline - b.y, why).toBeGreaterThan(0.85 * 330);
    expect(b.height / 330, why).toBeGreaterThan(1.1);
    expect(b.height / 330, why).toBeLessThan(1.35);
  });

  it("TitleSlam's box keeps its top and height while the title is retyped", async () => {
    const boxes = [];
    for (const [i, text] of ["TOP 5", "ago", "x"].entries()) {
      const dir = titleProject(`retype-${i}`, [title({ title: text })]);
      const r = await d.call<Rendered>({ cmd: "render", dir, frame: LANDED });
      boxes.push(r.bounds.title);
    }
    const [a, ...rest] = boxes;
    for (const b of rest) expect([b?.y, b?.height]).toEqual([a?.y, a?.height]);
  });

  it("a clip that failed to draw has no bounds", async () => {
    const broken = [
      'import { defineComponent } from "kinetic";',
      "export default defineComponent({",
      '  name: "Broken",',
      "  props: {},",
      "  bounds: () => ({ x: 0, y: 0, width: 10, height: 10 }),",
      "  draw() {",
      '    throw new Error("broken on purpose");',
      "  },",
      "});",
      "",
    ].join("\n");
    const dir = titleProject(
      "broken",
      [title(), { ...title(), id: "bad", component: "Broken", props: {} }],
      {
        "Broken.ts": broken,
      },
    );
    const r = await d.call<Rendered>({ cmd: "render", dir, frame: LANDED });
    expect(r.clipErrors).toMatchObject([{ clipId: "bad", kind: "draw-threw" }]);
    expect(Object.keys(r.bounds)).toEqual(["title"]);
  });
});

describe("modifiers", () => {
  it("a disabled modifier draws nothing outside its clip", async () => {
    // The lower square (150..390 × 560..800) has a Shadow and a Blur, both off.
    for (const frame of [5, 15]) {
      const r = await d.call<Rendered>({ cmd: "render", dir: modifiersFixture.dir, frame });
      expect(r.problems).toEqual([]);
      expect(r.clipErrors).toEqual([]);
      expect(r.bounds).toMatchObject({ plain: { x: 150, y: 360, width: 240, height: 240 } });
      const png = PNG.sync.read(Buffer.from(r.png, "base64"));
      const fill = inkRect(png, (red, g, b) => red > 200 && g < 150 && b < 100);
      expect(fill).toEqual({ x: 150, y: 560, width: 240, height: 240 });
      // Below and beside the square: background only (#e8e4dc).
      let off = 0;
      for (let y = 800; y < 960; y++) {
        for (let x = 0; x < 540; x++) {
          const i = (y * 540 + x) * 4;
          if (png.data[i] !== 0xe8 || png.data[i + 1] !== 0xe4 || png.data[i + 2] !== 0xdc) off++;
        }
      }
      expect(off).toBe(0);
    }
  });

  it("every frame stays opaque: no part-transparent row under a clip drawn after a shadow", async () => {
    // Chromium leaves a part-transparent row along the bottom edge of a path drawn after a
    // blurred path shadow on the same canvas. Modifiers draw the clip from a layer, which avoids
    // it; here the shadowed clip is drawn first and a square follows (frame 5).
    for (const frame of [5, 15, 25, 35]) {
      const r = await d.call<Rendered>({ cmd: "render", dir: modifiersFixture.dir, frame });
      const png = PNG.sync.read(Buffer.from(r.png, "base64"));
      let clear = 0;
      for (let i = 3; i < png.data.length; i += 4) if (png.data[i] !== 255) clear++;
      expect(clear, `frame ${frame}`).toBe(0);
    }
  });
});
