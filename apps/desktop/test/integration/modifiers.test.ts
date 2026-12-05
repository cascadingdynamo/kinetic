/**
 * Modifiers through the real render path (RenderHost → worker): disabled ones draw nothing,
 * frames stay opaque, and effects see the parts of a clip just outside the frame.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Driver, startDriver } from "./electron-harness.js";
import { fixtureWithFont } from "./fixture-with-font.js";
import { inkRect, px } from "./png-measure.js";

interface Rendered {
  png: string;
  problems: unknown[];
  clipErrors: unknown[];
  bounds: Record<string, { x: number; y: number; width: number; height: number } | null>;
}

const modifiersFixture = fixtureWithFont("modifiers");
let d: Driver;
beforeAll(async () => {
  d = await startDriver();
});
afterAll(async () => {
  await d?.quit();
  modifiersFixture.dispose();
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
    for (const frame of [5, 15, 25, 35, 45, 55]) {
      const r = await d.call<Rendered>({ cmd: "render", dir: modifiersFixture.dir, frame });
      const png = PNG.sync.read(Buffer.from(r.png, "base64"));
      let clear = 0;
      for (let i = 3; i < png.data.length; i += 4) if (png.data[i] !== 255) clear++;
      expect(clear, `frame ${frame}`).toBe(0);
    }
  });

  it("a Blur on a clip larger than the frame keeps its colour at the frame's edges", async () => {
    // Frame 45: a #3355ff rect 800 × 1200 over the 540 × 960 frame, blurred 30 px. Without
    // margins the blur would fade every edge toward transparent and the background.
    const r = await d.call<Rendered>({ cmd: "render", dir: modifiersFixture.dir, frame: 45 });
    expect(r.clipErrors).toEqual([]);
    const png = PNG.sync.read(Buffer.from(r.png, "base64"));
    const edge: [number, number][] = [];
    for (let x = 0; x < 540; x++) edge.push([x, 0], [x, 959]);
    for (let y = 0; y < 960; y++) edge.push([0, y], [539, y]);
    const off = edge.filter(([x, y]) => {
      const [red = 0, g = 0, b = 0] = px(png, x, y);
      return Math.abs(red - 0x33) > 1 || Math.abs(g - 0x55) > 1 || Math.abs(b - 0xff) > 1;
    });
    expect(
      off.length,
      `first: ${JSON.stringify(off[0])} = ${off[0] ? px(png, ...off[0]) : ""}`,
    ).toBe(0);
  });

  it("a Shadow on a clip half outside the frame matches the same clip drawn whole", async () => {
    // Frame 55: a square centred on the top edge, its shadow 80 px right and down. Its upper
    // half is off-frame, but that half's shadow reaches into the frame. The reference draws the
    // same scene 200 px lower in a frame 400 px taller, so the whole square is on the canvas.
    const r = await d.call<Rendered>({ cmd: "render", dir: modifiersFixture.dir, frame: 55 });
    expect(r.clipErrors).toEqual([]);
    const actual = PNG.sync.read(Buffer.from(r.png, "base64"));
    const fixture = JSON.parse(readFileSync(join(modifiersFixture.dir, "project.json"), "utf8"));
    const clip = fixture.tracks[0].clips.find((c: { id: string }) => c.id === "half-off");
    const tall = {
      ...fixture,
      settings: { ...fixture.settings, height: 1360, durationFrames: 1 },
      tracks: [{ id: "t", name: "T", kind: "visual", clips: [{ ...clip, from: 0, duration: 1 }] }],
    };
    const refDir = join(modifiersFixture.dir, "..", "tall");
    mkdirSync(refDir, { recursive: true });
    writeFileSync(join(refDir, "project.json"), JSON.stringify(tall));
    const ref = await d.call<Rendered>({ cmd: "render", dir: refDir, frame: 0 });
    expect(ref.clipErrors).toEqual([]);
    const whole = PNG.sync.read(Buffer.from(ref.png, "base64"));
    // In the tall frame the anchor (frame centre) is 200 px lower, so the square is too.
    let worst = 0;
    let at = "";
    for (let y = 0; y < 960; y++) {
      for (let x = 0; x < 540; x++) {
        const a = px(actual, x, y);
        const b = px(whole, x, y + 200);
        const diff = Math.max(...a.map((v, c) => Math.abs(v - (b[c] ?? 0))));
        if (diff > worst) {
          worst = diff;
          at = `(${x}, ${y}): ${a} vs ${b}`;
        }
      }
    }
    expect(worst, at).toBeLessThanOrEqual(2);
  });
});
