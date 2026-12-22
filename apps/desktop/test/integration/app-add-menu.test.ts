/**
 * The Add menu in the real window (design 2026-12-21, "The first element"): the ways in (+, A,
 * Shift+F10, a right-click, a double-click), where a clip lands by pointer, the keyboard's way
 * through it, and the check from #438: a component placed from the menu still shows what it is for
 * after its values are changed in the Inspector, as a person would.
 */
import { describe, expect, it } from "vitest";
import { type AppHarness, clickOn, press, typeText } from "./app-harness.js";
import { timelineProject } from "./timeline-project.js";
import { STORE, TL, timelineWindows } from "./timeline-window.js";

const { project, openTimeline } = timelineWindows();
const DOC = `${STORE}.project.load.project`;
const MENU = ".k-menu--filter";
const PLUS = `${TL} .k-tl-corner [data-command="timeline.addMenu"]`;
const FIELD = `document.querySelector('${MENU} input')`;
const FONT = { id: "inter", type: "font", path: "assets/fonts/Inter-Bold.ttf" };
const rect = (id: string, from: number, duration: number) => ({
  id,
  component: "Rect",
  from,
  duration,
  props: {},
});
const track = (id: string, clips: object[] = [], extra: object = {}) => ({
  id,
  name: id,
  kind: "visual",
  clips,
  ...extra,
});
const withFont = (tracks: Record<string, unknown>[], durationFrames: number | "fit" = "fit") => ({
  ...timelineProject(tracks, { durationFrames }),
  assets: [FONT],
});
const items = (a: AppHarness) =>
  a.ui(`[...document.querySelectorAll('${MENU} .k-menu-label')].map((x) => x.textContent)`);
const itemNamed = (name: string) => ({
  js: `[...document.querySelectorAll('${MENU} .k-menu-item')].find((x) =>
    x.querySelector(".k-menu-label").textContent === ${JSON.stringify(name)})`,
});
/** Open with the keyboard in its field, and the project's components in it: the Preview's worker
    describes them some time after the project opens, and an open menu gains them then. */
const open = async (a: AppHarness) => {
  await a.waitFor(`document.activeElement === ${FIELD} && !!${itemNamed("TitleSlam").js}`);
};
const closed = (a: AppHarness) => a.waitFor(`!document.querySelector('${MENU}')`);
const BOXES = `({ head: document.querySelector('${TL} .k-tl-heads').getBoundingClientRect().toJSON(),
  lanes: document.querySelector('${TL} .k-tl-lanes').getBoundingClientRect().toJSON() })`;

/** A mouse press where no element's centre is: `x` along the lanes (0 to 1), on lane `lane` (one
    past the last: the room below them). */
async function pressLanes(
  a: AppHarness,
  x: number,
  lane: number,
  o: { button?: "left" | "right"; clicks?: number },
) {
  const at = (await a.ui(`(() => {
    const r = document.querySelector('${TL} .k-tl-lanes').getBoundingClientRect();
    const h = document.querySelector('${TL} .k-tl-head').getBoundingClientRect().height;
    return { x: r.left + r.width * ${x}, y: r.top + h * (${lane} + 0.5) };
  })()`)) as { x: number; y: number };
  const zoom = await a.zoom();
  const p = { x: Math.round(at.x * zoom), y: Math.round(at.y * zoom) };
  const button = o.button ?? "left";
  a.input({ type: "mouseMove", ...p });
  for (let n = 1; n <= (o.clicks ?? 1); n++) {
    // raw-click: an empty stretch of a lane, which is no element's centre
    a.input({ type: "mouseDown", ...p, button, clickCount: n });
    a.input({ type: "mouseUp", ...p, button, clickCount: n });
  }
}

