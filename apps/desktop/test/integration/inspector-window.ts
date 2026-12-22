/**
 * The Inspector in a real window, for its test files: a copy of the example opened with the panel
 * on screen, and how a test finds a section, a field or a clip. Each file that calls
 * `inspectorCopies()` closes its app and removes its copies after each test.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateText } from "@kinetic/project";
import { afterEach } from "vitest";
import { copyExample } from "../helpers/example.js";
import { type AppHarness, launchApp } from "./app-harness.js";
import { dismissCompact } from "./compact-suggestion.js";
import { removeTestDir } from "./electron-harness.js";

export const STORE = "window.__kineticPreview.store.getState()";
export const T = "window.__kineticTest";
export const PANEL = '[data-panel-body="inspector"]';
export const section = (id: string) => `${PANEL} [data-inspector-section="${id}"]`;

/** Registers the file's cleanup and returns `openCopy`. */
export function inspectorCopies() {
  let app: AppHarness | undefined;
  const temps: string[] = [];
  afterEach(async () => {
    await app?.quit("cleanup");
    app = undefined;
    for (const d of temps.splice(0)) removeTestDir(d);
  });

  /** A copy of hello-short in the current format (`change` edits its document first, `components`
      adds component files by name), opened in a window of `size`. */
  async function openCopy(
    change?: (doc: Record<string, unknown>) => void,
    size: [number, number] = [1400, 1000],
    components: Record<string, string> = {},
  ) {
    const dir = mkdtempSync(join(tmpdir(), "kinetic-inspector-"));
    temps.push(dir);
    const proj = join(dir, "hello-short");
    copyExample(proj);
    const file = join(proj, "project.json");
    const v = migrateText(readFileSync(file, "utf8"));
    if ("problem" in v) throw new Error(v.problem.message);
    const doc = JSON.parse(v.text);
    change?.(doc);
    writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
    for (const [name, code] of Object.entries(components))
      writeFileSync(join(proj, "components", `${name}.ts`), code);
    app = await launchApp({ size });
    const a = app;
    await a.ui(`window.kinetic.project.open(${JSON.stringify(proj)}).then(() => 0)`);
    await a.waitFor(`!!${STORE}.project`, { label: "the project opened" });
    await a.waitFor(`!!document.querySelector(${JSON.stringify(PANEL)})`, {
      label: "the Inspector is on screen",
    });
    await dismissCompact(a);
    return { a, file };
  }
  return openCopy;
}

export const select = (a: AppHarness, clips: string[]) =>
  a.ui(`${T}.selection.set({ clips: ${JSON.stringify(clips)}, keyframes: [] })`);

/** The number field named `name` in section `id`: its input. */
export const numberInput = (id: string, name: string) =>
  `[...document.querySelectorAll('${section(id)} .k-inline-num')].find((f) => f.querySelector(".k-inline-num-name")?.textContent === ${JSON.stringify(name)})?.querySelector("input")`;

/** The clip `id` in project.json's `text`. The test file reads the file itself, so the disk-race
    guard sees the read (it does not follow imports). */
export const clipIn = (text: string, id: string) => {
  const doc = JSON.parse(text);
  for (const t of doc.tracks) for (const c of t.clips) if (c.id === id) return c;
  return undefined;
};
