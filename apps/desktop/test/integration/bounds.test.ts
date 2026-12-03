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

const here = dirname(fileURLToPath(import.meta.url));
const example = join(here, "..", "..", "..", "..", "examples", "hello-short");
const modifiersFixture = join(here, "..", "fixtures", "modifiers");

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

describe("component bounds", () => {
  it("TitleSlam's bounds at its defaults match the title it draws, within 1 px", async () => {
    // A copy of the example's components and font, with one TitleSlam clip at its defaults.
    const dir = join(tmp, "title");
    cpSync(join(example, "components"), join(dir, "components"), { recursive: true });
    cpSync(join(example, "assets"), join(dir, "assets"), { recursive: true });
    const project = {
      schemaVersion: 2,
      settings: { width: 1080, height: 1920, fps: 30, durationFrames: 90, background: "#000000" },
      assets: [{ id: "inter", type: "font", path: "assets/fonts/Inter-Bold.ttf" }],
      tracks: [
        {
          id: "t",
          name: "Main",
          kind: "visual",
          clips: [
            {
              id: "title",
              component: "TitleSlam",
              from: 0,
              duration: 90,
              props: { font: "inter" },
            },
          ],
        },
      ],
    };
    writeFileSync(join(dir, "project.json"), JSON.stringify(project));
    // Frame 30: landed (slam 8 + shake 12 frames, squash over), before the exit (frame 76).
    const r = await d.call<Rendered>({ cmd: "render", dir, frame: 30 });
    expect(r.problems).toEqual([]);
    expect(r.clipErrors).toEqual([]);
    const b = r.bounds.title;
    if (!b) throw new Error(`no bounds for the title clip: ${JSON.stringify(r.bounds)}`);
    // Every pixel the title touches: it is near-white (#f5f2eb), and the glow behind it never
    // gets above green 21 (accent green 90 at under 0.25 alpha).
    const ink = inkRect(PNG.sync.read(Buffer.from(r.png, "base64")), (_r, g) => g > 30);
    // The bounds come from TextMetrics' glyph boxes, which Chromium takes from the glyph
    // outlines' control points: on curved letters (the O, the 5) they reach a few pixels past
    // the ink. So: the box holds all the ink (1 px for anti-aliasing), and no edge is more than
    // 1.5 % of the 330 px type size (5 px) away from it.
    const slack = 330 * 0.015;
    const edges = {
      left: ink.x - b.x,
      top: ink.y - b.y,
      right: b.x + b.width - (ink.x + ink.width),
      bottom: b.y + b.height - (ink.y + ink.height),
    };
    for (const [edge, gap] of Object.entries(edges)) {
      expect(
        gap,
        `${edge} edge: bounds ${JSON.stringify(b)}, ink ${JSON.stringify(ink)}`,
      ).toBeGreaterThanOrEqual(-1);
      expect(
        gap,
        `${edge} edge: bounds ${JSON.stringify(b)}, ink ${JSON.stringify(ink)}`,
      ).toBeLessThanOrEqual(slack);
    }
  });
});

describe("modifiers", () => {
  it("a disabled modifier draws nothing outside its clip", async () => {
    // The lower square (150..390 × 560..800) has a Shadow and a Blur, both off.
    for (const frame of [5, 15]) {
      const r = await d.call<Rendered>({ cmd: "render", dir: modifiersFixture, frame });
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
});