describe("the Add menu", () => {
  it("opens from +, A and Shift+F10 at the +, finds by typing, and Esc gives the keyboard back", async () => {
    const a = await openTimeline(project(withFont([track("main")])), false);
    const before = await a.ui(BOXES);
    await clickOn(a, PLUS);
    await open(a);
    expect(await a.ui(`document.querySelector('${PLUS}').getAttribute("aria-expanded")`)).toBe(
      "true",
    );
    expect(await items(a)).toEqual([
      "Text",
      "Caption",
      "Rectangle",
      "Gradient",
      "BarChart",
      "TitleSlam",
      "Import Files…",
      "Visual Track",
      "Audio Track",
    ]);
    // over the Timeline, never in it: nothing moves
    expect(await a.ui(BOXES)).toEqual(before);
    // the + closes what it opened
    await clickOn(a, PLUS);
    await closed(a);

    await a.ui(`document.querySelector('${TL} .k-tl-lanes').focus(), 0`);
    for (const [key, mods] of [
      ["A", []],
      ["F10", ["shift"]],
    ] as const) {
      press(a, key, [...mods]);
      await open(a);
      expect(await a.ui(`${FIELD}.value`)).toBe("");
      press(a, "Escape");
      await closed(a);
      expect(await a.ui(`!!document.activeElement.closest('${TL} .k-tl-lanes')`)).toBe(true);
    }

    // raw-key: a held A, its auto-repeats (each typing its a, as a keyboard's do), then its keyup
    a.input({ type: "keyDown", keyCode: "A" });
    a.input({ type: "char", keyCode: "a" });
    for (let i = 0; i < 3; i++) {
      a.input({ type: "keyDown", keyCode: "A", modifiers: ["isautorepeat"] });
      a.input({ type: "char", keyCode: "a", modifiers: ["isautorepeat"] });
    }
    a.input({ type: "keyUp", keyCode: "A" });
    await open(a);
    await a.settle();
    expect(await a.ui(`${FIELD}.value`)).toBe("");
    press(a, "Escape");
    await closed(a);

    // by keyboard alone: a rectangle, and the keyboard is on it
    press(a, "A");
    await open(a);
    typeText(a, "rect");
    await a.waitFor(`document.querySelectorAll('${MENU} .k-menu-item').length === 1`);
    press(a, "Enter");
    await a.waitFor(`${DOC}.tracks[0].clips[0]?.component === "Rect"`);
    await a.waitFor(`!!document.activeElement.closest('${TL} [data-clip]')`);
  });

  it("a right-click or double-click puts the clip on the lane and frame under it; a clip has no menu", async () => {
    const dir = project(withFont([track("low", [rect("r", 0, 300)]), track("top")]));
    const a = await openTimeline(dir);
    await a.ui(`(${STORE}.setFrame(7), 0)`);
    // on the clip: no menu
    await pressLanes(a, 0.1, 0, { button: "right" });
    await a.settle();
    expect(await a.ui(`!!document.querySelector('${MENU}')`)).toBe(false);

    await pressLanes(a, 0.5, 1, { button: "right" });
    await open(a);
    expect(await a.ui(`!!document.querySelector('${TL} .k-tl-ghost')`)).toBe(true);
    await clickOn(a, itemNamed("Rectangle"));
    await a.waitFor(`${DOC}.tracks[1].clips.length === 1`);
    const from = (await a.ui(`${DOC}.tracks[1].clips[0].from`)) as number;
    expect(from).toBeGreaterThan(7);
    // one name in the menu, on the clip and in the History
    expect(
      await a.ui(
        `[...document.querySelectorAll('${TL} [data-clip] button')].map((x) => x.getAttribute("aria-label"))`,
      ),
    ).toEqual([expect.stringContaining("Rectangle"), expect.stringContaining("Rectangle")]);
    await a.ui(`window.__kineticTest.api.runCommand("window.show.history").then(() => 0)`);
    await a.waitFor(
      `[...document.querySelectorAll('[data-panel-body=history] .k-history-name')]
        .some((x) => x.textContent === "Add Rectangle")`,
    );
    await a.whenSettled();
    expect(await a.ui(`!!document.querySelector('${TL} .k-tl-ghost')`)).toBe(false);
    // the clip that was there didn't move
    expect(await a.ui(`${DOC}.tracks[0].clips[0].from`)).toBe(0);
    await a.whenSettled();

    // below the lanes: a new track
    await pressLanes(a, 0.1, 2, { clicks: 2 });
    await open(a);
    await clickOn(a, itemNamed("Gradient"));
    await a.waitFor(`${DOC}.tracks[2]?.clips[0]?.component === "Gradient"`);
  });

  it("on a locked lane the clips are greyed and say why, and a track can still be added", async () => {
    const a = await openTimeline(project(withFont([track("main", [], { locked: true })])), false);
    await pressLanes(a, 0.5, 0, { button: "right" });
    await open(a);
    const text = `(${itemNamed("Text").js})`;
    expect(await a.ui(`${text}.getAttribute("aria-disabled")`)).toBe("true");
    expect(await a.ui(`${text}.getAttribute("aria-description")`)).toBe("“main” is locked");
    await clickOn(a, itemNamed("Audio Track"));
    await a.waitFor(`${DOC}.tracks[1]?.kind === "audio"`);
    expect(await a.ui(`${STORE}.selection.track === ${DOC}.tracks[1].id`)).toBe(true);
    await a.ui(`window.__kineticTest.api.runCommand("app.undo").then(() => 0)`);
    await a.waitFor(`${DOC}.tracks.length === 1`);
  });
});

