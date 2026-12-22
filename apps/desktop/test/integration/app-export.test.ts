/**
 * Exporting in the real window (design 2026-12-21): a real render host beside the open project
 * draws and encodes the project as it was when the export began, quitting asks before it stops
 * one, and the Export Video dialog makes a video with the keyboard alone, asks before it replaces
 * one, and exports a marked range. The system's folder dialog isn't opened here.
 */
import { existsSync, readdirSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkMp4 } from "../../src/main/mp4-check.js";
import type { ExportStart, ExportState } from "../../src/shared/exports.js";
import { INTEGRATION_TIMEOUT_MS } from "../helpers/test-timeouts.js";
import { type AppHarness, clickOn, FRAMES_WAIT_MS, press } from "./app-harness.js";
import { timelineProject } from "./timeline-project.js";
import { STORE, timelineWindows } from "./timeline-window.js";

const { project, openTimeline } = timelineWindows();
const EXPORTS = "window.kinetic.exports";
const QUESTION = `(document.querySelector('dialog[open] .k-dialog-title')?.textContent ?? null)`;
const answer = (name: string) =>
  `([...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === ${JSON.stringify(name)}).click(), 0)`;

/** A project with a rectangle for `frames` frames. */
const film = (frames: number) =>
  project(
    timelineProject([
      {
        id: "t",
        name: "t",
        kind: "visual",
        clips: [{ id: "r", component: "Rect", from: 0, duration: frames, props: {} }],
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
  it("makes the whole video beside the open project, which can be changed meanwhile", {
    timeout: INTEGRATION_TIMEOUT_MS + FRAMES_WAIT_MS,
  }, async () => {
    const dir = film(60);
    const a = await openTimeline(dir);
    expect(await start(a)).toMatchObject({ ok: true });
    await a.ui(
      `window.__kineticTest.history.applyBatch([{ type: "removeClip", payload: { clip: "r" } }], { by: "you" }).then(() => 0)`,
    );
    await a.waitFor(`window.__export?.state !== "running"`, waits);
    const end = (await a.ui("window.__export")) as ExportState;
    expect(end).toMatchObject({ state: "done", name: "teaser.mp4", frames: 60, failedClips: 0 });
    if (end.state !== "done") return;
    const { width, height, fps, frames: total, bytes } = end;
    const fh = await open(join(dir, "teaser.mp4"));
    try {
      await checkMp4(fh, bytes, { width, height, fps, total });
    } finally {
      await fh.close();
    }
    expect(existsSync(join(dir, "teaser.mp4.partial"))).toBe(false);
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
    const before = await a.ui(box);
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
    await a.waitFor(`document.activeElement.getAttribute("aria-invalid") === "true"`);
    press(a, "Escape");
    await a.waitFor(`${DIALOG} === null`);
  });
});
