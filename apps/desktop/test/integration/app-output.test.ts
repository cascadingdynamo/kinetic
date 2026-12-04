/**
 * The Output run log: saved to the diagnostics folder for agents, and included in crash reports.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type AppHarness,
  EXAMPLE_PROJECT,
  INPUT_WAIT_MS,
  launchApp,
  newProfileDir,
} from "./app-harness.js";
import { removeTestDir } from "./electron-harness.js";

const apps: AppHarness[] = [];
const temps: string[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.quit().catch(() => {});
  for (const d of temps.splice(0)) removeTestDir(d);
});
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "kinetic-output-it-"));
  temps.push(d);
  return d;
};
const lines = (file: string) =>
  existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as { text: string; level: string })
    : [];

/**
 * Waits until the page's Output shows what `js` checks for, then until main has written it
 * (every line reaches the run file through the page's `output:append` call).
 */
async function saved(app: AppHarness, js: string) {
  await app.waitFor(js, { label: "the page's Output has the line" });
  await app.whenSettled();
}

describe("Output run log", () => {
  it("a bad safe-zone file in the user library is named once in Output; a good one is read", async () => {
    const diagnosticsDir = temp();
    const userDataDir = newProfileDir();
    temps.push(userDataDir);
    const lib = join(userDataDir, "library", "safe-zones");
    mkdirSync(lib, { recursive: true });
    writeFileSync(join(lib, "broken.json"), '{\n  "name": "TV",\n}\n');
    const good = {
      kineticSafeZones: 1,
      name: "TV",
      fit: "contain",
      basis: "estimate",
      summary: "A test set.",
      screens: ["tv"],
      devices: [
        {
          id: "tv",
          name: "A TV",
          w: 1920,
          h: 1080,
          insets: { top: 0, right: 0, bottom: 0, left: 0 },
          src: "estimate",
        },
      ],
      regions: [
        {
          id: "bug",
          label: "Bug",
          h: null,
          v: { edge: "bottom", near: 0, far: 100 },
          src: "estimate",
        },
      ],
    };
    writeFileSync(join(lib, "tv.json"), JSON.stringify(good));
    const app = await launchApp({ size: [1280, 800], diagnosticsDir, userDataDir });
    apps.push(app);
    const latest = join(diagnosticsDir, "output", "latest.jsonl");
    const wanted =
      "Couldn't read safe zones from broken.json: It isn't valid JSON: the first mistake is on line 3, column 1.";
    await saved(app, `window.__kineticTest.output().includes(${JSON.stringify(wanted)})`);
    expect(lines(latest).map((l) => l.text)).toContain(wanted);
    // The bridge call itself: names and parsed JSON only, and a second read adds no Output line.
    const files = (await app.ui(
      "window.kinetic.library.safeZones().then((f) => f.map((e) => [e.file, 'json' in e]))",
    )) as [string, boolean][];
    expect(files).toEqual([
      ["broken.json", false],
      ["tv.json", true],
    ]);
    await app.whenSettled();
    expect(lines(latest).filter((l) => l.text === wanted)).toHaveLength(1);
  }, 60000);

  it("opening a project adds 'Opened <name>', saved to the run file and latest.jsonl", async () => {
    const diagnosticsDir = temp();
    const app = await launchApp({ size: [1280, 800], diagnosticsDir, folder: EXAMPLE_PROJECT });
    apps.push(app);
    const latest = join(diagnosticsDir, "output", "latest.jsonl");
    await saved(app, "window.__kineticTest.output().some((t) => t.startsWith('Opened '))");
    expect(lines(latest).map((l) => l.text)).toEqual([expect.stringMatching(/^Opened \S+/)]);
    const runs = readdirSync(join(diagnosticsDir, "output")).filter((f) => f.startsWith("run-"));
    expect(runs).toHaveLength(1);
    expect(lines(join(diagnosticsDir, "output", runs[0] as string))).toEqual(lines(latest));
  }, 60000);

  it("output:append rejects a malformed entry and caps long text", async () => {
    const diagnosticsDir = temp();
    const app = await launchApp({ size: [1280, 800], diagnosticsDir });
    apps.push(app);
    const bad = await app.ui(
      `window.kinetic.output.append({ id: 1, time: 1, level: "loud", source: "x", text: "y" }).then(() => "accepted", () => "rejected")`,
    );
    expect(bad).toBe("rejected");
    await app.ui(
      `window.kinetic.output.append({ id: 2, time: 2, level: "info", source: "x", text: "t".repeat(9000), detail: "d".repeat(30000) }).then(() => true)`,
    );
    await app.whenSettled();
    const saved = readFileSync(join(diagnosticsDir, "output", "latest.jsonl"), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { text: string; detail: string; level: string });
    expect(saved).toHaveLength(1);
    expect(saved[0]?.text).toHaveLength(4096);
    expect(saved[0]?.detail).toHaveLength(16384);
  }, 60000);

  it("a crash report includes the output of this run", async () => {
    const diagnosticsDir = temp();
    const app = await launchApp({ size: [1280, 800], diagnosticsDir, folder: EXAMPLE_PROJECT });
    apps.push(app);
    await vi.waitFor(
      async () => expect(await app.ui("!document.querySelector('[data-start-screen]')")).toBe(true),
      { timeout: INPUT_WAIT_MS },
    );
    await app.ui(`setTimeout(() => { throw new Error("Test window error"); }, 0), true`);
    const crashes = join(diagnosticsDir, "crashes");
    const reportFile = () => {
      const id = existsSync(crashes)
        ? readdirSync(crashes).find((i) => existsSync(join(crashes, i, "report.json")))
        : undefined;
      return id ? join(crashes, id, "report.json") : undefined;
    };
    // a report is written by main from the page's error event, which whenSettled does not
    // count: wait until one is there and parses (it can be seen before its bytes are)
    const report = await vi.waitFor(
      () => {
        const file = reportFile();
        if (!file) throw new Error("no crash report yet");
        return JSON.parse(readFileSync(file, "utf8")) as {
          id: string;
          outputTail?: { text: string }[];
        };
      },
      { timeout: INPUT_WAIT_MS },
    );
    expect(report.outputTail?.map((e) => e.text)).toEqual([expect.stringMatching(/^Opened /)]);
  }, 90000);
});

