/**
 * The Timeline panel in a real window, for its test files: a copy of the example (or a project
 * written over it), opened with the panel shown, and the projects of many clips the windowing and
 * frame-ceiling tests use. Each file that calls `timelineWindows()` closes its apps and removes
 * its copies after each test.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, expect, vi } from "vitest";
import { copyExample } from "../helpers/example.js";
import { type AppHarness, launchApp, OPEN_WAIT_MS } from "./app-harness.js";
import { dismissCompact } from "./compact-suggestion.js";
import { verifyEditingSize } from "./editing-sizes.js";
import { removeTestDir } from "./electron-harness.js";

export const STORE = "window.__kineticPreview.store.getState()";
export const TL = '[data-panel-body="timeline"]';

/** Let startup messages leave the lanes before taking a release screenshot. */
export async function clearShot(a: AppHarness): Promise<void> {
  await dismissCompact(a);
  await a.waitFor("!document.querySelector('.k-toast-text')", {
    label: "the lanes unobstructed",
    timeoutMs: 15000,
  });
  await a.settle();
}

/** `tracks` tracks of `per` Rect clips, 15 frames every 20. */
export const clipGrid = (tracks: number, per: number) => ({
  schemaVersion: 3,
  settings: { width: 1080, height: 1920, fps: 30, durationFrames: per * 20, background: "#0b0820" },
  assets: [],
  tracks: Array.from({ length: tracks }, (_, t) => ({
    id: `t${t}`,
    name: `Track ${t}`,
    kind: "visual",
    clips: Array.from({ length: per }, (_, i) => ({
      id: `c${t}_${i}`,
      component: "Rect",
      from: i * 20,
      duration: 15,
      props: {},
    })),
  })),
});

/** 10 tracks of 50 Rect clips, 15 frames every 20: 500 clips over 1000 frames. */
export const BIG = clipGrid(10, 50);

/**
 * `project(doc?)`: a copy of the example, or with `doc` as its project.json (written, never read
 * back). `openTimeline(dir, clips?, size?, pickedFiles?)`: the app on it (default 1280x800; the
 * next two are what Import Files… gets from the file dialog, and the Export Video dialog's Choose…
 * from the folder dialog; `args` are switches for Electron). Returns once
 * the clips (or, with `clips` false, the Timeline body) show. Registers the file's cleanup.
 */
export function timelineWindows() {
  const apps: AppHarness[] = [];
  const dirs: string[] = [];
  afterEach(async () => {
    for (const a of apps.splice(0)) await a.quit("cleanup").catch(() => {});
    for (const d of dirs.splice(0)) removeTestDir(d);
  });
  const project = (doc?: Record<string, unknown>): string => {
    const dir = copyExample();
    dirs.push(dirname(dir));
    if (doc) writeFileSync(join(dir, "project.json"), JSON.stringify(doc, null, 2));
    return dir;
  };
  const openTimeline = async (
    dir: string,
    clips = true,
    size?: [number, number],
    pickedFiles?: string[],
    pickedExportFolder?: string,
    args?: string[],
  ): Promise<AppHarness> => {
    const a = await launchApp({
      size: size ?? [1280, 800],
      folder: dir,
      ...(pickedFiles ? { pickedFiles } : {}),
      ...(pickedExportFolder !== undefined ? { pickedExportFolder } : {}),
      ...(args ? { args } : {}),
    });
    apps.push(a);
    if (size) await verifyEditingSize(a, size);
    await vi.waitFor(async () => expect(await a.ui(`!!${STORE}.project`)).toBe(true), {
      timeout: OPEN_WAIT_MS,
    });
    await a.ui("window.__kineticTest.api.runCommand('window.show.timeline').then(() => 0)");
    await a.waitFor(`!!document.querySelector('${TL} ${clips ? "[data-clip]" : ".k-tl-body"}')`);
    await dismissCompact(a);
    return a;
  };
  return { project, openTimeline };
}
