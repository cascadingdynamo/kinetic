/**
 * The Assets panel in the real window (design 2026-12-21, "Assets panel", first version): its
 * rows and their states, an asset put on the Timeline by the keyboard, a double-click and a drag,
 * a lane that refuses it, a row's menu, badges over an edit, Remove Asset and what a second click or
 * Delete does there, the empty panel, a list of a thousand, its order and Unused Only, an asset's
 * clips selected from its row, a sound played there (its samples: app-preview-sound.test.ts), another file for an asset (#62), the rows' pictures: what is drawn for each kind, and how much is decoded for them, and a placed picture
 * exchanged for one of another shape (#438).
 */
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ExportState } from "../../src/shared/exports.js";
import { exifTurn, pngFile, wavFile } from "../helpers/media-files.js";
import { wavFile as soundOf } from "../helpers/sound-bytes.js";
import {
  INTEGRATION_TIMEOUT_MS,
  slowImportMs,
  slowRelinkMs,
  slowWritesMs,
} from "../helpers/test-timeouts.js";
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
import { startDriver } from "./electron-harness.js";
import { previewCanvas, previewPixel } from "./preview-pixel.js";
import { readVideo } from "./read-video.js";
import { timelineProject } from "./timeline-project.js";
import { STORE, TL, timelineWindows } from "./timeline-window.js";

const slow = Number(process.env.KINETIC_SLOW_IO || 0);
/** An existing folder to save assets-play-<off|on>.png to. */
const SHOTS = process.env.KINETIC_SHOTS_DIR;
/** For a test that makes `writes` project writes. */
const room = (writes: number) => INTEGRATION_TIMEOUT_MS + slowWritesMs(writes, slow);
const wait = { timeoutMs: INPUT_WAIT_MS + slowWritesMs(1, slow) };
const fileWait = (action: "find" | "replace", listed = FILES.length) => ({
  timeoutMs: wait.timeoutMs + slowRelinkMs(listed, action, slow),
});

const { project, openTimeline } = timelineWindows();
const PANEL = '[data-panel-body="assets"]';
const DOC = `${STORE}.project.load.project`;
const CLIPS = `${DOC}.tracks.flatMap((x) => x.clips)`;
const row = (id: string) => `document.querySelector('${PANEL} [data-asset="${id}"]')`;
const button = (id: string) => `${row(id)}.querySelector("button")`;
const FOCUSED = `document.activeElement?.closest("[data-asset]")?.dataset.asset`;
/** The keyboard is on the box around the list, as after its row went. */
const ON_BOX = `document.activeElement === document.querySelector('${PANEL} .k-assets-box')`;
/** The row the list's keys act on, marked. */
const MARKED = `[...document.querySelectorAll('${PANEL} [aria-selected="true"]')]
  .map((b) => b.closest("[data-asset]").dataset.asset).join()`;
const GHOST = `!!document.querySelector('${TL} .k-tl-ghost')`;
const REFUSED = `!!document.querySelector('${TL} .k-tllane--refused')`;

const picture = (id: string, asset: string, from: number) => ({
  id,
  component: "Image",
  from,
  duration: 30,
  props: { asset, w: 30, h: 20 },
});
const FILES = [
  { id: "photo", type: "image", path: "assets/images/photo.png" },
  { id: "voice", type: "audio", path: "assets/audio/voice.wav" },
  { id: "gone", type: "image", path: "assets/images/gone.png" },
  { id: "broken", type: "image", path: "assets/images/broken.png" },
];

/** The assets as the panel lists them by default: newest first. */
const ASSETS = `[...${DOC}.assets].reverse().map((x) => x.id).join()`;

/** The app on a project with these assets, listed in this order (so the last came in first), their files written but for gone.png, and the panel
    in front. `more`: other files of the `assets` folder; `before`: runs before the panel shows;
    `picked`: what Import Files… gets from the file dialog. */
async function open(
  assets: object[] = FILES,
  clips: object[] = [],
  more: Record<string, Buffer> = {},
  before?: (a: AppHarness, dir: string) => Promise<unknown>,
  picked?: string[],
): Promise<AppHarness> {
  const tracks = [
    { id: "main", name: "Main", kind: "visual", clips: clips.filter((c) => !("asset" in c)) },
    { id: "sound", name: "Sound", kind: "audio", clips: clips.filter((c) => "asset" in c) },
  ];
  const dir = project({
    ...timelineProject(tracks, { durationFrames: 300 }),
    assets: [...assets].reverse(),
  });
  const files: Record<string, Buffer> = {
    "images/photo.png": pngFile(30, 20),
    "images/broken.png": Buffer.from("no picture"),
    "audio/voice.wav": wavFile(1),
    ...more,
  };
  for (const [name, bytes] of Object.entries(files)) {
    const at = join(dir, "assets", name);
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, bytes);
  }
  const a = await openTimeline(dir, clips.length > 0, undefined, picked);
  // openTimeline waits for a clip's lane only when there are clips
  await a.waitFor(`!!document.querySelector('${TL} .k-tl-head[data-track="sound"]')`);
  await before?.(a, dir);
  await a.ui("window.__kineticTest.api.runCommand('window.show.assets').then(() => 0)");
  await a.waitFor(`!!document.querySelector('${PANEL}')`);
  await a.waitFor(`${STORE}.checksSettled`, { label: "the preview's worker has read the files" });
  await a.settle();
  return a;
}
type Point = [number, number];
const centre = async (a: AppHarness, js: string): Promise<Point> =>
  (await a.ui(`(() => { const r = ${js}.getBoundingClientRect();
    return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`)) as Point;
/** The middle of the lane of `track`. */
const onLane = async (a: AppHarness, track: string): Promise<Point> =>
  (await a.ui(`(() => {
    const r = document.querySelector('${TL} .k-tl-lanes').getBoundingClientRect();
    const h = document.querySelector('${TL} .k-tl-head[data-track="${track}"]').getBoundingClientRect();
    return [Math.round(r.left + r.width / 2), Math.round(h.top + h.height / 2)]; })()`)) as Point;

