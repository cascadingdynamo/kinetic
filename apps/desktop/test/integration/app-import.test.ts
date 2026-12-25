/**
 * Importing in the real window (design 2026-12-21, "One import"): Import Files… with the file
 * dialog's answer, a drop on the Timeline's lanes, below them and outside them (also where more
 * tracks than fit would lie), one refused file among several, Cancel, one Undo, and a project
 * closed in the middle of an import. The copies are held at a gate (`holdWrites`) where a test
 * acts during one. A HEIC photo is one macOS made for the tests (`../fixtures/heic`): 64 x 48,
 * turned, so shown as 48 x 64.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SNAPSHOT_STEPS } from "../../src/main/snapshots.js";
import { flushBoundMs } from "../../src/main/store-flush.js";
import { pngFile, wavFile } from "../helpers/media-files.js";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { wavFile as soundOf } from "../helpers/sound-bytes.js";
import { INTEGRATION_TIMEOUT_MS, slowImportMs, slowWritesMs } from "../helpers/test-timeouts.js";
import {
  type AppHarness,
  clickOn,
  INPUT_WAIT_MS,
  OPEN_WAIT_MS,
  press,
  tabInto,
  typeText,
} from "./app-harness.js";
import { previewPixel } from "./preview-pixel.js";
import { timelineProject } from "./timeline-project.js";
import { STORE, TL, timelineWindows } from "./timeline-window.js";

const slow = Number(process.env.KINETIC_SLOW_IO || 0);
/** For a wait on an import of `files` files and the project write after it. */
const imported = (files: number) => ({
  timeoutMs: INPUT_WAIT_MS + slowImportMs(files, slow) + slowWritesMs(1, slow),
});
/** For a test that imports `files` files in all and makes `writes` project writes. */
const room = (files: number, writes: number) =>
  INTEGRATION_TIMEOUT_MS + slowImportMs(files, slow) + slowWritesMs(writes, slow);

const folders: string[] = [];
// before timelineWindows' own, so it runs after the apps are closed
afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const { project, openTimeline } = timelineWindows();

const DOC = `${STORE}.project.load.project`;
const NO_CLIPS = `${TL} .k-tl-empty`;
const DROP = "!!document.querySelector('[data-drop-overlay]')";
const JOB = "!!document.querySelector('[data-job]')";
const EMPTY = timelineProject([{ id: "main", name: "Main", kind: "visual", clips: [] }]);
const run = (a: AppHarness, id: string) =>
  a.ui(`window.__kineticTest.api.runCommand(${JSON.stringify(id)}).then(() => 0)`);
const toasted = (text: string) => `window.__kineticTest.toasts().includes(${JSON.stringify(text)})`;

