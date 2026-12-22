/**
 * Add Text in the real window (design 2026-12-21, "The first element"), in a project with no font
 * and no clips: the empty Timeline's button, T and the corner's + each put a text clip at the
 * playhead. The font comes with it and really draws, the Inspector's Text field takes the keyboard
 * with its words selected, Esc goes back to the clip, and one Undo takes all of it back but the
 * copied files.
 */
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { INTEGRATION_TIMEOUT_MS } from "../helpers/test-timeouts.js";
import { type AppHarness, clickOn, press, typeText } from "./app-harness.js";
import { timelineProject } from "./timeline-project.js";
import { STORE, TL, timelineWindows } from "./timeline-window.js";

const { project, openTimeline } = timelineWindows();
const EMPTY = timelineProject([{ id: "main", name: "Main", kind: "visual", clips: [] }]);
const DOC = `${STORE}.project.load.project`;
const TEXT_FIELD = `document.querySelector('[data-inspector-section="inspector.content"] input[type="text"]')`;
const NO_CLIPS = `${TL} .k-tl-empty`;
const run = (a: AppHarness, id: string) =>
  a.ui(`window.__kineticTest.api.runCommand(${JSON.stringify(id)}).then(() => 0)`);

function emptyProject(): string {
  const dir = project(EMPTY);
  rmSync(join(dir, "assets"), { recursive: true, force: true });
  return dir;
}
const onDisk = (dir: string) =>
  JSON.parse(readFileSync(join(dir, "project.json"), "utf8")) as {
    assets: { path: string }[];
    tracks: { clips: { props: { text: string } }[] }[];
  };

describe("Add Text", () => {
  it(
    "from the empty state: a clip that draws, its words ready to type over, one Undo",
    async () => {
      const dir = emptyProject();
      const a = await openTimeline(dir, false);
      await run(a, "window.show.inspector");
      await run(a, "window.show.timeline");
      await a.waitFor(`!!document.querySelector('${NO_CLIPS}')`);

      await clickOn(a, `${NO_CLIPS} button`);
      await a.waitFor(`document.querySelectorAll('${TL} [data-clip]').length === 1`);
      expect(await a.ui(`!!document.querySelector('${NO_CLIPS}')`)).toBe(false);
      await a.waitFor(`document.activeElement === ${TEXT_FIELD}`);
      expect(
        await a.ui(`(() => { const f = ${TEXT_FIELD};
          return f.value.slice(f.selectionStart, f.selectionEnd); })()`),
      ).toBe("Text");
      expect(existsSync(join(dir, "assets/fonts/Inter-Bold.ttf"))).toBe(true);
      expect(existsSync(join(dir, "assets/fonts/Inter-LICENSE.txt"))).toBe(true);
      // the reload brings the font: nothing is left that fails to draw
      await a.waitFor(`${STORE}.clipErrors.length === 0 && ${STORE}.workerProblems.length === 0`);

      typeText(a, "Hi");
      press(a, "Enter");
      await a.waitFor(`${DOC}.tracks[0].clips[0].props.text === "Hi"`);
      press(a, "Escape");
      await a.waitFor(`!!document.activeElement.closest('${TL} [data-clip]')`);

      await run(a, "app.undo"); // the words
      await run(a, "app.undo"); // the clip and the font
      await a.waitFor(`${DOC}.tracks[0].clips.length === 0 && ${DOC}.assets.length === 0`);
      await a.waitFor(`!!document.querySelector('${NO_CLIPS}')`);
      expect(readdirSync(join(dir, "assets/fonts")).sort()).toEqual([
        "Inter-Bold.ttf",
        "Inter-LICENSE.txt",
      ]);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    "T and the + add one each, on tracks of their own at the same frame, with one font",
    async () => {
      const dir = emptyProject();
      const a = await openTimeline(dir, false);
      const add = `${TL} .k-tl-corner [data-command="clip.addText"]`;
      const box = (await a.ui(`(() => { const r = document.querySelector('${add}')
        .getBoundingClientRect(); return { w: r.width, h: r.height }; })()`)) as {
        w: number;
        h: number;
      };
      expect(Math.min(box.w, box.h)).toBeGreaterThanOrEqual(24);

      press(a, "T");
      await a.waitFor(`document.querySelectorAll('${TL} [data-clip]').length === 1`);
      await clickOn(a, add);
      await a.waitFor(`document.querySelectorAll('${TL} [data-clip]').length === 2`);
      await a.waitFor("window.__kineticTest.history.entries().length === 2");
      await a.whenSettled();
      const saved = onDisk(dir);
      expect(saved.assets.map((x) => x.path)).toEqual(["assets/fonts/Inter-Bold.ttf"]);
      expect(saved.tracks.map((x) => x.clips.length)).toEqual([1, 1]);
    },
    INTEGRATION_TIMEOUT_MS,
  );
});
