/**
 * Hot reload in the real window: edit the project on disk and the app keeps its frame, keeps the
 * last good preview when a change is broken, and survives its folder being renamed.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyExample } from "../helpers/example.js";
import { INTEGRATION_TIMEOUT_MS, slowWritesMs } from "../helpers/test-timeouts.js";
import {
  type AppHarness,
  EXAMPLE_PROJECT,
  endGpu,
  INPUT_WAIT_MS,
  launchApp,
  OPEN_WAIT_MS,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";
import { previewCanvas, previewPixel } from "./preview-pixel.js";
import { timelineProject } from "./timeline-project.js";

let app: AppHarness | undefined;
const temps: string[] = [];
afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
  for (const d of temps.splice(0)) removeTestDir(d);
});

function exampleCopy(): string {
  const root = mkdtempSync(join(tmpdir(), "kinetic-reload-"));
  temps.push(root);
  return copyExample(join(root, "hello-short"));
}

const STORE = "window.__kineticPreview.store.getState()";
const FRAME = 45;

/** Draws FRAME of the project in the store and returns an FNV hash of its pixels. */
const HASH = `(async () => {
  const { PreviewWorker, load } = window.__kineticPreview;
  const pw = new PreviewWorker({});
  await pw.load(load());
  const { bitmap } = await pw.frame(${FRAME});
  pw.dispose();
  const c = document.createElement("canvas");
  c.width = bitmap.width; c.height = bitmap.height;
  const ctx = c.getContext("2d");
  ctx.drawImage(bitmap, 0, 0);
  const d = new Uint32Array(ctx.getImageData(0, 0, c.width, c.height).data.buffer);
  let h = 2166136261;
  for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 16777619) >>> 0; }
  return h;
})()`;

async function openCopy(): Promise<string> {
  const dir = exampleCopy();
  app = await launchApp({ size: [1280, 800], folder: dir, mode: "hidden" });
  await vi.waitFor(
    async () => expect(await app?.ui(`${STORE}.project?.name`)).toBe("hello-short"),
    {
      timeout: OPEN_WAIT_MS,
    },
  );
  return dir;
}

describe("hot reload", () => {
  it("editing a clip's prop on disk updates the preview on the same frame", async () => {
    const dir = await openCopy();
    await app?.ui(`${STORE}.setFrame(${FRAME})`);
    const before = await app?.ui(HASH);
    const file = join(dir, "project.json");
    await app?.whenSettled(); // nothing of the open is still writing
    const text = readFileSync(file, "utf8");
    expect(text).toContain('"#f5f2eb"');
    writeFileSync(file, text.replaceAll('"#f5f2eb"', '"#22dd55"'));
    await vi.waitFor(
      async () =>
        expect(await app?.ui("window.__kineticTest.output()")).toContain("project.json reloaded"),
      { timeout: INPUT_WAIT_MS },
    );
    // E22: a reload that worked is seen, not toasted; Output has its line
    expect(await app?.ui("window.__kineticTest.toasts()")).not.toContain("project.json reloaded");
    expect(await app?.ui(`${STORE}.playback.frame`)).toBe(FRAME);
    const after = await app?.ui(HASH);
    expect(after).not.toBe(before);
  });

  it("invalid JSON on disk → Live Checks shows json-syntax, preview frame still drawn, title shows errors", async () => {
    const dir = await openCopy();
    await app?.ui(`${STORE}.setFrame(${FRAME})`);
    const before = await app?.ui(HASH);
    await app?.whenSettled(); // nothing of the open is still writing
    const original = readFileSync(join(dir, "project.json"), "utf8");
    writeFileSync(join(dir, "project.json"), '{"schemaVersion": 1,');
    await vi.waitFor(
      async () =>
        expect(await app?.ui(`${STORE}.problems.map(p => p.code)`)).toContain("json-syntax"),
      { timeout: INPUT_WAIT_MS },
    );
    await vi.waitFor(
      async () => expect(await app?.title()).toBe("hello-short (Errors) – Kinetic"),
      { timeout: INPUT_WAIT_MS },
    );
    expect(await app?.ui(`${STORE}.project !== null`)).toBe(true);
    expect(await app?.ui(`${STORE}.playback.frame`)).toBe(FRAME);
    expect(await app?.ui(HASH)).toBe(before);
    // Fixing the file clears the problem and the title.
    writeFileSync(join(dir, "project.json"), original);
    await vi.waitFor(async () => expect(await app?.title()).toBe("hello-short – Kinetic"), {
      timeout: INPUT_WAIT_MS,
    });
  });

  it("renaming the project folder → problem 'Project folder is gone.', preview stays, File → Open works", async () => {
    const dir = await openCopy();
    await app?.ui(`${STORE}.setFrame(${FRAME})`);
    const before = await app?.ui(HASH);
    await app?.moveFolder(dir, `${dir}-renamed`);
    await vi.waitFor(
      async () =>
        expect(await app?.ui(`${STORE}.problems.map(p => p.code)`)).toContain(
          "project-folder-gone",
        ),
      { timeout: INPUT_WAIT_MS },
    );
    expect(await app?.ui(`${STORE}.problems.map(p => p.message)`)).toContain(
      "Project folder is missing.",
    );
    expect(await app?.ui(`${STORE}.project !== null`)).toBe(true);
    expect(await app?.ui(HASH)).toBe(before);
    expect(await app?.ui("!document.querySelector('[data-start-screen]')")).toBe(true);
    // Opening a project still works.
    const r = await app?.ui(`window.kinetic.project.open(${JSON.stringify(EXAMPLE_PROJECT)})`);
    expect(r).toEqual({ ok: true });
    await vi.waitFor(
      async () =>
        expect(await app?.ui(`${STORE}.problems.map(p => p.code)`)).not.toContain(
          "project-folder-gone",
        ),
      { timeout: INPUT_WAIT_MS },
    );
  });
});

