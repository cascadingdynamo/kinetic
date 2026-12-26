/**
 * The Assets panel in the real window. Play a sound (its samples are in app-preview-sound.test.ts),
 * find or replace a file (#62), check what each row draws and decodes, and exchange a placed
 * picture for one of another shape (#438).
 */
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ExportState } from "../../src/shared/exports.js";
import { exifTurn, pngFile, wavFile } from "../helpers/media-files.js";
import { wavFile as soundOf } from "../helpers/sound-bytes.js";
import { slowImportMs, slowRelinkMs } from "../helpers/test-timeouts.js";
import {
  type AppHarness,
  clickOn,
  FRAMES_WAIT_MS,
  INPUT_WAIT_MS,
  OPEN_WAIT_MS,
  press,
  stepSelect,
  typeText,
} from "./app-harness.js";
import {
  ASSETS,
  button,
  CLIPS,
  centre,
  DOC,
  FILES,
  FOCUSED,
  fileWait,
  open,
  PANEL,
  type Point,
  picture,
  room,
  row,
  slow,
  wait,
} from "./assets-app.js";
import { startDriver } from "./electron-harness.js";
import { previewCanvas, previewPixel } from "./preview-pixel.js";
import { readVideo } from "./read-video.js";
import { STORE, TL } from "./timeline-window.js";

/** An existing folder to save assets-play-<off|on>.png to. */
const SHOTS = process.env.KINETIC_SHOTS_DIR;

const fixture = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url)));
/** 400 x 200, its left half red, its right half blue. */
const JPEG = fixture("red-blue.jpg");
const INTER = fixture("fonts/Inter-Bold.ttf");
/** Counts the page's picture decodes from now on, and the size each JPEG was decoded at. */
const countDecodes = (a: AppHarness) =>
  a.ui(`(() => {
    window.__decodes = 0;
    window.__jpegs = [];
    const Decoder = window.ImageDecoder;
    window.ImageDecoder = class extends Decoder {
      async decode(o) {
        window.__decodes++;
        const r = await super.decode(o);
        window.__jpegs.push([r.image.codedWidth, r.image.codedHeight]);
        return r;
      }
    };
    const make = window.createImageBitmap.bind(window);
    window.createImageBitmap = (...o) => { window.__decodes++; return make(...o); };
    return 0; })()`);
const shown = (id: string) => `${row(id)}?.querySelector("canvas:not([hidden])")`;

