/**
 * Save Frame as Picture… and Copy Frame as Picture in the real window (#47): the picture is the one `kinetic render-frame`
 * makes of that frame, pixel for pixel, also with a change made just before and beside a running
 * export; solo counts, as in the Preview; a file that is there is asked about, and a picture with
 * a clip that failed, or a folder that is gone, is told. The system's save dialog isn't opened here
 * (`pickedFrameFile` answers for it), nor a file manager; on a developer's Mac the clipboard is the
 * test's (own-clipboard.ts).
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PNG } from "pngjs";
import { afterEach, expect, it } from "vitest";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { INTEGRATION_TIMEOUT_MS } from "../helpers/test-timeouts.js";
import { type AppHarness, FRAMES_WAIT_MS, launchApp } from "./app-harness.js";
import { removeTestDir, runCli } from "./electron-harness.js";
import { timelineProject } from "./timeline-project.js";
import { STORE, timelineWindows } from "./timeline-window.js";

const { project } = timelineWindows();
const apps: AppHarness[] = [];
const outside: string[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.quit("cleanup").catch(() => {});
  for (const dir of outside.splice(0)) removeTestDir(dir);
});
const folder = () => {
  const dir = realTempDir("kinetic-save-frame-");
  outside.push(dir);
  return dir;
};
const waits = { timeoutMs: FRAMES_WAIT_MS };
const TOASTS = "window.__kineticTest.toasts()";
const QUESTION = `(document.querySelector('dialog[open] .k-dialog-title')?.textContent ?? null)`;
const TOASTS_SHOWN = "[...document.querySelectorAll('.k-toast-text')].map((x) => x.textContent)";
const answer = (name: string) =>
  `([...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === ${JSON.stringify(name)}).click(), 0)`;

async function openOn(dir: string, pickedFrameFile = ""): Promise<AppHarness> {
  const a = await launchApp({ size: [1280, 800], folder: dir, pickedFrameFile });
  apps.push(a);
  await a.waitFor(`!!${STORE}.project`);
  return a;
}
const press = (a: AppHarness, id = "file.saveFrame") =>
  a.ui(`(window.__kineticTest.api.runCommand(${JSON.stringify(id)}), 0)`);
const says = (a: AppHarness, text: string) =>
  a.waitFor(`${TOASTS}.includes(${JSON.stringify(text)})`, waits);
/** What `kinetic render-frame` makes of the project as it is on disk. */
async function rendered(dir: string, frame: number): Promise<Buffer> {
  const out = join(folder(), "cli.png");
  const args = ["render-frame", dir, "--frame", String(frame), "--out", out];
  const r = await runCli(args, { cwd: dirname(out), env: {} });
  expect(existsSync(out), r.stderr).toBe(true);
  return readFileSync(out);
}
/** Gives the project the component that throws. */
function boom(dir: string) {
  mkdirSync(join(dir, "components"), { recursive: true });
  copyFileSync(
    new URL("../fixtures/problems/components/Boom.ts", import.meta.url),
    join(dir, "components", "Boom.ts"),
  );
}
const clip = (id: string, color: string, more: object = {}) => ({
  id,
  name: id,
  kind: "visual",
  clips: [
    { id: `${id}1`, component: "Rect", from: 0, duration: 60, props: { fill: color }, ...more },
  ],
});

it("saves what render-frame gives, with a change made just before, beside an export", {
  timeout: INTEGRATION_TIMEOUT_MS + 2 * FRAMES_WAIT_MS,
}, async () => {
  const dir = project();
  const saved = join(dir, "project.json");
  const doc = JSON.parse(readFileSync(saved, "utf8"));
  // long enough for the export to outlast the edit's save on a slow disk
  doc.settings.durationFrames = 18_000;
  writeFileSync(saved, JSON.stringify(doc));
  const first = doc.tracks[0].clips[0].id;
  const file = join(folder(), "still.png");
  const a = await openOn(dir, file);
  const id = `${STORE}.project.sessionId`;
  const exports = "window.kinetic.exports";
  await a.ui(
    `${exports}.place(${id}).then(() => ${exports}.start({ sessionId: ${id}, name: "film" })).then(() => 0)`,
  );
  await a.ui(
    `(${STORE}.setFrame(42), window.__kineticTest.history.applyBatch([{ type: "removeClip", payload: { clip: ${JSON.stringify(first)} } }], { by: "you" }), window.__kineticTest.api.runCommand("file.saveFrame"), 0)`,
  );
  await says(a, "Saved still.png");
  expect(await a.ui(`${exports}.state().then((s) => s.state)`)).toBe("running");
  await a.whenSettled();
  expect(readFileSync(saved, "utf8")).not.toContain(`"${first}"`);
  expect(readFileSync(file).equals(await rendered(dir, 42))).toBe(true);
});

