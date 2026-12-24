/* biome-ignore-all lint/suspicious/noTemplateCurlyInString: the fixtures hold template syntax as plain text */
/**
 * No unit or integration test times itself against a fixed wall-clock limit (issues #160, #121): such a test fails
 * whenever the machine is busy. A complexity claim counts operations, a latency budget is
 * measured against a calibration loop in the same process, and a file wait uses fake time.
 * A comparison that must stay carries `// timing-budget: <reason>`. Rules in
 * timing-budget-scan.ts.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkTimingBudgets, isTimedFile, scanTimingBudgets } from "./timing-budget-scan.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const src = (...lines: string[]) => lines.join("\n");
const found = (s: string) => scanTimingBudgets(s);

describe("scanTimingBudgets", () => {
  it("finds an expect of elapsed time compared to a number, however it is spelt", () => {
    const s = src(
      "const t0 = performance.now();",
      "expect(performance.now() - t0).toBeLessThan(50);", // 2
      "expect(Date.now() - t0).toBeGreaterThanOrEqual(45);", // 3
      "const took = performance.now() - t0;",
      "expect(took).toBeLessThanOrEqual(100);", // 5
      "const r = { all: performance.now() - t0 };",
      "const { all } = r;",
      "expect(all).toBeLessThan(50);", // 8
      "expect(Number(process.hrtime.bigint() - s) / 1e6).toBeLessThan(9);", // 9
      "expect(process.hrtime(s)[0]).toBeGreaterThan(1);", // 10
    );
    expect(found(s)).toEqual([2, 3, 5, 8, 9, 10]);
  });

  it("finds a relational test of the clock: a deadline, an elapsed check, a wrapped clock", () => {
    const s = src(
      "const deadline = Date.now() + 15_000;",
      "while (!existsSync(out) && Date.now() < deadline) await tick();", // 2
      "if (Date.now() > deadline) throw new Error('late');", // 3
      "const nowMs = () => Number(process.hrtime.bigint() / 1_000_000n);",
      "const start = nowMs();",
      "if (nowMs() - start >= STEP_WAIT_MS) throw new Error('hung');", // 6
      "function clock() { return performance.now(); }",
      "if (LIMIT < clock() - start) fail();", // 8
    );
    expect(found(s)).toEqual([2, 3, 6, 8]);
  });

  it("finds a clock reached through an alias of its object or of the function", () => {
    const s = src(
      "const clock = performance;",
      "const t0 = clock.now();",
      "expect(clock.now() - t0).toBeLessThan(50);", // 3
      "const { now } = performance;",
      "expect(now() - t0).toBeLessThan(50);", // 5
      "const { now: wall } = Date;",
      "if (wall() > deadline) fail();", // 7
      "const tick = Date.now;",
      "expect(tick() - t0).toBeLessThan(9);", // 9
      "const { hrtime } = process;",
      "expect(hrtime.bigint() - s).toBeLessThan(9n);", // 11
    );
    expect(found(s)).toEqual([3, 5, 7, 9, 11]);
  });

  it("finds new Date().getTime() and valueOf()", () => {
    const s = src(
      "const t0 = new Date().getTime();",
      "expect(new Date().getTime() - t0).toBeLessThan(50);", // 2
      "if (new Date().valueOf() > end) fail();", // 3
    );
    expect(found(s)).toEqual([2, 3]);
  });

  it("finds an elapsed time returned by a helper of the file's own, whatever its parameters", () => {
    const s = src(
      "function timeIt(f: () => void): number {",
      "  const t = performance.now();",
      "  f();",
      "  return performance.now() - t;",
      "}",
      "const ms = timeIt(() => work());",
      "expect(ms).toBeLessThan(50);", // 7
      "const took = async (f: () => Promise<void>) => { const s = Date.now(); await f(); return Date.now() - s; };",
      "expect(await took(run)).toBeLessThan(50);", // 9
      "const best = (f: () => void) => Math.min(timeIt(f), timeIt(f));",
      "if (best(work) > LIMIT) fail();", // 11
    );
    expect(found(s)).toEqual([7, 9, 11]);
  });

  it("a parameter hides a clock value of the same name inside its function", () => {
    const s = src(
      "const t = performance.now();",
      "const parse = (t: string) => JSON.parse(t);",
      "expect(parse('1')).toBeLessThan(2);",
    );
    expect(found(s)).toEqual([]);
  });

  it("finds a comparison split over lines at the line the expect starts", () => {
    const s = src("expect(", "  performance.now() - t0,", ").toBeLessThan(50);");
    expect(found(s)).toEqual([1]);
  });

  it("passes the clock used as a value, not compared: timestamps, fake clocks, mtimes", () => {
    const s = src(
      "const old = new Date(Date.now() - 60_000);",
      "utimesSync(f, old, old);",
      "const toasts = createToasts({ now: () => Date.now() });",
      "expect(typeof Date.now()).toBe('number');",
      "expect(() => performance.now()).toThrow(ImpureCallError);",
      "writeFileSync(f, JSON.stringify({ fetchedAt: Date.now() }));",
      "for (let i = 0; i < n; i++) work(i);",
      "const m = new Map<string, number>();",
      "const f = (x: number) => x >= 2;",
      "expect(count).toBeLessThan(50);",
    );
    expect(found(s)).toEqual([]);
  });

  it("passes a marked comparison: on its line or the line before, with a reason", () => {
    const marked = src(
      "// timing-budget: slowIo's own delay, a lower bound a timer never undercuts",
      "expect(Date.now() - t0).toBeGreaterThanOrEqual(45);",
      "if (Date.now() > deadline) throw new Error('hung'); // timing-budget: a hang bound, 10 s",
    );
    expect(found(marked)).toEqual([]);
    expect(found(src("// timing-budget:", "expect(Date.now() - t0).toBeLessThan(9);"))).toEqual([
      2,
    ]);
    // a marker two lines up covers nothing
    expect(
      found(src("// timing-budget: far away", "", "expect(Date.now() - t0).toBeLessThan(9);")),
    ).toEqual([3]);
  });

  it("passes a clock that fake timers fake, in the block around the call or the whole file", () => {
    const file = src(
      "beforeEach(() => vi.useFakeTimers());",
      "it('a', () => {",
      "  const t0 = Date.now();",
      "  expect(Date.now() - t0).toBeLessThan(50);",
      "  expect(performance.now() - t0).toBeLessThan(50);",
      "});",
    );
    expect(found(file)).toEqual([]);
    const scoped = src(
      "describe('fake', () => {",
      "  beforeEach(() => vi.useFakeTimers());",
      "  it('a', () => expect(Date.now() - t0).toBeLessThan(50));",
      "});",
      "describe('real', () => {",
      "  it('b', () => expect(Date.now() - t0).toBeLessThan(50));", // 6
      "});",
      "it.skipIf(x)('c', () => {",
      "  vi.useFakeTimers();",
      "  expect(Date.now() - t0).toBeLessThan(50);",
      "});",
      "it('d', () => expect(Date.now() - t0).toBeLessThan(50));", // 12
    );
    expect(found(scoped)).toEqual([6, 12]);
  });

  it("fake timers that leave a clock real, or follow real time, exempt nothing for it", () => {
    const s = src(
      "it('a', () => {",
      "  vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });",
      "  expect(Date.now() - t0).toBeLessThan(50);",
      "  expect(performance.now() - t0).toBeLessThan(50);", // 4
      "});",
      "it('b', () => {",
      "  vi.useFakeTimers({ toNotFake: ['performance'] });",
      "  if (performance.now() > end) fail();", // 8
      "  if (process.hrtime.bigint() > end) fail();",
      "});",
      "it('c', () => {",
      "  vi.useFakeTimers({ shouldAdvanceTime: true });",
      "  expect(Date.now() - t0).toBeLessThan(50);", // 13
      "});",
      "it('d', () => {",
      "  vi.useFakeTimers(options);",
      "  expect(Date.now() - t0).toBeLessThan(50);", // 17
      "});",
    );
    expect(found(s)).toEqual([4, 8, 13, 17]);
  });

  it("ignores the clock in template text (in-page code), not in its ${} code", () => {
    const s = src(
      "const t0 = performance.now();",
      "await a.ui(`const s = performance.now(); while (performance.now() - s < 50) {}`);",
      "await a.ui(`${performance.now() - t0 > 9 ? 1 : 0}`);", // 3
      "const PAGE = `(() => { const w = performance.now(); return w > 1; })()`;",
    );
    expect(found(s)).toEqual([3]);
  });

  it("a value set from a callback's clock, or from a method given a time, is not a time", () => {
    const s = src(
      "function cli() {",
      "  const started = Date.now();",
      "  return new Promise((resolve) => { resolve({ ms: Date.now() - started }); });",
      "}",
      "const out = await cli();",
      "expect(out.length).toBeGreaterThan(1);",
      "const left = () => deadline - Date.now();",
      "const page = await d.page(left());",
      "expect(page.busy).toBeGreaterThan(0);",
      "const wait = Math.max(1, left());",
      "expect(wait).toBeGreaterThan(0);", // 11
    );
    expect(found(s)).toEqual([11]);
  });

  it("ignores the clock in strings and comments (fixtures, in-page code)", () => {
    const s = src(
      "const fixture = 'expect(Date.now() - t0).toBeLessThan(9);';",
      "// expect(performance.now() - t).toBeLessThan(50);",
      '/* if (Date.now() > deadline) */ run("performance.now() - t > 5");',
    );
    expect(found(s)).toEqual([]);
  });
});

