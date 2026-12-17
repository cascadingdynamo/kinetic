/**
 * The Code panel in the real window (plan Task 25): a read-only viewer of the primary selected
 * clip's component file. It follows the selection; nothing selected shows the empty state; Pin
 * keeps the file across selection changes (the header and Pin Code File) and is off again after
 * the page starts over (a reload: the pin is page memory, as after a restart); a pinned file that
 * is deleted shows "File not found" and Unpin, and nothing in the header moves; an outside change
 * to the shown file shows in place with the scroll kept; there is no caret and nothing to type
 * into; the header's controls have names and the code is a read-only text box. Moving between two
 * clips with code never blanks the panel (the header and the code view stay on every frame), and
 * a layout change that makes the panel again keeps the scroll (but a panel made out of sight opens
 * another file at its top).
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { copyExample } from "../helpers/example.js";
import { type AppHarness, launchApp, typeText } from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";

let app: AppHarness;
let temp: string;
let proj: string;
/** TitleSlam.ts as copied, read before the app opens (no read races a write of the app's). */
let titleText: string;
/** BarChart.ts as copied, read before the app opens too. */
let chartText: string;
/** Where to keep screenshots of the panel's states for a look review (unset: none kept). */
const SHOTS = process.env.KINETIC_SHOTS_DIR;
const shoot = async (name: string) => {
  if (SHOTS) writeFileSync(join(SHOTS, `${name}.png`), await app.capture());
};
const TITLE = "components/TitleSlam.ts";
const CHART = "components/BarChart.ts";

const PANEL = `document.querySelector(".code-viewer")`;
/** The first `sel` in the Code panel (null while the panel is away, as during a dock rebuild). */
const IN = (sel: string) => `document.querySelector(".code-viewer ${sel}")`;
const STATE = `(${PANEL}?.dataset.codeViewer ?? null)`;
const NAME = `(${IN(".code-viewer-name")}?.textContent ?? null)`;
/** The text the code view holds (all of it: the page draws only the lines in sight). CodeMirror's
    own link from its content element to its view, as `EditorView.findFromDOM` follows it. */
const DOC = `(${IN(".cm-content")}?.cmTile?.root?.view?.state.doc.toString() ?? null)`;
const EMPTY = `(${IN(".k-empty-title")}?.textContent ?? null)`;
const PIN = IN("[data-code-pin]");
const EDIT = `[data-command="code.edit"]`;
const PRESSED = `(${PIN}?.getAttribute("aria-pressed") ?? null)`;
/** Selects these clips, as a click on the timeline will (the last one is the primary clip). */
const select = async (...clips: string[]) => {
  const failed = await app.ui(
    `(() => { try { window.__kineticPreview.store.setState({ selection: { clips: ${JSON.stringify(clips)}, keyframes: [] } }); return null; } catch (e) { return String(e && e.stack || e); } })()`,
  );
  expect(failed).toBeNull();
};
const run = (id: string) =>
  app.ui(`window.__kineticTest.api.runCommand(${JSON.stringify(id)}).then(() => 0)`);
const shown = (file: string) =>
  app.waitFor(`${NAME} === ${JSON.stringify(file.split("/").pop())} && !!${IN(".cm-content")}`, {
    label: `the Code panel shows ${file}`,
  });
/** The header's parts and the body's box: none of them may move between states. */
const BOXES = `JSON.stringify([".code-viewer-head", ".code-viewer-path", ".code-viewer-state", "[data-code-pin]", '[data-command="code.edit"]', ".code-viewer-body"].map((s) => {
  const r = ${PANEL}.querySelector(s).getBoundingClientRect();
  return [s, Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
}))`;

beforeAll(async () => {
  temp = mkdtempSync(join(tmpdir(), "kinetic-code-viewer-"));
  proj = join(temp, "hello-short");
  copyExample(proj);
  // Lexically first, but neither a comment nor an earlier export defines the rendered TitleSlam.
  writeFileSync(
    join(proj, "components", "A.ts"),
    [
      'import { defineComponent } from "kinetic";',
      '// name: "BarChart"',
      'export default defineComponent({ name: "TitleSlam", props: {}, draw() {} });',
    ].join("\n"),
  );
  titleText = readFileSync(join(proj, TITLE), "utf8");
  chartText = readFileSync(join(proj, CHART), "utf8");
  app = await launchApp({ size: [1280, 800], folder: proj });
  await app.waitFor("!!window.__kineticPreview.store.getState().project", {
    label: "the project opened",
  });
  await run("window.show.code");
  await app.waitFor(`!!${PANEL}`, { label: "the Code panel is shown" });
});
afterAll(async () => {
  await app?.quit("cleanup");
  if (temp) removeTestDir(temp);
});

