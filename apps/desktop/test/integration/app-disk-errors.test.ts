/**
 * Disk errors keep the edit (plan Task 20, Review Focus 3), in the real app with narrow fault
 * injection: only project.json is made read-only (not the folder). The change stays on screen,
 * unsaved: one toast, the status bar's badge and "(Not Saved)" in the title; Retry Save (the
 * badge) writes it once the file is writable again. Quitting while it is unsaved asks first.
 *
 * KINETIC_TASK20_SHOTS=<folder> saves the window before and after the failed save (for review).
 */
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateText } from "@kinetic/project";
import { afterEach, describe, expect, it } from "vitest";
import { copyExample } from "../helpers/example.js";
import { ANIMATIONS_DONE, type AppHarness, launchApp, press } from "./app-harness.js";
import { editingSizes, verifyEditingSize } from "./editing-sizes.js";
import { removeTestDir } from "./electron-harness.js";

let app: AppHarness | undefined;
const temps: string[] = [];
const files: string[] = [];
afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
  for (const f of files.splice(0)) chmodSync(f, 0o644);
  for (const d of temps.splice(0)) removeTestDir(d);
});

/** chmod does not stop root, and Windows has no POSIX modes. */
const noChmod = process.platform !== "win32" && process.getuid?.() === 0;
const SHOTS = process.env.KINETIC_TASK20_SHOTS;

/** A copy of hello-short in the current format, opened in a fresh window; its project.json path. */
async function openCopy(
  prepare: (proj: string) => void = () => {},
  size?: [number, number],
): Promise<{ file: string; a: AppHarness }> {
  const dir = mkdtempSync(join(tmpdir(), "kinetic-disk-errors-"));
  temps.push(dir);
  const proj = join(dir, "hello-short");
  copyExample(proj);
  const file = join(proj, "project.json");
  const v2 = migrateText(readFileSync(file, "utf8"));
  if ("problem" in v2) throw new Error(v2.problem.message);
  writeFileSync(file, v2.text);
  prepare(proj);
  app = await launchApp({ size: size ?? [1280, 800] });
  if (size) await verifyEditingSize(app, size);
  await app.ui(`window.kinetic.project.open(${JSON.stringify(proj)}).then(() => 0)`);
  await app.waitFor("!!window.__kineticPreview.store.getState().project", {
    label: "the project opened",
  });
  await app.whenSettled();
  return { file, a: app };
}

const EDIT = `window.__kineticTest.history.applyBatch([{ type: "setProjectPref", payload: { id: "test.disk.n", value: 7 } }], { by: "you" })`;
const UNSAVED = "window.__kineticTest.history.unsavedCount()";
const BADGE = `document.querySelector('[data-status="unsaved"] [data-badge="unsaved"]')`;
const TOASTS = `[...document.querySelectorAll('.k-toast--bad .k-toast-text')].map((t) => t.textContent)`;

