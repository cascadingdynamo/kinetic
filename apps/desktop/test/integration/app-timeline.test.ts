/**
 * The Timeline panel in the real window (plan Task 27): the example's tracks and clips at their
 * frames, a click selecting and Shift adding (without taking the focus, so Space still plays), the
 * corner's count badge arriving without moving anything, and windowing in a 500-clip project.
 * Each test opens its own copy of the example. Its frame ceilings (playing and panning) are in
 * app-timeline-frames.alone.test.ts, which runs with no other test app beside it (#297).
 */
import { describe, expect, it } from "vitest";
import { type AppHarness, clickOn, press, tabInto } from "./app-harness.js";
import { BIG, STORE, TL, timelineWindows } from "./timeline-window.js";

const { project, openTimeline } = timelineWindows();

const rectOf = (sel: string) =>
  `(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`;
type Box = { x: number; y: number; w: number; h: number };

/** A click with Shift held at the centre of `sel`. */
async function shiftClick(a: AppHarness, sel: string): Promise<void> {
  const c = (await a.ui(rectOf(sel))) as Box;
  const zoom = await a.zoom();
  const x = Math.round((c.x + c.w / 2) * zoom);
  const y = Math.round((c.y + c.h / 2) * zoom);
  a.input({ type: "mouseMove", x, y });
  // raw-click: Shift+click (clickOn sends no modifiers)
  a.input({ type: "mouseDown", x, y, button: "left", clickCount: 1, modifiers: ["shift"] });
  a.input({ type: "mouseUp", x, y, button: "left", clickCount: 1, modifiers: ["shift"] });
}