/** The rows of the chart (by index) whose bar is full length in the winner's color, as drawn.
    A point near the end of the longest bar, in the chart's own 1080 x 1920 layout. */
const WINNERS = `(() => {
  const from = document.querySelector('[data-preview-canvas]');
  const c = document.createElement("canvas");
  c.width = from.width; c.height = from.height;
  const g = c.getContext("2d");
  g.drawImage(from, 0, 0);
  const s = c.width / 1080;
  return Array.from({ length: 7 }, (_, i) => i).filter((i) => {
    const [r, gr, b] = g.getImageData(Math.round(800 * s), Math.round((638 + i * 172) * s), 1, 1).data;
    return r > 200 && gr < 130 && b < 100;
  });
})()`;

describe("a component from the menu, changed as a person would (#438)", () => {
  // Found with this check: at the 5 seconds every new clip has, five rows or more end before the
  // example chart's winner comes. Making the clip longer, as here, brings it back.
  it("BarChart still shows its winner: another winner, a longer name, more rows and a longer clip", async () => {
    const a = await openTimeline(project(withFont([track("main")], 300)), false);
    await a.ui(`window.__kineticTest.api.runCommand("window.show.inspector").then(() => 0)`);
    await clickOn(a, PLUS);
    await open(a);
    await clickOn(a, itemNamed("BarChart"));
    const CLIP = `${DOC}.tracks[0].clips[0]`;
    await a.waitFor(`${CLIP}?.component === "BarChart"`);
    const last = async () => {
      await a.ui(`(${STORE}.setFrame(${CLIP}.duration - 1), 0)`);
      await a.whenSettled();
    };
    await last();
    await a.waitFor(`JSON.stringify(${WINNERS}) === "[0]"`, { label: "the first row wins" });

    const CONTENT = '[data-inspector-section="inspector.content"]';
    const field = (item: number, name: string) =>
      `[...document.querySelectorAll('${CONTENT} .k-insp-item')[${item}]
          .querySelectorAll(".k-insp-row")].find((x) =>
            x.querySelector(".k-insp-name, .k-inline-num-name")?.textContent === "${name}")
          ?.querySelector(".k-inline-num-box, input")`;
    const type = async (item: number, name: string, text: string) => {
      await clickOn(a, { js: field(item, name) });
      typeText(a, text);
      press(a, "Enter");
      await a.whenSettled();
    };
    const add = async () => {
      await clickOn(a, {
        js: `[...document.querySelectorAll('${CONTENT} button')].find((b) => b.textContent === "Add Item")`,
      });
      await a.whenSettled();
    };

    await type(1, "Value", "9");
    await a.waitFor(`${CLIP}.props.items[1].value === 9`);
    await last();
    await a.waitFor(`JSON.stringify(${WINNERS}) === "[1]"`, { label: "the second row wins" });

    await type(1, "Label", " with a much longer name");
    await a.waitFor(`${CLIP}.props.items[1].label.length > 20`);
    await add();
    await add();
    await a.waitFor(`${CLIP}.props.items.length === 5`);
    const id = await a.ui(`${CLIP}.id`);
    await a.ui(`(${STORE}.setFrame(270), 0)`);
    await a.ui(`window.__kineticTest.api.runCommand("clip.trimEndToPlayhead").then(() => 0)`);
    await a.waitFor(`${CLIP}.id === ${JSON.stringify(id)} && ${CLIP}.duration === 270`);
    await last();
    await a.waitFor(`JSON.stringify(${WINNERS}) === "[1]"`, {
      label: "the winner still shows with five rows",
    });
    expect(await a.ui(`${STORE}.clipErrors.length`)).toBe(0);
  });
});
