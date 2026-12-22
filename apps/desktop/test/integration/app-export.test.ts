/**
 * Exporting in the real window (design 2026-12-21, Task 4), through the page's bridge, as there is
 * no dialog yet: a real render host beside the open project draws and encodes the project as it
 * was when the export began, and quitting asks before it stops one.
 */
import { existsSync, readdirSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkMp4 } from "../../src/main/mp4-check.js";
import type { ExportStart, ExportState } from "../../src/shared/exports.js";
import { INTEGRATION_TIMEOUT_MS } from "../helpers/test-timeouts.js";
import { type AppHarness, FRAMES_WAIT_MS } from "./app-harness.js";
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
