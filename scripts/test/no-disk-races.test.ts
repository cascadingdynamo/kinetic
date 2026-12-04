/* biome-ignore-all lint/suspicious/noTemplateCurlyInString: the fixtures hold template syntax as plain text */
/**
 * No test races real disk work (issue #113): a test that decides "done" from a proxy (a count
 * of fake ticks, the first matching value in a file) instead of from "every write has finished"
 * passes on a fast disk and fails on a slow one. The fixtures below mirror the cases from PR
 * #110. The lines not yet converted are listed, with a reason, in
 * apps/desktop/test/disk-race-opt-outs.ts; the list may only shrink.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DISK_RACE_OPT_OUTS } from "../../apps/desktop/test/disk-race-opt-outs.js";
import { checkDiskRaces, scanDiskRaces } from "./disk-race-scan.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const UNIT = "apps/desktop/test/unit/x.test.ts";
const INTEGRATION = "apps/desktop/test/integration/app-x.test.ts";

const src = (...lines: string[]) => lines.join("\n");
const found = (s: string, file: string) => scanDiskRaces(s, file);

describe("fake-timers-real-fs", () => {
  it("finds fake time moved on a tick count while the store writes real files (#110 case 2)", () => {
    const s = src(
      'import { mkdtempSync } from "node:fs";',
      'import { KeyedFile } from "../../src/main/keyed-file.js";',
      'it("a merge is saved", async () => {',
      "  vi.useFakeTimers();",
      "  for (let i = 0; i < 40; i++) await vi.advanceTimersByTimeAsync(100);", // 5
      "  vi.advanceTimersByTime(30_000);", // 6
      "});",
    );
    expect(found(s, UNIT)).toEqual([
      { line: 5, rule: "fake-timers-real-fs" },
      { line: 6, rule: "fake-timers-real-fs" },
    ]);
  });

  it("counts an app store import alone, and node:fs/promises alone, as touching the disk", () => {
    const store = src(
      'import { loadSettings } from "../../src/main/settings.js";',
      "vi.advanceTimersByTime(10);",
    );
    expect(found(store, UNIT)).toEqual([{ line: 2, rule: "fake-timers-real-fs" }]);
    const promises = src(
      'import { writeFile } from "node:fs/promises";',
      "await vi.advanceTimersByTimeAsync(10);",
    );
    expect(found(promises, UNIT)).toEqual([{ line: 2, rule: "fake-timers-real-fs" }]);
  });

  it("finds every way of moving fake time directly, even in a file that imports fakeTimeIo", () => {
    const s = src(
      'import { writeFileSync } from "node:fs";',
      'import { fakeTimeIo } from "./helpers/fake-time-io.js";',
      "const t = fakeTimeIo();",
      "await t.advance(100);",
      "await vi.advanceTimersByTimeAsync(100);", // 5
      "await vi.runAllTimersAsync();", // 6
      "vi.runOnlyPendingTimers();", // 7
      "await vi.advanceTimersToNextTimerAsync();", // 8
      "vi.runAllTimers();", // 9
    );
    expect(found(s, UNIT).map((f) => f.line)).toEqual([5, 6, 7, 8, 9]);
  });

  it("passes a file that moves time with fakeTimeIo, or touches no disk, or is not a unit test", () => {
    const helper = src(
      'import { writeFileSync } from "node:fs";',
      'import { fakeTimeIo } from "./helpers/fake-time-io.js";',
      "const t = fakeTimeIo();",
      "await t.advanceUntil(() => done, 100);",
    );
    expect(found(helper, UNIT)).toEqual([]);
    const noDisk = src(
      'import { createToastTimers } from "../../src/ui/shell/toast-timers.js";',
      "vi.advanceTimersByTime(5000);",
    );
    expect(found(noDisk, UNIT)).toEqual([]);
    const text = src(
      'import { readFileSync } from "node:fs";',
      'const fixture = "vi.advanceTimersByTime(5)";',
      "// vi.advanceTimersByTime(5)",
    );
    expect(found(text, UNIT)).toEqual([]);
    const notUnit = src('import { readFileSync } from "node:fs";', "vi.advanceTimersByTime(5);");
    expect(found(notUnit, "scripts/test/x.test.ts")).toEqual([]);
  });
});

describe("tick-poll", () => {
  it("finds a loop that polls a condition on a count of ticks while disk steps run (store-writes)", () => {
    const s = src(
      'import { fakeTimeIo } from "./helpers/fake-time-io.js";',
      "async function until(ok: () => boolean) {",
      "  for (let i = 0; i < 1000 && !ok(); i++) await new Promise<void>((r) => setImmediate(r));",
      "}",
      "async function wait(ok: () => boolean) {",
      "  while (!ok()) await Promise.resolve();",
      "}",
      "async function spin(ok: () => boolean) {",
      "  let n = 0;",
      "  do {",
      "    await new Promise((r) => process.nextTick(r));",
      "  } while (!ok() && ++n < 50);",
      "}",
    );
    expect(found(s, UNIT)).toEqual([
      { line: 3, rule: "tick-poll" },
      { line: 6, rule: "tick-poll" },
      { line: 10, rule: "tick-poll" },
    ]);
  });

  it("counts a local helper that awaits a tick as a tick, through another helper too", () => {
    const s = src(
      'import { fakeTimeIo } from "./helpers/fake-time-io.js";',
      "const tick = () => new Promise<void>((r) => setImmediate(r));",
      "async function turns() {",
      "  await tick();",
      "}",
      "async function until(ok: () => boolean) {",
      "  for (let i = 0; i < 50 && !ok(); i++) await tick();", // 7
      "  while (!ok()) await turns();", // 8
      "}",
    );
    expect(found(s, UNIT)).toEqual([
      { line: 7, rule: "tick-poll" },
      { line: 8, rule: "tick-poll" },
    ]);
  });

  it("counts an `if (cond) break` or `return` in the body as the loop's condition", () => {
    const s = src(
      'import { readFileSync } from "node:fs";',
      "for (let i = 0; i < 1000; i++) {", // 2
      "  if (done) break;",
      "  await Promise.resolve();",
      "}",
      "for (;;) {", // 6
      "  if (seen()) return;",
      "  await new Promise((r) => setImmediate(r));",
      "}",
    );
    expect(found(s, UNIT)).toEqual([
      { line: 2, rule: "tick-poll" },
      { line: 6, rule: "tick-poll" },
    ]);
  });

  it("counts a zero- or one-millisecond setTimeout as a tick", () => {
    const disk = 'import { x } from "../../src/main/state.js";';
    for (const ms of ["0", "1"])
      expect(
        found(src(disk, `while (!done) await new Promise((r) => setTimeout(r, ${ms}));`), UNIT),
      ).toEqual([{ line: 2, rule: "tick-poll" }]);
    expect(
      found(src(disk, "while (!done) await new Promise((r) => setTimeout(r, 50));"), UNIT),
    ).toEqual([]);
  });

  it("scans the unit test helpers too", () => {
    const s = src(
      'import { readFileSync } from "node:fs";',
      "export async function until(ok: () => boolean) {",
      "  while (!ok()) await Promise.resolve();", // 3
      "}",
    );
    expect(found(s, "apps/desktop/test/unit/helpers/wait.ts")).toEqual([
      { line: 3, rule: "tick-poll" },
    ]); // fakeTimeIo itself watches ticks and moves fake time: that is its job
    expect(found(s, "apps/desktop/test/unit/helpers/fake-time-io.ts")).toEqual([]);
  });

  it("counts a store import, fs, or the io helpers as touching the disk", () => {
    const loop = "for (let i = 0; i < 9 && !done; i++) await new Promise((r) => setImmediate(r));";
    for (const spec of ["../../src/main/state.js", "node:fs", "../../src/main/atomic-file.js"])
      expect(found(src(`import { x } from "${spec}";`, loop), UNIT)).toEqual([
        { line: 2, rule: "tick-poll" },
      ]);
  });

  it("passes a fixed count of turns, a loop that awaits no tick, a file with no disk, and integration files", () => {
    const disk = 'import { readFileSync } from "node:fs";';
    expect(found(src(disk, "for (let i = 0; i < 20; i++) await Promise.resolve();"), UNIT)).toEqual(
      [],
    );
    expect(found(src(disk, "while (!done) await step();"), UNIT)).toEqual([]);
    const poll = "for (let i = 0; i < 9 && !done; i++) await Promise.resolve();";
    expect(found(src('import { x } from "../../src/ui/a.js";', poll), UNIT)).toEqual([]);
    expect(found(src(disk, poll), INTEGRATION)).toEqual([]);
  });
});

describe("read-without-settled", () => {
  it("finds a profile read and a kill with no whenSettled before them (#110 cases 3 and 4)", () => {
    const s = src(
      'import { launchApp } from "./app-harness.js";',
      'it("keeps the choice", async () => {',
      "  const a = await launchApp({ userDataDir });",
      "  await a.ui(`${box}.click()`);",
      '  const saved = JSON.parse(readFileSync(join(userDataDir, "settings.json"), "utf8"));', // 5
      "  await a.kill();", // 6
      "  await a.crashRenderer();", // 7
      "});",
    );
    expect(found(s, INTEGRATION)).toEqual([
      { line: 5, rule: "read-without-settled" },
      { line: 6, rule: "read-without-settled" },
      { line: 7, rule: "read-without-settled" },
    ]);
  });

  it("a whenSettled in another test, or after the read, does not count", () => {
    const s = src(
      'import { launchApp } from "./app-harness.js";',
      'it("one", async () => {',
      "  await a.whenSettled();",
      "});",
      'it("two", async () => {',
      "  await a.kill();", // 6
      "  await a.whenSettled();",
      "});",
    );
    expect(found(s, INTEGRATION)).toEqual([{ line: 6, rule: "read-without-settled" }]);
  });

  it("a local helper that reads counts as a read where it is called; one that settles first, as a settle", () => {
    const s = src(
      'import { launchApp } from "./app-harness.js";',
      "const prefsIn = (file: string) => JSON.parse(readFileSync(file, 'utf8')).prefs;",
      "async function recorded(app: AppHarness) {",
      "  await app.whenSettled();",
      '  expect(JSON.parse(readFileSync(join(app.userDataDir, "state.json"), "utf8"))).toBeTruthy();',
      "}",
      'it("x", async () => {',
      "  expect(prefsIn(file)).toEqual({});", // 8
      "  await recorded(first);",
      "  await first.kill();",
      "  expect(prefsIn(file)).toEqual({});",
      "});",
    );
    expect(found(s, INTEGRATION)).toEqual([{ line: 8, rule: "read-without-settled" }]);
  });

  it("a read before the app starts (here or in a helper) is no race; a clean quit settles", () => {
    const s = src(
      'import { launchApp } from "./app-harness.js";',
      "async function openCopy(): Promise<{ file: string; a: AppHarness }> {",
      '  const original = readFileSync(file, "utf8");',
      "  const a = await launchApp({});",
      "  return { file, a };",
      "}",
      'it("x", async () => {',
      '  const before = readFileSync(join(dir, "project.json"), "utf8");',
      "  const { a } = await openCopy();",
      '  const after = readFileSync(join(dir, "project.json"), "utf8");', // 10
      "  await a.quit();",
      '  expect(readFileSync(join(dir, "settings.json"), "utf8")).toBe(before);', // 12
      "});",
    );
    // quit() waits for every settings write (flushStores)
    expect(found(s, INTEGRATION)).toEqual([{ line: 10, rule: "read-without-settled" }]);
  });

  it("a read in a poll's callback is reported once, as the poll", () => {
    const s = src(
      'import { launchApp } from "./app-harness.js";',
      'it("x", async () => {',
      "  await vi.waitFor(() => expect(readFileSync(log, 'utf8')).toContain('x'));",
      "});",
    );
    expect(found(s, INTEGRATION)).toEqual([{ line: 3, rule: "poll-file" }]);
  });

  it("a settle covers only the reads before the test's next write", () => {
    const s = src(
      'import { launchApp } from "./app-harness.js";',
      'it("x", async () => {',
      "  const a = await launchApp({});",
      "  await a.whenSettled();",
      '  const before = readFileSync(join(dir, "project.json"), "utf8");',
      '  writeFileSync(join(dir, "project.json"), before.replace("a", "b"));',
      '  expect(readFileSync(join(dir, "settings.json"), "utf8")).toBe(x);', // 7
      "  await a.whenSettled();",
      '  expect(readFileSync(join(dir, "state.json"), "utf8")).toBe(x);',
      "});",
    );
    expect(found(s, INTEGRATION)).toEqual([{ line: 7, rule: "read-without-settled" }]);
  });

  it("a fixture's name does not exempt a read; a child process's kill is not the app's", () => {
    const s = src(
      'import { launchApp } from "./app-harness.js";',
      'it("x", async () => {',
      "  const a = await launchApp({});",
      '  const xx = readFileSync(join(fixtureDir, "xx.json"), "utf8");', // 4
      '  child.kill("SIGKILL");',
      '  process.kill(pid, "SIGKILL");',
      "  editorChild.kill();",
      "});",
    );
    expect(found(s, INTEGRATION)).toEqual([{ line: 4, rule: "read-without-settled" }]);
  });

  it("passes a read after whenSettled, a read before launch, it.each, and files that launch no app", () => {
    const s = src(
      'import { launchApp } from "./app-harness.js";',
      'it.each(["a", "b"])("%s", async (k) => {',
      '  const xx = JSON.parse(readFileSync(join(fixtures, "xx.json"), "utf8"));',
      "  const a = await launchApp({});",
      "  await a.whenSettled();",
      '  expect(readFileSync(join(dir, "settings.json"), "utf8")).toContain(k);',
      "  await a.kill();",
      "});",
    );
    expect(found(s, INTEGRATION)).toEqual([]);
    const cli = src('it("renders", () => {', "  expect(readFileSync(out)).toBeTruthy();", "});");
    expect(found(cli, "apps/desktop/test/integration/cli.test.ts")).toEqual([]);
  });
});

describe("poll-file", () => {
  it("finds a wait that polls a file for a value (#110 case 4)", () => {
    const s = src(
      "await second.whenSettled();",
      "await vi.waitFor(", // 2
      "  () =>",
      "    expect(",
      '      JSON.parse(readFileSync(settingsFile, "utf8")).values["kinetic.x"],',
      "    ).toBe(false),",
      "  { timeout: INPUT_WAIT_MS },",
      ");",
      "await expect.poll(() => readFileSync(file, 'utf8')).toContain('x');", // 9
    );
    expect(found(s, "apps/desktop/test/integration/app-crash.test.ts")).toEqual([
      { line: 2, rule: "poll-file" },
      { line: 9, rule: "poll-file" },
    ]);
  });

  it("finds a wait-loop that reads a file, and a wait on a local read helper", () => {
    const s = src(
      "const reports = (d: string) => readdirSync(d).map((f) => readFileSync(join(d, f), 'utf8'));",
      "async function waitForLog() {",
      "  for (;;) {",
      "    const text = readFileSync(log, 'utf8');",
      "    if (text.includes('x')) return text;",
      "    await new Promise((r) => setTimeout(r, 100)); // wait-loop", // 6
      "  }",
      "}",
      "await vi.waitFor(() => expect(reports(dir)).toHaveLength(1));", // 9
    );
    expect(found(s, "apps/desktop/test/integration/render-host.test.ts")).toEqual([
      { line: 6, rule: "poll-file" },
      { line: 9, rule: "poll-file" },
    ]);
  });

  it("passes a wait on the page or on state, and a wait-loop that reads no file", () => {
    const s = src(
      'await app.waitFor("!!document.querySelector(\'dialog\')", { label: "open" });',
      "await vi.waitFor(async () => expect(await app.ui('1')).toBe(1));",
      "while (Date.now() < end) {",
      "  if (await probe()) break;",
      "  await new Promise((r) => setTimeout(r, 25)); // wait-loop",
      "}",
    );
    expect(found(s, "apps/desktop/test/integration/electron-harness.ts")).toEqual([]);
  });
});

describe("wall-clock", () => {
  it("finds elapsed real time compared to a number in a unit test that touches the disk or io", () => {
    const s = src(
      'import { KeyedFile } from "../../src/main/keyed-file.js";',
      "const t0 = Date.now();",
      "expect(Date.now() - t0).toBeLessThan(2000);", // 3
      "expect(performance.now() - t0).toBeLessThanOrEqual(50);", // 4
      "const took = performance.now() - t0;",
      "expect(took).toBeLessThan(100);", // 6
      "expect(Date.now() - t0).toBeGreaterThanOrEqual(45);", // 7
    );
    expect(found(s, UNIT)).toEqual([
      { line: 3, rule: "wall-clock" },
      { line: 4, rule: "wall-clock" },
      { line: 6, rule: "wall-clock" },
      { line: 7, rule: "wall-clock" },
    ]);
  });

  it("keeps a comparison marked with a reason, and passes files that touch no disk", () => {
    const disk = 'import { readFileSync } from "node:fs";';
    const marked = src(
      disk,
      "// wall-clock: slowIo's own delay, a lower bound a timer never undercuts by much",
      "expect(Date.now() - t0).toBeGreaterThanOrEqual(45);",
      "expect(Date.now() - t0).toBeLessThan(9); // wall-clock: pure CPU, a loose bound",
    );
    expect(found(marked, UNIT)).toEqual([]);
    const noReason = src(disk, "// wall-clock:", "expect(Date.now() - t0).toBeLessThan(9);");
    expect(found(noReason, UNIT)).toEqual([{ line: 3, rule: "wall-clock" }]);
    const cpu = src(
      'import { x } from "../src/a.js";',
      "expect(performance.now() - t).toBeLessThan(50);",
    );
    expect(found(cpu, "packages/project/test/a.test.ts")).toEqual([]);
    expect(found(src(disk, "expect(Date.now() - t0).toBeLessThan(9);"), INTEGRATION)).toEqual([]);
  });
});

describe("poll-file in unit tests", () => {
  it("finds a poll whose callback reads a file, in a unit test too", () => {
    const s = src(
      'import { readFileSync } from "node:fs";',
      'it("x", async () => {',
      "  await vi.waitFor(() => expect(readFileSync(f, 'utf8')).toContain('x'));", // 3
      "  await expect.poll(() => existsSync(f)).toBe(true);",
      "});",
    );
    expect(found(s, UNIT)).toEqual([{ line: 3, rule: "poll-file" }]);
  });
});

describe("checkDiskRaces", () => {
  const files = {
    [INTEGRATION]: src(
      'import { launchApp } from "./app-harness.js";',
      'it("x", async () => {',
      "  await a.kill(); // gone",
      "  await b.kill();",
      "});",
    ),
  };
  const entry = (line: string, reason = "why") => ({ file: INTEGRATION, line, reason });

  it("passes when each finding is listed by its trimmed line (comments do not matter)", () => {
    const r = checkDiskRaces(files, [entry("await a.kill();"), entry("await b.kill();")]);
    expect(r).toEqual({ over: [], stale: [], noReason: [] });
  });

  it("fails on an unlisted finding, naming the file, line, rule and text", () => {
    expect(checkDiskRaces(files, [entry("await a.kill();")]).over).toEqual([
      `${INTEGRATION}:4: read-without-settled not listed: await b.kill();`,
    ]);
  });

  it("a generic line (one that opens a call, or appears twice) is listed with its next line", () => {
    const polls = {
      [INTEGRATION]: src(
        'import { launchApp } from "./app-harness.js";',
        "await vi.waitFor(",
        "  () => expect(readFileSync(log, 'utf8')).toContain('x'),",
        ");",
        "await vi.waitFor(",
        "  () => expect(readFileSync(other, 'utf8')).toContain('y'),",
        ");",
      ),
    };
    const listed = {
      file: INTEGRATION,
      line: "await vi.waitFor(",
      next: "() => expect(readFileSync(log, 'utf8')).toContain('x'),",
      reason: "why",
    };
    const r = checkDiskRaces(polls, [listed]);
    expect(r.over).toEqual([
      `${INTEGRATION}:5: poll-file not listed: await vi.waitFor( ⏎ () => expect(readFileSync(other, 'utf8')).toContain('y'),`,
    ]);
    // the bare line alone no longer covers either
    const { next: _, ...bare } = listed;
    expect(checkDiskRaces(polls, [bare]).over).toHaveLength(2);
  });

  it("fails on a stale entry and on an entry without a reason", () => {
    const r = checkDiskRaces(files, [
      entry("await a.kill();"),
      entry("await b.kill();", " "),
      entry("await c.kill();"),
    ]);
    expect(r.stale).toEqual([`${INTEGRATION}: lists a line it no longer has: await c.kill();`]);
    expect(r.noReason).toEqual([`${INTEGRATION}: await b.kill();`]);
  });
});

function sources(dir: string, keep: (name: string) => boolean): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sources(p, keep);
    return keep(e.name) ? [p] : [];
  });
}

describe("the repo's tests", () => {
  const packages = readdirSync(join(ROOT, "packages")).map((p) =>
    join(ROOT, "packages", p, "test"),
  );
  const files = Object.fromEntries(
    [
      ...sources(join(ROOT, "apps", "desktop", "test", "unit"), (n) => /\.test\.tsx?$/.test(n)),
      ...sources(join(ROOT, "apps", "desktop", "test", "unit", "helpers"), (n) =>
        n.endsWith(".ts"),
      ),
      ...packages.flatMap((d) => sources(d, (n) => /\.test\.tsx?$/.test(n))),
      ...sources(join(ROOT, "apps", "desktop", "test", "integration"), (n) => n.endsWith(".ts")),
    ]
      .map((f) => relative(ROOT, f).split("\\").join("/"))
      .map((f) => [f, readFileSync(join(ROOT, f), "utf8")]),
  );
  const CRASH = "apps/desktop/test/integration/app-crash.test.ts";
  const plant = (file: string, code: string) => ({ ...files, [file]: `${files[file]}\n${code}\n` });

  it("every test file passes or is listed, and every opt-out still matches a line", () => {
    expect(Object.keys(files).length).toBeGreaterThan(100);
    expect(checkDiskRaces(files, DISK_RACE_OPT_OUTS)).toEqual({
      over: [],
      stale: [],
      noReason: [],
    });
  });

  it("mutation: a tick-count poll planted in store-writes fails, naming the file", () => {
    const file = "apps/desktop/test/unit/store-writes.test.ts";
    const code =
      "async function planted(ok: () => boolean) {\n  for (let i = 0; i < 1000 && !ok(); i++) await new Promise<void>((r) => setImmediate(r));\n}";
    expect(checkDiskRaces(plant(file, code), DISK_RACE_OPT_OUTS).over).toEqual([
      expect.stringMatching(
        /^apps\/desktop\/test\/unit\/store-writes\.test\.ts:\d+: tick-poll not listed: for \(let i = 0; i < 1000 && !ok\(\); i\+\+\)/,
      ),
    ]);
  });

  it("mutation: a tick helper polled in store-writes fails, naming the file", () => {
    const file = "apps/desktop/test/unit/store-writes.test.ts";
    const code =
      "const planted = () => new Promise<void>((r) => setTimeout(r, 0));\nasync function poll(ok: () => boolean) {\n  for (let i = 0; i < 9; i++) {\n    if (ok()) break;\n    await planted();\n  }\n}";
    expect(checkDiskRaces(plant(file, code), DISK_RACE_OPT_OUTS).over).toEqual([
      expect.stringMatching(
        /store-writes\.test\.ts:\d+: tick-poll not listed: for \(let i = 0; i < 9; i\+\+\) \{/,
      ),
    ]);
  });

  it("mutation: a file poll planted in a unit test fails", () => {
    const file = "apps/desktop/test/unit/store-writes.test.ts";
    const code =
      'it("planted", async () => {\n  await vi.waitFor(() => expect(readFileSync(join(dir, "state.json"), "utf8")).toContain("x"));\n});';
    expect(checkDiskRaces(plant(file, code), DISK_RACE_OPT_OUTS).over).toEqual([
      expect.stringMatching(/store-writes\.test\.ts:\d+: poll-file not listed/),
    ]);
  });

  it("mutation: a wall-clock bound planted in settings-transfer fails, naming the file", () => {
    const file = "apps/desktop/test/unit/settings-transfer.test.ts";
    const code =
      'it("planted", async () => {\n  const t1 = performance.now();\n  expect(performance.now() - t1).toBeLessThan(2000);\n});';
    expect(checkDiskRaces(plant(file, code), DISK_RACE_OPT_OUTS).over).toEqual([
      expect.stringMatching(
        /settings-transfer\.test\.ts:\d+: wall-clock not listed: expect\(performance\.now\(\) - t1\)\.toBeLessThan\(2000\);/,
      ),
    ]);
  });

  it("mutation: fake time moved directly in a store test fails, naming the file", () => {
    const file = "apps/desktop/test/unit/store-writes.test.ts";
    const code = 'it("planted", async () => {\n  await vi.advanceTimersByTimeAsync(1000);\n});';
    expect(checkDiskRaces(plant(file, code), DISK_RACE_OPT_OUTS).over).toEqual([
      expect.stringMatching(
        /^apps\/desktop\/test\/unit\/store-writes\.test\.ts:\d+: fake-timers-real-fs not listed: await vi\.advanceTimersByTimeAsync\(1000\);/,
      ),
    ]);
  });

  it("mutation: a profile read with no settle before it fails, naming the file", () => {
    const code =
      'it("planted", async () => {\n  const a = await launchApp({});\n  readFileSync(join(a.userDataDir, "state.json"), "utf8");\n});';
    expect(checkDiskRaces(plant(CRASH, code), DISK_RACE_OPT_OUTS).over).toEqual([
      expect.stringMatching(
        /^apps\/desktop\/test\/integration\/app-crash\.test\.ts:\d+: read-without-settled not listed: readFileSync\(join\(a\.userDataDir, "state\.json"\), "utf8"\);/,
      ),
    ]);
  });

  it("mutation: a kill with no settle before it fails, naming the file", () => {
    const code = 'it("planted", async () => {\n  await planted.kill();\n});';
    expect(checkDiskRaces(plant(CRASH, code), DISK_RACE_OPT_OUTS).over).toEqual([
      expect.stringMatching(
        /^apps\/desktop\/test\/integration\/app-crash\.test\.ts:\d+: read-without-settled not listed: await planted\.kill\(\);/,
      ),
    ]);
  });
});