it("saves only the soloed tracks and keeps transparency, also in a copy, as the Preview shows them", {
  timeout: INTEGRATION_TIMEOUT_MS + 2 * FRAMES_WAIT_MS,
}, async () => {
  const doc = timelineProject([clip("below", "#ff0000"), clip("above", "#0000ff")]) as {
    settings: object;
    tracks: { hidden?: boolean }[];
  };
  doc.settings = { ...doc.settings, background: "#00000000" };
  const dir = project(doc as never);
  const file = join(folder(), "still.png");
  const a = await openOn(dir, file);
  await a.ui(
    `window.__kineticTest.settings.setValue("kinetic.timeline.solo", ["below"]).then(() => 0)`,
  );
  await press(a);
  await says(a, "Saved still.png");
  await press(a, "file.copyFrame");
  await says(a, "Frame copied");
  await a.whenSettled();
  const copied = (await a.clipboardPicture()) ?? Buffer.alloc(0);
  // the corner is empty, the middle has the soloed rectangle, not the one above it
  for (const png of [readFileSync(file), copied]) {
    const { data, width, height } = PNG.sync.read(png);
    const middle = (width * (height / 2) + width / 2) * 4;
    expect([data[3], ...data.subarray(middle, middle + 4)]).toEqual([0, 255, 0, 0, 255]);
  }
  const alone = structuredClone(doc);
  const other = alone.tracks[1];
  if (other) other.hidden = true;
  expect(readFileSync(file).equals(await rendered(project(alone as never), 0))).toBe(true);
  expect(readFileSync(file).equals(await rendered(dir, 0))).toBe(false);
});

it("copies what render-frame gives, in place of what was copied, and tells of a failed clip", {
  timeout: INTEGRATION_TIMEOUT_MS + 2 * FRAMES_WAIT_MS,
}, async () => {
  const dir = project(timelineProject([clip("t", "#ff0000")]));
  const a = await openOn(dir);
  await a.ui(`window.kinetic.clipboard.writeText("before").then(() => 0)`);
  await press(a, "file.copyFrame");
  await says(a, "Frame copied");
  await a.whenSettled();
  // both at once: on Linux other tests share the clipboard
  const copied = await a.clipboardPicture();
  expect(await a.clipboardText()).toBe("");
  // by its pixels: the system's clipboard may write the PNG anew
  const [is, wanted] = [copied ?? Buffer.alloc(0), await rendered(dir, 0)].map((png) =>
    PNG.sync.read(png),
  );
  expect([is?.width, is?.height]).toEqual([wanted?.width, wanted?.height]);
  expect(is && wanted && is.data.equals(wanted.data)).toBe(true);

  const bad = project(timelineProject([clip("t", "#ff0000", { component: "Boom", props: {} })]));
  boom(bad);
  const b = await openOn(bad);
  await press(b, "file.copyFrame");
  await says(b, "Frame copied, but 1 clip couldn't be drawn");
});

it("asks before it replaces a file under the name it completed", {
  timeout: INTEGRATION_TIMEOUT_MS + 2 * FRAMES_WAIT_MS,
}, async () => {
  const at = folder();
  const file = join(at, "still.png");
  writeFileSync(file, "old");
  const dir = project(timelineProject([clip("t", "#ff0000")]));
  const a = await openOn(dir, join(at, "still"));
  await press(a);
  await a.waitFor(`${QUESTION} === "Replace still.png?"`, waits);
  await a.ui(answer("Cancel"));
  await a.waitFor(`${QUESTION} === null`);
  await a.whenSettled();
  expect(readFileSync(file, "utf8")).toBe("old");
  await press(a);
  await a.waitFor(`${QUESTION} === "Replace still.png?"`, waits);
  await a.ui(answer("Replace"));
  await says(a, "Saved still.png");
  await a.whenSettled();
  expect(readFileSync(file).equals(await rendered(dir, 0))).toBe(true);
});

it("tells of a clip that couldn't be drawn, and of a folder that is gone", {
  timeout: INTEGRATION_TIMEOUT_MS + 2 * FRAMES_WAIT_MS,
}, async () => {
  const dir = project(timelineProject([clip("t", "#ff0000", { component: "Boom", props: {} })]));
  boom(dir);
  const at = folder();
  const a = await openOn(dir, join(at, "still.png"));
  await press(a);
  await says(a, "Saved still.png, but 1 clip couldn't be drawn");
  rmSync(at, { recursive: true });
  await press(a);
  await says(a, "The folder isn't there. Choose another folder.");
  expect(existsSync(at)).toBe(false);
});

it("says it in the window the command was run in", {
  timeout: INTEGRATION_TIMEOUT_MS + 2 * FRAMES_WAIT_MS,
}, async () => {
  const a = await openOn(project(timelineProject([clip("t", "#ff0000")])));
  // a key of that window, as a hidden window gets no real input on a developer's Mac
  await a.ui(`window.__kineticTest.commands.registerCommand({
    id: "test.copyFrame",
    title: "Copy",
    category: "View",
    shortcut: "Ctrl+Alt+T",
    run: () => window.__kineticTest.api.runCommand("file.copyFrame"),
  }); true`);
  await a.ui(`window.__kineticWindows.openBlank("test.one")`);
  await a.waitFor(`window.__kineticWindows.mounted("test.one")`);
  const w = a.win("test.one");
  await w.ui(
    `window.dispatchEvent(new KeyboardEvent("keydown", { key: "t", code: "KeyT", ctrlKey: true, altKey: true, bubbles: true, cancelable: true }))`,
  );
  await w.waitFor(`${TOASTS_SHOWN}.includes("Frame copied")`, waits);
  expect(await a.ui(TOASTS_SHOWN)).not.toContain("Frame copied");
});
