/**
 * Add Text in the real window (design 2026-12-21, "The first element"), in a project with no font
 * and no clips: the empty Timeline's button, T and the corner's + menu each put a text clip at the
 * playhead. The font comes with it and really draws, the Inspector's Text field takes the keyboard
 * with its words selected, Esc goes back to the clip, and one Undo takes all of it back but the
 * copied files. From the click to the drawn text, and again on Redo, no error is ever told and no
 * error frame shown; a font file that is really gone still says so.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { INTEGRATION_TIMEOUT_MS, slowWritesMs } from "../helpers/test-timeouts.js";
import {
  type AppHarness,
  clickOn,
  INPUT_WAIT_MS,
  press,
  tabInto,
  typeText,
} from "./app-harness.js";
import { timelineProject } from "./timeline-project.js";
import { STORE, TL, timelineWindows } from "./timeline-window.js";

const slow = Number(process.env.KINETIC_SLOW_IO || 0);
/** For a wait the slow disk makes longer than one project write: two writes, or the font's copy
    (36 file steps). */
const twoWrites = { timeoutMs: INPUT_WAIT_MS + slowWritesMs(2, slow) };
const { project, openTimeline } = timelineWindows();
const EMPTY = timelineProject([{ id: "main", name: "Main", kind: "visual", clips: [] }]);
const DOC = `${STORE}.project.load.project`;
const TEXT_FIELD = `document.querySelector('[data-inspector-section="inspector.content"] textarea')`;
const NO_CLIPS = `${TL} .k-tl-empty`;
const run = (a: AppHarness, id: string) =>
  a.ui(`window.__kineticTest.api.runCommand(${JSON.stringify(id)}).then(() => 0)`);

/** Records from here on every clip error and problem told, and every frame shown that is the
    error placeholder's red at its corner (a clip that fails to draw fills the whole frame). */
const WATCH = `(() => {
  const seen = (window.__seen = { errors: [], red: 0, frames: 0 });
  window.__kineticPreview.store.subscribe((s) => {
    for (const e of [...s.clipErrors, ...s.workerProblems, ...s.problems]) seen.errors.push(e.message);
  });
  const px = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
  const show = ImageBitmapRenderingContext.prototype.transferFromImageBitmap;
  ImageBitmapRenderingContext.prototype.transferFromImageBitmap = function (b) {
    if (b) {
      px.drawImage(b, 4, 4, 1, 1, 0, 0, 1, 1);
      const [r, g] = px.getImageData(0, 0, 1, 1).data;
      seen.frames++;
      if (r > 200 && g < 100) seen.red++;
    }
    return show.call(this, b);
  };
  return 0;
})()`;
const SEEN = "window.__seen";
const OUTPUT_ERRORS = `window.__kineticTest.output().filter((x) => x.includes("asset"))`;
/** The Preview shows the project as it is now: every asset's bytes are in, and it has drawn. */
async function drawn(a: AppHarness) {
  await a.waitFor(`(() => { const l = ${STORE}.project.load;
    return l.project.assets.length > 0 && l.project.assets.every((x) => l.assets.some((b) => b.id === x.id)); })()`);
  await a.whenSettled();
}

function emptyProject(): string {
  const dir = project(EMPTY);
  rmSync(join(dir, "assets"), { recursive: true, force: true });
  return dir;
}
/** No clips, but the example's font already in it: for the cases that aren't about its copy, which
    takes longer than a project write on the slow disk. */
const emptyWithFont = () =>
  project({ ...EMPTY, assets: [{ id: "f", type: "font", path: "assets/fonts/Inter-Bold.ttf" }] });
const onDisk = (dir: string) =>
  JSON.parse(readFileSync(join(dir, "project.json"), "utf8")) as {
    assets: { path: string }[];
    tracks: { clips: { props: { text: string } }[] }[];
  };