describe("the Assets panel", () => {
  it("lists each file with its name, kind, uses and whether it can be read", {
    timeout: room(0),
  }, async () => {
    const a = await open(FILES, [picture("a", "photo", 0), picture("b", "photo", 40)]);
    await a.waitFor(`!!${row("broken")}.querySelector('[data-badge="asset-unreadable"]')`);
    const rows = (await a.ui(`[...document.querySelectorAll('${PANEL} [data-asset]')].map((li) => {
      const b = li.querySelector("button");
      return [b.textContent, b.getAttribute("aria-label"), b.getAttribute("aria-disabled"),
        [...li.querySelectorAll("[data-badge]")].map((x) => x.dataset.badge).join()]; })`)) as [];
    expect(rows).toEqual([
      ["photo.png2", "photo.png, Picture, Used by 2 Clips", null, "asset-uses"],
      ["voice.wav", "voice.wav, Sound, Not Used", null, ""],
      ["gone.png", "gone.png, Picture, Not Used, File Missing", "true", "asset-missing"],
      ["broken.png", "broken.png, Picture, Not Used, File Unreadable", "true", "asset-unreadable"],
    ]);
    const hint = await a.ui(
      `document.getElementById(${button("voice")}.getAttribute("aria-describedby")).textContent`,
    );
    expect(hint).toContain("P plays or stops");
    expect(hint).toContain("R finds or replaces");
    expect(hint).toContain("Delete removes unused assets");
    // every column at one place, whatever a row holds
    const lefts =
      (await a.ui(`["[data-asset-pic]", ".k-assets-name", "[data-badge-slot]"].map((s) =>
      new Set([...document.querySelectorAll('${PANEL} [data-asset]')].map((li) =>
        li.querySelector(s).getBoundingClientRect().left)).size)`)) as number[];
    expect(lefts).toEqual([1, 1, 1]);
    // what is wrong with a file stands in its picture's place, and the name goes on to the count
    expect(
      await a.ui(`["gone", "broken"].map((id) =>
        document.querySelector('${PANEL} [data-asset="' + id + '"] [data-asset-pic]')
          .querySelectorAll("[data-badge], :scope > svg").length).join()`),
    ).toBe("1,1");
    expect(
      await a.ui(
        `document.querySelectorAll('${PANEL} [data-asset="gone"] [data-badge-slot]').length`,
      ),
    ).toBe(1);
  });

  it("by keyboard: one tab stop, arrows, Enter adds at the playhead, Delete removes, Undo", {
    timeout: room(4),
  }, async () => {
    const a = await open();
    const stops = `[...document.querySelectorAll('${PANEL} [data-asset] button')]
      .filter((b) => b.tabIndex === 0).length`;
    expect(await a.ui(stops)).toBe(1);
    await a.ui(`(${STORE}.setFrame(12), ${button("photo")}.focus(), 0)`);
    press(a, "End");
    await a.waitFor(`${FOCUSED} === "broken"`);
    press(a, "Enter"); // it can't be read, so nothing is added
    press(a, "Home");
    await a.waitFor(`${FOCUSED} === "photo"`);
    press(a, "Down");
    await a.waitFor(`${FOCUSED} === "voice"`);
    expect(await a.ui(stops)).toBe(1);
    expect(await a.ui(`${CLIPS}.length`)).toBe(0);
    press(a, "Up");
    await a.waitFor(`${FOCUSED} === "photo"`);
    press(a, "Enter");
    await a.waitFor(`${CLIPS}.length === 1`, wait);
    expect(await a.ui(`${CLIPS}[0].from`)).toBe(12);
    expect(await a.ui(`${CLIPS}[0].props.asset`)).toBe("photo");
    await a.waitFor(`!!${row("photo")}.querySelector('[data-badge="asset-uses"]')`);
    // the new clip has the keyboard
    await a.waitFor("!!document.activeElement?.closest('[data-clip]')");
    await a.whenSettled();

    // in use, so Delete leaves it and says why; the next one is unused, and the row after it takes
    // the keyboard
    await a.ui(`(${button("photo")}.focus(), 0)`);
    press(a, "Delete");
    await a.waitFor(
      `${STORE}.toasts.some((x) => x.text === "Couldn't remove photo.png. Change or delete the clip using it first.")`,
    );
    press(a, "Down");
    await a.waitFor(`${FOCUSED} === "voice"`);
    press(a, "Delete");
    await a.waitFor(`!${row("voice")}`, wait);
    await a.waitFor(`${FOCUSED} === "gone"`);
    expect(await a.ui(ASSETS)).toBe("photo,gone,broken");
    expect(await a.ui(`${CLIPS}.length`)).toBe(1);
    await a.whenSettled();
    await a.ui("window.__kineticTest.api.runCommand('app.undo').then(() => 0)");
    await a.waitFor(`!!${row("voice")}`, wait);
    await a.whenSettled();
  });

  it("a clicked row is marked while the list has the focus, and Delete is its own, not the clip's", {
    timeout: room(2),
  }, async () => {
    const a = await open(FILES, [picture("a", "photo", 0)]);
    const ground = (id: string) => a.ui(`getComputedStyle(${button(id)}).backgroundColor`);
    const clip = { js: `document.querySelector('${TL} [data-clip="a"]')` };
    await clickOn(a, clip);
    await a.waitFor(`${STORE}.selection.clips.join() === "a"`);
    expect(await a.ui(MARKED)).toBe("");
    const plain = await ground("voice");

    await clickOn(a, { js: button("voice") });
    await a.waitFor(`${MARKED} === "voice"`);
    // as chosen as a pressed one, also with the pointer still on it
    const pressed = await a.ui(`(() => { const d = document.createElement("i");
      d.style.background = "var(--k-press)"; document.body.append(d);
      const c = getComputedStyle(d).backgroundColor; d.remove(); return c; })()`);
    expect(await ground("voice")).toBe(pressed);
    expect(await ground("photo")).toBe(plain);
    // a file that can't be placed can still be removed, so it is marked too
    await clickOn(a, { js: button("gone") });
    await a.waitFor(`${MARKED} === "gone"`);
    expect(await ground("gone")).toBe(pressed);

    // the clip is still selected and keeps its place; the marked asset goes
    expect(await a.ui(`${STORE}.selection.clips.join()`)).toBe("a");
    press(a, "Delete");
    await a.waitFor(`!${row("gone")}`, wait);
    await a.waitFor(`${MARKED} === "broken"`);
    await a.whenSettled();
    expect(await a.ui(`${CLIPS}.map((c) => c.id).join()`)).toBe("a");
    expect(await a.ui(ASSETS)).toBe("photo,voice,broken");

    // and the other way round: a click on the clip, though it was selected already, gives it Delete
    await clickOn(a, clip);
    await a.waitFor(`${MARKED} === ""`);
    press(a, "Delete");
    await a.waitFor(`${CLIPS}.length === 0`, wait);
    await a.whenSettled();
    expect(await a.ui(ASSETS)).toBe("photo,voice,broken");
  });

  it("after a mouse click, Enter adds the clicked asset or presses Remove Asset, and nothing else", {
    timeout: room(2),
  }, async () => {
    const a = await open();
    await a.ui(`(${STORE}.setFrame(100), 0)`);
    const at = `[${STORE}.playback.frame, ${STORE}.playback.playing].join()`;
    // one that can't be placed: no clip, and not the app's own Enter (Stop and Return) either
    await clickOn(a, { js: button("gone") });
    await a.waitFor(`${FOCUSED} === "gone"`);
    press(a, "Enter");
    await a.settle();
    expect(await a.ui(at)).toBe("100,false");
    expect(await a.ui(`${CLIPS}.length`)).toBe(0);
    await clickOn(a, { js: button("photo") });
    await a.waitFor(`${FOCUSED} === "photo"`);
    press(a, "Enter");
    await a.waitFor(`${CLIPS}.length === 1`, wait);
    await a.whenSettled();
    expect(await a.ui(`${CLIPS}.map((c) => [c.props.asset, c.from].join()).join()`)).toBe(
      "photo,100",
    );
    expect(await a.ui(at)).toBe("100,false");

    // pressed, and let go elsewhere: the focus stays on it
    const cross = `${row("voice")}.querySelector(".k-assets-remove button")`;
    a.press(await centre(a, cross));
    a.release(await centre(a, button("gone")));
    await a.waitFor(`document.activeElement === ${cross}`);
    press(a, "Enter");
    await a.waitFor(`!${row("voice")}`, wait);
    await a.whenSettled();
    expect(await a.ui(ASSETS)).toBe("photo,gone,broken");
    expect(await a.ui(`${CLIPS}.length`)).toBe(1);
    expect(await a.ui(at)).toBe("100,false");
  });

  const MENU = '.k-menu[role="menu"]';
  const item = (name: string) =>
    `[...document.querySelectorAll('${MENU} [role="menuitem"]')].find((x) => x.querySelector(".k-menu-label").textContent === "${name}")`;
  /** Each item: its name, whether it is dimmed and why. */
  const items = `[...document.querySelectorAll('${MENU} [role="menuitem"]')].map((x) =>
    [x.querySelector(".k-menu-label").textContent, x.getAttribute("aria-disabled"), x.getAttribute("aria-description")])`;
  const MENU_OPEN = `(document.querySelector('${MENU}')?.contains(document.activeElement) ?? false)`;
  const MENU_CLOSED = `!document.querySelector('${MENU}')`;

  it("a row's menu, by right-click, adds it at the playhead, and says why it can't", {
    timeout: room(1),
  }, async () => {
    const a = await open(FILES, [picture("a", "photo", 0)]);
    await a.ui(`(${STORE}.setFrame(100), 0)`);
    const boxes = `JSON.stringify([...document.querySelectorAll('${PANEL} [data-asset]')]
      .map((x) => { const r = x.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }))`;
    const before = await a.ui(boxes);
    await clickOn(a, { js: button("gone") }, { button: "right" });
    await a.waitFor(MENU_OPEN);
    expect(await a.ui(items)).toEqual([
      ["Add at Playhead", "true", "Its file is missing"],
      ["Select Asset's Clips", "true", "No clip uses this asset"],
      ["Find File…", null, null],
      ["Remove Asset", null, null],
    ]);
    // at the pointer, over the list, which marks the row it is for
    const [x, y] = await centre(a, button("gone"));
    const corner = (await a.ui(
      `(({ left, top }) => [left, top])(document.querySelector('${MENU}').getBoundingClientRect())`,
    )) as Point;
    expect(Math.abs(corner[0] - x)).toBeLessThanOrEqual(1);
    expect(Math.abs(corner[1] - y)).toBeLessThanOrEqual(1);
    expect(await a.ui(boxes)).toBe(before);
    expect(await a.ui(MARKED)).toBe("gone");
    await clickOn(a, { js: item("Add at Playhead") });
    await a.settle();
    expect(await a.ui(MENU_OPEN)).toBe(true);
    press(a, "Escape");
    await a.waitFor(MENU_CLOSED);
    await a.waitFor(`${FOCUSED} === "gone"`);
    expect(await a.ui(MARKED)).toBe("gone");

    // closed by a click on a clip, which gives Delete to the Timeline
    await clickOn(a, { js: button("gone") }, { button: "right" });
    await a.waitFor(MENU_OPEN);
    await clickOn(a, { js: `document.querySelector('${TL} [data-clip="a"]')` });
    await a.waitFor(`${MENU_CLOSED} && ${MARKED} === ""`);
    expect(await a.ui(`${FOCUSED} ?? null`)).toBe(null);

    await clickOn(a, { js: button("photo") }, { button: "right" });
    await a.waitFor(MENU_OPEN);
    expect(await a.ui(items)).toEqual([
      ["Add at Playhead", null, null],
      ["Select Asset's Clips", null, null],
      ["Replace File…", null, null],
      ["Remove Asset", "true", "1 clip uses it"],
    ]);
    await clickOn(a, { js: item("Add at Playhead") });
    await a.waitFor(`${CLIPS}.length === 2`, wait);
    expect(await a.ui(MENU_CLOSED)).toBe(true);
    // the new clip is selected and has the keyboard, as after Enter
    const added = `${CLIPS}.find((c) => c.id !== "a")`;
    await a.waitFor(`${STORE}.selection.clips.join() === ${added}.id`);
    await a.waitFor(`document.activeElement?.closest("[data-clip]")?.dataset.clip === ${added}.id`);
    expect(await a.ui(`${added}.from`)).toBe(100);
    await a.whenSettled();
  });

  it("a row's menu, by Shift+F10, removes it, and the next row has the keyboard", {
    timeout: room(1),
  }, async () => {
    const a = await open();
    await a.ui(`(${button("photo")}.focus(), 0)`);
    press(a, "Down");
    await a.waitFor(`${FOCUSED} === "voice"`);
    press(a, "F10", ["shift"]);
    await a.waitFor(`document.activeElement === ${item("Add at Playhead")}`);
    press(a, "Escape");
    await a.waitFor(MENU_CLOSED);
    await a.waitFor(`${FOCUSED} === "voice"`);
    press(a, "F10", ["shift"]);
    await a.waitFor(MENU_OPEN);
    for (let i = 0; i < 4; i++) press(a, "Down");
    await a.waitFor(`document.activeElement === ${item("Remove Asset")}`);
    press(a, "Enter");
    await a.waitFor(`!${row("voice")}`, wait);
    await a.waitFor(`${MENU_CLOSED} && ${FOCUSED} === "gone"`);
    await a.whenSettled();
    expect(await a.ui(ASSETS)).toBe("photo,gone,broken");
    expect(await a.ui(`${CLIPS}.length`)).toBe(0);
  });

  it("a file's badge stays on its row, and never leaves it, over an edit and a removal", {
    timeout: room(2),
  }, async () => {
    const a = await open([
      ...FILES.slice(0, 1),
      FILES[2],
      FILES[1],
      FILES[3],
      { ...FILES[0], id: "last" },
    ] as object[]);
    await a.waitFor(`!!${row("broken")}.querySelector('[data-badge="asset-unreadable"]')`);
    // every frame's rows: whether each has a badge in its picture's place, and is dimmed
    await a.ui(`(() => { window.__rows = new Set();
      const look = () => {
        for (const li of document.querySelectorAll('${PANEL} [data-asset]'))
          window.__rows.add([li.dataset.asset,
            li.querySelector("[data-asset-pic] [data-badge]")?.dataset.badge ?? "none",
            li.querySelector("button").getAttribute("aria-disabled") ?? "on"].join());
        requestAnimationFrame(look); };
      look(); return 0; })()`);
    const reads = (await a.ui(`${STORE}.reads`)) as number;
    await clickOn(a, { js: button("voice") }, { clickCount: 2 });
    await a.waitFor(`${CLIPS}.length === 1 && ${STORE}.reads > ${reads}`, wait);
    await a.whenSettled();
    await a.ui(`(${button("photo")}.focus(), 0)`);
    press(a, "Delete");
    await a.waitFor(`!${row("photo")} && ${STORE}.reads > ${reads + 1}`, wait);
    await a.whenSettled();
    await a.settle();
    expect(((await a.ui("[...window.__rows]")) as string[]).sort()).toEqual([
      "broken,asset-unreadable,true",
      "gone,asset-missing,true",
      "last,none,on",
      "photo,none,on",
      "voice,none,on",
    ]);
  });

  it("a sound the Preview can't play has the badge and can't be placed", {
    timeout: room(0),
  }, async () => {
    const a = await open(
      [...FILES.slice(0, 2), { id: "bad", type: "audio", path: "assets/audio/bad.wav" }],
      [{ id: "s", asset: "bad", from: 0, duration: 60 }],
      { "audio/bad.wav": Buffer.from("this is no sound".repeat(500)) },
    );
    await a.waitFor(`!!${row("bad")}.querySelector('[data-badge="asset-unreadable"]')`, {
      timeoutMs: OPEN_WAIT_MS,
      label: "the Preview has tried the sound",
    });
    expect(
      await a.ui(`["aria-label", "aria-disabled"].map((x) => ${button("bad")}.getAttribute(x))`),
    ).toEqual(["bad.wav, Sound, Used by 1 Clip, File Unreadable", "true"]);
    expect(await a.ui(`${button("voice")}.getAttribute("aria-disabled")`)).toBe(null);
  });

  it("one click chooses a row and adds nothing; a double-click adds a clip", {
    timeout: room(1),
  }, async () => {
    const a = await open();
    await clickOn(a, { js: button("voice") });
    await a.waitFor(`${FOCUSED} === "voice"`);
    expect(await a.ui(`${CLIPS}.length`)).toBe(0);
    await clickOn(a, { js: button("photo") }, { clickCount: 2 });
    await a.waitFor(`${CLIPS}.length === 1`, wait);
    await a.whenSettled();
    expect(await a.ui(`${CLIPS}.length`)).toBe(1);
  });

  it("dragged onto a lane it lands where the outline shows; a lane of another kind refuses it", {
    timeout: room(1),
  }, async () => {
    const a = await open(FILES, [picture("a", "photo", 0)]);
    const boxes = `JSON.stringify([...document.querySelectorAll('${PANEL} [data-asset], ${TL} .k-tl-head')]
      .map((x) => { const r = x.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }))`;
    const before = await a.ui(boxes);

    // over the audio lane: refused, and letting go adds nothing
    a.press(await centre(a, button("photo")));
    a.moveHeld(await onLane(a, "sound"), { steps: 5 });
    await a.waitFor(REFUSED);
    expect(await a.ui(GHOST)).toBe(false);
    expect(await a.ui(boxes)).toBe(before);
    a.release(await onLane(a, "sound"));
    await a.waitFor(`!${REFUSED}`);
    await a.settle();
    expect(await a.ui(`${CLIPS}.length`)).toBe(1);

    // Esc over the right lane: nothing either
    const to = await onLane(a, "main");
    a.press(await centre(a, button("photo")));
    a.moveHeld(to, { steps: 5 });
    await a.waitFor(GHOST);
    press(a, "Escape");
    await a.waitFor(`!(${GHOST})`);
    a.release(to);
    await a.settle();
    expect(await a.ui(`${CLIPS}.length`)).toBe(1);

    a.press(await centre(a, button("photo")));
    a.moveHeld(to, { steps: 5 });
    await a.waitFor(GHOST);
    const left = `document.querySelector('${TL} .k-tl-ghost').getBoundingClientRect().left`;
    const shown = (await a.ui(left)) as number;
    // the row's keys do nothing meanwhile, and Enter isn't the app's Stop and Return either
    await a.ui(`(${STORE}.setFrame(10), 0)`);
    press(a, "Enter");
    press(a, "Enter", ["shift"]);
    press(a, "F10", ["shift"]);
    await a.settle();
    await a.whenSettled();
    expect(
      await a.ui(`[${CLIPS}.length, ${STORE}.playback.frame, ${MENU_CLOSED}, ${GHOST}]`),
    ).toEqual([1, 10, true, true]);
    a.release(to);
    await a.waitFor(`${CLIPS}.length === 2`, wait);
    const clip = `document.querySelector('${TL} [data-clip]:not([data-clip="a"])')`;
    await a.waitFor(`!!${clip}`);
    expect(await a.ui(GHOST)).toBe(false);
    expect(await a.ui(`${DOC}.tracks.find((x) => x.id === "main").clips.length`)).toBe(2);
    const landed = (await a.ui(`${clip}.getBoundingClientRect().left`)) as number;
    expect(Math.abs(landed - shown)).toBeLessThanOrEqual(2);
    await a.whenSettled();
  });

  it("the first clip lands at its outline's frame, and the lanes then fit it whole", {
    timeout: room(1),
  }, async () => {
    const a = await open();
    const to = await onLane(a, "main");
    a.press(await centre(a, button("photo")));
    a.moveHeld(to, { steps: 5 });
    await a.waitFor(GHOST);
    /** Left and right edge from the lanes' start, in frames by the box's own width (150 frames). */
    const frames = (js: string) =>
      a.ui(`(() => { const r = ${js}.getBoundingClientRect();
        const lanes = document.querySelector('${TL} .k-tl-lanes').getBoundingClientRect();
        return { from: ((r.left - lanes.left) / r.width) * 150, past: r.right - lanes.right }; })()`) as Promise<{
        from: number;
        past: number;
      }>;
    const shown = await frames(`document.querySelector('${TL} .k-tl-ghost')`);
    a.release(to);
    await a.waitFor(`${CLIPS}.length === 1`, wait);
    await a.whenSettled();
    const landed = await frames(`document.querySelector('${TL} [data-clip]')`);
    expect(Math.abs(landed.from - shown.from)).toBeLessThan(1);
    expect(await a.ui(`${CLIPS}[0].from`)).toBe(Math.round(shown.from));
    expect(landed.past).toBeLessThan(0);
  });

  const remove = (id: string) => `${row(id)}.querySelector(".k-assets-remove button")`;

  // one no clip uses has its own Remove Asset there, one in use its count
  it.each([
    ["unused", []],
    ["in use", [picture("a", "photo", 0)]],
  ])(
    "a double-click on Remove Asset removes one: the next row, %s, slides under it",
    {
      timeout: room(1),
    },
    async (_how, clips) => {
      const a = await open([FILES[1], FILES[0]] as object[], clips);
      const at = await centre(a, remove("voice"));
      await clickOn(a, { js: remove("voice") });
      await a.waitFor(`!${row("voice")}`, wait);
      await a.settle();
      // raw-click: the second click of a double-click, where the pointer rests
      a.input({ type: "mouseDown", x: at[0], y: at[1], button: "left", clickCount: 2 });
      a.input({ type: "mouseUp", x: at[0], y: at[1], button: "left", clickCount: 2 });
      await a.whenSettled();
      expect(await a.ui(ASSETS)).toBe("photo");
      expect(await a.ui(`${CLIPS}.length`)).toBe(clips.length);
    },
  );

  it("Delete with the focus on Remove Asset removes that asset and no clip", {
    timeout: room(1),
  }, async () => {
    const a = await open(FILES, [picture("a", "photo", 0)]);
    await clickOn(a, { js: `document.querySelector('${TL} [data-clip="a"]')` });
    // pressed, and let go elsewhere: no click, and the focus stays on it
    a.press(await centre(a, remove("voice")));
    a.release(await centre(a, button("photo")));
    await a.waitFor(`document.activeElement === ${remove("voice")}`);
    expect(await a.ui(ASSETS)).toBe("photo,voice,gone,broken");
    press(a, "Delete");
    await a.waitFor(`!${row("voice")}`, wait);
    await a.whenSettled();
    expect(await a.ui(ASSETS)).toBe("photo,gone,broken");
    expect(await a.ui(`${CLIPS}.length`)).toBe(1);
  });

  it("a dragged row that goes away takes the outline and the cursor with it", {
    timeout: room(1),
  }, async () => {
    let file = "";
    const a = await open(FILES, [], {}, async (_, dir) => {
      file = join(dir, "project.json");
    });
    const to = await onLane(a, "main");
    a.press(await centre(a, button("photo")));
    a.moveHeld(to, { steps: 5 });
    await a.waitFor(GHOST);
    // not by its own Delete, which does nothing meanwhile
    press(a, "Delete");
    await a.settle();
    await a.whenSettled();
    expect(await a.ui(`[!!${row("photo")}, ${GHOST}]`)).toEqual([true, true]);
    // another program's edit
    const doc = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify({ ...doc, assets: FILES.slice(1) }, null, 2));
    await a.waitFor(`!${row("photo")}`, wait);
    await a.waitFor(`!(${GHOST})`);
    expect(await a.ui(`!!document.querySelector('${PANEL} [data-asset-drag]')`)).toBe(false);
    a.release(to);
    await a.whenSettled();
    expect(await a.ui(`${CLIPS}.length`)).toBe(0);
  });

  it("a double-click whose second press is a small drag adds one clip", {
    timeout: room(1),
  }, async () => {
    const a = await open();
    const [x, y] = await centre(a, button("photo"));
    await clickOn(a, { js: button("photo") });
    // raw-click: the second press of a double-click, which then moves a little
    a.input({ type: "mouseDown", x, y, button: "left", clickCount: 2 });
    for (const by of [4, 8])
      a.input({ type: "mouseMove", x: x + by, y, modifiers: ["leftbuttondown"] });
    a.input({ type: "mouseUp", x: x + 8, y, button: "left", clickCount: 2 });
    await a.waitFor(`${CLIPS}.length === 1`, wait);
    await a.whenSettled();
    expect(await a.ui(`${CLIPS}.length`)).toBe(1);
  });

  it("with no assets offers Import Files…", {
    timeout: room(0),
  }, async () => {
    const a = await open([]);
    const label = `document.querySelector('${PANEL} .k-empty-actions button')?.textContent`;
    expect(await a.ui(label)).toBe("Import Files…");
  });

  it("draws only the rows in view of a thousand, keeps the keyboard's, and finds by name", {
    timeout: room(0),
  }, async () => {
    const many = Array.from({ length: 1000 }, (_, n) => ({
      id: `p${n}`,
      type: "image",
      path: `assets/images/photo-${n}.png`,
    }));
    const a = await open(many);
    const drawn = `document.querySelectorAll('${PANEL} [data-asset]').length`;
    expect(await a.ui(drawn)).toBeLessThan(60);
    await a.ui(`(${button("p0")}.focus(), 0)`);
    press(a, "End");
    await a.waitFor(`${FOCUSED} === "p999"`);
    expect(await a.ui(drawn)).toBeLessThan(60);
    // scrolled away with the wheel or the bar, the row with the keyboard stays
    await a.ui(`(document.querySelector('${PANEL} .k-assets-scroll').scrollTop = 0, 0)`);
    await a.waitFor(`!!${row("p0")}`);
    expect(await a.ui(FOCUSED)).toBe("p999");
    await a.ui(`(document.querySelector('${PANEL} input').focus(), 0)`);
    typeText(a, "photo-39.");
    await a.waitFor(`${drawn} === 1`);
    expect(await a.ui(`!!${row("p39")}`)).toBe(true);
    press(a, "Down");
    await a.waitFor(`${FOCUSED} === "p39"`);
  });

  const LISTED = 30;
  const importing = slowImportMs(2, slow, LISTED);
  it("files imported with the panel's button show at once, whatever was searched for", {
    timeout: room(1) + importing,
  }, async () => {
    const from = mkdtempSync(join(tmpdir(), "kinetic-import-"));
    try {
      const picked = ["zoom-1.png", "zoom-2.png"].map((name) => join(from, name));
      for (const [n, path] of picked.entries())
        writeFileSync(path, pngFile(20, 20, { fill: n + 1 }));
      const many = Array.from({ length: LISTED }, (_, n) => ({
        id: `p${n}`,
        type: "image",
        path: `assets/images/photo-${n}.png`,
      }));
      const a = await open(many, [], {}, undefined, picked);
      // by name they are the last two, out of view until the list scrolls to them
      await a.ui("window.__kineticTest.api.runCommand('assets.sortName').then(() => 0)");
      await a.ui("window.__kineticTest.api.runCommand('assets.unusedOnly').then(() => 0)");
      const field = `document.querySelector('${PANEL} input')`;
      await a.ui(`(${field}.focus(), 0)`);
      typeText(a, "photo-1");
      await a.waitFor(`!${row("p0")} && !!${row("p1")}`);
      const plus = `document.querySelector('${PANEL} .k-assets-bar .k-iconbtn[aria-label^="Import"]')`;
      await clickOn(a, { js: plus });
      /** The new files' names whose rows are wholly in view. */
      const inView = `(() => {
      const box = document.querySelector('${PANEL} .k-assets-scroll')?.getBoundingClientRect();
      return [...document.querySelectorAll('${PANEL} [data-asset]')].filter((li) => {
        const r = li.getBoundingClientRect(); return r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
      }).map((li) => li.querySelector(".k-assets-name").textContent)
        .filter((name) => name.startsWith("zoom-")).join(); })()`;
      await a.waitFor(`${inView} === "zoom-1.png,zoom-2.png"`, {
        timeoutMs: wait.timeoutMs + importing,
      });
      expect(await a.ui(`${field}.value`)).toBe("");
      expect(await a.ui(`document.activeElement === ${plus}`)).toBe(true);
      await a.whenSettled();
      // only once: the list is the user's again
      await a.ui(`(document.querySelector('${PANEL} .k-assets-scroll').scrollTop = 0, 0)`);
      await a.waitFor(`!!${row("p0")}`);
      await a.settle();
      expect(await a.ui(inView)).toBe("");
    } finally {
      rmSync(from, { recursive: true, force: true });
    }
  });
});

