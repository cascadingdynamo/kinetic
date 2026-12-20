/**
 * Old and newer projects in the real window (M3 plan Task 6). A version 1 project is upgraded on
 * its first change, after a backup, and Ctrl+Z takes back the change but not the upgrade. A
 * project from a newer Kinetic opens read-only: a notice over the Preview, nothing drawn, Undo
 * off, and every change refused with the notice's words. Each project is a copy of hello-short
 * in a temp folder.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { migrateText } from "@kinetic/project";
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyExample } from "../helpers/example.js";
import { realTempDir } from "../helpers/real-temp-dir.js";
import { type AppHarness, INPUT_WAIT_MS, launchApp, press } from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";

let app: AppHarness | undefined;
const temps: string[] = [];
afterEach(async () => {
  await app?.quit();
  app = undefined;
  for (const d of temps.splice(0)) removeTestDir(d);
});

const FLAG = "test.prefs.flag";
/** The setting a test extension would register: project scope, boolean. */
const REGISTER = `window.__kineticTest.settings.registerSetting({
  id: ${JSON.stringify(FLAG)}, section: "video", scope: "project",
  kind: { type: "boolean" }, default: false, title: "settings.section.video", since: "0.7.0",
}) && 0`;

/** A copy of hello-short (its project.json made by `edit`), opened in a fresh window. */
async function openCopy(
  edit: (v1: string) => string = (v1) => v1,
): Promise<{ proj: string; file: string; original: string; a: AppHarness }> {
  const dir = realTempDir("kinetic-upgrade-");
  temps.push(dir);
  const proj = join(dir, "hello-short");
  copyExample(proj);
  const file = join(proj, "project.json");
  writeFileSync(file, edit(readFileSync(file, "utf8")));
  const original = readFileSync(file, "utf8");
  app = await launchApp({ size: [1280, 800] });
  await app.ui(`window.kinetic.project.open(${JSON.stringify(proj)}).then(() => 0)`);
  await app.waitFor("!!window.__kineticPreview.store.getState().project", {
    label: "the project opened",
  });
  await app.ui(REGISTER);
  return { proj, file, original, a: app };
}

/** The read-only badge in the status bar, if one shows. */
const READ_ONLY_BADGE = "document.querySelector('[data-status=\"read-only\"] [data-badge]')";
const READ_ONLY_WORDS = "Read-only: this project is from a newer version of Kinetic";

const withoutPrefs = (text: string) => text.replace(/,\n {2}"prefs": \{[^}]*\}/, "");
/** Every keyframe id in the project, in file order. */
const KEYFRAME_IDS = `(() => {
  const out = [];
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      if (Array.isArray(v.keyframes)) for (const k of v.keyframes) out.push(k.id);
      else Object.values(v).forEach(walk);
    }
  };
  walk(window.__kineticPreview.store.getState().project.load.project);
  return out;
})()`;
function idsIn(json: unknown): string[] {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (Array.isArray(o.keyframes))
        for (const k of o.keyframes) out.push((k as { id: string }).id);
      else Object.values(o).forEach(walk);
    }
  };
  walk(json);
  return out;
}

describe("an old project is upgraded on its first change", () => {
  it("open writes nothing; a change backs up, upgrades and changes; Ctrl+Z keeps the upgrade", async () => {
    const { proj, file, original, a } = await openCopy();
    await a.whenSettled();
    expect(readFileSync(file, "utf8")).toBe(original);
    // an old project can be changed: no read-only state in the title or the status bar
    // the title goes to main over IPC after the page's state: wait for it, as app-checks does
    await vi.waitFor(async () => expect(await a.title()).toBe("hello-short – Kinetic"), {
      timeout: INPUT_WAIT_MS,
    });
    expect(await a.ui(`!!${READ_ONLY_BADGE}`)).toBe(false);
    expect(await a.ui("!!document.querySelector('[data-status=\"read-only\"]')")).toBe(true);
    expect(
      await a.ui("document.querySelector('[data-status=size]').getAttribute('aria-label')"),
    ).toBe("Frame Size: 1080 × 1920 px, 9:16 Vertical");
    expect(await a.ui("document.querySelector('[data-status=frame]').textContent")).toContain(
      "Frame 0",
    );
    expect(readdirSync(proj).filter((n) => n.includes("backup"))).toEqual([]);
    const seen = (await a.ui(KEYFRAME_IDS)) as string[];
    expect(seen.length).toBeGreaterThan(0);

    await a.ui(
      `window.__kineticTest.settings.setValue(${JSON.stringify(FLAG)}, true).then(() => 0)`,
    );
    await a.whenSettled(); // the write is on disk before it is read
    expect(readFileSync(join(proj, "project.json.backup"), "utf8")).toBe(original);
    // the snapshot taken on open holds the version 1 file and the components (plan Task 21); the
    // one before the upgrade would hold the same, so the newest stands for it. The open's runs
    // on after the open: on a slow disk it is still copying (a half-made folder) until now
    await a.snapshotsTaken();
    const snaps = join(proj, ".kinetic", "snapshots");
    const names = readdirSync(snaps);
    expect(names).toHaveLength(1);
    const snap = join(snaps, names[0] ?? "");
    expect(readFileSync(join(snap, "project.json"), "utf8")).toBe(original);
    expect(readdirSync(join(snap, "components")).sort()).toEqual([
      "BarChart.ts",
      "TitleSlam.ts",
      "lib",
    ]);
    expect(readdirSync(snap).sort()).toEqual([".snapshot.json", "components", "project.json"]);
    // The upgrade reuses the open snapshot, which predates the first edit.
    expect(JSON.parse(readFileSync(join(snap, ".snapshot.json"), "utf8"))).toEqual({
      digest: expect.stringMatching(/^[0-9a-f]{64}$/),
      edits: null,
      skipped: [],
    });
    const changed = readFileSync(file, "utf8");
    expect(JSON.parse(changed).prefs).toEqual({ [FLAG]: true });
    expect(JSON.parse(changed).schemaVersion).toBe(3);
    // the ids the page held before the change are the ones written
    expect(idsIn(JSON.parse(changed))).toEqual(seen);
    // the upgrade edits only what it must: the same text migrateText gives with those ids
    let n = 0;
    const upgraded = migrateText(original, () => seen[n++] ?? "k_missing0");
    if ("problem" in upgraded) throw new Error(upgraded.problem.message);
    expect(withoutPrefs(changed)).toBe(upgraded.text);

    press(a, "Z", ["control"]);
    await a.waitFor(`window.__kineticTest.settings.getValue(${JSON.stringify(FLAG)}) === false`, {
      label: "Undo took the pref back",
    });
    await a.whenSettled(); // the value can flip before main has written the file
    expect(readFileSync(file, "utf8")).toBe(upgraded.text);
    expect(readFileSync(join(proj, "project.json.backup"), "utf8")).toBe(original);
    expect(readdirSync(proj).filter((n) => n.includes("backup"))).toEqual(["project.json.backup"]);
  });
});