describe("isTimedFile", () => {
  it("covers the unit, contract and integration tests and their helpers (#121)", () => {
    for (const f of [
      "apps/desktop/test/unit/a.test.ts",
      "apps/desktop/test/integration/app-crash.test.ts",
      "apps/desktop/test/integration/app-harness.ts",
      "apps/desktop/test/unit/helpers/fake-time-io.ts",
      "apps/desktop/test/contract/settings.contract.test.ts",
      "apps/desktop/test/helpers/real-temp-dir.ts",
      "packages/project/test/operations.test.ts",
      "scripts/test/heavy-lock.test.ts",
      "scripts/docs/test/generate.test.ts",
    ])
      expect(isTimedFile(f), f).toBe(true);
    for (const f of ["apps/desktop/src/main/settings.ts", "scripts/heavy-lock.mjs"])
      expect(isTimedFile(f), f).toBe(false);
  });
});

function sources(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : sources(p);
    return /\.(ts|tsx|mts|mjs)$/.test(e.name) ? [p] : [];
  });
}

describe("the repo's unit tests", () => {
  const files = Object.fromEntries(
    [
      ...sources(join(ROOT, "apps", "desktop", "test")),
      ...sources(join(ROOT, "packages")),
      ...sources(join(ROOT, "scripts")),
    ]
      .map((f) => relative(ROOT, f).split("\\").join("/"))
      .filter(isTimedFile)
      .map((f) => [f, readFileSync(join(ROOT, f), "utf8")]),
  );
  const plant = (file: string, code: string) => ({ ...files, [file]: `${files[file]}\n${code}\n` });

  it("no unmarked wall-clock budget", () => {
    expect(Object.keys(files).length).toBeGreaterThan(100);
    expect(checkTimingBudgets(files)).toEqual([]);
  }, 20_000);

  it("mutation: the old drag-budget check planted back in layout-seams fails, naming the line", () => {
    const file = "apps/desktop/test/unit/layout-seams.test.ts";
    const code =
      'it("planted", () => {\n  const t0 = performance.now();\n  expect(performance.now() - t0).toBeLessThan(50);\n});';
    expect(checkTimingBudgets(plant(file, code))).toEqual([
      expect.stringMatching(
        /^apps\/desktop\/test\/unit\/layout-seams\.test\.ts:\d+: expect\(performance\.now\(\) - t0\)\.toBeLessThan\(50\);$/,
      ),
    ]);
  });

  it.each([
    [
      "an aliased clock object",
      "const clock = performance;\nconst a0 = clock.now();\nexpect(clock.now() - a0).toBeLessThan(50);",
      /expect\(clock\.now\(\) - a0\)/,
    ],
    [
      "a destructured now",
      "const { now } = performance;\nconst b0 = now();\nexpect(now() - b0).toBeLessThan(50);",
      /expect\(now\(\) - b0\)/,
    ],
    [
      "new Date().getTime()",
      "const c0 = new Date().getTime();\nexpect(new Date().getTime() - c0).toBeLessThan(50);",
      /expect\(new Date\(\)\.getTime\(\) - c0\)/,
    ],
    [
      "an elapsed time from a helper",
      "function timeIt(f: () => void) {\n  const d0 = performance.now();\n  f();\n  return performance.now() - d0;\n}\nconst ms = timeIt(() => {});\nexpect(ms).toBeLessThan(50);",
      /expect\(ms\)\.toBeLessThan\(50\);$/,
    ],
  ])("mutation: %s planted in operations fails, naming the line", (_, code, line) => {
    const file = "packages/project/test/operations.test.ts";
    const out = checkTimingBudgets(plant(file, code));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatch(/^packages\/project\/test\/operations\.test\.ts:\d+: /);
    expect(out[0]).toMatch(line);
  });

  it("mutation: a deadline poll planted in a package test fails, naming the line", () => {
    const file = "packages/project/test/operations.test.ts";
    const code = "const end = Date.now() + 500;\nwhile (Date.now() < end && !ready()) spin();";
    expect(checkTimingBudgets(plant(file, code))).toEqual([
      expect.stringMatching(
        /^packages\/project\/test\/operations\.test\.ts:\d+: while \(Date\.now\(\) < end && !ready\(\)\) spin\(\);$/,
      ),
    ]);
  });
});