const VIEW = `document.querySelector('${PANEL} [data-assets-view]')`;
const ORDER = `[...document.querySelectorAll('${PANEL} [data-asset]')].map((x) => x.dataset.asset).join()`;
const VIEW_ITEM = (name: string) =>
  `[...document.querySelectorAll('.k-menu [role^="menuitem"]')].find((x) => x.querySelector(".k-menu-label").textContent === "${name}")`;
const SELECTED = `${STORE}.selection.clips.join()`;

describe("Sort and Filter", () => {
  /** Chooses an item of the menu by keyboard, from its button. */
  const choose = async (a: AppHarness, name: string) => {
    await a.ui(`(document.querySelector('${PANEL} input').focus(), 0)`);
    press(a, "Tab");
    await a.waitFor(`document.activeElement === ${VIEW}`);
    press(a, "Enter");
    await a.waitFor(`document.querySelector(".k-menu")?.contains(document.activeElement) ?? false`);
    typeText(a, name.split(" ")[0] as string);
    await a.waitFor(`document.activeElement === ${VIEW_ITEM(name)}`);
    press(a, "Enter");
    await a.waitFor(`!document.querySelector(".k-menu") && document.activeElement === ${VIEW}`);
  };

  it("orders the list by keyboard, changes nothing in the project, and moves nothing", {
    timeout: room(0),
  }, async () => {
    let file = "";
    const a = await open(
      [...FILES, { id: "alto", type: "audio", path: "assets/audio/alto.wav" }],
      [],
      { "audio/alto.wav": wavFile(1) },
      async (_, dir) => {
        file = join(dir, "project.json");
      },
    );
    await a.whenSettled();
    const text = readFileSync(file, "utf8");
    const places = `JSON.stringify([...document.querySelectorAll('${PANEL} .k-assets-bar :is(input, button), ${PANEL} [data-asset-pic]')]
      .map((x) => { const r = x.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }))`;
    const before = await a.ui(places);
    expect(await a.ui(ORDER)).toBe("photo,voice,gone,broken,alto");
    await choose(a, "Name");
    await a.waitFor(`${ORDER} === "alto,broken,gone,photo,voice"`, wait);
    await choose(a, "Kind");
    await a.waitFor(`${ORDER} === "broken,gone,photo,alto,voice"`, wait);
    expect(await a.ui(places)).toBe(before);
    await choose(a, "Newest");
    await a.waitFor(`${ORDER} === "photo,voice,gone,broken,alto"`, wait);
    expect(await a.ui(`${VIEW}.className.includes("k-iconbtn--on")`)).toBe(false);
    await a.whenSettled();
    expect(readFileSync(file, "utf8")).toBe(text);

    // as narrow as a panel gets, the bar's buttons are still there to press
    await a.ui(`(document.querySelector('${PANEL}').style.width = "60px", 0)`);
    await a.settle();
    const pressed = `[...document.querySelectorAll('${PANEL} .k-assets-bar .k-iconbtn')].map((b) => {
      const r = b.getBoundingClientRect();
      return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); })`;
    expect(await a.ui(pressed)).toEqual([true, true]);
    // the search has no room there, so the keyboard passes it by
    await a.ui(`(document.querySelector('${PANEL} input').focus(), 0)`);
    expect(await a.ui(`document.activeElement === document.querySelector('${PANEL} input')`)).toBe(
      false,
    );
  });

  const list = `document.querySelector('${PANEL} .k-assets-scroll')`;
  const seen = (id: string) => `(() => { const b = ${list}.getBoundingClientRect();
    const r = ${row(id)}?.getBoundingClientRect();
    return !!r && r.top >= b.top - 1 && r.bottom <= b.bottom + 1; })()`;

  it("a change of order shows the keyboard's row, or else the list's start", {
    timeout: room(0),
  }, async () => {
    const many = Array.from({ length: 60 }, (_, n) => ({
      id: `m${n}`,
      type: "image",
      path: `assets/images/${(n * 37) % 60} a.png`,
    }));
    const a = await open(many);
    await clickOn(a, { js: button("m3") });
    await a.waitFor(`${FOCUSED} === "m3"`);
    // from the palette, which gives the keyboard back to the row; by name it is the 52nd, out of view until the list scrolls
    press(a, "K", ["control"]);
    await a.waitFor("!!document.querySelector('[data-palette]')");
    typeText(a, "Sort Assets by Name");
    await a.waitFor("document.querySelectorAll('[data-palette] [role=option]').length === 1");
    press(a, "Enter");
    await a.waitFor(`${ORDER}.includes("m50,m3,m16")`, wait);
    await a.waitFor(`${FOCUSED} === "m3" && ${seen("m3")}`);

    await a.ui(`(${list}.scrollTop = ${list}.scrollHeight, 0)`);
    await choose(a, "Newest");
    await a.waitFor(`${list}.scrollTop === 0 && ${seen("m0")}`, wait);
  });

  // A single row in view puts the last one beyond even the spare rows, without two scans of 60 files.
  const moving = Array.from({ length: 7 }, (_, n) => ({
    id: `m${n}`,
    type: "image",
    path: `assets/images/${n} a.png`,
  }));
  it("Find moves the keyboard's row from first to last and Replace clears a search that hides it", {
    timeout:
      room(2) +
      slowRelinkMs(moving.length, "find", slow) +
      slowRelinkMs(moving.length, "replace", slow),
  }, async () => {
    const a = await open(moving);
    await a.ui(`(${list}.style.height = "var(--k-asset-row-h)", 0)`);
    await choose(a, "Name");
    await a.waitFor(`${seen("m0")} && !${row("m6")}`);
    await clickOn(a, { js: button("m0") });
    const find = `!!${row("m0")}?.querySelector(".k-assets-find button")`;
    await a.waitFor(`${FOCUSED} === "m0" && ${find}`);
    const made = mkdtempSync(join(tmpdir(), "kinetic-replace-"));
    try {
      writeFileSync(join(made, "zz.png"), pngFile(9, 9));
      await a.pickFiles([join(made, "zz.png")]);
      // Even before the write finishes, the old file's Find mustn't follow the new name.
      await a.holdWrites(true, "project.json");
      try {
        press(a, "R");
        await a.waitFor(
          `${row("m0")}?.textContent.includes("zz.png") && ${seen("m0")}`,
          fileWait("find", moving.length),
        );
        expect(await a.ui(`${list}.scrollTop > 0 && ${FOCUSED} === "m0"`)).toBe(true);
        expect(await a.ui(find)).toBe(false);
        expect(await a.ui(`${button("m0")}.getAttribute("aria-disabled")`)).toBe("true");
      } finally {
        await a.holdWrites(false);
      }
      await a.whenSettled();
      await a.waitFor('window.__kineticTest.toasts().includes("1 file found")', wait);
      // The write can finish before the file has been read. R is Replace once it is ready.
      await a.waitFor(`!${button("m0")}.hasAttribute("aria-disabled")`, wait);

      // a name that the search doesn't find: the search goes, not the row or the keyboard
      const field = `document.querySelector('${PANEL} input')`;
      await a.ui(`(${field}.focus(), 0)`);
      typeText(a, "zz");
      await a.waitFor(`${ORDER} === "m0"`);
      await a.settle(); // the filtered list has scrolled from the bottom to the top under the pointer
      await clickOn(a, { js: button("m0") });
      await a.waitFor(`${FOCUSED} === "m0"`);
      writeFileSync(join(made, "brand.png"), pngFile(8, 8));
      await a.pickFiles([join(made, "brand.png")]);
      press(a, "R");
      await a.waitFor(
        `${row("m0")}?.textContent.includes("brand.png") && ${seen("m0")}`,
        fileWait("replace", moving.length),
      );
      expect(await a.ui(`${field}.value === "" && ${FOCUSED} === "m0"`)).toBe(true);
      await a.whenSettled();
      await a.waitFor('window.__kineticTest.toasts().includes("“zz.png” replaced")', wait);
    } finally {
      rmSync(made, { recursive: true, force: true });
    }
  });

  it("with Unused Only on, what is added has the selection and the keyboard, as without it", {
    timeout: room(6),
  }, async () => {
    const ids = ["p1", "p2", "p3", "p4", "p5"];
    const a = await open(
      ids.map((id) => ({ id, type: "image", path: `assets/images/${id}.png` })),
      [],
      Object.fromEntries(ids.map((id, n) => [`images/${id}.png`, pngFile(30, 20, { fill: n })])),
    );
    await a.ui("window.__kineticTest.api.runCommand('assets.unusedOnly').then(() => 0)");
    const used = `${CLIPS}.map((c) => c.props.asset).sort().join()`;
    /** The clip of `asset` was added, and is what is selected and has the keyboard. */
    const lands = async (asset: string, all: string) => {
      await a.waitFor(`${used} === "${all}"`, wait);
      await a.waitFor(
        `document.activeElement?.closest("[data-clip]")?.dataset.clip ===
          ${CLIPS}.find((c) => c.props.asset === "${asset}").id`,
      );
      expect(
        await a.ui(`${SELECTED} === ${CLIPS}.find((c) => c.props.asset === "${asset}").id`),
      ).toBe(true);
      await a.whenSettled();
    };
    await a.drag(await centre(a, button("p5")), await onLane(a, "main"), { steps: 5 });
    await lands("p5", "p5");

    await a.ui(`(${button("p2")}.focus(), 0)`);
    press(a, "Enter");
    await lands("p2", "p2,p5");
    press(a, "Enter");
    await a.settle();
    await a.whenSettled();
    expect(await a.ui(used)).toBe("p2,p5");

    await clickOn(a, { js: button("p3") }, { button: "right" });
    await a.waitFor(`!!${VIEW_ITEM("Add at Playhead")}`);
    await clickOn(a, { js: VIEW_ITEM("Add at Playhead") });
    await lands("p3", "p2,p3,p5");

    // with no Timeline to go to, the keyboard stays at the list: Enter there adds nothing, Delete
    // leaves the new clip, which is selected but not in sight, and the app's keys work
    await a.ui(`(document.querySelector('[aria-label="Close Timeline"]').click(), 0)`);
    await a.waitFor(`!document.querySelector('${TL}')`);
    await a.ui(`(${button("p1")}.focus(), 0)`);
    press(a, "Enter");
    await a.waitFor(`${used} === "p1,p2,p3,p5"`, wait);
    await a.waitFor(`${ON_BOX} && ${SELECTED} !== ""`);
    for (const key of ["Enter", "Delete", "Backspace"]) press(a, key);
    await a.settle();
    await a.whenSettled();
    expect(await a.ui(used)).toBe("p1,p2,p3,p5");
    const playing = `${STORE}.playback.playing`;
    press(a, "Space");
    await a.waitFor(playing);
    press(a, "Space");
    await a.waitFor(`!${playing}`);
    press(a, "Z", ["control"]);
    await a.waitFor(`${used} === "p2,p3,p5"`, wait);
    await a.whenSettled();
    press(a, "Z", ["control", "shift"]);
    await a.waitFor(`${used} === "p1,p2,p3,p5"`, wait);
    await a.whenSettled();
    expect(await a.ui(ON_BOX)).toBe(true);
    // from there the arrows and Tab go to the rows, Shift+Tab to the bar
    for (const [key, to, mods] of [
      ["Down", `${FOCUSED} === "p4"`],
      ["Up", `${FOCUSED} === "p4"`],
      ["Tab", `${FOCUSED} === "p4"`],
      ["Tab", `document.activeElement?.ariaLabel?.startsWith("Import")`, ["shift"]],
    ] as [string, string, ["shift"]?][]) {
      await a.ui(`(document.querySelector('${PANEL} .k-assets-box').focus(), 0)`);
      press(a, key, mods);
      await a.waitFor(to, { label: key });
    }

    // the last unused one
    await a.ui("window.__kineticTest.api.runCommand('window.show.timeline').then(() => 0)");
    await a.waitFor(`!!document.querySelector('${TL} [data-clip]')`);
    await clickOn(a, { js: button("p4") }, { clickCount: 2 });
    await lands("p4", "p1,p2,p3,p4,p5");
    expect(await a.ui(`document.querySelector('${PANEL} .k-empty-title')?.textContent`)).toBe(
      "No unused assets",
    );
  });

  it("with Unused Only on, Undo again and again brings clips back as their assets leave the list", {
    timeout: room(4),
  }, async () => {
    const a = await open(
      ["p1", "p2"].map((id) => ({ id, type: "image", path: `assets/images/${id}.png` })),
      [picture("a", "p1", 0), picture("b", "p2", 40)],
      { "images/p1.png": pngFile(30, 20), "images/p2.png": pngFile(30, 20, { fill: 1 }) },
    );
    for (const id of ["a", "b"]) {
      const clip = `document.querySelector('${TL} [data-clip="${id}"]')`;
      await clickOn(a, { js: clip });
      await a.waitFor(`${SELECTED} === "${id}"`);
      press(a, "Delete");
      await a.waitFor(`!${clip}`, wait);
      await a.whenSettled();
    }
    await a.ui("window.__kineticTest.api.runCommand('assets.unusedOnly').then(() => 0)");
    await clickOn(a, { js: button("p2") });
    await a.waitFor(`${FOCUSED} === "p2"`);
    press(a, "Z", ["control"]);
    await a.waitFor(`${ORDER} === "p1" && ${ON_BOX}`, wait);
    await a.whenSettled();
    press(a, "Z", ["control"]);
    // nothing is left to list, and the keyboard is still there
    await a.waitFor(`${CLIPS}.length === 2 && ${ORDER} === "" && ${ON_BOX}`, wait);
    await a.whenSettled();
    press(a, "Tab");
    await a.waitFor(`document.activeElement?.textContent === "Show All Assets"`);
  });

  it("Unused Only hides what clips use, shows it is on, and offers a way back when nothing is left", {
    timeout: room(3),
  }, async () => {
    let folder = "";
    const a = await open(FILES.slice(0, 2), [picture("a", "photo", 0)], {}, async (_, dir) => {
      folder = dir;
    });
    const bar = `JSON.stringify([...document.querySelectorAll('${PANEL} .k-assets-bar :is(input, button)')]
      .map((x) => { const r = x.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }))`;
    const before = await a.ui(bar);
    const says = `document.getElementById(${VIEW}.getAttribute("aria-describedby"))?.textContent`;
    expect(await a.ui(`${says} ?? null`)).toBe(null);
    await choose(a, "Unused Only");
    await a.waitFor(`${ORDER} === "voice"`, wait);
    expect(await a.ui(says)).toBe("Assets that clips use are hidden.");
    expect(await a.ui(`${VIEW}.className.includes("k-iconbtn--on")`)).toBe(true);
    const status = `[...document.querySelectorAll('${PANEL} [role="status"]')].map((x) => x.textContent).join()`;
    await a.waitFor(`${status} === "1 unused asset"`);
    // kept beside the project on this computer, not in it
    const prefs = () => JSON.parse(readFileSync(join(folder, ".kinetic", "prefs.json"), "utf8"));
    await a.whenSettled();
    expect(prefs().values).toMatchObject({ "kinetic.assets.unusedOnly": true });

    // the last unused one gets a clip
    await clickOn(a, { js: button("voice") }, { clickCount: 2 });
    const empty = `document.querySelector('${PANEL} .k-empty-title')?.textContent`;
    await a.waitFor(`${empty} === "No unused assets"`, wait);
    await a.whenSettled();
    expect(await a.ui(bar)).toBe(before);
    // the bar's last button, then the one under the words
    await a.ui(
      `(document.querySelector('${PANEL} .k-assets-bar .k-iconbtn[aria-label^="Import"]').focus(), 0)`,
    );
    press(a, "Tab");
    await a.waitFor(`document.activeElement?.textContent === "Show All Assets"`);
    // whole in the narrowest panel too, and in letters a good deal wider, as other systems have
    const cut = `(() => { const p = document.querySelector('${PANEL}');
      const parts = [...p.querySelectorAll(".k-empty *")];
      p.style.width = "60px";
      const box = p.getBoundingClientRect();
      const all = ["", "0.2em"].map((wider) => {
        for (const x of parts) x.style.letterSpacing = wider;
        return parts.filter((x) => {
          const r = x.getBoundingClientRect();
          return r.left < box.left || r.right > box.right || x.scrollWidth > x.clientWidth;
        }).map((x) => x.className);
      });
      for (const x of parts) x.style.letterSpacing = "";
      p.style.width = "";
      return all; })()`;
    expect(await a.ui(cut)).toEqual([[], []]);

    // all means all: a search that hides any goes as well
    const field = `document.querySelector('${PANEL} input')`;
    await a.ui(`(${field}.focus(), 0)`);
    typeText(a, "zzz");
    await a.waitFor(`${empty} === "No assets match"`);
    expect(await a.ui(`!!document.querySelector('${PANEL} .k-empty button')`)).toBe(false);
    press(a, "Escape");
    await a.waitFor(`${field}.value === ""`);
    typeText(a, "voi");
    await a.waitFor(`${empty} === "No assets match"`);
    await a.ui(`(document.querySelector('${PANEL} .k-empty button').focus(), 0)`);
    press(a, "Enter");
    await a.waitFor(`${ORDER} === "photo,voice"`, wait);
    expect(await a.ui(`${field}.value`)).toBe("");
    await a.whenSettled();
    expect(prefs().values ?? {}).not.toHaveProperty(["kinetic.assets.unusedOnly"]);
    // the button is gone: the keyboard is at the list, not lost
    expect(await a.ui(ON_BOX)).toBe(true);
    expect(await a.ui(`${VIEW}.className.includes("k-iconbtn--on")`)).toBe(false);
  });
});