describe("the Code panel", () => {
  it("shows the empty state with nothing selected, then follows the primary selected clip", async () => {
    await select();
    await app.waitFor(`${EMPTY} === "No clip selected"`);
    await select("title");
    await shown(TITLE);
    expect(await app.ui(DOC)).toBe(titleText);
    // the primary clip is the last one added
    await select("title", "chart");
    await shown(CHART);
    // a built-in component has no code file here
    await select("outro");
    await app.waitFor(`${EMPTY} === "Built-in component"`);
    expect(await app.errors()).toEqual([]);
  });

  it("moving between two clips with code keeps the header and the code view on every frame (I2)", async () => {
    await select("title");
    await shown(TITLE);
    // watches each frame until told to stop: the header and the code are there, in the same view
    await app.ui(`(() => {
      const w = { frames: 0, blank: 0, same: true, ed: ${IN(".cm-editor")} };
      window.__codeSwitch = w;
      const tick = () => {
        if (window.__codeSwitch !== w) return;
        w.frames++;
        if (!${IN(".code-viewer-head")} || !${IN(".cm-content")}) w.blank++;
        if (${IN(".cm-editor")} !== w.ed) w.same = false;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      return 0;
    })()`);
    await select("chart");
    await shown(CHART);
    await app.settle();
    const seen = JSON.parse(
      (await app.ui(`(() => {
        const w = window.__codeSwitch;
        window.__codeSwitch = undefined;
        return JSON.stringify({ frames: w.frames, blank: w.blank, same: w.same });
      })()`)) as string,
    );
    expect(seen.frames).toBeGreaterThan(0);
    expect(seen).toMatchObject({ blank: 0, same: true });
    // the view shows the new file whole, named by its path
    expect(await app.ui(DOC)).toBe(chartText);
    expect(await app.axNode(".code-viewer .cm-content")).toMatchObject({ name: CHART });
  });

  it("is read only: no caret, nothing to type into; its controls and code are named", async () => {
    await select("title");
    await shown(TITLE);
    const before = await app.ui(DOC);
    await shoot("code-viewer-read");
    expect(
      await app.ui(
        `${PANEL}.querySelectorAll('[contenteditable="true"], [contenteditable=""], input, textarea').length`,
      ),
    ).toBe(0);
    await app.ui(`${IN(".cm-content")}.focus(), 0`);
    typeText(app, "xyz");
    await app.settle();
    expect(await app.ui(DOC)).toBe(before);
    expect(await app.ui(`document.querySelectorAll(".code-viewer .cm-cursor").length`)).toBe(0);
    expect(await app.ui(`${IN(".cm-content")}.getAttribute("aria-readonly")`)).toBe("true");
    expect(await app.axNode(".code-viewer .cm-content")).toMatchObject({
      ignored: false,
      name: TITLE,
    });
    expect(await app.axNode(".code-viewer [data-code-pin]")).toMatchObject({
      ignored: false,
      name: "Pin Code File",
    });
    expect(await app.axNode(`.code-viewer ${EDIT}`)).toMatchObject({
      ignored: false,
      name: "Edit in Code Editor",
    });
    expect(await app.ui(`${PRESSED}`)).toBe("false");
    // in a narrow panel the path gives way: the badge and Pin stay whole inside the panel
    expect(
      await app.ui(`(() => { const p = ${PANEL}.getBoundingClientRect();
        return [".code-viewer-state", "[data-code-pin]", '[data-command="code.edit"]'].every((s) => {
          const r = ${PANEL}.querySelector(s).getBoundingClientRect();
          return r.left >= p.left && r.right <= p.right; }); })()`),
    ).toBe(true);
    // the read-only badge's words are there for a screen reader, its face hidden
    expect(
      await app.ui(
        `${PANEL}.querySelector(".code-viewer-state").textContent.includes("Read only")`,
      ),
    ).toBe(true);
  });

  it("an outside change to the shown file shows in place, the scroll kept", async () => {
    const long = `${titleText}\n${Array.from({ length: 200 }, (_, i) => `// line ${i}`).join("\n")}\n`;
    writeFileSync(join(proj, TITLE), long);
    await app.waitFor(`${DOC} === ${JSON.stringify(long)}`, { label: "the long text is shown" });
    await app.ui(`${IN(".cm-scroller")}.scrollTop = 600, 0`);
    await app.settle();
    const top = (await app.ui(`${IN(".cm-scroller")}.scrollTop`)) as number;
    expect(top).toBeGreaterThan(0);
    const next = long.replace("// line 199", "// line 199, changed");
    writeFileSync(join(proj, TITLE), next);
    await app.waitFor(`${DOC} === ${JSON.stringify(next)}`, { label: "the change is shown" });
    expect(await app.ui(`${IN(".cm-scroller")}.scrollTop`)).toBe(top);
  });

  it("a layout change that makes the panel again keeps the scroll on the same text (m2)", async () => {
    await select("title");
    await shown(TITLE);
    await app.ui(`${IN(".cm-scroller")}.scrollTop = 600, 0`);
    await app.settle();
    const top = (await app.ui(`${IN(".cm-scroller")}.scrollTop`)) as number;
    expect(top).toBeGreaterThan(0);
    await app.ui(`(${IN(".cm-editor")}.dataset.before = "1", 0)`);
    await app.ui("window.__kineticLayout.applyPreset('Compact')");
    // the Code panel is in no preset: show it again where the preset left it out
    if (!(await app.ui(`!!${PANEL}`))) await run("window.show.code");
    await shown(TITLE);
    expect(await app.ui(`${IN(".cm-editor")}.dataset.before ?? null`)).toBeNull();
    await app.waitFor(`Math.abs(${IN(".cm-scroller")}.scrollTop - ${top}) <= 1`, {
      label: "the scroll is back where it was",
    });
  });

  it("a panel made out of sight opens another file at its top, not at the kept scroll (re-review n1)", async () => {
    // a long chart, so a kept scroll of 600 px would fit it too
    const longChart = `${chartText}\n${Array.from({ length: 200 }, (_, i) => `// row ${i}`).join("\n")}\n`;
    writeFileSync(join(proj, CHART), longChart);
    await select("title");
    await shown(TITLE);
    await app.ui(`${IN(".cm-scroller")}.scrollTop = 600, 0`);
    await app.settle();
    expect(await app.ui(`${IN(".cm-scroller")}.scrollTop`)).toBeGreaterThan(0);
    // the panel is made again with no size (as in a background dock tab): its scroll waits
    await app.ui(
      `(() => { const s = document.createElement("style"); s.id = "hide-code"; s.textContent = ".code-viewer { display: none !important; }"; document.head.append(s); return 0; })()`,
    );
    await app.ui("window.__kineticLayout.applyPreset('Edit')");
    if (!(await app.ui(`!!${PANEL}`))) await run("window.show.code");
    await shown(TITLE);
    // another clip is selected before the panel is seen
    await select("chart");
    await shown(CHART);
    await app.waitFor(`${DOC} === ${JSON.stringify(longChart)}`, { label: "the long chart" });
    await app.ui(`(document.getElementById("hide-code").remove(), 0)`);
    await app.waitFor(`${IN(".cm-scroller")}.clientHeight > 0`, { label: "the panel is seen" });
    await app.settle();
    await app.settle();
    expect(await app.ui(`${IN(".cm-scroller")}.scrollTop`)).toBe(0);
    writeFileSync(join(proj, CHART), chartText);
    await app.waitFor(`${DOC} === ${JSON.stringify(chartText)}`, { label: "the chart as it was" });
  });

  it("Pin keeps the file across selection changes, and Pin Code File toggles it", async () => {
    await select("title");
    await shown(TITLE);
    const unpinned = await app.ui(BOXES);
    await app.ui(`${PIN}.click(), 0`);
    await app.waitFor(`${PRESSED} === "true"`);
    expect(await app.ui(BOXES)).toBe(unpinned);
    await select("chart");
    await select();
    await app.settle();
    expect(await app.ui(NAME)).toBe("TitleSlam.ts");
    await run("code.pin"); // unpins: follows the selection (nothing) again
    await app.waitFor(`${EMPTY} === "No clip selected"`);
    await select("chart");
    await shown(CHART);
    await run("code.pin");
    await app.waitFor(`${PRESSED} === "true"`);
  });

  it("a pinned file that is deleted shows File not found and Unpin; nothing in the header moves", async () => {
    await shown(CHART);
    const pinned = await app.ui(BOXES);
    await shoot("code-viewer-pinned");
    rmSync(join(proj, CHART));
    await app.waitFor(`${STATE} === "gone"`, { label: "the pinned file is gone" });
    expect(await app.ui(BOXES)).toBe(pinned);
    expect(await app.ui(`${EMPTY}`)).toBe("File not found");
    // said once, in the body: the header keeps its read-only badge, the name struck through
    expect(await app.ui(`${PANEL}.textContent.split("File not found").length`)).toBe(2);
    expect(
      await app.ui(
        `${PANEL}.querySelector(".code-viewer-state").textContent.includes("File not found")`,
      ),
    ).toBe(false);
    expect(await app.ui(`${IN(".code-viewer-name")}.hasAttribute("data-gone")`)).toBe(true);
    await shoot("code-viewer-gone");
    await app.ui(
      `[...${PANEL}.querySelectorAll(".k-empty button")].find((b) => b.textContent === "Unpin").click(), 0`,
    );
    await app.waitFor(`${EMPTY} === "No code file"`, {
      label: "unpinned, it follows the chart clip, whose file is gone",
    });
  });

  it("the pin is off again after the page starts over (as after a restart)", async () => {
    await select("title");
    await shown(TITLE);
    await run("code.pin");
    await app.waitFor(`${PRESSED} === "true"`);
    await app.reload();
    await app.waitFor("!!window.__kineticPreview.store.getState().project");
    await app.waitFor(`!!${PANEL}`);
    await select("title");
    await shown(TITLE);
    expect(await app.ui(`${PRESSED}`)).toBe("false");
  });
});
