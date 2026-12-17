/**
 * One render path: the preview worker in the UI window draws frame N with exactly the pixels
 * `kinetic render-frame` writes (both run the same render-worker module). And the Preview's zoom
 * and pan on the kit Viewport in the real window: Ctrl+wheel zooms around the pointer, the wheel
 * pans, a drag pans and Esc puts it back, double-click fits, and none of it moves the chrome.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import { afterAll, describe, expect, it } from "vitest";
import { type AppHarness, EXAMPLE_PROJECT, launchApp, press } from "./app-harness.js";
import { buildOnce, removeTestDir } from "./electron-harness.js";

const desktopDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const tmpRoot = mkdtempSync(join(tmpdir(), "kinetic-preview-"));
const FRAME = 120;

let app: AppHarness | undefined;
let live: AppHarness | undefined;
afterAll(async () => {
  await app?.quit("cleanup");
  await live?.quit("cleanup");
  removeTestDir(tmpRoot);
});

/** Runs `kinetic render-frame` and returns the decoded PNG. */
async function renderFrameCli(frame: number): Promise<PNG> {
  buildOnce();
  const out = join(tmpRoot, `frame-${frame}.png`);
  const electron = createRequire(import.meta.url)("electron") as unknown as string;
  const child = spawn(
    electron,
    [
      join(desktopDir, "dist", "main.cjs"),
      "render-frame",
      EXAMPLE_PROJECT,
      "--frame",
      String(frame),
      "--out",
      out,
    ],
    {
      cwd: tmpRoot,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, KINETIC_DIAGNOSTICS_DIR: join(tmpRoot, "diagnostics") },
    },
  );
  let stderr = "";
  child.stderr.on("data", (d: Buffer) => {
    stderr += d.toString();
  });
  const code = await new Promise<number | null>((r) => child.on("close", r));
  expect(code, stderr).toBe(0);
  return PNG.sync.read(readFileSync(out));
}

describe("preview render path", () => {
  it(`preview frame ${FRAME} of hello-short is pixel-identical to render-frame ${FRAME}`, async () => {
    const expected = await renderFrameCli(FRAME);
    // hidden, not off-screen: off-screen windows draw canvas text with other anti-aliasing
    app = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT, mode: "hidden" });
    const r = (await app.ui(`(async () => {
      const { PreviewWorker, load } = window.__kineticPreview;
      const pw = new PreviewWorker({});
      const { problems } = await pw.load(load());
      const { bitmap, clipErrors } = await pw.frame(${FRAME});
      pw.dispose();
      const c = document.createElement("canvas");
      c.width = bitmap.width;
      c.height = bitmap.height;
      const ctx = c.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(bitmap, 0, 0);
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      const url = await new Promise((res) => {
        const fr = new FileReader();
        fr.onload = () => res(fr.result);
        fr.readAsDataURL(new Blob([data]));
      });
      return { width: c.width, height: c.height, problems, clipErrors, b64: url.slice(url.indexOf(",") + 1) };
    })()`)) as {
      width: number;
      height: number;
      problems: unknown[];
      clipErrors: unknown[];
      b64: string;
    };
    expect(r.problems).toEqual([]);
    expect(r.clipErrors).toEqual([]);
    expect([r.width, r.height]).toEqual([expected.width, expected.height]);
    const actual = Buffer.from(r.b64, "base64");
    expect(actual.length).toBe(expected.data.length);
    let differing = 0;
    for (let i = 0; i < actual.length; i += 4) {
      if (
        actual[i] !== expected.data[i] ||
        actual[i + 1] !== expected.data[i + 1] ||
        actual[i + 2] !== expected.data[i + 2] ||
        actual[i + 3] !== expected.data[i + 3]
      )
        differing++;
    }
    expect(differing).toBe(0);
  });
});

/** The picture's box, the panel's transport and the store's zoom, in CSS pixels. */
const LOOK = `(() => {
  const r = (el) => { const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };
  const stage = document.querySelector("[data-preview-canvas]");
  return {
    stage: r(stage),
    port: r(document.querySelector("[data-panel-body=preview] [data-viewport]")),
    transport: r(document.querySelector("[data-panel-body=preview] [data-transport-bar]")),
    zoom: window.__kineticPreview.store.getState().view.zoom,
    video: [stage.width, stage.height],
  };
})()`;
type Box = { x: number; y: number; w: number; h: number };
type Look = {
  stage: Box;
  port: Box;
  transport: Box;
  zoom: "fit" | number;
  video: [number, number];
};