describe("Select Asset's Clips", () => {
  it("by Shift+Enter, after a mouse click and by keyboard, and never adds a clip", {
    timeout: room(0),
  }, async () => {
    const a = await open(FILES, [
      picture("a", "photo", 0),
      picture("b", "broken", 40),
      picture("c", "photo", 80),
    ]);
    const command = () =>
      a.ui("window.__kineticTest.api.runCommand('assets.selectClips').then(() => 0)");
    // no row chosen yet, though the first is the one Tab goes to
    await command();
    expect(await a.ui(SELECTED)).toBe("");
    // the row's own press would add a clip of the unused one
    await clickOn(a, { js: button("voice") });
    await a.waitFor(`${FOCUSED} === "voice"`);
    press(a, "Enter", ["shift"]);
    await a.settle();
    expect(await a.ui(SELECTED)).toBe("");

    await clickOn(a, { js: button("photo") });
    await a.waitFor(`${FOCUSED} === "photo"`);
    press(a, "Enter", ["shift"]);
    await a.waitFor(`${SELECTED} === "a,c"`);
    await a.waitFor(`document.activeElement?.closest("[data-clip]")?.dataset.clip === "c"`);

    await a.ui(`(${button("photo")}.focus(), 0)`);
    press(a, "End");
    await a.waitFor(`${FOCUSED} === "broken"`);
    press(a, "Enter", ["shift"]);
    await a.waitFor(`${SELECTED} === "b"`);

    // from the palette's side: the row chosen last, once the keyboard has left the list
    await a.ui(`(${button("photo")}.focus(), ${VIEW}.focus(), 0)`);
    await command();
    await a.waitFor(`${SELECTED} === "a,c"`);
    // the last of them takes the keyboard a frame or two later
    await a.waitFor(`document.activeElement?.closest("[data-clip]")?.dataset.clip === "c"`);

    // the key is the list's: on the funnel it is that button's, which opens its menu
    await clickOn(a, { js: button("broken") });
    await a.ui(`(document.querySelector('${PANEL} input').focus(), 0)`);
    press(a, "Tab");
    await a.waitFor(`document.activeElement === ${VIEW}`);
    press(a, "Enter", ["shift"]);
    await a.waitFor(`!!${VIEW_ITEM("Unused Only")}`);
    expect(await a.ui(SELECTED)).toBe("a,c");
    press(a, "Escape");
    await a.waitFor(`document.activeElement === ${VIEW}`);

    // a row that a search hid is no longer the chosen one
    await a.ui(`(document.querySelector('${PANEL} input').focus(), 0)`);
    typeText(a, "zzz");
    await a.waitFor(`!${row("broken")}`);
    await command();
    expect(await a.ui(SELECTED)).toBe("a,c");
    await a.whenSettled();
    expect(await a.ui(`${CLIPS}.length`)).toBe(3);
  });

  it("moves a zoomed-in Timeline to a clip out of view, by no more than it must", {
    timeout: room(2),
  }, async () => {
    const a = await open(FILES, [picture("a", "photo", 0), picture("c", "broken", 250)]);
    const run = (id: string) => a.ui(`window.__kineticTest.api.runCommand('${id}').then(() => 0)`);
    const zoomIn = async () => {
      await run("timeline.zoomFit");
      for (let i = 0; i < 6; i++) await run("timeline.zoomIn");
      await a.settle();
    };
    await zoomIn();
    /** Where in the lanes the clip starts and ends, as drawn, its width, and whether any shows. */
    const at = async (id: string) =>
      (await a.ui(`(() => { const c = document.querySelector('${TL} [data-clip="${id}"]')?.getBoundingClientRect();
        const b = document.querySelector('${TL} .k-tl-lanes').getBoundingClientRect();
        return c ? { x: c.left - b.left, right: c.right - b.left, w: c.width, seen: c.right > b.left && c.left < b.right }
          : { x: 0, right: 0, w: 0, seen: false }; })()`)) as {
        x: number;
        right: number;
        w: number;
        seen: boolean;
      };
    const select = async (asset: string, id: string) => {
      await a.ui(`(${button(asset)}.focus(), 0)`);
      press(a, "Enter", ["shift"]);
      await a.waitFor(`document.activeElement?.closest("[data-clip]")?.dataset.clip === "${id}"`);
      await a.settle();
      return at(id);
    };
    expect([(await at("a")).seen, (await at("c")).seen]).toEqual([false, false]);
    const later = await select("broken", "c");
    expect(later.seen).toBe(true);
    // in view already: nothing moves
    expect(await select("broken", "c")).toEqual(later);
    const first = await select("photo", "a");
    expect(first.seen).toBe(true);
    // the same zoom
    expect(first.w, JSON.stringify({ first, later })).toBeCloseTo(later.w, 0);
    // a sliver at the edge is not in view
    await a.ui(`(() => { const el = document.querySelector('${TL} .k-tl-lanes');
      const r = el.getBoundingClientRect();
      el.dispatchEvent(new WheelEvent("wheel", { deltaX: ${first.right - 2}, bubbles: true,
        cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
      return 0; })()`);
    await a.settle();
    expect((await at("a")).right).toBeCloseTo(2, 0);
    expect((await select("photo", "a")).x).toBeGreaterThanOrEqual(0);
    // asked for twice in one frame, so before the lanes are drawn again: it goes there once
    await zoomIn();
    await a.ui(`(${button("broken")}.focus(), 0)`);
    await a.ui(`Promise.all([1, 2].map(() =>
      window.__kineticTest.api.runCommand('assets.selectClips'))).then(() => 0)`);
    await a.waitFor(`document.activeElement?.closest("[data-clip]")?.dataset.clip === "c"`);
    await a.settle();
    expect((await at("c")).x).toBeCloseTo(later.x, 0);
    await select("photo", "a");

    // words get the keyboard in the Inspector, and their clip shows all the same
    await a.ui(`(${STORE}.setFrame(290), 0)`);
    await run("clip.addText");
    await a.waitFor(`${CLIPS}.length === 3`, wait);
    await a.settle();
    expect((await at((await a.ui(SELECTED)) as string)).seen).toBe(true);
    await a.whenSettled();
  });

  it("keeps a clip in view when its lane is taller than the Timeline, however often it is asked", {
    timeout: room(0),
  }, async () => {
    const key = (id: string) => ({ keyframes: [{ id, frame: 5, value: 1 }] });
    const keys = (names: string[]) => Object.fromEntries(names.map((n) => [n, key(n)]));
    const a = await open(FILES, [
      {
        id: "r",
        component: "Rect",
        from: 0,
        duration: 30,
        props: keys(["w", "h", "radius"]),
        transform: keys(["x", "y", "scale", "rotation", "opacity", "anchorX"]),
      },
      picture("a", "photo", 60),
    ]);
    await clickOn(a, { js: `document.querySelector('${TL} [data-clip="r"] button')` });
    await a.waitFor(`${SELECTED} === "r"`);
    await clickOn(a, { js: `document.querySelector('${TL} [aria-label="Show Keyframe Rows"]')` });
    await a.waitFor(`document.querySelectorAll('${TL} .k-tl-rowname').length === 9`);
    /** The clip's top and bottom in the part of the lanes that shows, its lane's bottom (the last
        row's: the next lane is drawn only near that part), and that part's height. */
    const place = async () =>
      (await a.ui(`(() => { const b = document.querySelector('${TL} .k-tl-body');
        const top = b.getBoundingClientRect().top;
        const c = document.querySelector('${TL} [data-clip="a"] button').getBoundingClientRect();
        const rows = document.querySelectorAll('${TL} .k-tl-rowname');
        return { top: c.top - top, bottom: c.bottom - top, height: b.clientHeight,
          laneBottom: rows[rows.length - 1].getBoundingClientRect().bottom - top }; })()`)) as {
        top: number;
        bottom: number;
        laneBottom: number;
        height: number;
      };
    const before = await place();
    expect(before.laneBottom).toBeGreaterThan(before.height);
    expect(before.top).toBeGreaterThanOrEqual(0);
    expect(before.bottom).toBeLessThanOrEqual(before.height);
    for (let i = 0; i < 2; i++) {
      await a.ui(`(${button("photo")}.focus(), 0)`);
      press(a, "Enter", ["shift"]);
      await a.waitFor(`document.activeElement?.closest("[data-clip]")?.dataset.clip === "a"`);
      await a.settle();
      expect(await place()).toEqual(before);
    }
  });
});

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
