/**
 * `kinetic settings` beside the open app (#104): the real command and the real window on one test
 * profile and one project, two processes writing the same files. Whoever writes last, neither
 * loses the other's values, and the window shows the command's.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateText } from "@kinetic/project";
import { afterEach, describe, expect, it } from "vitest";
import { setSetting } from "../../src/main/agent-settings.js";
import { defineSetting } from "../../src/shared/settings/define.js";
import { copyExample } from "../helpers/example.js";
import { type AppHarness, launchApp, newProfileDir } from "./app-harness.js";
import { removeTestDir, runCli } from "./electron-harness.js";

let app: AppHarness | undefined;
const temps: string[] = [];
afterEach(async () => {
  await app?.quit("cleanup");
  app = undefined;
  for (const d of temps.splice(0)) removeTestDir(d);
});

const UI_SCALE = "kinetic.appearance.uiScale";
const ROWS = "kinetic.appearance.paletteRows";
const RUNS = "kinetic.output.runSizeMb";
const RULER = "kinetic.preview.scrubBar.show";
const RANGE = "kinetic.preview.playRange";
const ZONES = "kinetic.preview.safeZones.lastSet";
const EDITOR = "kinetic.editing.editorCommand";

function profile(): string {
  const dir = newProfileDir();
  temps.push(dir);
  return dir;
}

/** Runs `kinetic settings <args> --json` on test profile `userData`, never the user's own. */
async function settings(userData: string, ...args: string[]) {
  const r = await runCli(["settings", ...args, "--json"], {
    cwd: userData,
    env: {
      KINETIC_USER_DATA: userData,
      KINETIC_DIAGNOSTICS_DIR: join(userData, "cli-diagnostics"),
    },
  });
  try {
    return { code: r.code, json: JSON.parse(r.stdout) as Record<string, unknown> };
  } catch {
    throw new Error(`stdout is not JSON (exit ${r.code}):\n${r.stdout}\n${r.stderr}`);
  }
}
const valuesIn = (...path: string[]) => JSON.parse(readFileSync(join(...path), "utf8")).values;
const setInApp = (a: AppHarness, id: string, value: unknown) =>
  a.ui(
    `window.kinetic.settings.set("user", ${JSON.stringify(id)}, ${JSON.stringify(value)}).then(() => 0)`,
  );

describe("kinetic settings on its own", () => {
  it("refuses to report a default while a change awaits its first save", async () => {
    const dir = profile();
    const pending = join(dir, "settings.json.pending");
    const text = JSON.stringify({ id: "x", set: { [UI_SCALE]: 1.5 }, removed: [] });
    writeFileSync(pending, text);
    expect(await settings(dir, "get", UI_SCALE)).toMatchObject({
      code: 1,
      json: { ok: false, refused: { code: "setting.busy" } },
    });
    const list = await settings(dir, "list");
    expect(list).toMatchObject({ code: 0, json: { unreadable: [{ code: "setting.busy" }] } });
    expect(list.json.settings).toContainEqual(
      expect.objectContaining({ id: UI_SCALE, noValue: "unreadable" }),
    );
  });

  it("lists, sets, reads, refuses and resets on the test profile", async () => {
    const dir = profile();
    const list = await settings(dir, "list");
    expect(list).toMatchObject({ code: 0, json: { ok: true, problems: [], unreadable: [] } });
    expect(list.json.settings).toContainEqual(
      expect.objectContaining({ id: EDITOR, access: "blocked", noValue: "blocked" }),
    );
    expect(await settings(dir, "set", RUNS, "5")).toMatchObject({
      code: 0,
      json: { ok: true, written: true, restart: true, setting: { id: RUNS, value: 5 } },
    });
    expect(await settings(dir, "get", RUNS)).toMatchObject({ json: { setting: { value: 5 } } });
    expect(await settings(dir, "set", EDITOR, "x {file}")).toMatchObject({
      code: 1,
      json: { ok: false, refused: { code: "setting.blocked" } },
    });
    // this build's languages, as the app takes them
    expect(await settings(dir, "set", "kinetic.appearance.language", "en-GB")).toMatchObject({
      code: 0,
    });
    expect(await settings(dir, "reset", RUNS)).toMatchObject({ code: 0, json: { written: true } });
    expect(await settings(dir, "get", RUNS)).toMatchObject({
      json: { setting: { value: 2, stored: false } },
    });
    expect(await settings(dir, "set", RUNS)).toMatchObject({ code: 2, json: { ok: false } });
  }, 120_000);
});

