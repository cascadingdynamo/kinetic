/**
 * Exporting in the real window (design 2026-12-21): a real render host beside the open project
 * draws and encodes the project as it was when the export began, quitting asks before it stops
 * one, and the Export Video dialog makes a video with the keyboard alone, asks before it replaces
 * one, and exports a marked range. The status bar shows how far it is, offers to cancel it, and
 * says how it ended, also at 200% Interface Size and beside an import. The system's folder dialog
 * isn't opened here (`pickedExportFolder` answers for it), nor
 * a file manager or a player (`videoFiles`, main/window-app.ts, does nothing under the test hooks).
 */
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { open } from "node:fs/promises";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkMp4 } from "../../src/main/mp4-check.js";
import type { ExportStart, ExportState } from "../../src/shared/exports.js";
import { exporting } from "../../src/shared/strings/en/export.js";
import { pngFile } from "../helpers/media-files.js";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { INTEGRATION_TIMEOUT_MS } from "../helpers/test-timeouts.js";
import {
  type AppHarness,
  clickOn,
  editKey,
  FRAMES_WAIT_MS,
  press,
  typeText,
} from "./app-harness.js";
import { startDriver } from "./electron-harness.js";
import { readVideo } from "./read-video.js";
import { timelineProject } from "./timeline-project.js";
import { STORE, timelineWindows } from "./timeline-window.js";

const outside: string[] = [];
// before timelineWindows' own, so it runs after the apps are closed
afterEach(() => {
  for (const dir of outside.splice(0)) rmSync(dir, { recursive: true, force: true });
});
/** A new folder outside every project. */
const outsideFolder = () => {
  const dir = realTempDir("kinetic-export-window-");
  outside.push(dir);
  return dir;
};
const { project, openTimeline } = timelineWindows();
const EXPORTS = "window.kinetic.exports";
const QUESTION = `(document.querySelector('dialog[open] .k-dialog-title')?.textContent ?? null)`;
const answer = (name: string) =>
  `([...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === ${JSON.stringify(name)}).click(), 0)`;

/** A project with a rectangle for `frames` frames, and `more` clips. */
const film = (frames: number, more: Record<string, unknown>[] = []) =>
  project(
    timelineProject([
      {
        id: "t",
        name: "t",
        kind: "visual",
        clips: [{ id: "r", component: "Rect", from: 0, duration: frames, props: {} }, ...more],
      },
    ]),
  );
const start = async (a: AppHarness) => {
  // what the page hears, for the waits below
  await a.ui(`(${EXPORTS}.onState((s) => { window.__export = s; }), 0)`);
  const id = `${STORE}.project.sessionId`;
  return (await a.ui(
    `${EXPORTS}.place(${id}).then(() => ${EXPORTS}.start({ sessionId: ${id}, name: "teaser" }))`,
  )) as ExportStart;
};
const waits = { timeoutMs: FRAMES_WAIT_MS };

