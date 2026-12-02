/* biome-ignore-all lint/suspicious/noTemplateCurlyInString: the fixtures hold template syntax as plain text */
/**
 * No new sleeps in integration tests (issue #26): a test that sends input and then waits for
 * time passes or fails with the machine's load. Every wait names the effect it waits for
 * (`settle()`, `waitFor`, `expectChange`). The sleeps not yet converted are listed, with a
 * reason each, in apps/desktop/test/integration/sleep-opt-outs.ts; the list may only shrink.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SLEEP_OPT_OUTS } from "../../apps/desktop/test/integration/sleep-opt-outs.js";
import { checkSleeps, findSleeps } from "./sleep-scan.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const INTEGRATION = join(ROOT, "apps", "desktop", "test", "integration");

describe("findSleeps", () => {
  it("finds a sleep helper's calls and its definition", () => {
    const src = [
      "const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));", // 1: definition
      "it('x', async () => {",
      "  await sleep(100);", // 3
      "});",
    ].join("\n");
    expect(findSleeps(src)).toEqual([1, 3]);
  });

  it("finds an imported sleep (no definition in the file)", () => {
    expect(findSleeps("import { sleep } from './h.js';\nawait sleep(5);")).toEqual([2]);
  });

  it("finds setTimeout with the resolver as the callback", () => {
    expect(findSleeps("await new Promise((r) => setTimeout(r, 100));")).toEqual([1]);
    expect(findSleeps("await new Promise((resolve) => setTimeout(resolve, 50));")).toEqual([1]);
    expect(findSleeps("setTimeout(r, 100)")).toEqual([1]);
  });

  it("finds setTimeout whose callback only calls the resolver", () => {
    expect(findSleeps("await new Promise((r) => setTimeout(() => r(), 50));")).toEqual([1]);
    expect(findSleeps("new Promise((done) => {\n  setTimeout(() => done(), 9);\n});")).toEqual([2]);
  });

  it("finds a local wait helper by any name, and its calls", () => {
    const src = [
      "const wait = (ms) => new Promise((go) => setTimeout(go, ms));",
      "await wait(20);",
      "function pause(ms) { return new Promise((r) => setTimeout(r, ms)); }",
      "await pause(3);",
      "// not a call: waitFor(x), app.wait(1)",
      "await app.waitFor('x'); await obj.wait(2);",
    ].join("\n");
    expect(findSleeps(src)).toEqual([1, 2, 3, 4]);
  });

  it("finds an in-page timer inside an eval string", () => {
    const src = [
      "const v = await app.ui(`(async () => {",
      "  el.dispatchEvent(new Event('x'));",
      "  await new Promise((r) => setTimeout(r, 200));",
      "  return 1; })()`);",
      'await app.ui("new Promise((r) => setTimeout(r, 50))");',
      "await app.ui('new Promise(r => setTimeout(r, 50))');",
    ].join("\n");
    expect(findSleeps(src)).toEqual([3, 5, 6]);
  });

  it("finds a timer inside a nested template expression", () => {
    const src = "await app.ui(`${`x`} ${f(`(() => setTimeout(r, 1))`)} done`);";
    expect(findSleeps(src)).toEqual([1]);
  });

  it("ignores comments", () => {
    const src = [
      "// await sleep(100);",
      "/* await new Promise((r) => setTimeout(r, 100)); */",
      "/**",
      " * setTimeout(r, 5)",
      " */",
      "const url = 'http://x'; // sleep(1)",
    ].join("\n");
    expect(findSleeps(src)).toEqual([]);
  });

  it("ignores fake timers, deadlines and timers that do work", () => {
    const src = [
      "vi.advanceTimersByTime(1000);",
      "const t = setTimeout(() => reject(new Error('late')), 30000);",
      "setTimeout(() => child.kill('SIGKILL'), 8000);",
      "await app.ui(`setTimeout(() => { throw new Error('x'); }, 0), true`);",
      "clearTimeout(t);",
    ].join("\n");
    expect(findSleeps(src)).toEqual([]);
  });

  it("ignores a polling interval marked // wait-loop", () => {
    const src = [
      "for (;;) {",
      "  if (await cond()) return;",
      "  await new Promise((r) => setTimeout(r, 10)); // wait-loop",
      "}",
    ].join("\n");
    expect(findSleeps(src)).toEqual([]);
  });

  it("is not fooled by quotes in a regex or a string", () => {
    const src = [
      "expect(x).toThrow(/e1's y, already true/);",
      "await sleep(1);",
      'const s = "it\'s // not a comment"; await sleep(2);',
      "const d = a / b; await sleep(3);",
    ].join("\n");
    expect(findSleeps(src)).toEqual([2, 3, 4]);
  });
});

describe("checkSleeps", () => {
  const files = { "a.test.ts": "await sleep(1);\nawait sleep(2);", "b.test.ts": "ok();" };

  it("fails on a file with more sleeps than its opt-out allows, naming the file and lines", () => {
    const r = checkSleeps(files, { "a.test.ts": { count: 1, reason: "r" } });
    expect(r.over).toEqual(["a.test.ts: 2 sleeps (lines 1, 2), 1 allowed"]);
    expect(checkSleeps(files, {}).over).toEqual(["a.test.ts: 2 sleeps (lines 1, 2), 0 allowed"]);
  });

  it("fails on a stale opt-out (fewer sleeps than listed, or no such file)", () => {
    const r = checkSleeps(files, {
      "a.test.ts": { count: 3, reason: "r" },
      "gone.test.ts": { count: 1, reason: "r" },
    });
    expect(r.over).toEqual([]);
    expect(r.stale).toEqual([
      "a.test.ts: lists 3, has 2 (lower the count)",
      "gone.test.ts: lists 1, has 0 (lower the count)",
    ]);
  });

  it("fails on an opt-out without a reason", () => {
    const r = checkSleeps(files, { "a.test.ts": { count: 2, reason: "  " } });
    expect(r.noReason).toEqual(["a.test.ts"]);
  });

  it("passes when each file's sleeps match its opt-out", () => {
    expect(checkSleeps(files, { "a.test.ts": { count: 2, reason: "r" } })).toEqual({
      over: [],
      stale: [],
      noReason: [],
    });
  });

  it("catches a planted sleep in an otherwise listed file", () => {
    const planted = { ...files, "b.test.ts": "ok();\nawait sleep(1);" };
    const r = checkSleeps(planted, { "a.test.ts": { count: 2, reason: "r" } });
    expect(r.over).toEqual(["b.test.ts: 1 sleep (line 2), 0 allowed"]);
  });
});

/** Every .ts file under the integration folder (tests and the helpers they import). */
function integrationSources(dir = INTEGRATION): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return integrationSources(p);
    return e.name.endsWith(".ts") ? [p] : [];
  });
}

describe("integration tests", () => {
  it("have no sleeps beyond the listed opt-outs (and the list is current)", () => {
    const files = Object.fromEntries(
      integrationSources().map((f) => [
        relative(ROOT, f).split("\\").join("/"),
        readFileSync(f, "utf8"),
      ]),
    );
    expect(Object.keys(files).length).toBeGreaterThan(10);
    expect(checkSleeps(files, SLEEP_OPT_OUTS)).toEqual({ over: [], stale: [], noReason: [] });
  });
});
