/**
 * A project 0 frames long in the real window (#273): no clips and its length matching the final
 * clip. The Preview shows frame 0 (its background); Play is grayed out at the same size with
 * "Add a clip to play" as its tooltip and description; Space plays nothing. A clip added makes
 * it playable at once (the length follows the clips).
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type AppHarness, launchApp, press } from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";

let app: AppHarness | undefined;
const temps: string[] = [];
afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
  for (const d of temps.splice(0)) removeTestDir(d);
});

const STORE = "window.__kineticPreview.store.getState()";
const PLAY = '[data-transport="toggle"]';

describe("a project 0 frames long", () => {
  it("shows frame 0; Play is grayed out with its reason, Space plays nothing; a clip makes it playable", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kinetic-length-"));
    temps.push(dir);
    writeFileSync(
      join(dir, "project.json"),
      `${JSON.stringify(
        {
          schemaVersion: 3,
          settings: {
            width: 640,
            height: 360,
            fps: 30,
            durationFrames: "fit",
            background: "#203040",
          },
          assets: [],
          tracks: [{ id: "main", name: "Main", kind: "visual", clips: [] }],
        },
        null,
        2,
      )}\n`,
    );
    const a = await launchApp({ size: [1280, 800] });
    app = a;
    await a.ui(`window.kinetic.project.open(${JSON.stringify(dir)}).then(() => 0)`);
    await a.waitFor(`!!${STORE}.project`, { label: "the project opened" });
    expect(await a.ui(`${STORE}.project.length`)).toBe(0);
    await a.waitFor(`!!document.querySelector('${PLAY}')`, { label: "the transport" });
    const size = `(() => { const r = document.querySelector('${PLAY}').getBoundingClientRect(); return [r.width, r.height]; })()`;
    const grayed = await a.ui(size);
    // the readout's boxes (review r3 m1) and where the time ends in its box: at its end, so the
    // room held for longer times is on the outer edge, not a gap before the frame number
    // (controller ruling, 2026-12-06)
    const READOUT = `[...document.querySelectorAll('[data-timecode], [data-frame-readout], .k-timecode-total, .k-transport-controls')]
      .map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.width].map(Math.round).join(","); })`;
    const TIME_AT_END = `(() => {
      const el = document.querySelector('[data-timecode]');
      const range = document.createRange();
      range.selectNodeContents(el);
      return Math.abs(range.getBoundingClientRect().right - el.getBoundingClientRect().right) < 1;
    })()`;
    const atZero = await a.ui(READOUT);
    expect(await a.ui(TIME_AT_END)).toBe(true);
    expect(await a.ui(`document.querySelector('${PLAY}').getAttribute("aria-disabled")`)).toBe(
      "true",
    );
    // its reason is its description (and its tooltip)
    expect(
      await a.ui(`(() => {
        const b = document.querySelector('${PLAY}');
        return (b.getAttribute("aria-describedby") ?? "").split(" ")
          .map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
      })()`),
    ).toContain("Add a clip to play");
    press(a, "Space");
    await a.settle();
    expect(await a.ui(`${STORE}.playback.playing`)).toBe(false);
    expect(await a.ui(`${STORE}.playback.frame`)).toBe(0);
    // a clip: the length follows it, Play works, same size
    await a.ui(
      `window.__kineticTest.history.applyBatch([{ type: "addClip", payload: { track: "main", clip: { component: "Rect", from: 0, duration: 30, props: {} } } }], { by: "you" })`,
    );
    await a.waitFor(`${STORE}.project.length === 30`, { label: "the length followed the clip" });
    await a.waitFor(`!document.querySelector('${PLAY}').hasAttribute("aria-disabled")`, {
      label: "Play is enabled",
    });
    expect(await a.ui(size)).toEqual(grayed);
    // the readout holds its room whatever the length (review r3 m1): a far longer project, from
    // an ordinary clip edit, moves and widens nothing: at 0, 1 s, 60 s and past an hour alike
    await a.settle();
    expect(await a.ui(READOUT)).toEqual(atZero);
    for (const end of [1800, 111_000]) {
      await a.ui(
        `window.__kineticTest.history.applyBatch([{ type: "addClip", payload: { track: "main", clip: { component: "Rect", from: ${end - 30}, duration: 30, props: {} } } }], { by: "you" })`,
      );
      await a.waitFor(`${STORE}.project.length === ${end}`, {
        label: `the length followed, ${end}`,
      });
      await a.settle();
      expect(await a.ui(READOUT)).toEqual(atZero);
      expect(await a.ui(TIME_AT_END)).toBe(true);
    }
  });
});
