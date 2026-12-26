/**
 * The Assets panel in the real window (design 2026-12-21, "Assets panel", first version): its
 * rows and their states, an asset put on the Timeline by the keyboard, a double-click and a drag,
 * a lane that refuses it, a row's menu, badges over an edit, Remove Asset and what a second click or
 * Delete does there, the empty panel, a list of a thousand, its order and Unused Only, an asset's
 * clips selected from its row.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pngFile, wavFile } from "../helpers/media-files.js";
import { slowImportMs, slowRelinkMs } from "../helpers/test-timeouts.js";
import { type AppHarness, clickOn, OPEN_WAIT_MS, press, typeText } from "./app-harness.js";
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
import { STORE, TL } from "./timeline-window.js";

/** The keyboard is on the box around the list, as after its row went. */
const ON_BOX = `document.activeElement === document.querySelector('${PANEL} .k-assets-box')`;
/** The row the list's keys act on, marked. */
const MARKED = `[...document.querySelectorAll('${PANEL} [aria-selected="true"]')]
  .map((b) => b.closest("[data-asset]").dataset.asset).join()`;
const GHOST = `!!document.querySelector('${TL} .k-tl-ghost')`;
const REFUSED = `!!document.querySelector('${TL} .k-tllane--refused')`;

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