/** Draws the picture, then tells through its clip error how often this code was loaded, how many
    pictures the worker has decoded so far, how wide this one is, whether its own WebGL context works
    (0 too where there is no WebGL) and how often it was drawn. */
const COUNTS = `import { defineComponent } from "kinetic";
const g = globalThis as any;
g.loads = (g.loads ?? 0) + 1;
g.draws ??= 0;
if (g.decodes === undefined) {
  g.decodes = 0;
  const decode = g.createImageBitmap;
  g.createImageBitmap = (...given: unknown[]) => {
    g.decodes++;
    return decode.apply(g, given);
  };
}
const canvas = new OffscreenCanvas(8, 8);
let gl: any;
export default defineComponent({
  name: "Counts",
  props: {},
  draw(ctx, _props, _time, h) {
    gl ??= canvas.getContext("webgl");
    const webgl = gl && !gl.isContextLost() ? 1 : 0;
    const picture = h.image("pic");
    ctx.drawImage(picture, 0, 0);
    const told = { load: g.loads, decoded: g.decodes, wide: picture.width, webgl, drawn: ++g.draws };
    throw new Error(Object.entries(told).map((t) => t.join(" ")).join(", ") + ";");
  },
});
`;
const slow = Number(process.env.KINETIC_SLOW_IO || 0);
const EDITS = 6;

const told = (what: string) =>
  `Number(${STORE}.clipErrors[0]?.message.match(/${what} (\\d+)/)?.[1] ?? -1)`;
const edits = { timeoutMs: INPUT_WAIT_MS + slowWritesMs(EDITS, slow) };

/** A picture of one opaque green. */
const png = (width: number, height = 8) => {
  const picture = new PNG({ width, height });
  for (let i = 0; i < picture.data.length; i += 4) picture.data.set([0, 255, 0, 255], i);
  return PNG.sync.write(picture);
};

/** Opens a project with this picture as `pic`, an empty track, the Counts clip and `above` it. */
const openPicture = (picture: Buffer, above: Record<string, unknown>[] = []) =>
  openCounting({ id: "pic", type: "image", path: "assets/pic.png" }, picture, COUNTS, above);

/** The picture as a clip above Counts, whose error placeholder fills the frame. */
const photo = (modifiers: Record<string, unknown>[] = []) => ({
  id: "photo",
  name: "Photo",
  kind: "visual",
  clips: [
    { id: "p", component: "Image", from: 0, duration: 600, props: { asset: "pic" }, modifiers },
  ],
});
const PHOTO_SEEN = `${previewPixel(540, 960)}.join() === "0,255,0,255"`;