/** Files outside every project, by name, which may have folders. */
function outside(files: Record<string, Buffer>): string[] {
  const dir = realTempDir("kinetic-import-window-");
  folders.push(dir);
  return Object.entries(files).map(([name, bytes]) => {
    const at = join(dir, name);
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, bytes);
    return at;
  });
}
/** Everything in the project's folder for `kind`, temporary copies too. */
const copies = (dir: string, kind: "images" | "audio") => {
  const at = join(dir, "assets", kind);
  return existsSync(at) ? readdirSync(at).sort() : [];
};
type Point = { x: number; y: number };
const centreOf = async (a: AppHarness, selector: string) =>
  (await a.ui(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`)) as Point;
/** Drags the files over `at`, until `shows` tells that the page has drawn what that means. */
async function dragOver(a: AppHarness, files: string[], at: Point, shows: string) {
  await a.dragFiles("dragEnter", files, at);
  await a.dragFiles("dragOver", files, at);
  await a.waitFor(shows);
}

describe("importing files", () => {
  it("Import Files… brings in what it can, names the file it can't, and one Undo takes it back", {
    timeout: room(3, 2),
  }, async () => {
    const dir = project(EMPTY);
    const files = outside({
      "photo.png": pngFile(30, 20),
      "notes.txt": Buffer.from("hi"),
      "voice.wav": wavFile(1),
    });
    const a = await openTimeline(dir, false, undefined, files);
    await clickOn(a, {
      js: `[...document.querySelectorAll('${NO_CLIPS} button')].find((b) => b.textContent === "Import Files…")`,
    });
    await a.waitFor(toasted("Imported 2 files"), imported(3));
    expect(
      await a.ui(toasted("Couldn't import notes.txt. Kinetic reads pictures, sounds and fonts.")),
    ).toBe(true);
    const said = (await a.ui(
      `window.__kineticTest.output().filter((x) => x.includes("notes.txt"))`,
    )) as string[];
    expect(said).toHaveLength(1);
    // by name alone: agents can read Output
    expect(said[0]).not.toContain("kinetic-import-window-");

    const paths = `${DOC}.assets.map((x) => x.path)`;
    const added = ["assets/images/photo.png", "assets/audio/voice.wav"];
    expect(await a.ui(paths)).toEqual(added);
    await a.whenSettled();
    const saved = JSON.parse(readFileSync(join(dir, "project.json"), "utf8"));
    expect(saved.assets.map((x: { path: string }) => x.path)).toEqual(added);
    // assets alone: the Timeline is as empty as before
    expect(await a.ui(`!!document.querySelector('${NO_CLIPS}')`)).toBe(true);
    expect(await a.ui("window.__kineticTest.history.entries().length")).toBe(1);

    await run(a, "app.undo");
    await a.waitFor(`${DOC}.assets.length === 0`);
    // the copies are the user's now
    expect(copies(dir, "images")).toEqual(["photo.png"]);
    expect(copies(dir, "audio")).toEqual(["voice.wav"]);
  });

  it("on the lanes they become clips where they are dropped; from the Add menu there, too", {
    timeout: room(4, 3),
  }, async () => {
    const rect = { id: "r", component: "Rect", from: 0, duration: 300, props: {} };
    const track = (id: string, clips: object[]) => ({ id, name: id, kind: "visual", clips });
    const dir = project(timelineProject([track("low", [rect]), track("top", [])], { fps: 60 }));
    const files = outside({
      "one.png": pngFile(30, 20),
      "two.png": pngFile(60, 40),
      "voice.wav": wavFile(1),
    });
    const a = await openTimeline(dir, true, undefined, files.slice(0, 1));
    const before = await a.ui(`JSON.stringify(${DOC}.tracks)`);
    // the middle of the empty lane, and the frame there by the clip on the other one
    const at = (await a.ui(`(() => {
      const r = document.querySelector('${TL} .k-tl-lanes').getBoundingClientRect();
      const h = document.querySelector('${TL} .k-tl-head').getBoundingClientRect().height;
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + h * 1.5) };
    })()`)) as Point;
    const frame = (await a.ui(`(() => {
      const r = document.querySelector('${TL} [data-clip="r"]').getBoundingClientRect();
      return ((${at.x} - r.left) / r.width) * 300;
    })()`)) as number;

    // the lanes show where they would go, so nothing covers them
    await dragOver(a, files, at, `!!document.querySelector('${TL} .k-tl-ghost')`);
    expect(await a.ui(DROP)).toBe(false);
    await a.dragFiles("drop", files, at);
    await a.waitFor(`${DOC}.assets.length === 3`, imported(3));
    await a.whenSettled();
    expect(await a.ui(`!!document.querySelector('${TL} .k-tl-ghost')`)).toBe(false);

    type Clip = { from: number; duration: number; asset?: string; props?: object };
    const tracks = (await a.ui(`${DOC}.tracks`)) as { id: string; kind: string; clips: Clip[] }[];
    const ids = (await a.ui(`${DOC}.assets.map((x) => x.id)`)) as string[];
    const pictures = tracks.find((x) => x.id === "top")?.clips ?? [];
    const from = pictures[0]?.from ?? -1;
    expect(Math.abs(from - frame)).toBeLessThan(3);
    // one after another, five seconds each, at their own size
    expect(pictures).toMatchObject([
      { component: "Image", from, duration: 300, props: { asset: ids[0], w: 30, h: 20 } },
      {
        component: "Image",
        from: from + 300,
        duration: 300,
        props: { asset: ids[1], w: 60, h: 40 },
      },
    ]);
    expect(tracks.filter((x) => x.kind === "audio").map((x) => x.clips)).toMatchObject([
      [{ asset: ids[2], from, duration: 60 }],
    ]);
    // a sound's clip reads as its file, not its asset's id
    const shown = `[...document.querySelectorAll('${TL} .k-tlclip-name')].map((x) => x.textContent)`;
    expect(await a.ui(shown)).toContain("voice.wav");
    expect(await a.ui(`${STORE}.selection.clips.length`)).toBe(3);
    // clips show themselves: no toast
    expect(await a.ui("window.__kineticTest.toasts().filter((x) => /import/i.test(x))")).toEqual(
      [],
    );
    expect(await a.ui("window.__kineticTest.history.entries().length")).toBe(1);

    // clips, track and assets in one step
    await run(a, "app.undo");
    await a.waitFor(`${DOC}.assets.length === 0`);
    expect(await a.ui(`JSON.stringify(${DOC}.tracks)`)).toBe(before);
    await a.whenSettled();

    // the same place through the Add menu; the copy that stayed is used again
    // raw-click: an empty stretch of a lane, which is no element's centre
    a.input({ type: "mouseDown", ...at, button: "right", clickCount: 1 });
    a.input({ type: "mouseUp", ...at, button: "right", clickCount: 1 });
    const item = `[...document.querySelectorAll('.k-menu--filter .k-menu-item')].find((x) =>
      x.querySelector(".k-menu-label").textContent === "Import Files…")`;
    await a.waitFor(`!!${item}`);
    await clickOn(a, { js: item });
    await a.waitFor(`${DOC}.tracks[1].clips.length === 1`, imported(1));
    expect(await a.ui(`${DOC}.tracks[1].clips[0].from`)).toBe(from);
    expect(await a.ui(`${DOC}.assets.map((x) => x.path)`)).toEqual(["assets/images/one.png"]);
    expect(copies(dir, "images")).toEqual(["one.png", "two.png"]);
  });

  it("with more tracks than fit, a drop beside the Timeline makes no clip on a hidden one", {
    timeout: room(2, 2),
  }, async () => {
    const track = (n: number) => ({ id: `t${n}`, name: `t${n}`, kind: "visual", clips: [] });
    const many = Array.from({ length: 30 }, (_, n) => track(n));
    const dir = project(timelineProject(many));
    const files = outside({ "one.png": pngFile(30, 20), "two.png": pngFile(60, 40) });
    const a = await openTimeline(dir, false);
    // half way down, so tracks are hidden above the panel's lanes and below them
    await a.ui(`(() => { const b = document.querySelector('${TL} .k-tl-body');
      b.scrollTop = (b.scrollHeight - b.clientHeight) / 2; })()`);
    await a.settle();
    const box = (await a.ui(`(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const [lanes, body] = [r('${TL} .k-tl-lanes'), r('${TL} .k-tl-body')];
      return { x: Math.round(lanes.left + lanes.width / 2), top: body.top, bottom: body.bottom,
        above: lanes.top, below: lanes.bottom, page: innerHeight };
    })()`)) as Record<"x" | "top" | "bottom" | "above" | "below" | "page", number>;
    const ruler = { x: box.x, y: Math.round(box.top - 6) };
    const under = { x: box.x, y: Math.round(Math.min(box.bottom + 6, box.page - 2)) };
    // both points are inside the lanes' whole box, or this proves nothing
    expect(box.above).toBeLessThan(ruler.y);
    expect(under.y).toBeGreaterThan(box.bottom);
    expect(box.below).toBeGreaterThan(under.y);
    const clips = `${DOC}.tracks.flatMap((x) => x.clips).length`;
    for (const [n, at] of [ruler, under].entries()) {
      await dragOver(a, files.slice(n, n + 1), at, DROP);
      expect(await a.ui(`!!document.querySelector('${TL} .k-tl-ghost')`)).toBe(false);
      await a.dragFiles("drop", files.slice(n, n + 1), at);
      await a.waitFor(`${DOC}.assets.length === ${n + 1}`, imported(1));
      expect(await a.ui(clips)).toBe(0);
    }
    expect(await a.ui(`${DOC}.tracks.length`)).toBe(30);
  });

  it("below the last lane the new track's outline shows, moves nothing, and the drop makes it", {
    timeout: room(1, 1),
  }, async () => {
    const rect = { id: "r", component: "Rect", from: 0, duration: 300, props: {} };
    const dir = project(
      timelineProject([{ id: "low", name: "low", kind: "visual", clips: [rect] }]),
    );
    const files = outside({ "one.png": pngFile(30, 20) });
    const a = await openTimeline(dir);
    const at = (await a.ui(`(() => {
      const r = document.querySelector('${TL} .k-tl-lanes').getBoundingClientRect();
      const h = document.querySelector('${TL} .k-tl-head').getBoundingClientRect().height;
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + h * 1.5) };
    })()`)) as Point;
    const sizes = `(() => { const b = document.querySelector('${TL} .k-tl-body');
      const c = document.querySelector('${TL} [data-clip="r"]').getBoundingClientRect();
      return [b.scrollHeight, b.scrollWidth, b.scrollTop, c.left, c.top, c.width]; })()`;
    const before = await a.ui(sizes);
    await dragOver(a, files, at, `!!document.querySelector('${TL} .k-tl-ghost')`);
    expect(await a.ui(DROP)).toBe(false);
    expect(await a.ui(sizes)).toEqual(before);
    // under the last lane, and over nothing of it
    expect(
      await a.ui(`document.querySelector('${TL} .k-tl-ghost').getBoundingClientRect().top >=
        document.querySelector('${TL} .k-tl-head').getBoundingClientRect().bottom - 1`),
    ).toBe(true);
    await a.dragFiles("drop", files, at);
    await a.waitFor(`${DOC}.tracks.length === 2`, imported(1));
    expect(await a.ui(`${DOC}.tracks[1].clips.length`)).toBe(1);
    expect(await a.ui(`${DOC}.tracks[0].clips.length`)).toBe(1);
    await a.whenSettled();
  });

  it("dropped outside the lanes they are only imported, and Cancel leaves nothing behind", {
    timeout: room(2, 1),
  }, async () => {
    const dir = project(EMPTY);
    const a = await openTimeline(dir, false);
    const files = outside({ "photo.png": pngFile(30, 20) });
    const at = await centreOf(a, "[data-preview-canvas]");
    const drop = async () => {
      await dragOver(a, files, at, DROP);
      expect(await a.ui("document.querySelector('.k-drop-title')?.textContent")).toBe(
        "Import File",
      );
      await a.dragFiles("drop", files, at);
      await a.waitFor(`!${DROP}`);
    };

    const slot = "document.querySelector('.k-job').getBoundingClientRect().width";
    const idle = await a.ui(slot);
    await a.holdWrites(true, "imports");
    await drop();
    await a.waitFor(JOB);
    // the room it holds is enough, so nothing beside it moves
    expect(await a.ui(slot)).toBe(idle);
    expect(await a.ui("document.querySelector('[data-job]').textContent")).toContain(
      "Importing 0%",
    );
    await clickOn(a, "[data-job] button");
    // the same way to main as the button's own call, so that one has arrived
    await a.ui("window.kinetic.imports.cancel(-1).then(() => 0)");
    await a.holdWrites(false);
    await a.waitFor(toasted("Import canceled"), imported(1));
    await a.waitFor(`!${JOB}`);
    expect(copies(dir, "images")).toEqual([]);
    expect(await a.ui(`${DOC}.assets.length`)).toBe(0);
    expect(await a.ui("window.__kineticTest.history.entries().length")).toBe(0);

    await drop();
    await a.waitFor(toasted("Imported 1 file"), imported(1));
    expect(await a.ui(`${DOC}.assets.map((x) => x.path)`)).toEqual(["assets/images/photo.png"]);
    expect(await a.ui(`${DOC}.tracks[0].clips.length`)).toBe(0);

    // the page can't have a file read that wasn't just chosen or dropped: not the last one again,
    // and not one it says was dropped
    const asks = (from: string) =>
      a.ui(`window.kinetic.imports.run(99, ${STORE}.project.sessionId, "${from}")
        .then((r) => r.problem?.code)`);
    for (const from of ["drop", "dialog"]) expect(await asks(from)).toBe("import.notChosen");
    await a.ui(`(() => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(["x"], "x.png", { type: "image/png" }));
      document.body.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
    })()`);
    expect(await asks("drop")).toBe("import.notChosen");
    expect(copies(dir, "images")).toEqual(["photo.png"]);
  });

  const heic = () =>
    outside({
      "IMG_1.HEIC": readFileSync(join(import.meta.dirname, "../fixtures/heic/turned.heic")),
    });
  /** The folders photos are being converted in. */
  const converting = () => readdirSync(tmpdir()).filter((n) => n.startsWith("kinetic-heic-"));

  it.skipIf(process.platform !== "darwin")(
    "a dropped HEIC photo becomes an upright clip, and Cancel leaves nothing (needs macOS's converter)",
    { timeout: room(2, 1) },
    async () => {
      const rect = { id: "r", component: "Rect", from: 0, duration: 300, props: {} };
      const track = (id: string, clips: object[]) => ({ id, name: id, kind: "visual", clips });
      const dir = project(timelineProject([track("low", [rect]), track("top", [])]));
      const a = await openTimeline(dir);
      const files = heic();
      // the overlay names a file only where the system knows its kind: alone, it could be a folder
      const beside = await centreOf(a, "[data-preview-canvas]");
      await dragOver(a, files, beside, DROP);
      expect(await a.ui("document.querySelector('.k-drop-title')?.textContent")).toBe(
        "Import File",
      );
      const before = converting();
      const slot = "document.querySelector('.k-job').getBoundingClientRect().width";
      const idle = await a.ui(slot);
      await a.holdWrites(true, "imports");
      await a.dragFiles("drop", files, beside);
      // held before the converter gets its copy
      await a.waitFor(
        `document.querySelector('[data-job]')?.textContent.includes("Converting 0%")`,
      );
      expect(await a.ui(slot)).toBe(idle);
      await clickOn(a, "[data-job] button");
      await a.ui("window.kinetic.imports.cancel(-1).then(() => 0)");
      await a.holdWrites(false);
      await a.waitFor(toasted("Import canceled"), imported(1));
      expect(converting()).toEqual(before);
      expect(copies(dir, "images")).toEqual([]);

      // the middle of the empty lane
      const at = (await a.ui(`(() => {
        const r = document.querySelector('${TL} .k-tl-lanes').getBoundingClientRect();
        const h = document.querySelector('${TL} .k-tl-head').getBoundingClientRect().height;
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + h * 1.5) };
      })()`)) as Point;
      await dragOver(a, files, at, `!!document.querySelector('${TL} .k-tl-ghost')`);
      expect(await a.ui(DROP)).toBe(false);
      await a.dragFiles("drop", files, at);
      await a.waitFor(`${DOC}.tracks[1].clips.length === 1`, imported(1));
      expect(await a.ui(`${DOC}.tracks[1].clips[0]`)).toMatchObject({
        component: "Image",
        props: { w: 48, h: 64 },
      });
      expect(await a.ui(`${DOC}.assets.map((x) => x.path)`)).toEqual(["assets/images/IMG_1.jpg"]);
      // the clip shows before the import has ended, which removes the folder and then answers
      await a.whenSettled();
      expect(converting()).toEqual(before);
    },
  );

  it.skipIf(process.platform === "darwin")(
    "a dropped HEIC photo is refused with what would work (a Mac converts it)",
    { timeout: room(1, 0) },
    async () => {
      const dir = project(EMPTY);
      const a = await openTimeline(dir, false);
      const files = heic();
      // the overlay comes with either answer: whether this system knows the kind differs
      const at = await centreOf(a, "[data-preview-canvas]");
      await dragOver(a, files, at, DROP);
      await a.dragFiles("drop", files, at);
      await a.waitFor(
        toasted(
          "Couldn't import IMG_1.HEIC. This computer can't read HEIC photos. Save it as JPEG.",
        ),
        imported(1),
      );
      const said = (await a.ui(
        `window.__kineticTest.output().filter((x) => x.includes("IMG_1.HEIC"))`,
      )) as string[];
      expect(said).toHaveLength(1);
      expect(said[0]).toContain("Kinetic can read HEIC photos only on a Mac. Save it as JPEG");
      expect(copies(dir, "images")).toEqual([]);
    },
  );

  it("dropped on a full-screen Preview they make no clip on the Timeline it covers", {
    timeout: room(1, 1),
  }, async () => {
    const dir = project(EMPTY);
    const a = await openTimeline(dir, false);
    const files = outside({ "photo.png": pngFile(30, 20) });
    const lane = `document.querySelector('${TL} .k-tl-lanes')`;
    await a.ui("window.__kineticTest.api.runCommand('view.previewFullscreen'), 0");
    await a.waitFor("!!document.querySelector('[data-preview-full]')");
    await a.settle();
    const at = await centreOf(a, `${TL} .k-tl-head`);
    const x = (await a.ui(`(() => { const r = ${lane}.getBoundingClientRect();
      return Math.round(r.left + r.width / 2); })()`)) as number;
    // the covered lanes keep their box there, or this proves nothing
    expect(
      await a.ui(`(() => { const r = ${lane}.getBoundingClientRect();
        return ${x} > r.left && ${x} < r.right && ${at.y} > r.top && ${at.y} < r.bottom; })()`),
    ).toBe(true);
    await dragOver(a, files, { x, y: at.y }, DROP);
    await a.dragFiles("drop", files, { x, y: at.y });
    await a.waitFor(`${DOC}.assets.length === 1`, imported(1));
    expect(await a.ui(`${DOC}.tracks.flatMap((x) => x.clips).length`)).toBe(0);
    await a.whenSettled();
  });

  // few folders in the missing paths: on a slow disk each costs a look per asset and import
  it("Find File… brings back a missing file and those that moved along, for all that uses them", {
    timeout: room(10, 5),
  }, async () => {
    const shown = { asset: "photo", w: 300, h: 200 };
    const image = { id: "p", component: "Image", from: 0, duration: 300, props: shown };
    const sound = { id: "s", asset: "voice", from: 0, duration: 300 };
    const missing = ["images/photo.png", "audio/voice.wav", "logo.png", "sign.png"];
    const dir = project({
      ...timelineProject([
        { id: "main", name: "Main", kind: "visual", clips: [image] },
        { id: "sound", name: "Sound", kind: "audio", clips: [sound] },
      ]),
      assets: ["photo", "voice", "logo", "sign"].map((id, i) => ({
        id,
        type: id === "voice" ? "audio" : "image",
        path: missing[i],
      })),
    });
    const [photo = "", voice = ""] = outside({
      "Film/images/photo.png": pngFile(30, 20, { fill: 200 }),
      "Film/audio/voice.wav": soundOf(80_000),
    });
    mkdirSync(join(dir, "art"));
    const inProject = (name: string) => {
      writeFileSync(join(dir, "art", name), pngFile(30, 20));
      return join(dir, "art", name);
    };
    const a = await openTimeline(dir);
    await run(a, "window.show.checks");
    await a.waitFor(`${STORE}.checksSettled`, { timeoutMs: OPEN_WAIT_MS });

    const find = (name: string) => `[data-find][aria-label="Find “${name}”…"]`;
    const focused = (name: string) =>
      a.waitFor(`document.activeElement.matches(${JSON.stringify(find(name))})`, imported(1));
    const paths = () => a.ui(`${DOC}.assets.map((x) => x.path)`);
    /** Where each row and its words are. */
    const places = () =>
      a.ui(`JSON.stringify([...document.querySelectorAll(".k-check, .k-check-text")].map((x) => {
        const r = x.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }))`);
    const picture = `${previewPixel(540, 960)}[0] === 200`;
    const wave = `!!document.querySelector('${TL} [data-clip="s"] .k-tlclip-wave-shape')`;
    const row = `!!document.querySelector('[data-check="missing-asset"]')`;
    /** Whether the photo is seen, and the voice drawn and heard (by an output without a device). */
    const used = async (there: boolean) => {
      await a.waitFor(`(${picture}) === ${there} && ${row} !== ${there}`, imported(1));
      await a.waitFor(`${wave} === ${there}`);
      await a.ui(`(() => { window.loud = [];
        window.__kineticPreview.sound.watch = ({ mix }) =>
          window.loud.push(mix.left.some((x) => Math.abs(x) > 0.01));
        ${STORE}.setFrame(0), ${STORE}.play(); return 0; })()`);
      await a.waitFor(there ? "window.loud.includes(true)" : "window.loud.length >= 5");
      expect(await a.ui(`${STORE}.pause(), window.loud.includes(true)`)).toBe(there);
    };
    await used(false);
    const before = await places();
    // the room is there without the button too
    const show = (as: string) =>
      a.ui(`document.querySelectorAll(".k-check-act").forEach((x) => (x.style.display = "${as}"))`);
    await show("none");
    expect(await places()).toBe(before);
    await show("");

    // canceled: nothing
    const said = await a.ui("window.__kineticTest.toasts()");
    await a.pickFiles([]);
    await clickOn(a, find("photo.png"));
    await a.whenSettled();
    expect(await a.ui("window.__kineticTest.toasts()")).toEqual(said);
    expect(await places()).toBe(before);

    // by mouse: two at once in one step, and the keyboard goes to the row now in its place
    await a.pickFiles([photo]);
    await clickOn(a, find("photo.png"));
    await a.waitFor(toasted("2 files found"), imported(4));
    await focused("logo.png");
    const found = ["assets/images/photo.png", "assets/audio/voice.wav"];
    expect(await paths()).toEqual([...found, "logo.png", "sign.png"]);
    await used(true);
    await run(a, "app.undo");
    await used(false);
    expect(await paths()).toEqual(missing);
    expect(await places()).toBe(before);
    await run(a, "app.redo");
    await used(true);
    expect(await a.ui("window.__kineticTest.history.entries().length")).toBe(1);

    // by keyboard: a sound can't stand in for a picture
    await a.whenSettled();
    const left = await places();
    await a.ui("document.querySelector('[data-checks-filter]').focus(), 0");
    await tabInto(a, "[data-find]");
    await a.pickFiles([voice]);
    press(a, "Enter");
    await a.waitFor(toasted("Couldn't use voice.wav. Choose a picture."), imported(2));
    await focused("logo.png");
    expect(await places()).toBe(left);
    // in the project already: only the path changes
    await a.pickFiles([inProject("logo.png")]);
    press(a, "Enter");
    await a.waitFor(toasted("1 file found"), imported(2));
    await focused("sign.png");

    // from the palette
    await a.pickFiles([inProject("sign.png")]);
    press(a, "K", ["control"]);
    await a.waitFor("!!document.querySelector('[data-palette] input')");
    typeText(a, "find file");
    const lit = "document.querySelector('[data-palette] .k-menu-row--active .k-menu-row-name')";
    await a.waitFor(`${lit}?.textContent === "Find File…"`);
    press(a, "Enter");
    await a.waitFor("!document.querySelector('[data-find]')", imported(2));
    expect(await paths()).toEqual([...found, "art/logo.png", "art/sign.png"]);
    await a.whenSettled();
    expect(copies(dir, "images")).toEqual(["photo.png"]);
    expect(await a.errors()).toEqual([]);
  });

  const snapshotMs = SNAPSHOT_STEPS * slow;
  /** How long main waits for a held import before it lets the project close all the same. */
  const closeMs = flushBoundMs(slow) + snapshotMs;
  it("closing the project in the middle adds nothing to it and leaves no copy", {
    timeout: room(1, 1) + snapshotMs + closeMs,
  }, async () => {
    const dir = project(EMPTY);
    const a = await openTimeline(dir, false);
    const files = outside({ "photo.png": pngFile(30, 20) });
    await a.snapshotsTaken(); // a close waits for it first
    await a.whenSettled();
    const before = readFileSync(join(dir, "project.json"), "utf8");

    await a.holdWrites(true, "imports");
    const at = await centreOf(a, "[data-preview-canvas]");
    await dragOver(a, files, at, DROP);
    await a.dragFiles("drop", files, at);
    await a.waitFor(JOB);
    // not awaited: it ends only at main's bound, as the copy is held
    await a.ui(`(void window.__kineticTest.api.runCommand("file.close"), 0)`);
    await a.waitFor(`${STORE}.project === null`, { timeoutMs: INPUT_WAIT_MS + closeMs });
    await a.holdWrites(false);
    await a.waitFor(
      toasted("Couldn't import the file. The project was closed first."),
      imported(1),
    );
    await a.waitFor(`!${JOB}`);
    await a.whenSettled();
    expect(copies(dir, "images")).toEqual([]);
    expect(readFileSync(join(dir, "project.json"), "utf8")).toBe(before);
  });
});