describe("a project from a newer Kinetic", () => {
  it.each(["familiar", "unfamiliar"])("opens %s shapes read-only with a notice", async (shape) => {
    const { file, original, a } = await openCopy((v1) => {
      if (shape === "familiar") return v1.replace('"schemaVersion": 1', '"schemaVersion": 99');
      return JSON.stringify({
        schemaVersion: 99,
        settings: { fps: { numerator: 30, denominator: 1 } },
        tracks: [null, { clips: [null, { name: { text: "Title" } }] }, { clips: {} }],
        assets: { images: [] },
        prefs: { [FLAG]: true },
      });
    });
    const words = "This project is from a newer version of Kinetic. Update Kinetic to change it.";
    await a.waitFor("!!document.querySelector('[data-preview-readonly]')", {
      label: "the read-only notice shows",
    });
    expect(await a.ui("document.querySelector('[data-preview-readonly]').textContent")).toBe(words);
    // a lasting state, also in the window title and as a lock badge in the status bar
    await vi.waitFor(
      async () => expect(await a.title()).toBe("hello-short (Read-Only) – Kinetic"),
      { timeout: INPUT_WAIT_MS },
    );
    expect(await a.ui(`${READ_ONLY_BADGE}?.dataset.badge ?? null`)).toBe("read-only");
    expect(await a.ui("document.querySelector('[data-status=\"read-only\"]').textContent")).toBe(
      READ_ONLY_WORDS,
    );
    // The editor has no video settings. Its fallback canvas size and clock are not project facts.
    expect(
      await a.ui("document.querySelectorAll('[data-status=size], [data-status=frame]').length"),
    ).toBe(0);
    // nothing of it is drawn, and the notice is the one place that says why: no second notice
    // in Live Checks (in other words), no "Couldn't draw" box over the picture
    await a.whenSettled();
    expect(await a.ui("window.__kineticPreview.store.getState().project.load.project")).toEqual({
      schemaVersion: 99,
    });
    expect(await a.ui(`window.__kineticTest.settings.getValue(${JSON.stringify(FLAG)})`)).toBe(
      false,
    );
    expect(
      await a.ui("document.querySelector('[data-preview-canvas]').dataset.shown ?? null"),
    ).toBe(null);
    expect(await a.ui("document.querySelectorAll('.k-notice').length")).toBe(1);
    expect(await a.ui("!!document.querySelector('.k-preview-error')")).toBe(false);
    const { problems, workerProblems } = (await a.ui(
      "(() => { const s = window.__kineticPreview.store.getState(); return { problems: s.problems, workerProblems: s.workerProblems }; })()",
    )) as { problems: unknown[]; workerProblems: unknown[] };
    expect([...problems, ...workerProblems]).toEqual([]);

    // Undo is off in the Edit menu
    await a.ui(
      "[...document.querySelectorAll('.k-menubar-btn')].find(b => b.textContent === 'Edit').click()",
    );
    await a.waitFor("!!document.querySelector('[role=menu]')", { label: "the Edit menu opened" });
    const undoOff = await a.ui(
      "(() => { const b = [...document.querySelectorAll('[role=menu] [role=menuitem]')].find(b => b.firstChild.textContent === 'Undo'); return b.getAttribute('aria-disabled') === 'true' || b.disabled === true; })()",
    );
    expect(undoOff).toBe(true);
    press(a, "Escape");
    await a.waitFor("!document.querySelector('[role=menu]')", { label: "the menu closed" });

    // a change is refused with the notice's words, and the file stays as it was
    await a.ui(
      `window.__kineticTest.settings.setValue(${JSON.stringify(FLAG)}, true).then(() => 0, () => 0)`,
    );
    await a.whenSettled();
    await a.waitFor(`window.__kineticTest.toasts().includes(${JSON.stringify(words)})`, {
      label: "the refusal toast",
    });
    // any other edit is refused the same way (a clip property edit, through the same write)
    const prop = await a.ui(
      `window.kinetic.project.applyBatch([{ type: "setProp", payload: { clip: "title", prop: "text", value: "Hi" } }], { by: "you" })`,
    );
    expect(prop).toMatchObject({ problem: { key: "project.readOnly.newer" } });
    await a.whenSettled();
    expect(readFileSync(file, "utf8")).toBe(original);
    expect(await a.ui("document.querySelector('[data-preview-readonly]').textContent")).toBe(words);
  });
});