describe("a sound played in the panel", () => {
  const PLAYS = `${STORE}.playingAsset`;
  const playOf = (id: string) => `${row(id)}.querySelector(".k-assets-play button")`;
  const LONG = { id: "long", type: "audio", path: "assets/audio/long.wav" };
  const name = (a: AppHarness, id: string) => a.ui(`${button(id)}.getAttribute("aria-label")`);
  const run = (a: AppHarness, id: string) =>
    a.ui(`window.__kineticTest.api.runCommand("${id}").then(() => 0)`);

  it("by its button, P and its menu, one at a time, and moves nothing", {
    timeout: room(1),
  }, async () => {
    const a = await open(
      [...FILES.slice(0, 2), LONG],
      [{ id: "s", asset: "voice", from: 0, duration: 30 }],
      { "audio/long.wav": wavFile(60) },
    );
    const { dir } = (await a.ui(`({ dir: ${STORE}.project.dir })`)) as { dir: string };
    const file = () => readFileSync(join(dir, "project.json"), "utf8");
    const history = "window.__kineticTest.history.entries().length";
    await a.whenSettled();
    const before = { file: file(), history: await a.ui(history) };
    const places = `[...document.querySelectorAll('${PANEL} :is([data-asset-pic], .k-assets-name, [data-badge-slot])')]
      .map((x) => { const r = x.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].join(); })`;
    const still = await a.ui(places);
    // unseen until its row is pointed at, and none for a picture
    expect(
      await a.ui(`[...document.querySelectorAll('${PANEL} .k-assets-play')]
      .map((x) => [x.closest("[data-asset]").dataset.asset, getComputedStyle(x).opacity].join())`),
    ).toEqual(["voice,0", "long,0"]);
    await a.ui(
      `(window.blocks = [], window.__kineticPreview.sound.watch = (b) => window.blocks.push(b.pos), 0)`,
    );

    await a.ui(`${STORE}.play()`);
    await clickOn(a, { js: playOf("long") });
    await a.waitFor(`${PLAYS} === "long"`);
    expect(await a.ui(`${STORE}.playback.playing`)).toBe(false);
    await a.waitFor("window.blocks.lastIndexOf(0) >= 0 && window.blocks.length > 3");
    await a.settle();
    expect(await name(a, "long")).toBe("long.wav, Sound, Not Used, Playing");
    expect(await a.ui(`${playOf("long")}.getAttribute("aria-label")`)).toBe("Stop Sound");
    expect(await a.ui(places)).toEqual(still);

    // after the mouse click, and with the pointer elsewhere it still shows
    press(a, "P");
    await a.waitFor(`${PLAYS} === null`);
    expect(await name(a, "long")).toBe("long.wav, Sound, Not Used");
    press(a, "P");
    await a.waitFor(`${PLAYS} === "long"`);
    await a.ui(`(document.querySelector('${PANEL} input').focus(), 0)`);
    await clickOn(a, { js: `document.querySelector('${PANEL} input')` });
    await a.settle();
    expect(await a.ui(`getComputedStyle(${playOf("long")}.parentElement).opacity`)).toBe("1");

    // the other one takes its place, and ends by itself after its second: noted as it happens, as a
    // busy computer may look only after that
    await a.ui(`(window.played = [], window.__kineticPreview.store.subscribe(
      (s, was) => s.playingAsset !== was.playingAsset && window.played.push(s.playingAsset)), 0)`);
    await clickOn(a, { js: button("voice") });
    press(a, "P");
    await a.waitFor("window.played.length === 2", { label: "its end", timeoutMs: 30_000 });
    expect(await a.ui("window.played")).toEqual(["voice", null]);
    expect(await name(a, "voice")).toBe("voice.wav, Sound, Used by 1 Clip");

    // by keyboard alone: once a press, though the key is a command's too
    await a.ui(`(${button("photo")}.focus(), 0)`);
    press(a, "End");
    await a.waitFor(`${FOCUSED} === "long"`);
    press(a, "P");
    await a.waitFor(`${PLAYS} === "long"`);
    press(a, "F10", ["shift"]);
    const item = `[...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find((x) => x.textContent.startsWith("Stop Sound"))`;
    await a.waitFor(`!!${item}`);
    await clickOn(a, { js: item });
    await a.waitFor(`${PLAYS} === null`);
    await run(a, "assets.play");
    await a.waitFor(`${PLAYS} === "long"`);

    // the Preview takes over
    await run(a, "playback.toggle");
    await a.waitFor(`${STORE}.playback.playing && ${PLAYS} === null`);
    await run(a, "playback.toggle");
    await a.whenSettled();
    expect({ file: file(), history: await a.ui(history) }).toEqual(before);
    expect(await a.ui(`${CLIPS}.length`)).toBe(1);
    expect(await a.errors()).toEqual([]);
  });

  it("that is no sound keeps its badge and its problem after an edit elsewhere", {
    timeout: room(1),
  }, async () => {
    const bad = { id: "bad", type: "audio", path: "assets/audio/bad.wav" };
    const a = await open([FILES[0] as object, bad], [], {
      "audio/bad.wav": Buffer.from("no sound"),
    });
    const told = `!!${row("bad")}.querySelector("[data-badge='asset-unreadable']")
      && ${STORE}.soundProblems.some((x) => x.asset === "bad")`;
    await clickOn(a, { js: button("bad") });
    press(a, "P");
    await a.waitFor(told);
    await a.ui(`(window.lost = 0, window.__kineticPreview.store.subscribe(
      () => { if (!(${STORE}.soundProblems.some((x) => x.asset === "bad"))) window.lost++; }), 0)`);
    const sources = `${STORE}.project.waveSources`;
    await a.ui(`(window.sources = ${sources}, 0)`);
    await clickOn(a, { js: button("photo") }, { clickCount: 2 });
    await a.waitFor(`${CLIPS}.length === 1 && ${sources} !== window.sources`, wait);
    await a.whenSettled();
    await a.settle();
    expect(await a.ui(told)).toBe(true);
    expect(await a.ui("window.lost")).toBe(0);
    expect(await a.errors()).toEqual([]);
  });

  it("stops when its row leaves the list, or the panel the screen, or the project closes", {
    timeout: room(3),
  }, async () => {
    const a = await open([...FILES.slice(0, 2), LONG], [], { "audio/long.wav": wavFile(60) });
    const play = async () => {
      await a.ui(`${STORE}.playAsset("long")`);
      await a.settle();
      expect(await a.ui(PLAYS)).toBe("long");
    };
    await play();
    await a.ui(`(document.querySelector('${PANEL} input').focus(), 0)`);
    typeText(a, "photo");
    await a.waitFor(`${PLAYS} === null`, { label: "a search hid it" });
    press(a, "Escape");
    await a.waitFor(`!!${row("long")}`);

    await play();
    await run(a, "window.show.checks");
    await a.waitFor(`${PLAYS} === null`, { label: "another tab in front" });
    await run(a, "window.show.assets");

    await play();
    await a.ui(`(${button("long")}.focus(), 0)`);
    press(a, "Delete");
    await a.waitFor(`!${row("long")}`, wait);
    expect(await a.ui(PLAYS)).toBeNull();
    await a.ui(`${STORE}.playAsset("voice")`);
    await a.whenSettled();
    await run(a, "file.close");
    await a.waitFor(`${STORE}.project === null`);
    expect(await a.ui(PLAYS)).toBeNull();
    expect(await a.errors()).toEqual([]);
  });

  it("shows over the waveform, whose place still starts a drag", { timeout: room(1) }, async () => {
    const a = await open([...FILES.slice(0, 2), LONG], [], { "audio/long.wav": wavFile(60) });
    const pic = `${row("long")}.querySelector("[data-asset-pic]")`;
    const [x, y] = await centre(a, pic);
    const at = (dx: number) =>
      a.ui(`!!document.elementFromPoint(${x + dx}, ${y}).closest(".k-assets-play")`);
    expect([await at(-18), await at(0), await at(18)]).toEqual([false, true, false]);
    const boxes = (await a.ui(`(() => { const r = ${pic}.getBoundingClientRect();
      const b = ${playOf("long")}.getBoundingClientRect();
      return [b.width, b.height, b.x + b.width / 2 - r.x - r.width / 2, b.y + b.height / 2 - r.y - r.height / 2]; })()`)) as number[];
    expect(boxes).toEqual([24, 24, 0, 0]);
    if (!SHOTS) return;
    await a.whenSettled();
    writeFileSync(join(SHOTS, "assets-play-off.png"), await a.capture());
    await clickOn(a, { js: playOf("long") });
    await a.settle();
    writeFileSync(join(SHOTS, "assets-play-on.png"), await a.capture());
  });

  it("that can't be read gets the badge in its row, no toast, and the keyboard stays there; one that breaks off gets a toast", {
    timeout: room(0),
  }, async () => {
    const whole = wavFile(3);
    const a = await open(
      [
        ...FILES.slice(0, 2),
        { id: "bad", type: "audio", path: "assets/audio/bad.wav" },
        { id: "cut", type: "audio", path: "assets/audio/cut.wav" },
      ],
      [],
      {
        "audio/bad.wav": Buffer.from("this is no sound".repeat(500)),
        "audio/cut.wav": whole.subarray(0, whole.length / 3),
      },
    );
    // on no clip, nobody has tried it yet
    await clickOn(a, { js: playOf("bad") });
    await a.waitFor(`!!${row("bad")}.querySelector('[data-badge="asset-unreadable"]')`, {
      timeoutMs: OPEN_WAIT_MS,
      label: "it was tried",
    });
    await a.waitFor(`${PLAYS} === null`);
    expect(await name(a, "bad")).toBe("bad.wav, Sound, Not Used, File Unreadable");
    expect(await a.ui(`${playOf("bad")}`)).toBeNull();
    expect(await a.ui(`${STORE}.toasts.length`)).toBe(0);
    await a.waitFor(`document.activeElement === ${button("bad")}`);

    await clickOn(a, { js: playOf("cut") });
    await a.waitFor(`${STORE}.toasts.length > 0`, { label: "its break", timeoutMs: 30_000 });
    expect(await a.ui(`${STORE}.toasts.map((x) => x.text)`)).toEqual([
      "Couldn't play cut.wav to the end. Replace it with a copy that plays in full.",
    ]);
    expect(await a.ui(PLAYS)).toBeNull();
    expect(await name(a, "cut")).toBe("cut.wav, Sound, Not Used");
  });
  it("is played by a click right after the button that was under the pointer went", {
    timeout: room(0),
  }, async () => {
    const bad = ["bad1", "bad2", "bad3"];
    const a = await open(
      [
        ...FILES.slice(0, 2),
        ...bad.map((id) => ({ id, type: "audio", path: `assets/audio/${id}.wav` })),
      ],
      [],
      Object.fromEntries(bad.map((id) => [`audio/${id}.wav`, Buffer.from("no sound".repeat(999))])),
    );
    const [x, y] = await centre(a, playOf("voice"));
    for (const id of bad) {
      // the pointer's next event is on the other row, before the page has looked where it is now
      const gone = a.ui(`new Promise((go) => {
        const button = ${playOf(id)};
        new MutationObserver((_, o) => button.isConnected || (o.disconnect(), go(0)))
          .observe(${row(id)}, { childList: true, subtree: true });
      })`);
      await clickOn(a, { js: playOf(id) });
      await gone;
      a.input({ type: "mouseMove", x, y });
      // raw-click: clickOn measures first, and by then the browser has said where the pointer is
      a.input({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
      a.input({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
      await a.waitFor(`${PLAYS} === "voice"`, { label: `played after ${id}` });
      press(a, "P");
      await a.waitFor(`${PLAYS} === null`);
    }
  });
});

describe("another file for an asset (#62)", () => {
  const DIR = `${STORE}.project.dir`;
  const toasted = (text: string) =>
    `window.__kineticTest.toasts().includes(${JSON.stringify(text)})`;
  const run = (a: AppHarness, id: string) =>
    a.ui(`window.__kineticTest.api.runCommand("${id}").then(() => 0)`);
  const finding = slowRelinkMs(FILES.length, "find", slow);
  const replacing = slowRelinkMs(FILES.length, "replace", slow);
  /** The panel and Preview catching up with a change already made. */
  const given = { timeoutMs: wait.timeoutMs + slowImportMs(1, slow) };
  const paths = (a: AppHarness) =>
    a.ui(`Object.fromEntries(${DOC}.assets.map((x) => [x.id, x.path]))`);
  /** Where each row's parts are, by its place in the list. */
  const PLACES = `[...document.querySelectorAll('${PANEL} :is([data-asset-pic], .k-assets-name, [data-badge-slot])')]
    .map((x) => { const r = x.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].join(); }).sort()`;
  const item = (name: string) =>
    `[...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find((x) => x.textContent.startsWith("${name}"))`;
  const findOf = (id: string) => `${row(id)}.querySelector(".k-assets-find button")`;

  it.skipIf(process.platform === "win32")(
    "keeps a failed choice visible, refuses a second one and checks a recovered file on Retry Save",
    { timeout: room(6) + 2 * replacing + finding },
    async () => {
      const a = await open(FILES, [], { "images/new.png": pngFile(9, 9) });
      const dir = (await a.ui(DIR)) as string;
      const json = join(dir, "project.json");
      const saved = () => readFileSync(json, "utf8");
      const initial = saved();
      const pending = "window.__kineticTest.history.unsavedCount()";
      const choose = async (id: string, file: string) => {
        await a.pickFiles([join(dir, "assets/images", file)]);
        await a.ui(`(${button(id)}.focus(), 0)`);
        press(a, "R");
      };
      chmodSync(json, 0o444);
      try {
        await choose("photo", "new.png");
        await a.waitFor(`${pending} === 1`, fileWait("replace"));
        await a.waitFor(toasted("“photo.png” replaced"), given);
        expect(await paths(a)).toMatchObject({ photo: "assets/images/new.png" });
        await choose("photo", "photo.png");
        await a.waitFor(
          `window.__kineticTest.toasts().some(t => t.includes("Retry Save") && t.includes("undo"))`,
          fileWait("replace"),
        );
        expect(await a.ui(pending)).toBe(1);
        expect(saved()).toBe(initial);
        await run(a, "app.undo");
        await a.waitFor(`${pending} === 0`, wait);
        await choose("gone", "new.png");
        await a.waitFor(`${pending} === 1`, fileWait("find"));
      } finally {
        chmodSync(json, 0o644);
      }
      writeFileSync(join(dir, "assets/images/gone.png"), pngFile(8, 8));
      await run(a, "project.retrySave");
      expect(await a.ui(pending)).toBe(1);
      expect(saved()).toBe(initial);
      await run(a, "app.undo");
      await a.waitFor(`${pending} === 0`, wait);
      expect(await paths(a)).toMatchObject({ gone: "assets/images/gone.png" });
    },
  );

  it("keeps Find and Play apart from Remove on unused rows even beside a scrollbar", {
    timeout: room(3) + finding,
  }, async () => {
    const a = await open(FILES, [], { "audio/voice.wav": wavFile(30) });
    const dir = (await a.ui(DIR)) as string;
    await a.ui(`(() => {
      const panel = document.querySelector('${PANEL}');
      panel.style.width = "60px";
      panel.querySelector(".k-assets-scroll").style.overflowY = "scroll";
    })()`);
    await a.settle();
    const places = await a.ui(PLACES);
    expect(
      await a.ui(`(() => {
        const s = document.querySelector('${PANEL} .k-assets-scroll');
        return s.scrollWidth <= s.clientWidth;
      })()`),
    ).toBe(true);
    const play = `${row("voice")}.querySelector(".k-assets-play button")`;
    const remove = (id: string) => `${row(id)}.querySelector(".k-assets-remove button")`;
    for (const [id, action] of [
      ["gone", findOf("gone")],
      ["voice", play],
    ] as const) {
      await a.ui(`(${button(id)}.focus(), 0)`);
      await a.settle();
      expect(
        await a.ui(`(() => {
          const hits = (b) => {
            const r = b.getBoundingClientRect();
            return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
          };
          const first = ${action}, last = ${remove(id)};
          return [hits(first), hits(last),
            first.getBoundingClientRect().right <= last.getBoundingClientRect().left];
        })()`),
        id,
      ).toEqual([true, true, true]);
      expect(await a.ui(PLACES)).toEqual(places);
      if (SHOTS) writeFileSync(join(SHOTS, `assets-unused-${id}-60.png`), await a.capture());
    }
    await clickOn(a, { js: play });
    await a.waitFor(`${STORE}.playingAsset === "voice"`);
    press(a, "P");
    await a.waitFor(`${STORE}.playingAsset === null`);
    await a.pickFiles([join(dir, "assets/images/photo.png")]);
    await clickOn(a, { js: findOf("gone") });
    await a.waitFor(toasted("1 file found"), fileWait("find"));
    expect(await a.ui(PLACES)).toEqual(places);
    for (const id of ["voice", "gone"]) {
      await clickOn(a, { js: remove(id) });
      await a.waitFor(`!${row(id)}`, wait);
      await a.whenSettled();
    }
    expect(await a.ui(ASSETS)).toBe("photo,broken");
  });

  it("by its row's menu, key and button and from the palette: all that shows or plays it follows, and Undo", {
    timeout: room(12) + 4 * replacing + finding,
  }, async () => {
    const made = mkdtempSync(join(tmpdir(), "kinetic-replace-"));
    const picked = (name: string, bytes: Buffer) => {
      writeFileSync(join(made, name), bytes);
      return join(made, name);
    };
    try {
      const long = { id: "voice", type: "audio", path: "assets/audio/voice.wav" };
      const photo = { ...picture("p", "photo", 0), duration: 300 };
      const sound = { id: "s", asset: "voice", from: 0, duration: 300 };
      const a = await open(
        [FILES[0] as object, long, FILES[2] as object, FILES[3] as object],
        [
          { ...photo, props: { asset: "photo", w: 300, h: 200 } },
          { ...picture("g", "gone", 100), duration: 10 },
          sound,
        ],
        {
          "images/photo.png": pngFile(30, 20, { fill: 90 }),
          // Long enough that the replacement ends the audition even on the slow disk.
          "audio/voice.wav": soundOf(8_000 * 60),
        },
      );
      const dir = (await a.ui(DIR)) as string;
      const seen = (gray: number) =>
        a.waitFor(`${previewPixel(540, 960)}[0] === ${gray}`, { ...given, label: `gray ${gray}` });
      /** The gray of the thumbnail in the photo's row. */
      const thumb = (gray: number) =>
        a.waitFor(
          `(() => { const c = ${shown("photo")};
            return !!c && c.getContext("2d").getImageData(c.width / 2, c.height / 2, 1, 1).data[0] === ${gray}; })()`,
          { ...given, label: `a thumbnail of gray ${gray}` },
        );
      const wave = `document.querySelector('${TL} [data-clip="s"] .k-tlclip-wave-shape')?.getAttribute("d") ?? document.querySelector('${TL} [data-clip="s"] .k-tlclip-wave-shape')?.outerHTML`;
      await seen(90);
      await thumb(90);
      await a.waitFor(`!!(${wave})`);
      const clips = await a.ui(CLIPS);
      const still = await a.ui(PLACES);
      const before = await paths(a);

      // a picture, by its row's menu
      await a.pickFiles([
        picked(
          "a name much longer than the panel is wide, as cameras like it.png",
          pngFile(20, 30, { fill: 200 }),
        ),
      ]);
      await clickOn(a, { js: button("photo") }, { button: "right" });
      await a.waitFor(`!!${item("Replace File…")}`);
      expect(await a.ui(`!!${item("Find File…")}`)).toBe(false);
      await clickOn(a, { js: item("Replace File…") });
      await a.waitFor(toasted("“photo.png” replaced"), fileWait("replace"));
      await seen(200);
      await thumb(200);
      expect(await a.ui(PLACES)).toEqual(still);
      expect(await a.ui(CLIPS)).toEqual(clips);
      await a.waitFor(`document.activeElement === ${button("photo")}`);
      await a.whenSettled();
      await run(a, "app.undo");
      await seen(90);
      await thumb(90);
      expect(await paths(a)).toEqual(before);
      await run(a, "app.redo");
      await seen(200);
      await a.whenSettled();

      // a sound that plays by itself ends, as its file is another now; its clip has the new one,
      // shorter than the clip, which stays as long as it was and is no problem
      const wasWave = await a.ui(wave);
      await clickOn(a, { js: button("voice") });
      press(a, "P");
      await a.waitFor(`${STORE}.playingAsset === "voice"`);
      await a.pickFiles([picked("short.wav", soundOf(8_000))]);
      press(a, "R");
      await a.waitFor(toasted("“voice.wav” replaced"), fileWait("replace"));
      await a.waitFor(`${STORE}.playingAsset === null`, given);
      await a.waitFor(`!!(${wave}) && (${wave}) !== ${JSON.stringify(wasWave)}`, given);
      await a.whenSettled();
      expect(await paths(a)).toMatchObject({ voice: "assets/audio/short.wav" });
      expect(await a.ui(CLIPS)).toEqual(clips);
      const problems = `${STORE}.problems.concat(${STORE}.soundProblems).map((x) => x.asset).sort()`;
      expect(await a.ui(problems)).toEqual(["gone"]);
      /** The last sample the Preview is given that isn't silent, of the first 3 s, in seconds. */
      const heardUntil = async () => {
        await a.ui(`(window.last = 0, window.upTo = 0, window.__kineticPreview.sound.watch = ({ pos, mix }) => {
          window.upTo = pos;
          const i = mix.left.findLastIndex((x) => Math.abs(x) > 0.01);
          if (i >= 0) window.last = pos + i; }, ${STORE}.setFrame(0), ${STORE}.play(), 0)`);
        await a.waitFor("window.upTo > 48_000 * 2", { label: "2 s played", timeoutMs: 30_000 });
        return (await a.ui(`${STORE}.pause(), window.last / 48_000`)) as number;
      };
      expect(await heardUntil()).toBeCloseTo(1, 1);
      await run(a, "app.undo");
      await a.waitFor(`(${wave}) === ${JSON.stringify(wasWave)}`, given);
      await a.whenSettled();
      expect(await paths(a)).toMatchObject({ voice: "assets/audio/voice.wav" });
      expect(await heardUntil()).toBeGreaterThan(1.9);

      // the same file again: nothing, and nothing is said
      const history = "window.__kineticTest.history.entries().length";
      const quiet = [await a.ui(history), await a.ui("window.__kineticTest.toasts()")];
      await a.pickFiles([join(dir, "assets/audio/voice.wav")]);
      press(a, "R");
      await a.whenSettled(INPUT_WAIT_MS + replacing);
      expect([await a.ui(history), await a.ui("window.__kineticTest.toasts()")]).toEqual(quiet);

      // an unreadable one is replaced as well, from the palette's command
      await clickOn(a, { js: button("broken") });
      await a.pickFiles([picked("whole.png", pngFile(9, 9))]);
      await run(a, "assets.replace");
      await a.waitFor(toasted("“broken.png” replaced"), fileWait("replace"));
      const readable = (id: string) =>
        `!!${shown(id)} && !${button(id)}.hasAttribute("aria-disabled")`;
      await a.waitFor(
        `${readable("broken")} && !${row("broken")}.querySelector("[data-badge='asset-unreadable']")`,
        given,
      );
      await a.whenSettled();
      expect(await paths(a)).toMatchObject({ broken: "assets/images/whole.png" });

      // in the narrowest panel too the button is there to press, over the badge
      const width = (px: string) =>
        a.ui(`(document.querySelector('${PANEL}').style.width = "${px}", 0)`);
      await width("60px");
      await a.ui(`(${button("gone")}.focus(), 0)`);
      await a.settle();
      const over = `(() => { const r = ${row("gone")}.querySelector("[data-asset-pic]").getBoundingClientRect();
        const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return ${findOf("gone")}.contains(at); })()`;
      expect(await a.ui(over)).toBe(true);
      if (SHOTS) writeFileSync(join(SHOTS, "assets-find-60.png"), await a.capture());
      await width("");
      await a.settle();
      if (SHOTS) {
        writeFileSync(join(SHOTS, "assets-find.png"), await a.capture());
        await clickOn(a, { js: button("photo") }, { button: "right" });
        await a.waitFor(`!!${item("Replace File…")}`);
        writeFileSync(join(SHOTS, "assets-replace-menu.png"), await a.capture());
        press(a, "Escape");
        await a.settle();
      }

      // a missing one is found, by the button over its badge; no row has both
      expect(await a.ui(`document.querySelectorAll('${PANEL} .k-assets-find').length`)).toBe(1);
      expect(await a.ui(`${findOf("gone")}.getAttribute("aria-label")`)).toBe("Find “gone.png”…");
      expect(await a.ui(PLACES)).toEqual(still);
      await a.pickFiles([picked("gone.png", pngFile(9, 9))]);
      await clickOn(a, { js: findOf("gone") });
      await a.waitFor(toasted("1 file found"), fileWait("find"));
      await a.waitFor(
        `${readable("gone")} && !${row("gone")}.querySelector("[data-badge='asset-missing']")`,
        given,
      );
      // The same bytes as whole.png reuse that file.
      expect(await paths(a)).toMatchObject({ gone: "assets/images/whole.png" });
      expect(await a.ui(`${findOf("gone")} ?? null`)).toBeNull();
      await a.waitFor(`document.activeElement === ${button("gone")}`);
      await a.waitFor(`${STORE}.problems.length === 0`, given);
      expect(await a.ui(PLACES)).toEqual(still);
      expect(await a.errors()).toEqual([]);
      if (!SHOTS) return;
      await a.whenSettled();
      await run(a, "app.undo");
      await a.waitFor(`!!${findOf("gone")}`, given);
      await a.ui("window.kinetic.window.setZoom(2).then(() => 0)");
      await a.ui(`(${button("gone")}.focus(), 0)`);
      await a.settle();
      writeFileSync(join(SHOTS, "assets-find-200.png"), await a.capture());
    } finally {
      rmSync(made, { recursive: true, force: true });
    }
  });

  it("exports the replacement from the saved project", {
    timeout: room(1) + slowRelinkMs(1, "replace", slow) + 2 * FRAMES_WAIT_MS,
  }, async () => {
    const a = await open(FILES.slice(0, 1), [picture("p", "photo", 0)], {
      "images/photo.png": pngFile(30, 20, { fill: 40 }),
      "images/new.png": pngFile(30, 20, { fill: 200 }),
    });
    const dir = (await a.ui(DIR)) as string;
    await a.pickFiles([join(dir, "assets/images/new.png")]);
    await clickOn(a, { js: button("photo") });
    press(a, "R");
    await a.waitFor(toasted("“photo.png” replaced"), fileWait("replace", 1));
    await a.whenSettled();
    // The export reads its own snapshot. Decode the first frame and check the picture itself.
    expect(
      await a.ui(`(async () => {
        const { exports } = window.kinetic;
        const sessionId = ${STORE}.project.sessionId;
        exports.onState((s) => { window.__export = s; });
        await exports.place(sessionId);
        return exports.start({ sessionId, name: "after", range: { first: 0, last: 0 } });
      })()`),
    ).toMatchObject({ ok: true });
    await a.waitFor("window.__export && window.__export.state !== 'running'", {
      timeoutMs: FRAMES_WAIT_MS,
    });
    const end = (await a.ui("window.__export")) as ExportState;
    expect(end).toMatchObject({ state: "done", frames: 1, failedClips: 0 });
    if (end.state !== "done") return;
    await a.quit();
    const reader = await startDriver();
    try {
      const { width, height, fps, frames } = end;
      const settings = { width, height, fps, durationFrames: frames };
      const [gray] = await readVideo<number[]>(
        reader,
        { dir: dirname(dir), out: join(dir, end.name), settings },
        "window.result = decode(exported, (ctx) => ctx.getImageData(width / 2, height / 2, 1, 1).data[0]);",
      );
      expect(Math.abs((gray ?? 0) - 200)).toBeLessThan(10);
    } finally {
      await reader.quit();
    }
  });

  const FONTS = join(import.meta.dirname, "../../assets/fonts");

  it("a font in the Preview follows, and a sound while the Preview plays it", {
    timeout: room(4) + 2 * slowRelinkMs(2, "replace", slow),
  }, async () => {
    const made = mkdtempSync(join(tmpdir(), "kinetic-replace-"));
    try {
      const a = await open(
        [
          { id: "face", type: "font", path: "assets/fonts/face.ttf" },
          { id: "voice", type: "audio", path: "assets/audio/voice.wav" },
        ],
        [
          {
            id: "words",
            component: "Text",
            from: 0,
            duration: 300,
            props: { text: "Words", font: "face", size: 200, color: "#ffffff" },
          },
          // Every loop starts beyond the short file, but inside the original.
          { id: "s", asset: "voice", from: 0, duration: 300, offset: 30 },
        ],
        {
          "fonts/face.ttf": INTER,
          "audio/voice.wav": soundOf(8_000 * 20),
        },
      );
      const drawn = `${previewCanvas}.toDataURL()`;
      const first = await a.ui(drawn);
      await a.pickFiles([join(FONTS, "pacifico/Pacifico-Regular.ttf")]);
      await clickOn(a, { js: button("face") });
      press(a, "R");
      await a.waitFor(toasted("“face.ttf” replaced"), fileWait("replace", 2));
      await a.waitFor(`${drawn} !== ${JSON.stringify(first)}`, given);
      await a.whenSettled();
      expect(await paths(a)).toMatchObject({ face: "assets/fonts/Pacifico-Regular.ttf" });
      await run(a, "app.undo");
      await a.waitFor(`${drawn} === ${JSON.stringify(first)}`, given);
      await a.whenSettled();
      expect(await paths(a)).toMatchObject({ face: "assets/fonts/face.ttf" });

      writeFileSync(join(made, "short.wav"), soundOf(800));
      await a.pickFiles([join(made, "short.wav")]);
      await clickOn(a, { js: button("voice") });
      const heard = async (name: string, loud: boolean) => {
        await a.waitFor(
          `${DOC}.assets.find(x => x.id === "voice").path === "assets/audio/${name}"`,
        );
        await a.ui("window.loud = null");
        await a.waitFor(`window.loud === ${loud}`, { ...wait, label: `new samples from ${name}` });
        expect(await a.ui(`${STORE}.playback.playing`)).toBe(true);
      };
      await a.ui(`(window.__kineticPreview.sound.watch = ({ mix, late }) => {
        if (!late) window.loud = mix.left.some((x) => Math.abs(x) > 0.01);
      }, ${STORE}.setLoop(true), ${STORE}.play(), 0)`);
      await heard("voice.wav", true);
      press(a, "R");
      await a.waitFor(toasted("“voice.wav” replaced"), fileWait("replace", 2));
      await heard("short.wav", false);
      await run(a, "app.undo");
      await heard("voice.wav", true);
      await a.ui(`(${STORE}.pause(), 0)`);
      await a.whenSettled();
      expect(await a.errors()).toEqual([]);
    } finally {
      rmSync(made, { recursive: true, force: true });
    }
  });
});

describe("the rows' pictures", () => {
  it("shows a JPEG, a PNG, a turned photo upright, a sound and a font; a broken file its icon", {
    timeout: room(0),
  }, async () => {
    const sound = wavFile(1);
    for (let i = 44; i < sound.length; i += 2) sound.writeInt16LE(i % 4 ? 12000 : -12000, i);
    const a = await open(
      [
        { id: "photo", type: "image", path: "assets/images/photo.png" },
        { id: "flat", type: "image", path: "assets/images/flat.jpg" },
        { id: "phone", type: "image", path: "assets/images/phone.jpg" },
        { id: "voice", type: "audio", path: "assets/audio/voice.wav" },
        { id: "inter", type: "font", path: "assets/fonts/own.ttf" },
        { id: "broken", type: "image", path: "assets/images/broken.png" },
      ],
      [],
      {
        "images/flat.jpg": JPEG,
        "images/phone.jpg": Buffer.concat([JPEG.subarray(0, 2), exifTurn(6), JPEG.subarray(2)]),
        "audio/voice.wav": sound,
        "fonts/own.ttf": INTER,
      },
      countDecodes,
    );
    for (const id of ["photo", "flat", "phone", "inter"]) await a.waitFor(`!!${shown(id)}`, wait);
    await a.waitFor(`!!${row("voice")}.querySelector(".k-tlclip-wave-shape")`, wait);

    const size = (id: string) => a.ui(`(({ width, height }) => [width, height])(${shown(id)})`);
    expect(await size("photo")).toEqual([30, 20]);
    expect(await size("flat")).toEqual([88, 44]);
    expect(await size("phone")).toEqual([28, 56]);
    // never decoded at full size
    expect(await a.ui("window.__jpegs")).toEqual([
      [100, 50],
      [100, 50],
    ]);
    /** Whether the pixel at this part of the picture is red (or else blue). */
    const red = (id: string, x: number, y: number) =>
      a.ui(`((c) => { const [r, , b] = c.getContext("2d")
        .getImageData(Math.floor(c.width * ${x}), Math.floor(c.height * ${y}), 1, 1).data;
        return r > b; })(${shown(id)})`);
    expect([await red("flat", 0.2, 0.5), await red("flat", 0.8, 0.5)]).toEqual([true, false]);
    // turned a quarter to the right, what was left is on top
    expect([await red("phone", 0.5, 0.2), await red("phone", 0.5, 0.8)]).toEqual([true, false]);
    // the font's letters are there, on nothing
    const ink = (await a.ui(`((c) => { const d = c.getContext("2d")
      .getImageData(0, 0, c.width, c.height).data; let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 128) n++;
      return n / (c.width * c.height); })(${shown("inter")})`)) as number;
    expect(ink).toBeGreaterThan(0.05);
    expect(ink).toBeLessThan(0.7);

    await a.waitFor(`!!${row("broken")}.querySelector('[data-badge="asset-unreadable"]')`);
    expect(await a.ui(`!!${row("broken")}.querySelector("[data-asset-pic] svg")`)).toBe(true);
    // the place is the same whatever is in it, and nothing sticks out of it
    const places = (await a.ui(`[...document.querySelectorAll('${PANEL} [data-asset-pic]')]
      .map((pic) => { const p = pic.getBoundingClientRect();
        const c = pic.querySelector("canvas:not([hidden]), svg").getBoundingClientRect();
        return [p.width, p.height, c.left >= p.left - 0.5 && c.right <= p.right + 0.5 &&
          c.top >= p.top - 0.5 && c.bottom <= p.bottom + 0.5].join(); })`)) as string[];
    expect(new Set(places).size).toBe(1);
    expect(places[0]).toMatch(/true$/);
    // the upright photo, 28 x 56, is drawn as high as its place and keeps its shape
    const [high, wide] = (await a.ui(`((c) => { const box = c.getBoundingClientRect();
      const place = c.closest("[data-asset-pic]").getBoundingClientRect();
      return [box.height / place.height, box.width / box.height]; })(${shown("phone")})`)) as [
      number,
      number,
    ];
    expect(high).toBeCloseTo(1, 1);
    expect(wide).toBeCloseTo(0.5, 1);
  });

  it("are there again after the GPU process ended, on screen and kept, with nothing decoded", {
    timeout: room(0),
  }, async () => {
    const a = await open(
      [
        { id: "photo", type: "image", path: "assets/images/photo.png" },
        { id: "flat", type: "image", path: "assets/images/flat.jpg" },
        { id: "inter", type: "font", path: "assets/fonts/own.ttf" },
      ],
      [],
      { "images/flat.jpg": JPEG, "fonts/own.ttf": INTER },
    );
    const ids = ["photo", "flat", "inter"];
    const all = `[${ids.map(shown).join()}].every(Boolean)`;
    await a.waitFor(all, wait);
    /** Which of the pictures have anything drawn on them. */
    const drawn = `[${ids.map(shown).join()}].map((c) => c.getContext("2d")
      .getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v > 128)).join()`;
    expect(await a.ui(drawn)).toBe("true,true,true");
    await countDecodes(a);
    // heard after the panel hears it: until then a canvas can still hold the old picture
    await a.ui(`(window.__restored = 0, [${ids.map(shown).join()}].forEach((c) =>
      c.addEventListener("contextrestored", () => { window.__restored++; })), 0)`);

    const pid = await a.gpuPid();
    if (!pid) throw new Error("the app has no GPU process");
    process.kill(pid, "SIGKILL");
    await a.waitFor("window.__restored === 3", {
      timeoutMs: OPEN_WAIT_MS,
      label: "a new GPU process",
    });
    expect(await a.ui(drawn), "the rows in view").toBe("true,true,true");
    expect(await a.ui("window.__decodes"), "from the kept ones").toBe(0);

    // the rows go and come back, and take the kept ones
    await a.ui(`(document.querySelector('${PANEL} input').focus(), 0)`);
    typeText(a, "nothing");
    await a.waitFor(`!${row("photo")}`);
    press(a, "Escape");
    await a.waitFor(all, wait);
    expect(await a.ui(drawn), "rows that come back").toBe("true,true,true");
  });

  it("of a long list decodes only what shows, and nothing again after a scroll or a reload", {
    timeout: room(1),
  }, async () => {
    const ids = Array.from({ length: 300 }, (_, n) => n);
    let folder = "";
    const a = await open(
      ids.map((n) => ({ id: `p${n}`, type: "image", path: `assets/images/p${n}.png` })),
      [],
      Object.fromEntries(
        ids.map((n) => [`images/p${n}.png`, pngFile(60 + (n >> 8), 40, { fill: n & 255 })]),
      ),
      (app, dir) => {
        folder = dir;
        return countDecodes(app);
      },
    );
    /** The rows in view, and how many of them have their picture. */
    const inView = `(() => {
      const box = document.querySelector('${PANEL} .k-assets-scroll').getBoundingClientRect();
      const rows = [...document.querySelectorAll('${PANEL} [data-asset]')].filter((li) => {
        const r = li.getBoundingClientRect(); return r.bottom > box.top && r.top < box.bottom; });
      return [rows.length, rows.filter((li) => li.querySelector("canvas:not([hidden])")).length];
    })()`;
    const allDrawn = `(([rows, drawn]) => rows > 0 && rows === drawn)(${inView})`;
    const decodes = async () => (await a.ui("window.__decodes")) as number;
    const scrollTo = (top: string) =>
      a.ui(`(() => { const s = document.querySelector('${PANEL} .k-assets-scroll');
        s.scrollTop = ${top}; return 0; })()`);
    await a.waitFor(allDrawn, wait);
    await a.settle();
    const [rows] = (await a.ui(inView)) as [number];
    const first = await decodes();
    // a row at an edge may count as in view here and not there
    expect(Math.abs(first - rows)).toBeLessThanOrEqual(1);

    await scrollTo("s.scrollHeight");
    await a.waitFor(`!!${shown("p299")} && ${allDrawn}`, wait);
    await a.settle();
    const second = await decodes();
    expect(second - first).toBeLessThanOrEqual(rows + 2);
    await scrollTo("0");
    await a.waitFor(`!!${shown("p0")} && ${allDrawn}`, wait);
    expect(await decodes()).toBe(second);

    // the same bytes read again
    const reads = (await a.ui(`${STORE}.reads`)) as number;
    const file = join(folder, "project.json");
    await a.whenSettled();
    const text = readFileSync(file, "utf8");
    writeFileSync(file, `${text}\n`);
    await a.waitFor(`${STORE}.reads > ${reads}`, wait);
    await a.settle();
    expect(await a.ui(allDrawn)).toBe(true);
    expect(await decodes()).toBe(second);
  });
});

describe("a placed picture, changed as a person would (#438)", () => {
  it("another picture of another shape shows whole, neither cropped nor stretched", {
    timeout: room(2),
  }, async () => {
    const a = await open(
      [
        { id: "flat", type: "image", path: "assets/images/flat.jpg" },
        { id: "tall", type: "image", path: "assets/images/tall.png" },
      ],
      [],
      { "images/tall.png": pngFile(400, 800), "images/flat.jpg": JPEG },
    );
    await a.ui("window.__kineticTest.api.runCommand('window.show.inspector').then(() => 0)");
    await a.ui(`(${STORE}.setFrame(0), 0)`);
    /** What the Preview shows at these places, from the middle of the 1080 x 1920 video. */
    const seen = (places: Point[]) => `(() => {
      const from = document.querySelector("[data-preview-canvas]");
      const c = document.createElement("canvas");
      c.width = from.width; c.height = from.height;
      const g = c.getContext("2d");
      g.drawImage(from, 0, 0);
      const s = c.width / 1080;
      return ${JSON.stringify(places)}.map(([x, y]) => {
        const [r, gr, b] = g.getImageData(Math.round((540 + x) * s), Math.round((960 + y) * s), 1, 1).data;
        return r > 200 ? "red" : b > 200 ? "blue" : r > 80 && gr > 80 ? "grey" : "none";
      }).join(); })()`;
    await clickOn(a, { js: button("tall") }, { clickCount: 2 });
    await a.waitFor(`${CLIPS}[0]?.props.asset === "tall"`, wait);
    await a.whenSettled();
    // 400 x 800, as the file
    const ends: Point[] = [
      [0, -380],
      [0, 380],
      [0, -420],
    ];
    await a.waitFor(`${seen(ends)} === "grey,grey,none"`, { label: "the tall picture" });

    const select = `[...document.querySelectorAll('[data-inspector-section="inspector.content"] select')]
      .find((x) => x.value === "tall" || x.value === "flat")`;
    await a.waitFor(`!!${select}`);
    await a.ui(`(${select}.focus(), 0)`);
    await stepSelect(a, select, "Down");
    await a.waitFor(`${CLIPS}[0].props.asset === "flat"`, wait);
    await a.whenSettled();
    // in the same place, 400 wide, and so 200 tall: both its ends, and nothing above or below
    // (off its middle, where red and blue mix)
    const whole: Point[] = [
      [-180, 0],
      [180, 0],
      [-180, -85],
      [180, 85],
      [-90, -120],
      [90, 120],
    ];
    await a.waitFor(`${seen(whole)} === "red,blue,red,blue,none,none"`, {
      label: "the flat picture, whole",
    });
    expect(await a.ui(`${STORE}.clipErrors.length`)).toBe(0);
  });
});