async function openCounting(
  asset: { id: string; type: string; path: string },
  bytes: Buffer,
  code: string,
  above: Record<string, unknown>[] = [],
) {
  const dir = mkdtempSync(join(tmpdir(), "kinetic-pictures-"));
  temps.push(dir);
  const file = join(dir, asset.path);
  mkdirSync(join(dir, "assets"));
  mkdirSync(join(dir, "components"));
  writeFileSync(file, bytes);
  writeFileSync(join(dir, "components", "Counts.ts"), code);
  const clip = { id: "c", component: "Counts", from: 0, duration: 600, props: {} };
  const doc = {
    ...timelineProject([
      { id: "low", name: "Low", kind: "visual", clips: [] },
      { id: "top", name: "Top", kind: "visual", clips: [clip] },
      ...above,
    ]),
    assets: [asset],
  };
  writeFileSync(join(dir, "project.json"), JSON.stringify(doc, null, 2));
  const a = await launchApp({ size: [1280, 800], folder: dir });
  app = a;
  return { a, dir, file };
}

/** Adds `n` clips without waiting between them, then waits for main's own reload as well. */
async function edit(a: AppHarness, n: number, from: number) {
  const calls = Array.from({ length: n }, (_, i) => ({
    type: "addClip",
    payload: {
      track: "low",
      clip: { component: "Rect", from: from + i * 10, duration: 10, props: {} },
    },
  }));
  await a.ui(`(window.__assets = ${STORE}.project.load.assets, 0)`);
  const done = await a.ui(`Promise.all(${JSON.stringify(calls)}.map((call) =>
    window.__kineticTest.history.applyBatch([call], { by: "you" })))`);
  expect(done).toEqual(Array(n).fill(true));
  await a.waitFor(`${STORE}.project.load.assets !== window.__assets`, {
    ...edits,
    label: "main read the project again",
  });
  await a.whenSettled(edits.timeoutMs);
}

/** Ends the GPU process and waits until a canvas like the app's own (gpu-back.ts) heard of the next
    one, and for what the app asked its worker for then. At most twice in one app: after the third
    end Chromium gives no WebGL any more, or ends the app (app-harness.test.ts). */
async function loseGpu(a: AppHarness) {
  await a.ui(`(() => {
    const c = (window.__hears = document.createElement("canvas"));
    c.getContext("2d").fillRect(0, 0, 1, 1);
    c.addEventListener("contextrestored", () => { window.__hears = null; });
  })(), 0`);
  await endGpu(a);
  await a.waitFor("window.__hears === null", { label: "the page heard of the loss" });
  await a.whenSettled();
}

/** Tells, as COUNTS does, which `version` of this code drew, how often the worker loaded any, how many
    fonts it has registered and how wide a word is in the project's. */
const TYPE = (version: number) => `import { defineComponent } from "kinetic";
const g = globalThis as any;
g.loads = (g.loads ?? 0) + 1;
g.draws ??= 0;
export default defineComponent({
  name: "Counts",
  props: {},
  draw(ctx, _props, _time, h) {
    ctx.font = "100px " + h.font("brand");
    const wide = Math.round(ctx.measureText("Kinetic").width);
    const told = { version: ${version}, load: g.loads, fonts: g.fonts.size, wide, drawn: ++g.draws };
    throw new Error(Object.entries(told).map((t) => t.join(" ")).join(", ") + ";");
  },
});
`;
/** The test font, and one with letters twice as wide: the same with half the units to an em. */
const FONT = readFileSync(new URL("../fixtures/fonts/Inter-Bold.ttf", import.meta.url));
const wideFont = () => {
  const font = Buffer.from(FONT);
  const head = font.readUInt32BE(font.indexOf("head", 12, "latin1") + 8);
  font.writeUInt16BE(font.readUInt16BE(head + 18) / 2, head + 18);
  return font;
};