describe("preview zoom and pan (kit Viewport)", () => {
  it("Ctrl+wheel zooms around the pointer, the wheel pans, a drag pans, Esc and double-click", async () => {
    live = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
    const a = live;
    await a.waitFor(
      `document.querySelector("[data-preview-canvas]")?.getBoundingClientRect().width > 0`,
    );
    await a.whenSettled();
    const k = await a.zoom();
    const look = async () => (await a.ui(LOOK)) as Look;
    const win = (p: { x: number; y: number }): [number, number] => [
      Math.round(p.x * k),
      Math.round(p.y * k),
    ];
    const at = await look();
    expect(at.zoom).toBe("fit");

    // a point on the picture, off its centre, in whole window pixels (as the input lands)
    const [wx, wy] = win({ x: at.stage.x + at.stage.w * 0.3, y: at.stage.y + at.stage.h * 0.4 });
    // enough notches that the picture outgrows the panel both ways (smaller, it is centred)
    // one at a time: the page may merge notches sent together, and each event is one step at most
    for (let i = 0; i < 8; i++) {
      a.input({ type: "mouseWheel", x: wx, y: wy, deltaX: 0, deltaY: 120, modifiers: ["control"] });
      await a.settle();
    }
    const big = await look();
    expect(typeof big.zoom).toBe("number");
    expect(big.stage.w).toBeGreaterThan(big.port.w);
    expect(big.stage.h).toBeGreaterThan(big.port.h);
    // now each notch keeps the video pixel under the pointer where it is
    const [px, py] = win({ x: big.port.x + big.port.w * 0.7, y: big.port.y + big.port.h * 0.35 });
    const p = { x: px / k, y: py / k };
    const c = { x: (p.x - big.stage.x) / big.stage.w, y: (p.y - big.stage.y) / big.stage.h };
    for (let i = 0; i < 2; i++) {
      a.input({ type: "mouseWheel", x: px, y: py, deltaX: 0, deltaY: 120, modifiers: ["control"] });
      await a.settle();
    }
    const zoomed = await look();
    expect(zoomed.stage.w).toBeGreaterThan(big.stage.w * 1.4);
    const back = {
      x: zoomed.stage.x + c.x * zoomed.stage.w,
      y: zoomed.stage.y + c.y * zoomed.stage.h,
    };
    // The maths holds it within 0.5 px (viewport.test.ts). On screen the picture's size is whole
    // pixels and its place snaps to device pixels, up to half a pixel each, in both looks, and
    // the first look's error grows with the zoom: 2 px here (a broken anchor is off by tens).
    expect(Math.abs(back.x - p.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(back.y - p.y)).toBeLessThanOrEqual(2);
    // no content shift: zooming moves nothing but the picture
    expect(zoomed.port).toEqual(at.port);
    expect(zoomed.transport).toEqual(at.transport);

    // a plain wheel (a two-finger scroll) pans and leaves the zoom
    a.input({ type: "mouseWheel", x: wx, y: wy, deltaX: -40, deltaY: -30 });
    await a.settle();
    const panned = await look();
    expect(panned.zoom).toBe(zoomed.zoom);
    expect(panned.stage.w).toBe(zoomed.stage.w);
    expect(panned.stage.x !== zoomed.stage.x || panned.stage.y !== zoomed.stage.y).toBe(true);

    // a drag pans while held; Esc puts it back where the drag started
    a.press([wx, wy]);
    a.moveHeld([wx + 60, wy + 40], { steps: 4 });
    await a.settle();
    const dragging = await look();
    expect(dragging.stage.x).toBeCloseTo(panned.stage.x + 60 / k, 0);
    press(a, "Escape");
    await a.settle();
    a.release([wx + 60, wy + 40]);
    await a.settle();
    const cancelled = await look();
    expect([cancelled.stage.x, cancelled.stage.y]).toEqual([panned.stage.x, panned.stage.y]);

    // a released drag keeps its pan
    await a.drag([wx, wy], [wx - 50, wy - 20]);
    const kept = await look();
    expect(kept.stage.x).toBeCloseTo(panned.stage.x - 50 / k, 0);

    // the middle button drags to pan too
    // raw-click: a middle-button press on the stage, then a drag
    a.input({ type: "mouseDown", x: wx, y: wy, button: "middle", clickCount: 1 });
    a.input({ type: "mouseMove", x: wx + 30, y: wy, modifiers: ["middlebuttondown"] });
    a.input({ type: "mouseMove", x: wx + 40, y: wy + 10, modifiers: ["middlebuttondown"] });
    a.input({ type: "mouseUp", x: wx + 40, y: wy + 10, button: "middle", clickCount: 1 });
    await a.settle();
    const middle = await look();
    expect(middle.stage.x).toBeCloseTo(kept.stage.x + 40 / k, 0);
    expect(middle.stage.y).toBeCloseTo(kept.stage.y + 10 / k, 0);

    // an inner part inside [data-viewport-nodrag] keeps its presses: no pan, no Fit
    await a.ui(`(() => {
      const d = document.createElement("div");
      d.dataset.viewportNodrag = "";
      d.dataset.testNodrag = "";
      d.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%";
      document.querySelector("[data-preview-canvas]").parentElement.append(d);
      return 0;
    })()`);
    await a.drag([wx, wy], [wx + 70, wy + 30]);
    for (const n of [1, 2]) {
      // raw-click: clicks on the stage at a measured point, over an overlay the test adds
      a.input({ type: "mouseDown", x: wx, y: wy, button: "left", clickCount: n });
      a.input({ type: "mouseUp", x: wx, y: wy, button: "left", clickCount: n });
    }
    await a.settle();
    const kept2 = await look();
    expect(kept2.zoom).toBe(middle.zoom);
    expect([kept2.stage.x, kept2.stage.y]).toEqual([middle.stage.x, middle.stage.y]);
    await a.ui(`(document.querySelector("[data-test-nodrag]").remove(), 0)`);

    // double-click goes back to Fit, the picture where it was at the start
    // raw-click: a click and a double click on the stage at a measured point
    a.input({ type: "mouseDown", x: wx, y: wy, button: "left", clickCount: 1 });
    a.input({ type: "mouseUp", x: wx, y: wy, button: "left", clickCount: 1 });
    // raw-click: the second click of a double click at the same point
    a.input({ type: "mouseDown", x: wx, y: wy, button: "left", clickCount: 2 });
    a.input({ type: "mouseUp", x: wx, y: wy, button: "left", clickCount: 2 });
    await a.settle();
    const fitted = await look();
    expect(fitted.zoom).toBe("fit");
    expect(fitted.stage).toEqual(at.stage);
    expect(await a.errors()).toEqual([]);
  });

  // WCAG 2.1.1 / 2.5.7: everything the pointer does, the keyboard does through View commands
  it("a keyboard-only user zooms with = and - and reaches every corner at 400% (Ctrl+arrows)", async () => {
    live ??= await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
    const a = live;
    await a.waitFor(
      `document.querySelector("[data-preview-canvas]")?.getBoundingClientRect().width > 0`,
    );
    const look = async () => (await a.ui(LOOK)) as Look;
    const key = (keyCode: string, modifiers: ("control" | "shift")[] = []) =>
      press(a, keyCode, modifiers);
    // nothing focused that takes keys: the keys are the app's
    await a.ui(`(document.activeElement?.blur?.(), 0)`);
    await a.ui(`(window.__kineticPreview.store.getState().setZoom("fit"), 0)`);
    await a.settle();
    const fit = await look();

    // in Fit there is nothing to pan to: Ctrl+arrows leave Fit and the centre alone
    key("Right", ["control"]);
    key("Down", ["control", "shift"]);
    await a.settle();
    expect(await a.ui("window.__kineticPreview.store.getState().view.zoom")).toBe("fit");
    expect(await a.ui("window.__kineticPreview.store.getState().view.center")).toBeNull();
    expect((await look()).stage).toEqual(fit.stage);

    // = zooms in one notch at the centre, - back out
    key("=");
    await a.settle();
    const zin = await look();
    expect(typeof zin.zoom).toBe("number");
    expect(zin.stage.w / fit.stage.w).toBeCloseTo(Math.exp(0.25), 1);
    key("-");
    await a.settle();
    expect((await look()).stage.w).toBeCloseTo(fit.stage.w, -1);

    await a.ui(`(window.__kineticPreview.store.getState().setZoom(4), 0)`);
    await a.settle();
    const big = await look();
    expect(big.stage.w).toBeGreaterThan(big.port.w * 2);

    // one Ctrl+arrow is a quarter of the panel
    key("Right", ["control"]);
    await a.settle();
    const quarter = await look();
    // within a pixel: the place snaps to device pixels
    expect(Math.abs(quarter.stage.x - (big.stage.x - big.port.w / 4))).toBeLessThanOrEqual(1);

    // Ctrl+Shift+arrows a whole panel at a time, until each corner is in view
    const corner = async (h: "Left" | "Right", v: "Up" | "Down") => {
      // a 9:16 picture at 400% is about 19 panels tall here
      for (let i = 0; i < 30; i++) {
        key(h, ["control", "shift"]);
        key(v, ["control", "shift"]);
      }
      await a.settle();
      const c = await look();
      const edgeX =
        h === "Left" ? c.stage.x - c.port.x : c.stage.x + c.stage.w - (c.port.x + c.port.w);
      const edgeY =
        v === "Up" ? c.stage.y - c.port.y : c.stage.y + c.stage.h - (c.port.y + c.port.h);
      expect(Math.abs(edgeX), `${h} ${v}`).toBeLessThanOrEqual(1);
      expect(Math.abs(edgeY), `${h} ${v}`).toBeLessThanOrEqual(1);
      expect(c.zoom).toBe(4);
    };
    await corner("Left", "Up");
    await corner("Right", "Up");
    await corner("Right", "Down");
    await corner("Left", "Down");
    expect(await a.errors()).toEqual([]);
  });
});