describe("the Output item in the status bar", () => {
  const L = "window.__kineticLayout";
  const STATUS = "document.querySelector('[data-status=output]')";
  const LOG = "document.querySelector('.k-output-scroll')";
  /** Two project errors nobody has seen, so the Output item is a button. */
  async function withErrors(a: AppHarness) {
    await a.ui(
      "window.__kineticTest.api.registerCommand({ id: 'test.fail', title: 'Fail', category: 'View', run: () => { throw new Error('[project] on purpose'); } }), 0",
    );
    for (let i = 0; i < 2; i++)
      await a.ui("window.__kineticTest.api.runCommand('test.fail').then(() => 0)");
    await a.waitFor(`${STATUS}?.dataset.count === '2' && !!${STATUS}.querySelector('button')`, {
      label: "the Output item counts 2",
    });
  }
  /** Clicks the Output item with the mouse: Output is open, docked, shown, with the keyboard in its
      log (a pointer-started move: no focus ring). */
  async function clickOpens(a: AppHarness) {
    const [x, y] =
      (await a.ui(`(() => { const r = ${STATUS}.querySelector('button').getBoundingClientRect();
      return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`)) as number[];
    a.input({ type: "mouseMove", x: x as number, y: y as number });
    a.input({ type: "mouseDown", x: x as number, y: y as number, button: "left", clickCount: 1 });
    a.input({ type: "mouseUp", x: x as number, y: y as number, button: "left", clickCount: 1 });
    await a.waitFor(`!!${LOG} && document.activeElement === ${LOG}`, {
      label: "Output is shown with the keyboard in its log",
    });
    expect(
      await a.ui(`(() => { const tab = document.querySelector('[data-dock] .k-tab[data-panel="output"]').closest('.dv-tab');
        return [!!${LOG}.closest('[data-dock]'), tab.classList.contains('dv-active-tab'),
          document.activeElement.matches(':focus-visible')]; })()`),
    ).toEqual([true, true, false]);
  }

  it("opens Output from closed, docked, with the keyboard in its log", async () => {
    const a = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
    apps.push(a);
    await a.waitFor("!!document.querySelector('[data-dock] .dv-groupview')", { label: "the dock" });
    expect(await a.ui(`${L}.openPanels().includes('output')`)).toBe(false);
    await withErrors(a);
    await clickOpens(a);
  }, 60000);

  it("shows Output from behind the Timeline, with the keyboard in its log", async () => {
    const a = await launchApp({ size: [1280, 800], folder: EXAMPLE_PROJECT });
    apps.push(a);
    await a.waitFor("!!document.querySelector('[data-dock] .dv-groupview')", { label: "the dock" });
    await a.ui(`${L}.showPanel('output'), 0`);
    await a.ui(`${L}.showPanel('timeline'), 0`);
    await a.waitFor(
      `!document.querySelector('[data-dock] .k-tab[data-panel="output"]').closest('.dv-tab').classList.contains('dv-active-tab')`,
      { label: "Output is behind the Timeline" },
    );
    await withErrors(a);
    await clickOpens(a);
  }, 60000);
});
