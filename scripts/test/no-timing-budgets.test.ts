/* biome-ignore-all lint/suspicious/noTemplateCurlyInString: the fixtures hold template syntax as plain text */
/**
 * No unit test times itself against a fixed wall-clock limit (issue #160): such a test fails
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
  it("covers the unit and contract tests and their helpers, not the integration tests", () => {
    for (const f of [
      "apps/desktop/test/unit/a.test.ts",
      "apps/desktop/test/unit/helpers/fake-time-io.ts",
      "apps/desktop/test/contract/settings.contract.test.ts",
      "apps/desktop/test/helpers/real-temp-dir.ts",
      "packages/project/test/operations.test.ts",
      "scripts/test/heavy-lock.test.ts",
      "scripts/docs/test/generate.test.ts",
    ])
      expect(isTimedFile(f), f).toBe(true);
    for (const f of [
      "apps/desktop/test/integration/app-crash.test.ts",
      "apps/desktop/src/main/settings.ts",
      "scripts/heavy-lock.mjs",
    ])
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
  });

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