describe("disk errors keep the edit", () => {
  it.skipIf(noChmod).each(editingSizes)(
    "M3 acceptance $title read-only project keeps the edit unsaved and saves on Retry",
    async ({ size }) => {
      const { file, a } = await openCopy(undefined, size);
      await a.whenSettled();
      const before = readFileSync(file);
      if (SHOTS) writeFileSync(join(SHOTS, "before.png"), await a.capture());
      expect(await a.title()).toBe("hello-short – Kinetic");
      chmodSync(file, 0o444);
      files.push(file);

      expect(await a.ui(EDIT)).toBe(true);
      await a.whenSettled();
      expect(await a.ui(UNSAVED)).toBe(1);
      // on screen, not on disk
      expect(
        await a.ui(
          `window.__kineticPreview.store.getState().project.load.project.prefs?.["test.disk.n"]`,
        ),
      ).toBe(7);
      expect(readFileSync(file).equals(before)).toBe(true);
      // one toast, the badge, the title
      expect(await a.ui(TOASTS)).toEqual([
        "Couldn't save project.json: it's read-only. Changes are kept: make it writable, then choose “Retry Save”.",
      ]);
      expect(await a.ui(`!!${BADGE}`)).toBe(true);
      expect(await a.title()).toBe("hello-short (Not Saved) – Kinetic");
      if (SHOTS) writeFileSync(join(SHOTS, "after-failed-save.png"), await a.capture());

      // the file writable again: the badge's Retry Save writes it
      chmodSync(file, 0o644);
      await a.ui(`document.querySelector('[data-status="unsaved"] button').click()`);
      await a.waitFor(`${UNSAVED} === 0`, { label: "the change saved" });
      await a.whenSettled();
      expect(JSON.parse(readFileSync(file, "utf8")).prefs).toEqual({ "test.disk.n": 7 });
      expect(await a.ui(`!!${BADGE}`)).toBe(false);
      expect(await a.title()).toBe("hello-short – Kinetic");
      if (SHOTS) writeFileSync(join(SHOTS, "after-retry.png"), await a.capture());
    },
  );

  it.skipIf(noChmod)(
    "Undo takes a kept edit back with no write while the disk still refuses; Redo keeps it again; Retry writes it",
    async () => {
      const { file, a } = await openCopy();
      const before = readFileSync(file);
      chmodSync(file, 0o444);
      files.push(file);
      expect(await a.ui(EDIT)).toBe(true);
      await a.whenSettled();
      expect(await a.ui(UNSAVED)).toBe(1);
      const PREF = `window.__kineticPreview.store.getState().project.load.project.prefs?.["test.disk.n"] ?? null`;
      // Ctrl+Z: the screen back, the file untouched, the badge and "(Not Saved)" gone
      press(a, "Z", ["control"]);
      await a.waitFor(`${UNSAVED} === 0`, { label: "the kept edit undone" });
      await a.whenSettled();
      expect(await a.ui(PREF)).toBe(null);
      expect(readFileSync(file).equals(before)).toBe(true);
      expect(await a.ui(`!!${BADGE}`)).toBe(false);
      expect(await a.title()).toBe("hello-short – Kinetic");
      // Ctrl+Shift+Z: kept again, unsaved, the badge back
      press(a, "Z", ["control", "shift"]);
      await a.waitFor(`${UNSAVED} === 1`, { label: "the kept edit redone" });
      await a.whenSettled();
      expect(await a.ui(PREF)).toBe(7);
      expect(readFileSync(file).equals(before)).toBe(true);
      expect(await a.ui(`!!${BADGE}`)).toBe(true);
      expect(await a.title()).toBe("hello-short (Not Saved) – Kinetic");
      // writable again: Retry Save writes it
      chmodSync(file, 0o644);
      await a.ui(`document.querySelector('[data-status="unsaved"] button').click()`);
      await a.waitFor(`${UNSAVED} === 0`, { label: "the change saved" });
      await a.whenSettled();
      expect(JSON.parse(readFileSync(file, "utf8")).prefs).toEqual({ "test.disk.n": 7 });
    },
  );

  it.skipIf(noChmod)(
    "closing the window with an unsaved edit asks first; Quit Without Saving quits",
    async () => {
      const { file, a } = await openCopy();
      chmodSync(file, 0o444);
      files.push(file);
      await a.ui(EDIT);
      await a.whenSettled();
      expect(await a.ui(UNSAVED)).toBe(1);
      // the OS's close is held, and the question comes up
      expect(await a.closeWindow()).toBe(true);
      await a.waitFor(
        `[...document.querySelectorAll('dialog[open]')].some((d) => d.textContent.includes("Quit without saving changes?"))`,
        { label: "the quit question" },
      );
      if (SHOTS) {
        // the dialog's open animation done, so the picture shows it as it rests
        await a.waitFor(ANIMATIONS_DONE, { label: "the question's animation finished" });
        writeFileSync(join(SHOTS, "quit-question.png"), await a.capture());
      }
      // Cancel keeps it: the app runs on, still unsaved
      await a.ui(
        `[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === "Cancel").click()`,
      );
      await a.waitFor("!document.querySelector('dialog[open]')", { label: "the question closed" });
      expect(await a.ui(UNSAVED)).toBe(1);
      expect(await a.closeWindow()).toBe(true);
      await a.waitFor("!!document.querySelector('dialog[open]')", { label: "asked again" });
      // the danger answer: the app ends by itself, the file as it was
      const before = readFileSync(file);
      await a.endsBy(
        `[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === "Quit Without Saving").click()`,
      );
      app = undefined;
      expect(readFileSync(file).equals(before)).toBe(true);
    },
  );
});

describe("a snapshot that can't be taken (plan Task 21)", () => {
  it("is one Output line; the edit is still saved", async () => {
    // a file where the project's .kinetic folder would go
    const { file, a } = await openCopy((proj) =>
      writeFileSync(join(proj, ".kinetic"), "in the way"),
    );
    const line = "Snapshot not taken: .kinetic is a file, not a folder";
    await a.waitFor(`window.__kineticTest.output().includes(${JSON.stringify(line)})`, {
      label: "the snapshot's Output line",
    });
    expect(await a.ui(EDIT)).toBe(true);
    await a.whenSettled();
    expect(JSON.parse(readFileSync(file, "utf8")).prefs).toEqual({ "test.disk.n": 7 });
    expect(await a.ui(UNSAVED)).toBe(0);
    expect(await a.ui(TOASTS)).toEqual([]);
    expect(
      ((await a.ui("window.__kineticTest.output()")) as string[]).filter((t) => t === line),
    ).toHaveLength(1);
  });
});