describe("exporting from the app", () => {
  it("makes the video of the project as it was, while edits, seeks and saves go on", {
    timeout: INTEGRATION_TIMEOUT_MS + 2 * FRAMES_WAIT_MS,
  }, async () => {
    // each frame says its number as a grey on the left, and the project it is of on the right; slow
    // enough (over 3 s on a fast Mac) that the export is still drawing after the edits
    const code = (fill: string) => `import { defineComponent, p } from "kinetic";
export default defineComponent({
  name: "Marks",
  props: { color: p.color({ default: "#ffffff" }) },
  draw(ctx, props, { frame, width, height }) {
    let n = frame;
    for (let i = 0; i < 1_500_000; i++) n = Math.sin(n + i);
    const level = (frame % 25) * 10;
    ctx.fillStyle = "rgb(" + [level, level, level].join() + ")";
    ctx.fillRect(0, 0, width / 2, height);
    ctx.fillStyle = ${fill};
    ctx.fillRect(width / 2, 0, width / 2, height + Math.abs(n));
  },
});`;
    const total = 150;
    const settings = { width: 320, height: 180, fps: 30, durationFrames: total };
    const doc = timelineProject([
      {
        id: "t",
        name: "t",
        kind: "visual",
        clips: [
          { id: "m", component: "Marks", from: 0, duration: total, props: { color: "#c03030" } },
        ],
      },
    ]);
    const dir = project({
      ...doc,
      settings: { ...settings, background: "#000000" },
    });
    const component = join(dir, "components", "Marks.ts");
    writeFileSync(component, code("props.color"));
    const a = await openTimeline(dir);
    expect(await start(a)).toMatchObject({ ok: true });
    await a.waitFor("window.__export?.done > 0", waits);

    // an edit and its save
    await a.ui(
      `window.__kineticTest.history.applyBatch([{ type: "setProp", payload: { clip: "m", path: ["props", "color"], value: "#30c030" } }], { by: "you" }).then(() => 0)`,
    );
    await a.whenSettled();
    expect(readFileSync(join(dir, "project.json"), "utf8")).toContain("#30c030");
    // a seek
    await a.ui(`(${STORE}.setFrame(77), 0)`);
    await a.waitFor(`document.querySelector("[data-preview-canvas]").dataset.shown === "77"`);
    // and the component's code, saved by another program
    const before = await a.ui(`${STORE}.project.load.componentCode`);
    writeFileSync(component, code('"#3030c0"'));
    await a.waitFor(`${STORE}.project.load.componentCode !== ${JSON.stringify(before)}`);
    // all of it landed while the export drew; the slow-disk mode's saves outlast any short video
    if ((await a.slowIoMs()) === 0)
      expect(await a.ui("window.__export")).toMatchObject({ state: "running", step: "drawing" });

    await a.waitFor(`window.__export.state !== "running"`, waits);
    const end = (await a.ui("window.__export")) as ExportState;
    expect(end).toMatchObject({ state: "done", name: "teaser.mp4", frames: total, failedClips: 0 });
    if (end.state !== "done") return;
    const out = join(dir, "teaser.mp4");
    const fh = await open(out);
    try {
      await checkMp4(fh, end.bytes, { width: 320, height: 180, fps: 30, total });
    } finally {
      await fh.close();
    }
    expect(existsSync(`${out}.partial`)).toBe(false);

    const reader = await startDriver();
    try {
      const frames = await readVideo<{ level: number; color: number[] }[]>(
        reader,
        { dir: outsideFolder(), out, settings },
        `const at = (ctx, x) => Array.from(ctx.getImageData(x, height / 2, 1, 1).data.slice(0, 3));
         window.result = decode(exported, (ctx) => ({ level: at(ctx, width / 4)[0], color: at(ctx, width * 3 / 4) }));`,
      );
      expect(frames).toHaveLength(total);
      // H.264 moves a colour a little
      const wrong = frames.flatMap(({ level, color }, i) =>
        Math.abs(level - (i % 25) * 10) < 5 &&
        [0xc0, 0x30, 0x30].every((v, c) => Math.abs(v - (color[c] ?? Number.NaN)) <= 24)
          ? []
          : [{ frame: i, level, color }],
      );
      expect(wrong).toEqual([]);
    } finally {
      await reader.quit();
    }
  });

  it("asks before a quit stops it, and then leaves nothing", {
    timeout: INTEGRATION_TIMEOUT_MS + FRAMES_WAIT_MS,
  }, async () => {
    const dir = film(18_000);
    const a = await openTimeline(dir);
    expect(await start(a)).toMatchObject({ ok: true });
    await a.waitFor("window.__export?.done > 0", waits);
    await a.closeWindow();
    await a.waitFor(`${QUESTION} === "Stop the export and quit?"`);
    await a.ui(answer("Keep Exporting"));
    await a.waitFor(`${QUESTION} === null`);
    const { done } = (await a.ui("window.__export")) as { done: number };
    await a.waitFor(`window.__export.done > ${done}`, waits);

    await a.closeWindow();
    await a.waitFor(`${QUESTION} === "Stop the export and quit?"`);
    await a.endsBy(answer("Stop and Quit"));
    expect(readdirSync(dir).filter((f) => f.startsWith("teaser"))).toEqual([]);
  });
});