describe("what the Preview's worker keeps over edits", () => {
  it("a font is registered once and code is loaded once over edits; a replaced font, new code and their undo show at once", {
    timeout: INTEGRATION_TIMEOUT_MS + slowWritesMs(2 * EDITS + 6, slow),
  }, async () => {
    const asset = { id: "brand", type: "font", path: "assets/brand.ttf" };
    const { a, dir, file } = await openCounting(asset, FONT, TYPE(1));
    await a.waitFor(`${told("version")} === 1`, { timeoutMs: OPEN_WAIT_MS });
    await a.whenSettled();
    const now = async () => ({
      version: await a.ui(told("version")),
      load: await a.ui(told("load")),
      fonts: await a.ui(told("fonts")),
      wide: await a.ui(told("wide")),
    });
    const first = await now();
    expect(first).toMatchObject({ load: 1, fonts: 1 });
    const wide = first.wide as number;
    // the fallback font's width would be another one
    expect(wide).toBeGreaterThan(100);

    const drawn = (await a.ui(told("drawn"))) as number;
    await edit(a, EDITS, 0);
    expect(await a.ui(told("drawn"))).toBeGreaterThan(drawn);
    expect(await now()).toEqual(first);

    // put there whole, so no half-written one is read
    const replace = async (at: string, bytes: string | Buffer) => {
      writeFileSync(join(dir, "next"), bytes);
      await a.moveFolder(join(dir, "next"), at); // a file moves by the same rules
    };
    const code = join(dir, "components", "Counts.ts");
    await replace(file, wideFont());
    await a.waitFor(`Math.abs(${told("wide")} - ${2 * wide}) < 3`, {
      ...edits,
      label: "the new font",
    });
    await a.whenSettled();
    expect(await now()).toMatchObject({ version: 1, load: 2, fonts: 1 });
    await edit(a, 1, 300);
    expect(await now()).toMatchObject({ version: 1, load: 2, fonts: 1 });
    await replace(file, FONT);
    await a.waitFor(`${told("wide")} === ${wide}`, { ...edits, label: "the first font again" });

    await replace(code, TYPE(2));
    await a.waitFor(`${told("version")} === 2`, { ...edits, label: "the new code" });
    expect(await now()).toMatchObject({ fonts: 1, wide });
    await replace(code, TYPE(1));
    await a.waitFor(`${told("version")} === 1`, { ...edits, label: "the first code again" });
    await a.whenSettled();
    await edit(a, 1, 400);
    expect(await now()).toMatchObject({ version: 1, fonts: 1, wide });
  });

  it("a picture is decoded once over a fast series of edits, and again when its file is replaced", {
    timeout: INTEGRATION_TIMEOUT_MS + slowWritesMs(EDITS + 2, slow),
  }, async () => {
    const { a, dir, file } = await openPicture(png(64));
    await a.waitFor(`${told("wide")} === 64`, { timeoutMs: OPEN_WAIT_MS });
    await a.whenSettled();
    const first = (await a.ui(told("drawn"))) as number;
    expect(await a.ui(told("decoded"))).toBe(1);

    await edit(a, EDITS, 0);
    expect(await a.ui(told("drawn"))).toBeGreaterThan(first);
    expect(await a.ui(told("load")), "the components' code is loaded once").toBe(1);
    expect(await a.ui(told("decoded"))).toBe(1);
    expect(await a.ui(told("wide"))).toBe(64);

    // the same name, another picture; put there whole, so no half-written one is read
    writeFileSync(join(dir, "next.png"), png(32));
    await a.moveFolder(join(dir, "next.png"), file); // a file moves by the same rules
    await a.waitFor(`${told("wide")} === 32`, { ...edits, label: "the new picture is drawn" });
    expect(await a.ui(told("decoded"))).toBe(2);
    await edit(a, 1, 300);
    expect(await a.ui(told("decoded"))).toBe(2);
  });

  // Chromium decodes a file into ordinary memory, not the GPU's: the kept picture outlasts it. The
  // frame on the canvas doesn't, so the Preview draws it again (gpu-back.ts). Nor does a context of
  // the component's own, so its code is loaded again too, once.
  // A modifier draws the clip on a canvas of its own, which the ended process takes along too.
  it.each([
    ["plain", []],
    ["with a shadow", [{ id: "m", type: "Shadow", props: {} }]],
  ])(
    "the Preview draws its frame again once an ended GPU process is back, with the kept picture (%s)",
    {
      timeout: INTEGRATION_TIMEOUT_MS + slowWritesMs(1, slow),
    },
    async (_name, modifiers) => {
      const { a } = await openPicture(png(400, 400), [photo(modifiers)]);
      await a.waitFor(PHOTO_SEEN, { timeoutMs: OPEN_WAIT_MS, label: "the picture at first" });
      await a.whenSettled();
      const loads = (await a.ui(told("load"))) as number;
      const draws = (await a.ui(told("drawn"))) as number;
      const webgl = await a.ui(told("webgl"));

      await endGpu(a);
      // the canvas can still hold the old picture here, so the new draw is counted: its answer
      // replaces the picture before the count is told
      await a.waitFor(`${told("drawn")} > ${draws}`, {
        label: "the frame drawn again, with nothing asked for",
      });
      await a.waitFor(PHOTO_SEEN, { label: "the picture back on screen" });
      expect([await a.ui(told("load")), await a.ui(told("webgl"))]).toEqual([loads + 1, webgl]);

      // lost once more on this frame: its load or drawing may be why, so it isn't drawn by itself
      const drawn = await a.ui(told("drawn"));
      await loseGpu(a);
      expect(await a.ui(told("drawn"))).toBe(drawn);

      await a.ui(`${STORE}.setFrame(1)`);
      await a.whenSettled();
      expect(await a.ui(`${previewCanvas}.dataset.shown`)).toBe("1");
      expect(await a.ui(PHOTO_SEEN), "the picture in a new frame, before any edit").toBe(true);
      expect([await a.ui(told("load")), await a.ui(told("webgl"))]).toEqual([loads + 2, webgl]);

      const again = (await a.ui(told("drawn"))) as number;
      await edit(a, 1, 0);
      expect(await a.ui(told("drawn"))).toBeGreaterThan(again);
      expect([await a.ui(told("load")), await a.ui(told("webgl"))]).toEqual([loads + 2, webgl]);
      expect(await a.ui(told("decoded"))).toBe(1);
      await a.waitFor(PHOTO_SEEN, { label: "the picture after an edit" });
    },
  );

  it("a change of layout loads nothing again, though the Preview gets a new canvas", {
    timeout: INTEGRATION_TIMEOUT_MS + slowWritesMs(3, slow),
  }, async () => {
    const { a } = await openPicture(png(64));
    await a.waitFor(`${told("load")} === 1`, { timeoutMs: OPEN_WAIT_MS });
    await a.whenSettled();
    const loads: unknown[] = [];
    for (const id of ["layout.preset.Compact", "layout.toggleFocus", "layout.toggleFocus"]) {
      await a.ui(`(window.__canvas = ${previewCanvas}, 0)`);
      await a.ui(`window.__kineticTest.api.runCommand("${id}").then(() => 0)`);
      await a.waitFor(
        `${previewCanvas}?.dataset.shown === "0" && ${previewCanvas} !== window.__canvas`,
        { label: `the frame on a new canvas after ${id}` },
      );
      await edit(a, 1, loads.length * 10); // what was forgotten comes with the next load
      loads.push(await a.ui(told("load")));
    }
    expect(loads).toEqual([1, 1, 1]);
  });

  it("a GPU process lost while the Preview is closed, and again on the same frame: the picture is right both times without an edit", {
    timeout: INTEGRATION_TIMEOUT_MS + slowWritesMs(1, slow),
  }, async () => {
    const { a } = await openPicture(png(400, 400), [photo()]);
    await a.waitFor(PHOTO_SEEN, { timeoutMs: OPEN_WAIT_MS, label: "the picture at first" });
    await a.whenSettled();
    const now = async () => ({
      seen: await a.ui(PHOTO_SEEN),
      load: await a.ui(told("load")),
      webgl: await a.ui(told("webgl")),
    });
    const first = await now();
    expect(first).toMatchObject({ seen: true, load: 1 });

    await a.ui('(window.__kineticLayout.closePanel("preview"), 0)');
    await a.waitFor(`!${previewCanvas}`, { label: "the Preview closed" });
    await loseGpu(a);
    await a.ui('(window.__kineticLayout.showPanel("preview"), 0)');
    await a.waitFor(`${previewCanvas}?.dataset.shown === "0"`, { label: "the Preview open again" });
    await a.whenSettled();
    expect(await now()).toEqual({ ...first, load: 2 });

    // opening the Preview drew the frame, no loss did: so it is still drawn by itself once
    await loseGpu(a);
    await a.waitFor(`${told("load")} === 3`, { label: "the frame drawn again by itself" });
    expect(await now()).toEqual({ ...first, load: 3 });
  });
});