describe("Add Text", () => {
  it("from the empty state: a clip that draws, its words ready to type over, one Undo", {
    // on the slow disk: seven project writes, and the font's copy, whose 36 file steps are under two
    timeout: INTEGRATION_TIMEOUT_MS + slowWritesMs(7 + 2, slow),
  }, async () => {
    const dir = emptyProject();
    const a = await openTimeline(dir, false);
    await run(a, "window.show.inspector");
    await run(a, "window.show.timeline");
    await a.waitFor(`!!document.querySelector('${NO_CLIPS}')`);

    await a.ui(WATCH);
    await clickOn(a, `${NO_CLIPS} button`);
    await a.waitFor(`document.querySelectorAll('${TL} [data-clip]').length === 1`, twoWrites);
    // the whole clip is in view
    expect(
      await a.ui(`document.querySelector('${TL} [data-clip]').getBoundingClientRect().right <
          document.querySelector('${TL} .k-tl-lanes').getBoundingClientRect().right`),
    ).toBe(true);
    expect(await a.ui(`!!document.querySelector('${NO_CLIPS}')`)).toBe(false);
    await a.waitFor(`document.activeElement === ${TEXT_FIELD}`);
    expect(
      await a.ui(`(() => { const f = ${TEXT_FIELD};
          return f.value.slice(f.selectionStart, f.selectionEnd); })()`),
    ).toBe("Text");
    expect(existsSync(join(dir, "assets/fonts/Inter-Bold.ttf"))).toBe(true);
    expect(existsSync(join(dir, "assets/fonts/Inter-LICENSE.txt"))).toBe(true);
    expect(
      await a.ui(`[...document
          .querySelectorAll('[data-inspector-section="inspector.content"] select')].map((x) => x.selectedOptions[0].textContent)`),
    ).toContain("Inter-Bold.ttf");
    // from the click until the reload brought the font: no error told, no error frame shown
    await drawn(a);
    expect(await a.ui(SEEN)).toMatchObject({ errors: [], red: 0 });
    expect(await a.ui(`${SEEN}.frames`)).toBeGreaterThan(0);
    expect(await a.ui(OUTPUT_ERRORS)).toEqual([]);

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

    // Redo adds the font back: the same gap, just as quiet
    await a.whenSettled();
    await run(a, "app.redo");
    await drawn(a);
    expect(await a.ui(SEEN)).toMatchObject({ errors: [], red: 0 });

    // but a file that is really gone is told
    await run(a, "app.undo");
    await a.waitFor(`${DOC}.assets.length === 0`);
    await a.whenSettled();
    rmSync(join(dir, "assets/fonts/Inter-Bold.ttf"));
    await run(a, "app.redo");
    await a.waitFor(`${STORE}.clipErrors.some((e) => e.kind === "missing-asset") &&
        ${STORE}.problems.some((p) => p.code === "missing-asset-file")`);
  });

  it.each(["Enter", "Space"])(
    "%s on the empty state's button adds the clip and leaves the keyboard on it",
    async (key) => {
      const a = await openTimeline(emptyProject(), false);
      await a.ui(`window.__kineticLayout.closePanel("inspector"), 0`);
      await a.whenSettled();
      await tabInto(a, `${NO_CLIPS} button`);
      press(a, key);
      await a.waitFor(`document.querySelectorAll('${TL} [data-clip]').length === 1`, twoWrites);
      await a.waitFor(`!!document.activeElement.closest('${TL} [data-clip]')`);
    },
  );

  it("Enter on the empty state's button leaves the keyboard on the clip when the Text section is folded", async () => {
    const a = await openTimeline(emptyWithFont(), false);
    await run(a, "window.show.inspector");
    await run(a, "clip.addText");
    await clickOn(a, `[data-inspector-section="inspector.content"] .k-fold-btn`);
    await a.waitFor(`!${TEXT_FIELD}`);
    await run(a, "app.undo");
    await a.waitFor(`!!document.querySelector('${NO_CLIPS}')`);
    await a.whenSettled();
    await tabInto(a, `${NO_CLIPS} button`);
    press(a, "Enter");
    await a.waitFor(`document.querySelectorAll('${TL} [data-clip]').length === 1`);
    await a.waitFor(`!!document.activeElement.closest('${TL} [data-clip]')`);
  });

  it.each(["a click", "the keyboard", "Undo"])(
    "Esc in the Text field goes to no other clip once the selection changed by %s",
    async (by) => {
      const a = await openTimeline(emptyWithFont(), false);
      await run(a, "window.show.inspector");
      await run(a, "clip.addText");
      await a.waitFor(`document.activeElement === ${TEXT_FIELD}`);
      const first = await a.ui(`${STORE}.selection.clips[0]`);
      await run(a, "clip.addText");
      await a.waitFor(`${STORE}.selection.clips[0] !== ${JSON.stringify(first)}`);
      await a.waitFor(`document.activeElement === ${TEXT_FIELD}`);
      const second = await a.ui(`${STORE}.selection.clips[0]`);
      await a.whenSettled();

      const clip = `${TL} [data-clip="${first}"] button`;
      if (by === "a click") await clickOn(a, clip);
      else if (by === "Undo") await run(a, "app.undo");
      else {
        await tabInto(a, clip);
        press(a, "Enter");
      }
      await a.waitFor(
        `JSON.stringify(${STORE}.selection.clips) !== ${JSON.stringify(JSON.stringify([second]))}`,
      );
      await a.whenSettled();
      press(a, "Escape");
      await a.whenSettled();
      const at = await a.ui(
        `document.activeElement.closest('${TL} [data-clip]')?.dataset.clip ?? null`,
      );
      expect(at).not.toBe(second);
    },
  );

  it("tells two fonts with the same file name apart by their paths", async () => {
    const paths = ["assets/a/Same.ttf", "assets/b/Same.ttf"];
    const assets = paths.map((path, i) => ({ id: `f${i}`, type: "font", path }));
    const dir = project({ ...EMPTY, assets });
    for (const path of paths) {
      mkdirSync(join(dir, path, ".."), { recursive: true });
      copyFileSync(new URL("../fixtures/fonts/Inter-Bold.ttf", import.meta.url), join(dir, path));
    }
    const a = await openTimeline(dir, false);
    await run(a, "window.show.inspector");
    await run(a, "clip.addText");
    // a new clip's words take the keyboard a frame after their field is drawn: not before that
    await a.waitFor(`document.activeElement === ${TEXT_FIELD}`);
    const select = `[...document.querySelectorAll('[data-inspector-section="inspector.content"] select')]
        .find((x) => x.selectedOptions[0]?.textContent === "Same.ttf")`;
    expect(
      await a.ui(
        // the project's own: the starter fonts come after them
        `[...(${select}).options].slice(0, 2)
          .map((o) => [o.textContent, o.getAttribute("aria-label")])`,
      ),
    ).toEqual(paths.map((path) => ["Same.ttf", path]));
    await a.ui(`(${select}).focus({ focusVisible: true })`);
    await a.waitFor(
      `document.querySelector(".k-tip")?.textContent === ${JSON.stringify(paths[0])}`,
    );
  });

  it("T and the + menu add one each, on tracks of their own at the same frame, with one font", async () => {
    const dir = emptyProject();
    const a = await openTimeline(dir, false);
    const add = `${TL} .k-tl-corner [data-command="timeline.addMenu"]`;
    const box = (await a.ui(`(() => { const r = document.querySelector('${add}')
        .getBoundingClientRect(); return { w: r.width, h: r.height }; })()`)) as {
      w: number;
      h: number;
    };
    expect(Math.min(box.w, box.h)).toBeGreaterThanOrEqual(24);

    press(a, "T");
    await a.waitFor(`document.querySelectorAll('${TL} [data-clip]').length === 1`, twoWrites);
    await clickOn(a, add);
    await clickOn(a, ".k-menu--filter .k-menu-item");
    await a.waitFor(`document.querySelectorAll('${TL} [data-clip]').length === 2`);
    await a.waitFor("window.__kineticTest.history.entries().length === 2", twoWrites);
    await a.whenSettled();
    const saved = onDisk(dir);
    expect(saved.assets.map((x) => x.path)).toEqual(["assets/fonts/Inter-Bold.ttf"]);
    expect(saved.tracks.map((x) => x.clips.length)).toEqual([1, 1]);
  });
});