const DIALOG = `document.querySelector('dialog[open]')`;
const FACTS = `(${DIALOG}?.querySelector('[data-export-facts]')?.textContent ?? null)`;
const listen = (a: AppHarness) => a.ui(`(${EXPORTS}.onState((s) => { window.__export = s; }), 0)`);
const done = async (a: AppHarness, id: number) => {
  await a.waitFor(`window.__export?.id === ${id} && window.__export.state !== "running"`, waits);
  return (await a.ui("window.__export")) as ExportState;
};

describe("the Export Video dialog", () => {
  it("opens filled in, and Enter makes the video; again, it asks before it replaces it", {
    timeout: INTEGRATION_TIMEOUT_MS + 2 * FRAMES_WAIT_MS,
  }, async () => {
    const dir = film(30);
    const a = await openTimeline(dir);
    await listen(a);
    press(a, "e", ["control"]);
    await a.waitFor(`${QUESTION} === "Export Video"`);
    // the name has the keyboard, and all of it is selected
    const name = (await a.ui(
      "(() => { const f = document.activeElement; return f.value.slice(f.selectionStart, f.selectionEnd); })()",
    )) as string;
    expect(name).not.toBe("");
    expect(await a.ui(FACTS)).toMatch(/^1 s, 30 frames, .* px, 30 fps$/);
    press(a, "Enter");
    await a.waitFor(`${DIALOG} === null`);
    expect(await done(a, 1)).toMatchObject({ state: "done", name: `${name}.mp4`, frames: 30 });

    await clickOn(a, "[data-export]:not([data-out]) button");
    await a.waitFor(`${QUESTION} === "Export Video"`);
    press(a, "Enter");
    const question = `[...document.querySelectorAll('dialog[open] .k-dialog-title')].some((t) => t.textContent === ${JSON.stringify(`Replace ${name}.mp4?`)})`;
    await a.waitFor(question);
    await a.ui(
      `([...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === "Replace").click(), 0)`,
    );
    await a.waitFor(`${DIALOG} === null`);
    expect(await done(a, 2)).toMatchObject({ state: "done", name: `${name}.mp4` });
    expect(readdirSync(dir).filter((f) => f.endsWith(".mp4"))).toEqual([`${name}.mp4`]);
  });

  it("exports a marked range once it is chosen, and nothing moves meanwhile", {
    timeout: INTEGRATION_TIMEOUT_MS + FRAMES_WAIT_MS,
  }, async () => {
    const a = await openTimeline(film(60));
    await listen(a);
    await a.ui(
      `window.__kineticTest.settings.setValue("kinetic.preview.playRange", { in: 10, out: 19 }).then(() => 0)`,
    );
    press(a, "e", ["control"]);
    await a.waitFor(`${QUESTION} === "Export Video"`);
    // forgotten marks never cut a video short
    expect(await a.ui(FACTS)).toContain("60 frames");
    const box = `(() => { const r = document.querySelector('[data-export-start]').getBoundingClientRect(); return [r.x, r.y]; })()`;
    // the dialog slides in: measured once it stands
    await a.whenSettled();
    const before = await a.ui(box);
    await a.ui(
      `window.__kineticTest.settings.setValue("kinetic.timeline.solo", ["t"]).then(() => 0)`,
    );
    await a.waitFor(`${DIALOG}.textContent.includes("Solo is ignored")`);
    expect(await a.ui(box)).toEqual(before);
    await clickOn(a, "dialog[open] [data-value=marked]");
    await a.waitFor(`${FACTS}?.startsWith("Frames 10–19, 0.33 s")`);
    expect(await a.ui(box)).toEqual(before);
    await clickOn(a, "[data-export-start]");
    await a.waitFor(`${DIALOG} === null`);
    expect(await done(a, 1)).toMatchObject({ state: "done", frames: 10 });
  });

  it("says that a name can't be used where it is typed, and Escape closes it", {
    timeout: INTEGRATION_TIMEOUT_MS,
  }, async () => {
    const a = await openTimeline(film(30));
    press(a, "e", ["control"]);
    await a.waitFor(`${QUESTION} === "Export Video"`);
    press(a, "/");
    await a.waitFor(`document.activeElement.value === "/"`);
    press(a, "Enter");
    const invalid = `document.activeElement.getAttribute("aria-invalid") === "true"`;
    await a.waitFor(invalid);
    expect(await a.ui(`${DIALOG}.textContent`)).toContain(
      "A file can't have this name. Try another name.",
    );
    await editKey(a, "selectAll");
    const long = "ж".repeat(120);
    typeText(a, long);
    await a.waitFor(`document.activeElement.value === "${long}" && !(${invalid})`);
    press(a, "Enter");
    await a.waitFor(invalid);
    expect(await a.ui(`${DIALOG}.textContent`)).toContain(
      "This name is too long. Try a shorter one.",
    );
    press(a, "Escape");
    await a.waitFor(`${DIALOG} === null`);
  });

  // chmod does not stop root, and Windows has no POSIX modes for folders
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "doesn't start while a save in the Code Editor is refused, and does once the disk takes it",
    { timeout: INTEGRATION_TIMEOUT_MS + FRAMES_WAIT_MS },
    async () => {
      const dir = project();
      const components = join(dir, "components");
      const a = await openTimeline(dir);
      await a.ui(
        `(window.__kineticPreview.store.setState({ selection: { clips: ["title"], keyframes: [] } }), 0)`,
      );
      await a.ui(`window.__kineticTest.api.runCommand("code.edit").then(() => 0)`);
      const view = `document.querySelector("[data-code-editor] .cm-content")?.cmTile?.root?.view`;
      const editor = a.win("code-editor");
      await editor.waitFor(`(${view}?.state.doc.length ?? 0) > 0`);
      await a.whenSettled();
      try {
        chmodSync(components, 0o555);
        // the view's own change, as typing makes it: this window may have no size, so no real keys
        await editor.ui(`(${view}.dispatch({ changes: { from: 0, insert: "// typed\\n" } }), 0)`);
        await editor.waitFor(
          `document.querySelector("[data-code-editor] [data-save]")?.dataset.save === "failed"`,
          waits,
        );
        await a.focusMain();
        await a.ui(`(window.__kineticTest.api.runCommand("file.export"), 0)`);
        await a.waitFor(`${QUESTION} === "Export Video"`);
        await clickOn(a, "[data-export-start]");
        const said = `${DIALOG}.querySelector("[data-export-said]")`;
        await a.waitFor(`${said}?.dataset.exportSaid === "export.codeNotSaved"`, waits);
        expect(await a.ui(`${said}.textContent`)).toBe(
          "A code file isn't saved. Save or close it in the Code Editor.",
        );
        expect(await a.ui(`${EXPORTS}.state()`)).toBeNull();
      } finally {
        chmodSync(components, 0o755);
      }
      await clickOn(a, "[data-export-start]");
      await a.waitFor(`${DIALOG} === null`, waits);
      expect(readFileSync(join(components, "TitleSlam.ts"), "utf8")).toMatch(/^\/\/ typed\n/);
      const state = (await a.ui(`${EXPORTS}.state()`)) as ExportState;
      expect(state).toMatchObject({ id: 1 });
      await a.ui(`${EXPORTS}.cancel(1).then(() => 0)`);
      await a.waitFor(`${EXPORTS}.state().then((s) => s.state !== "running")`, waits);
    },
  );

  it("has room in its footer for every reason an export can't start, also at 200%", {
    timeout: INTEGRATION_TIMEOUT_MS,
  }, async () => {
    const texts = Object.entries(exporting).map(([key, { text }]) => [key, text] as const);
    const reasons = texts.flatMap(([key, what]) =>
      /^export\.problem\.\w+$/.test(key)
        ? texts.flatMap(([k, fix]) =>
            k.startsWith(`${key}.fix`) ? [`${what} ${fix.replace(/\{\w+\}/, "999.9")}`] : [],
          )
        : [],
    );
    expect(reasons.length).toBeGreaterThan(10);
    const dir = film(30);
    const a = await openTimeline(dir);
    press(a, "e", ["control"]);
    await a.waitFor(`${QUESTION} === "Export Video"`);
    // the dialog's own notice is measured, with each reason's words in it
    mkdirSync(join(dir, `${await a.ui("document.activeElement.value")}.mp4`));
    press(a, "Enter");
    await a.waitFor(`!!${DIALOG}.querySelector('[data-export-said="export.folderThere"]')`);
    const cut = `(() => {
      const said = ${DIALOG}.querySelector(".k-dialogfoot-said");
      const high = said.offsetHeight;
      // each system has its own font: room for one a good deal wider than this one's
      said.style.letterSpacing = "0.1em";
      const text = said.querySelector(".k-notice-text");
      const own = text.textContent;
      const out = ${JSON.stringify(reasons)}.filter((words) => {
        text.textContent = words;
        return said.offsetHeight > high || text.scrollWidth > text.clientWidth;
      });
      said.style.letterSpacing = "";
      text.textContent = own;
      return out;
    })()`;
    expect(await a.ui(cut)).toEqual([]);
    const base = (await a.ui("window.devicePixelRatio")) as number;
    await a.ui(
      `window.__kineticTest.settings.setValue("kinetic.appearance.uiScale", 2).then(() => 0)`,
    );
    await a.waitFor(`Math.abs(window.devicePixelRatio / ${base} - 2) < 0.05`);
    await a.whenSettled();
    expect(await a.ui(cut)).toEqual([]);
  });

  it("puts the video in the folder chosen, and suggests that one next time", {
    timeout: INTEGRATION_TIMEOUT_MS + FRAMES_WAIT_MS,
  }, async () => {
    const dir = film(30);
    const to = outsideFolder();
    const a = await openTimeline(dir, true, undefined, undefined, to);
    await listen(a);
    press(a, "e", ["control"]);
    await a.waitFor(`${QUESTION} === "Export Video"`);
    const field = `${DIALOG}.querySelector("[data-export-folder] input")`;
    const folder = `${field}.value`;
    // the whole path, for a screen reader
    const path = `document.getElementById(${field}.getAttribute("aria-describedby"))?.textContent`;
    expect(await a.ui(folder)).toBe(basename(dir));
    expect(await a.ui(path)).toBe(dir);
    await clickOn(a, "[data-export-folder] button");
    await a.waitFor(`${folder} === ${JSON.stringify(basename(to))}`);
    expect(await a.ui(path)).toBe(to);
    // and in sight once the keyboard is on the field
    press(a, "Tab", ["shift"]);
    await a.waitFor(`document.activeElement === ${field}`);
    await a.waitFor(`document.querySelector(".k-tip")?.textContent === ${JSON.stringify(to)}`);
    // while it prepares, what can't be used looks it
    await a.ui(`(() => {
      const cancel = [...${DIALOG}.querySelectorAll("button")].find((b) => b.textContent === "Cancel");
      new MutationObserver(() => { window.__cancelOff ||= cancel.ariaDisabled === "true"; })
        .observe(cancel, { attributes: true });
    })()`);
    await clickOn(a, "[data-export-start]");
    await a.waitFor(`${DIALOG} === null`);
    expect(await a.ui("window.__cancelOff")).toBe(true);
    const end = await done(a, 1);
    expect(end).toMatchObject({ state: "done" });
    expect(readdirSync(to)).toEqual([end.name]);
    expect(readdirSync(dir).filter((f) => f.endsWith(".mp4"))).toEqual([]);
    press(a, "e", ["control"]);
    await a.waitFor(`${QUESTION} === "Export Video"`);
    expect(await a.ui(path)).toBe(to);
  });
});