describe("the Timeline panel", () => {
  it("shows the example's tracks by name and its clips at their frames", async () => {
    const a = await openTimeline(project());
    expect(
      await a.ui(`[...document.querySelectorAll('${TL} [data-track]')].map((e) => e.textContent)`),
    ).toEqual(["Background", "Main", "Captions"]);
    // title 0–90, chart 90–360 on Main: chart starts where title ends and is 3 times as wide
    const title = (await a.ui(rectOf(`${TL} [data-clip="title"]`))) as Box;
    const chart = (await a.ui(rectOf(`${TL} [data-clip="chart"]`))) as Box;
    expect(chart.x).toBeCloseTo(title.x + title.w, 0);
    expect(chart.w / title.w).toBeCloseTo(3, 1);
    expect(chart.y).toBe(title.y);
    // a clip's accessible name says its track and frames too (review I5)
    expect(
      await a.ui(
        `document.querySelector('${TL} [data-clip="title"] button').getAttribute('aria-label')`,
      ),
    ).toMatch(/, Main, .+ to .+/);
    // the ruler and the lanes are one width: the ruler's last frame is the lanes' right end
    const lanes = (await a.ui(rectOf(`${TL} [data-viewport]`))) as Box;
    const ruler = (await a.ui(rectOf(`${TL} .k-scrubber`))) as Box;
    expect(ruler.x).toBeCloseTo(lanes.x, 0);
    expect(ruler.w).toBeCloseTo(lanes.w, 0);
  });

  it("zooms out no further than the whole length", async () => {
    const a = await openTimeline(project());
    for (let i = 0; i < 30; i++)
      await a.ui("window.__kineticTest.api.runCommand('timeline.zoomOut').then(() => 0)");
    await a.settle();
    // the video's whole length still spans the lanes: the last clip ends past their middle
    const lanes = (await a.ui(rectOf(`${TL} [data-viewport]`))) as Box;
    const right = (await a.ui(
      `Math.max(...[...document.querySelectorAll('${TL} [data-clip]')].map((e) => e.getBoundingClientRect().right))`,
    )) as number;
    expect(right).toBeGreaterThan(lanes.x + lanes.w / 2);
  });

  it("never scrolls the lanes against the ruler, even for a clip cut at the right edge", async () => {
    const a = await openTimeline(project());
    for (let i = 0; i < 6; i++)
      await a.ui("window.__kineticTest.api.runCommand('timeline.zoomIn').then(() => 0)");
    await a.settle();
    const lanes = `document.querySelector('${TL} [data-viewport]')`;
    // zoomed in, the drawn clips (with the margin) reach past the box: there is something to scroll
    expect(await a.ui(`${lanes}.scrollWidth > ${lanes}.clientWidth`)).toBe(true);
    // a clip scrolled into view (find, a script) can't move the lanes against the ruler
    const cut = await a.ui(`(() => {
      const box = ${lanes}.getBoundingClientRect();
      const c = [...document.querySelectorAll('${TL} [data-clip]')].find(
        (e) => e.getBoundingClientRect().right > box.right,
      );
      if (!c) return false;
      c.scrollIntoView({ inline: "end" });
      return true;
    })()`);
    expect(cut).toBe(true);
    expect(await a.ui(`${lanes}.scrollLeft`)).toBe(0);
  });

  it("never scrolls the ruler row, with the playhead and the play range right of what shows (#478)", async () => {
    const a = await openTimeline(project(BIG));
    const run = (id: string) =>
      a.ui(`window.__kineticTest.api.runCommand(${JSON.stringify(id)}).then(() => 0)`);
    for (const [frame, command, part] of [
      [880, "playback.setIn", "in"],
      [940, "playback.setOut", "out"],
    ] as const) {
      await a.ui(`(${STORE}.setFrame(${frame}), 0)`);
      await run(command);
      await a.waitFor(
        `document.querySelector('${TL} .k-scrubber-handle--${part}')?.ariaValueNow === "${frame}"`,
      );
    }
    await a.ui(`(${STORE}.setFrame(900), 0)`);
    for (let i = 0; i < 6; i++) await run("timeline.zoomIn");
    // the view at the project's start: what is to its right is far out of the ruler's window
    for (let i = 0; i < 20; i++) await run("timeline.panLeft");
    await a.settle();
    const top = `document.querySelector('${TL} .k-tl-top')`;
    const look = async () => ({
      lanes: (await a.ui(rectOf(`${TL} [data-viewport]`))) as Box,
      ruler: (await a.ui(rectOf(`${TL} .k-scrubber`))) as Box,
      magnet: (await a.ui(rectOf(`${TL} .k-tl-corner button`))) as Box,
      clip: (await a.ui(rectOf(`${TL} [data-clip="c0_1"]`))) as Box,
      scrolled: await a.ui(
        `[${top}, ...${top}.querySelectorAll('*'), ${top}.parentElement].some((e) => e.scrollLeft !== 0)`,
      ),
    });
    const before = await look();
    const handle = (await a.ui(rectOf(`${TL} .k-scrubber-handle--in`))) as Box;
    expect(handle.x).toBeGreaterThan(before.ruler.x + before.ruler.w);
    expect(before.ruler.x).toBeCloseTo(before.lanes.x, 0);
    expect(before.ruler.w).toBeCloseTo(before.lanes.w, 0);
    // what lies before the range is dimmed, within the ruler
    const shade = (await a.ui(rectOf(`${TL} .k-scrubber-shade--before`))) as Box;
    expect.soft(shade.w).toBeCloseTo(before.ruler.w, 0);
    // no scrollbar to drag in the row (what the owner did): only its 1 px border is not content
    expect.soft(await a.ui(`${top}.offsetHeight - ${top}.clientHeight`)).toBe(1);

    // by code, on the row and on the panel around it
    await a.ui(`(${top}.scrollLeft = 300, ${top}.parentElement.scrollLeft = 300, 0)`);
    expect.soft(await look()).toEqual(before);
    // by focus, and by a script showing a handle
    for (const part of ["in", "out"])
      await a.ui(`(() => { const h = document.querySelector('${TL} .k-scrubber-handle--${part}');
        h.focus(); h.scrollIntoView({ inline: "center" }); return 0; })()`);
    await a.settle();
    expect.soft(await look()).toEqual(before);

    // a wheel over the buttons is not the lanes': nothing zooms
    const zoom = await a.zoom();
    a.input({
      type: "mouseWheel",
      x: Math.round((before.magnet.x + before.magnet.w / 2) * zoom),
      y: Math.round((before.magnet.y + before.magnet.h / 2) * zoom),
      deltaX: 0,
      deltaY: 120,
      modifiers: ["control"],
    });
    await a.settle();
    expect.soft(await look()).toEqual(before);
    // a sideways swipe over the ruler pans the ruler and the lanes together, as over the lanes
    a.input({
      type: "mouseWheel",
      x: Math.round((before.ruler.x + before.ruler.w / 2) * zoom),
      y: Math.round((before.ruler.y + before.ruler.h / 2) * zoom),
      deltaX: -10,
      deltaY: 0,
    });
    await a.waitFor(
      `document.querySelector('${TL} [data-clip="c0_1"]').getBoundingClientRect().x < ${before.clip.x - 1}`,
    );
    await a.settle();
    expect({ ...(await look()), clip: before.clip }).toEqual(before);
  });

  it("keeps the playhead's mark whole at the ruler's edges and off the buttons past them (#301, #478)", async () => {
    const a = await openTimeline(project(BIG));
    for (let i = 0; i < 6; i++)
      await a.ui("window.__kineticTest.api.runCommand('timeline.zoomIn').then(() => 0)");
    for (let i = 0; i < 20; i++)
      await a.ui("window.__kineticTest.api.runCommand('timeline.panLeft').then(() => 0)");
    await a.settle();
    const ruler = (await a.ui(rectOf(`${TL} .k-scrubber`))) as Box;
    // what cuts the mark: the ruler's own clip, its margin past each side, and the row's
    const room = (await a.ui(`(() => {
      const row = document.querySelector('${TL} .k-tl-top').getBoundingClientRect();
      const s = document.querySelector('${TL} .k-scrubber');
      const head = getComputedStyle(s.querySelector('.k-scrubber-head'), '::before');
      return { row: row.right, margin: parseFloat(getComputedStyle(s).overflowClipMargin),
        half: parseFloat(head.width) / 2 };
    })()`)) as { row: number; margin: number; half: number };
    expect(room.half).toBeGreaterThan(0);
    expect(room.margin).toBeGreaterThanOrEqual(room.half);
    expect(room.row - (ruler.x + ruler.w)).toBeGreaterThanOrEqual(room.half);
    await a.ui(`(${STORE}.setFrame(0), 0)`);
    await a.settle();
    // a mark out of the window, over the corner's middle: the corner looks as with no mark there
    const corner = { x: ruler.x - 100, y: ruler.y, width: 80, height: ruler.h };
    const pixels = async () => (await a.capture(corner)).toString("base64");
    const head = `document.querySelector('${TL} .k-scrubber-head')`;
    await a.ui(`(${head}.style.left = "-60px", 0)`);
    await a.settle();
    const withMark = await pixels();
    await a.ui(`(${head}.style.display = "none", 0)`);
    await a.settle();
    expect(withMark).toBe(await pixels());
  });

  it("selects the clicked clip, adds with Shift, and leaves Space to play", async () => {
    const a = await openTimeline(project());
    await clickOn(a, `${TL} [data-clip="title"]`);
    await a.settle();
    expect(await a.ui(`${STORE}.selection.clips`)).toEqual(["title"]);
    await shiftClick(a, `${TL} [data-clip="cap1"]`);
    await a.settle();
    expect(await a.ui(`${STORE}.selection.clips`)).toEqual(["title", "cap1"]);
    expect(
      await a.ui(
        `document.querySelector('${TL} [data-clip="cap1"] button').getAttribute('aria-pressed')`,
      ),
    ).toBe("true");
    // a press takes no focus: Space plays
    expect(await a.ui(`!!document.activeElement?.closest('[data-clip]')`)).toBe(false);
    press(a, "Space");
    await a.waitFor(`${STORE}.playback.playing`);
  });

  it("the keyboard reaches a clip with Tab and selects it with Enter", async () => {
    const a = await openTimeline(project());
    await tabInto(a, `${TL} [data-clip]`);
    const id = await a.ui(`document.activeElement.closest('[data-clip]').dataset.clip`);
    press(a, "Enter");
    await a.waitFor(`${STORE}.selection.clips.join() === ${JSON.stringify(id)}`);
  });

  it("a click after the keyboard selected a clip leaves Space to play", async () => {
    const a = await openTimeline(project());
    await tabInto(a, `${TL} [data-clip]`);
    press(a, "Enter");
    await a.waitFor(`${STORE}.selection.clips.length === 1`);
    await clickOn(a, `${TL} [data-clip="cap1"]`);
    await a.waitFor(`${STORE}.selection.clips.join() === "cap1"`);
    press(a, "Space");
    await a.waitFor(`${STORE}.playback.playing`);
    expect(await a.ui(`${STORE}.selection.clips`)).toEqual(["cap1"]);
  });

  it("shows the count of a selection of several without moving anything", async () => {
    const a = await openTimeline(project());
    const parts = [
      `${TL} .k-scrubber`,
      `${TL} [data-viewport]`,
      `${TL} [data-track="main"]`,
      `${TL} [data-clip="title"]`,
      `${TL} [data-clip="chart"]`,
    ];
    const before = await Promise.all(parts.map((p) => a.ui(rectOf(p))));
    expect(await a.ui(`!!document.querySelector('${TL} [data-badge="selected"]')`)).toBe(false);
    await clickOn(a, `${TL} [data-clip="title"]`);
    await shiftClick(a, `${TL} [data-clip="chart"]`);
    await a.waitFor(`!!document.querySelector('${TL} [data-badge="selected"]')`);
    expect(await a.ui(`document.querySelector('${TL} [data-badge="selected"]').textContent`)).toBe(
      "2",
    );
    const after = await Promise.all(parts.map((p) => a.ui(rectOf(p))));
    expect(after).toEqual(before);
  });

  it("says a project has no tracks where it shows, with nothing to scroll", async () => {
    const a = await openTimeline(project({ ...BIG, tracks: [] }), false);
    await a.waitFor(`!!document.querySelector('${TL} .k-empty')`);
    const body = (await a.ui(rectOf(`${TL} .k-tl-body`))) as Box;
    const msg = (await a.ui(rectOf(`${TL} .k-empty`))) as Box;
    expect(msg.y).toBeGreaterThanOrEqual(body.y);
    expect(msg.y + msg.h).toBeLessThanOrEqual(body.y + body.h);
    expect(
      await a.ui(
        `(() => { const b = document.querySelector('${TL} .k-tl-body'); return b.scrollHeight <= b.clientHeight })()`,
      ),
    ).toBe(true);
  });

  it("draws only what shows of a 500-clip project, and the rest as it scrolls into view", async () => {
    const a = await openTimeline(project(BIG));
    const n = (await a.ui(`document.querySelectorAll('${TL} [data-clip]').length`)) as number;
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThan(500);
    expect(await a.ui(`!!document.querySelector('${TL} [data-clip="c9_0"]')`)).toBe(false);
    await a.ui(
      `(() => { const b = document.querySelector('${TL} .k-tl-body'); b.scrollTop = b.scrollHeight; return 0 })()`,
    );
    await a.waitFor(`!!document.querySelector('${TL} [data-clip="c9_0"]')`);
  });
});