describe("kinetic settings while the app is open", () => {
  it("the window shows its value, and no later save of either loses the other's", async () => {
    const dir = profile();
    const a = await launchApp({ size: [1280, 800], userDataDir: dir });
    app = a;
    await setInApp(a, ROWS, 10);
    expect(await settings(dir, "set", UI_SCALE, "1.25")).toMatchObject({ code: 0 });
    // the page's own value, not only main's: the interface is drawn at it
    await a.waitFor(`window.__kineticTest.settings.getValue("${UI_SCALE}") === 1.25`, {
      label: "the window uses the value",
    });
    await a.whenSettled();
    expect(valuesIn(dir, "settings.json")).toEqual({ [ROWS]: 10, [UI_SCALE]: 1.25 });
    // the app saves the same file while commands run, two of them at once
    let running = true;
    const commands = Promise.all([
      settings(dir, "set", RUNS, "7"),
      settings(dir, "set", RULER, "true"),
    ]).finally(() => {
      running = false;
    });
    for (let i = 0; running; i++) await setInApp(a, ROWS, 6 + (i % 9));
    const [one, two] = await commands;
    expect([one.code, two.code]).toEqual([0, 0]);
    await setInApp(a, ROWS, 12);
    const all = { [ROWS]: 12, [UI_SCALE]: 1.25, [RUNS]: 7, [RULER]: true };
    await a.whenSettled();
    expect(valuesIn(dir, "settings.json")).toEqual(all);
    await a.quit();
    app = undefined;
    expect(valuesIn(dir, "settings.json")).toEqual(all);
  }, 180_000);

  it("an open project: both scopes are safe, and the app undoes a project setting", async () => {
    const dir = profile();
    const root = mkdtempSync(join(tmpdir(), "kinetic-settings-cli-"));
    temps.push(root);
    const proj = copyExample(join(root, "hello-short"));
    const file = join(proj, "project.json");
    const current = migrateText(readFileSync(file, "utf8"));
    if ("problem" in current) throw new Error(current.problem.message);
    writeFileSync(file, current.text);
    const a = await launchApp({ size: [1280, 800], userDataDir: dir });
    app = a;
    await a.ui(`window.kinetic.project.open(${JSON.stringify(proj)}).then(() => 0)`);
    await a.waitFor("!!window.__kineticPreview.store.getState().project", { label: "opened" });

    expect(await settings(dir, "set", ZONES, '"reels"', "--project", proj)).toMatchObject({
      code: 0,
      json: { written: true, setting: { value: "reels" } },
    });
    const range = { in: 2, out: 8 };
    await a.ui(
      `window.kinetic.project.setLocalPref(${JSON.stringify(RANGE)}, ${JSON.stringify(range)}).then(() => 0)`,
    );
    await a.whenSettled();
    expect(valuesIn(proj, ".kinetic", "prefs.json")).toMatchObject({
      [ZONES]: "reels",
      [RANGE]: range,
    });

    // Kinetic has no project setting yet: one of its own, through the module the command calls,
    // from this process (another one than the app's)
    const grain = defineSetting({
      id: "acme.video.grain",
      section: "video",
      scope: "project",
      kind: { type: "number", min: 0, max: 10, step: 1 },
      default: 0,
      title: "Grain",
      agent: "allowed",
      since: "0.0.0",
    });
    const r = await setSetting(grain.id, 4, {
      userDataDir: dir,
      settings: [grain],
      projectDir: proj,
      agent: "claude",
    });
    expect(r).toMatchObject({ ok: true, written: true });
    await a.waitFor(`window.__kineticTest.history.entries().some((e) => e.by === "agent:claude")`, {
      label: "the agent's entry in History",
      timeoutMs: 30_000,
    });
    await a.whenSettled();
    expect(JSON.parse(readFileSync(file, "utf8")).prefs).toEqual({ [grain.id]: 4 });
    await a.ui("window.__kineticTest.history.undo('others')");
    await a.whenSettled();
    expect(readFileSync(file, "utf8")).toBe(current.text);
  }, 180_000);
});