describe("the export in the status bar", () => {
  const SLOT = "document.querySelector('.k-job')";
  const PLACE = ".k-job button.k-status-item";
  const SHEET = "document.querySelector('.k-popover')";
  const state = (is: string) => `${SLOT}.querySelector('[data-export-state=${is}]') !== null`;
  const words = `(${SHEET}?.textContent ?? "")`;
  const toasted = (text: string) =>
    `window.__kineticTest.toasts().includes(${JSON.stringify(text)})`;
  const button = (name: string) => ({
    js: `[...${SHEET}.querySelectorAll("button")].find((b) => b.textContent === ${JSON.stringify(name)})`,
  });
  /** What of the open popover is past the window, or past the popover itself, by its words. */
  const OUTSIDE = `(() => {
    const p = ${SHEET}.getBoundingClientRect();
    const out = [];
    if (p.left < 0 || p.top < 0 || p.right > innerWidth || p.bottom > innerHeight) out.push("popover");
    for (const b of ${SHEET}.querySelectorAll("button")) {
      const r = b.getBoundingClientRect();
      if (r.left < p.left || r.top < p.top || r.right > p.right || r.bottom > p.bottom)
        out.push(b.textContent);
    }
    if (${SHEET}.scrollWidth > ${SHEET}.clientWidth) out.push("scrolls sideways");
    return out;
  })()`;
  /** Opens the dialog, types `name` over the one it suggests, and exports. */
  const exportAs = async (a: AppHarness, name: string) => {
    press(a, "e", ["control"]);
    await a.waitFor(`${QUESTION} === "Export Video"`);
    typeText(a, name);
    await a.waitFor(`document.activeElement.value === ${JSON.stringify(name)}`);
    press(a, "Enter");
    await a.waitFor(`${DIALOG} === null`);
  };

  it("shows how far it is in a place that never changes its size, and cancels it by keyboard", {
    timeout: INTEGRATION_TIMEOUT_MS + 2 * FRAMES_WAIT_MS,
  }, async () => {
    const dir = film(18_000);
    const a = await openTimeline(dir);
    await a.emulateViewport(840, 480);
    await a.whenSettled();
    const width = `${SLOT}.getBoundingClientRect().width`;
    const idle = await a.ui(width);
    await listen(a);
    await exportAs(a, "teaser");
    await a.waitFor("window.__export?.done > 0", waits);
    await a.waitFor(state("running"));
    expect(await a.ui(width)).toBe(idle);
    // the Preview's button is off meanwhile, and gets no frame by that
    await a.waitFor(`(() => { const b = document.querySelector("[data-export=word] button");
      return b.ariaDisabled === "true" && getComputedStyle(b).borderColor === "rgba(0, 0, 0, 0)"; })()`);
    expect(
      await a.ui(`(() => { const r = document.querySelector('${PLACE}').getBoundingClientRect();
        const s = ${SLOT}.getBoundingClientRect(); return r.left >= s.left && r.right <= s.right; })()`),
    ).toBe(true);

    await a.ui(`(document.querySelector('${PLACE}').focus(), 0)`);
    press(a, "Enter");
    await a.waitFor(`document.activeElement === ${SHEET} && ${SHEET} !== null`);
    expect(await a.ui(`${SHEET}.getAttribute("aria-label")`)).toBe("Exporting teaser.mp4");
    expect(await a.ui(OUTSIDE)).toEqual([]);
    press(a, "Escape");
    await a.waitFor(`${SHEET} === null`);
    expect(await a.ui(`document.activeElement === document.querySelector('${PLACE}')`)).toBe(true);
    press(a, "Enter");
    await a.waitFor(`document.activeElement === ${SHEET} && ${SHEET} !== null`);
    press(a, "Tab");
    await a.waitFor(`document.activeElement.textContent === "Cancel Export"`);
    press(a, "Enter");
    await a.waitFor(toasted("Export canceled"), waits);
    await a.waitFor(`${SHEET} === null && !${SLOT}.hasAttribute("data-job")`);
    // the button it was opened with is gone: the keyboard is not left on the page itself
    await a.waitFor("document.activeElement !== document.body");
    expect(await a.ui(width)).toBe(idle);
    expect(readdirSync(dir).filter((f) => f.startsWith("teaser"))).toEqual([]);
  });

  const heic = new URL("../fixtures/heic/turned.heic", import.meta.url);
  // only a Mac converts a HEIC photo
  const photos = [
    { name: "photo.png", bytes: () => pngFile(30, 20), says: "Importing 0%" },
    { name: "IMG_1.HEIC", bytes: () => readFileSync(heic), says: "Converting 0%" },
  ].slice(0, process.platform === "darwin" ? 2 : 1);
  it.each(photos)(
    "shares its place with an import ($says): each has its own Cancel, and leaves the other alone",
    {
      timeout: INTEGRATION_TIMEOUT_MS + 3 * FRAMES_WAIT_MS,
    },
    async ({ name, bytes, says }) => {
      const photo = join(outsideFolder(), name);
      writeFileSync(photo, bytes());
      const dir = film(18_000);
      const a = await openTimeline(dir, true, undefined, [photo]);
      const width = `${SLOT}.getBoundingClientRect().width`;
      const idle = await a.ui(width);
      await listen(a);
      await exportAs(a, "teaser");
      await a.waitFor("window.__export?.done > 0", waits);
      const bring = () => a.ui(`(window.__kineticTest.api.runCommand("file.import"), 0)`);
      const importing = `document.querySelector('${PLACE}')?.textContent === "${says}"`;
      await a.holdWrites(true, "imports");
      await bring();
      await a.waitFor(importing);
      expect(await a.ui(width)).toBe(idle);
      await clickOn(a, PLACE);
      await a.waitFor(`${words}.includes("${says}") && ${words}.includes("teaser.mp4")`);
      expect(await a.ui(OUTSIDE)).toEqual([]);
      await clickOn(a, button("Cancel Import"));
      // the same way to main as the button's own call, so that one has arrived
      await a.ui("window.kinetic.imports.cancel(-1).then(() => 0)");
      await a.holdWrites(false);
      await a.waitFor(toasted("Import canceled"), waits);
      await a.waitFor(`document.querySelector('${PLACE} .k-progress') !== null`);
      // the popover stays, with the export alone
      expect(await a.ui(words)).not.toContain("Import");
      const { done: before } = (await a.ui("window.__export")) as { done: number };
      await a.waitFor(`window.__export.done > ${before}`, waits);

      await a.holdWrites(true, "imports");
      await bring();
      await a.waitFor(importing);
      await clickOn(a, button("Cancel Export"));
      await a.waitFor(toasted("Export canceled"), waits);
      await a.waitFor(`${SHEET} === null`);
      expect(await a.ui(`${SLOT}.textContent`)).toContain(says);
      expect(await a.ui(width)).toBe(idle);
      await a.holdWrites(false);
      await a.waitFor(toasted("Imported 1 file"), waits);
      expect(readdirSync(dir).filter((f) => f.startsWith("teaser"))).toEqual([]);
    },
  );

  it("keeps showing an export that a quit was turned back for, and a yes ends both", {
    timeout: INTEGRATION_TIMEOUT_MS + 2 * FRAMES_WAIT_MS,
  }, async () => {
    const dir = film(18_000);
    const a = await openTimeline(dir);
    await listen(a);
    await exportAs(a, "teaser");
    await a.waitFor("window.__export?.done > 0", waits);
    await clickOn(a, PLACE);
    await a.waitFor(`${words}.includes("Cancel Export")`);
    await a.closeWindow();
    await a.waitFor(`${QUESTION} === "Stop the export and quit?"`);
    await a.ui(answer("Keep Exporting"));
    await a.waitFor(`${QUESTION} === null`);
    expect(await a.ui(state("running"))).toBe(true);
    await a.closeWindow();
    await a.waitFor(`${QUESTION} === "Stop the export and quit?"`);
    await a.endsBy(answer("Stop and Quit"));
    expect(readdirSync(dir).filter((f) => f.startsWith("teaser"))).toEqual([]);
  });

  it("offers the finished video until it was looked at, and says when the file is gone", {
    timeout: INTEGRATION_TIMEOUT_MS + FRAMES_WAIT_MS,
  }, async () => {
    const dir = film(30);
    const a = await openTimeline(dir);
    await exportAs(a, "teaser");
    await a.waitFor(state("done"), waits);
    expect(await a.ui(toasted("Exported teaser.mp4"))).toBe(true);
    // a page loaded since shows it too
    await a.reload();
    await a.waitFor(`${STORE}.project !== null && ${SLOT} !== null && ${state("done")}`, waits);
    // a double click opens it as one click does
    await clickOn(a, PLACE, { clickCount: 2 });
    await a.waitFor(`${words}.includes("Exported, 1 s, ")`);
    await a.settle();
    expect(await a.ui(`${SHEET} !== null`)).toBe(true);
    await clickOn(a, button("Show in Folder"));
    await clickOn(a, button("Play Video"));
    await a.settle();
    expect(await a.ui(`${SHEET}.querySelector("[role=alert]")`)).toBe(null);

    rmSync(join(dir, "teaser.mp4"));
    await clickOn(a, button("Play Video"));
    await a.waitFor(`${words}.includes("The video was moved, changed or deleted.")`);
    expect(await a.ui(OUTSIDE)).toEqual([]);
    press(a, "Escape");
    await a.waitFor(`${SHEET} === null && !${SLOT}.hasAttribute("data-job")`);
    // its button went too, and the keyboard with neither
    await a.waitFor("document.activeElement !== document.body");
  });

  it("says that a video with a clip that failed has problems, in one place's words as in the other's", {
    timeout: INTEGRATION_TIMEOUT_MS + FRAMES_WAIT_MS,
  }, async () => {
    const dir = film(30, [{ id: "b", component: "Boom", from: 30, duration: 10, props: {} }]);
    mkdirSync(join(dir, "components"), { recursive: true });
    copyFileSync(
      new URL("../fixtures/problems/components/Boom.ts", import.meta.url),
      join(dir, "components", "Boom.ts"),
    );
    const a = await openTimeline(dir);
    const width = `${SLOT}.getBoundingClientRect().width`;
    const idle = await a.ui(width);
    const name = "A very long name for a video ".repeat(3).trim();
    await exportAs(a, name);
    await a.waitFor(state("done"), waits);
    const said = `Exported ${name}.mp4 with problems`;
    expect(await a.ui(toasted(said))).toBe(true);
    expect(await a.ui(width)).toBe(idle);
    expect(await a.ui(`document.querySelector('${PLACE}').getAttribute("aria-label")`)).toBe(said);
    expect(await a.ui(`!!document.querySelector('${PLACE} .k-badge--warn')`)).toBe(true);
    await clickOn(a, PLACE);
    await a.waitFor(`${words}.includes("1 clip couldn't be drawn")`);
    expect(await a.ui(words)).toContain("Exported with problems, ");
    expect(await a.ui(`${SHEET}.getAttribute("aria-label")`)).toBe(said);
    expect(await a.ui(OUTSIDE)).toEqual([]);
    // the whole name is in sight
    expect(
      await a.ui(
        `(() => { const n = ${SHEET}.querySelector(".k-export-file"); return n.scrollWidth <= n.clientWidth && n.clientHeight > 30; })()`,
      ),
    ).toBe(true);
  });

  // Windows folders don't refuse a new name by their mode
  it.skipIf(process.platform === "win32")(
    "says why it failed, with a long name at 200%, and Export Again opens the dialog",
    { timeout: INTEGRATION_TIMEOUT_MS + 2 * FRAMES_WAIT_MS },
    async () => {
      const dir = film(600);
      const a = await openTimeline(dir);
      await listen(a);
      const name = "A very long name for a video ".repeat(4).trim();
      await exportAs(a, name);
      await a.waitFor("window.__export?.done > 0", waits);
      try {
        chmodSync(dir, 0o500);
        await a.waitFor(state("failed"), waits);
      } finally {
        chmodSync(dir, 0o700);
      }
      const base = (await a.ui("window.devicePixelRatio")) as number;
      await a.ui(
        `window.__kineticTest.settings.setValue("kinetic.appearance.uiScale", 2).then(() => 0)`,
      );
      // not the page's width: the window may grow to its least size as the page zooms
      await a.waitFor(`Math.abs(window.devicePixelRatio / ${base} - 2) < 0.05`);
      await a.whenSettled();
      await clickOn(a, PLACE);
      await a.waitFor(`${words}.includes("Close it if it's open, or try another folder.")`);
      expect(await a.ui(OUTSIDE)).toEqual([]);
      await clickOn(a, button("Export Again…"));
      await a.waitFor(`${QUESTION} === "Export Video"`);
      expect(await a.ui("document.activeElement.value")).toBe(name);
      expect(await a.ui(`${SLOT}.hasAttribute("data-job")`)).toBe(false);
    },
  );
});
