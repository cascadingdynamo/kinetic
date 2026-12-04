/* biome-ignore-all lint/suspicious/noTemplateCurlyInString: the fixtures hold template syntax as plain text */
/**
 * No new sleeps in integration tests (issue #26): a test that sends input and then waits for
 * time passes or fails with the machine's load. Every wait names the effect it waits for
 * (`settle()`, `waitFor`, `expectChange`). The sleeps not yet converted are listed line by line,
 * with a reason, in apps/desktop/test/integration/sleep-opt-outs.ts, beside the checked
 * `// wait-loop` polls; both lists may only shrink.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SLEEP_OPT_OUTS, WAIT_LOOPS } from "../../apps/desktop/test/integration/sleep-opt-outs.js";
import { checkSleeps, findSleeps, scanTree } from "./sleep-scan.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const INTEGRATION = join(ROOT, "apps", "desktop", "test", "integration");
const LIST = "apps/desktop/test/integration/sleep-opt-outs.ts";

const src = (...lines: string[]) => lines.join("\n");

describe("findSleeps", () => {
  it("finds a sleep helper's calls and its definition", () => {
    const s = src(
      "const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));", // 1: definition
      "it('x', async () => {",
      "  await sleep(100);", // 3
      "});",
    );
    expect(findSleeps(s)).toEqual([1, 3]);
  });

  it("finds an imported sleep (no definition in the file)", () => {
    expect(findSleeps("import { sleep } from './h.js';\nawait sleep(5);")).toEqual([2]);
  });

  it("finds setTimeout with the resolver as the callback", () => {
    expect(findSleeps("await new Promise((r) => setTimeout(r, 100));")).toEqual([1]);
    expect(findSleeps("await new Promise((resolve) => setTimeout(resolve, 50));")).toEqual([1]);
    expect(findSleeps("setTimeout(r, 100)")).toEqual([1]);
    expect(findSleeps("await new Promise((r) => window.setTimeout(r, 5));")).toEqual([1]);
    expect(findSleeps("await new Promise((r) => globalThis.setTimeout(r, 5));")).toEqual([1]);
    expect(findSleeps("await new Promise((r) => setTimeout(r.bind(null), 5));")).toEqual([1]);
  });

  it("finds a callback that only calls the resolver, with literal or plain-name arguments", () => {
    for (const cb of [
      "() => r()",
      "() => r(0)",
      "() => r(true)",
      "() => r(undefined)",
      "() => r(value)",
      "() => { r(); }",
      "() => { return r(1); }",
      "() => void r()",
      "async () => r()",
      "function () { r(); }",
      "function later() { r('x'); }",
    ]) {
      expect(findSleeps(`await new Promise((r) => setTimeout(${cb}, 300));`), cb).toEqual([1]);
    }
    expect(findSleeps("new Promise((done) => {\n  setTimeout(() => done(), 9);\n});")).toEqual([2]);
  });

  it("finds setInterval as a sleep too", () => {
    expect(findSleeps("await new Promise((r) => setInterval(r, 10));")).toEqual([1]);
    expect(findSleeps("await new Promise((r) => setInterval(() => r(0), 10));")).toEqual([1]);
  });

  it("finds a timer call split over lines (as Biome writes a long one), at its first line", () => {
    const s = src(
      "await new Promise((r) =>", // 1
      "  setTimeout(", // 2
      "    r,",
      "    100,",
      "  ),",
      ");",
      "await new Promise((resolve) =>", // 7
      "  setTimeout(", // 8
      "    () => {",
      "      resolve();",
      "    },",
      "    50,",
      "  ),",
      ");",
    );
    expect(findSleeps(s)).toEqual([2, 8]);
  });

  it("finds timers/promises in any form: the import itself, and each call", () => {
    expect(
      findSleeps('import { setTimeout } from "node:timers/promises";\nawait setTimeout(100);'),
    ).toEqual([1, 2]);
    expect(
      findSleeps('import { setTimeout as pause } from "timers/promises";\nawait pause(100);'),
    ).toEqual([1, 2]);
    expect(
      findSleeps(
        src(
          'import * as tp from "node:timers/promises";',
          "await tp.setTimeout(5);",
          "await tp.scheduler.wait(5);",
        ),
      ),
    ).toEqual([1, 2, 3]);
    expect(
      findSleeps(
        'const { scheduler } = await import("node:timers/promises");\nawait scheduler.wait(10);',
      ),
    ).toEqual([1, 2]);
    expect(
      findSleeps('const { setTimeout: nap } = require("timers/promises");\nawait nap(1);'),
    ).toEqual([1]); // the import is enough: it is listed by line like any other sleep
    expect(findSleeps('import { setTimeout as t } from "node:timers";\nt(r, 5);')).toEqual([1, 2]);
  });

  it("finds a local wait helper by any name, and its calls", () => {
    const s = src(
      "const wait = (ms) => new Promise((go) => setTimeout(go, ms));",
      "await wait(20);",
      "function pause(ms) { return new Promise((r) => setTimeout(r, ms)); }",
      "await pause(3);",
      "// not a call: waitFor(x), app.wait(1)",
      "await app.waitFor('x'); await obj.wait(2);",
    );
    expect(findSleeps(s)).toEqual([1, 2, 3, 4]);
  });

  it("finds the calls of a helper whose declaration spans lines", () => {
    const s = src(
      "const nap = (ms: number) =>", // 1
      "  new Promise((r) => setTimeout(r, ms));", // 2: the timer
      "async function rest(ms: number): Promise<void> {", // 3
      "  await new Promise((r) =>",
      "    setTimeout(", // 5: the timer
      "      r,",
      "      ms,",
      "    ),",
      "  );",
      "}",
      "export const later: (ms: number) => Promise<void> = async (ms) => {", // 11
      "  await nap(ms);", // 12: a helper's call makes this a helper too
      "};",
      "await nap(1);", // 14
      "await rest(2);", // 15
      "await later(3);", // 16
    );
    expect(findSleeps(s)).toEqual([2, 5, 12, 14, 15, 16]);
  });

  it("finds an in-page timer inside an eval string", () => {
    const s = src(
      "const v = await app.ui(`(async () => {",
      "  el.dispatchEvent(new Event('x'));",
      "  await new Promise((r) => setTimeout(r, 200));",
      "  return 1; })()`);",
      'await app.ui("new Promise((r) => setTimeout(r, 50))");',
      "await app.ui('new Promise(r => setTimeout(r, 50))');",
    );
    expect(findSleeps(s)).toEqual([3, 5, 6]);
  });

  it("finds a timer inside a nested template expression", () => {
    const s = "await app.ui(`${`x`} ${f(`(() => setTimeout(r, 1))`)} done`);";
    expect(findSleeps(s)).toEqual([1]);
  });

  it("ignores comments", () => {
    const s = src(
      "// await sleep(100);",
      "/* await new Promise((r) => setTimeout(r, 100)); */",
      "/**",
      " * setTimeout(r, 5)",
      " */",
      "const url = 'http://x'; // sleep(1)",
    );
    expect(findSleeps(s)).toEqual([]);
  });

  it("ignores fake timers and other names", () => {
    const s = src(
      "vi.advanceTimersByTime(1000);",
      "clearTimeout(t); clearInterval(h);",
      "mySetTimeout(r, 1); setTimeoutish(r, 2);",
    );
    expect(findSleeps(s)).toEqual([]);
  });

  it("ignores a timer whose callback does work: another call, a throw, a reject or a kill", () => {
    const s = src(
      "const t = setTimeout(() => reject(new Error('late')), 30000);",
      "const u = setTimeout(reject, 100);",
      "setTimeout(() => reject(), 100);",
      "setTimeout(() => child.kill('SIGKILL'), 8000);",
      "setTimeout(() => void app.quit(), 50);",
      "await app.ui(`setTimeout(() => { throw new Error('x'); }, 0), true`);",
      "setTimeout(() => { const t = performance.now(); while (performance.now() - t < 300); }, 0);",
      "setTimeout(",
      "  () => {",
      "    child.kill();",
      "  },",
      "  50,",
      ");",
      "setTimeout(function () { done = true; }, 9);",
      "const h = setInterval(() => { if (ready()) { clearInterval(h); r(); } }, 50);",
      "setTimeout(() => { log('late'); throw new Error('late'); }, 5);",
      "setTimeout(() => { note(); reject(new Error('late')); }, 5);",
      "await new Promise((_, reject) => setTimeout(reject, 5)).catch((e) => report(e));",
      "setTimeout(() => { if (ready()) r(); }, 5);",
      "setTimeout(() => {",
      "  if (ready())",
      "    r();",
      "}, 5);",
      "setTimeout(() => ok && reject(new Error('late')), 5);",
      "setTimeout(() => { controller.abort(); }, 5);",
      "setTimeout(() => ac.abort(), 5);",
      "setTimeout(() => { timedOut = true; }, 5);",
      "try { await new Promise((_, reject) => setTimeout(reject, 5)); } catch (e) { fail(e); }",
      "const report = (e) => { log(e); };",
      "await new Promise((_, reject) => setTimeout(reject, 5)).catch(report);",
    );
    expect(findSleeps(s)).toEqual([]);
  });

  it("counts a top-level plain call as a sleep even when the body branches or throws elsewhere", () => {
    const s = src(
      'await new Promise((r) => setTimeout(() => { if (debug) console.log("x"); r(); }, 2000));', // 1
      "setTimeout(() => { if (0) {} r(); }, 5);", // 2
      "setTimeout(() => { for (;false;); r(); }, 5);", // 3
      "setTimeout(() => { r(); o.do; }, 5);", // 4
      "setTimeout(() => { r(); const f = () => { throw 1; }; }, 5);", // 5
      "setTimeout(() => { for (const c of kids) c.kill(); done(); }, 5);", // 6
      "setTimeout(() => {", // 7
      "  if (debug)",
      "    console.log('x');",
      "  r();",
      "}, 5);",
      "setTimeout(() => { try { r(); } catch {} }, 5);", // 12
      "setTimeout(() => { while (busy()) spin(); r(); }, 5);", // 13
    );
    expect(findSleeps(s)).toEqual([1, 2, 3, 4, 5, 6, 7, 12, 13]);
  });

  it("counts an expression or assignment that calls a plain name as a sleep", () => {
    const s = src(
      "setTimeout(() => ok && r(), 5);", // 1
      "setTimeout(() => (log(), r()), 5);", // 2
      "setTimeout(() => (ok ? r() : r()), 5);", // 3
      "setTimeout(() => { x = r(); }, 5);", // 4
      "setTimeout(() => { const v = r(); }, 5);", // 5
      "setTimeout(() => x = r(), 5);", // 6
    );
    expect(findSleeps(s)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("counts a plain call in a timer callback as a sleep, whatever its arguments or neighbours", () => {
    const s = src(
      "await new Promise((r) => setTimeout(() => r(Date.now()), 2000));", // 1
      "await new Promise((r) => setTimeout(() => { r(); void 0; }, 2000));", // 2
      "await new Promise((r) => setTimeout(() => { console.log('wait'); r(); }, 2000));", // 3
      "setTimeout(() => r(compute()), 5);", // 4
      "setTimeout(() => r(x.y), 5);", // 5
      "setTimeout(() => r(1 + 1), 5);", // 6
      "setTimeout(() => r?.(), 5);", // 7
      "setTimeout(function () { done = true; r(); }, 5);", // 8
      "setTimeout(async () => { await r(); }, 5);", // 9
    );
    expect(findSleeps(s)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("counts a reject timer whose rejection is swallowed as a sleep", () => {
    const s = src(
      "await new Promise((_, reject) => setTimeout(reject, 2000)).catch(() => {});", // 1
      "await new Promise((_, rej) => setTimeout(() => reject(new Error('x')), 50)).catch(() => undefined);", // 2
      "const p = new Promise((_, reject) => {",
      "  setTimeout(reject, 100);", // 4
      "});",
      "await p.catch(() => {});",
      "await new Promise((_, reject) =>",
      "  setTimeout(reject, 100),", // 8
      ")",
      "  .catch((_e) => {});",
    );
    expect(findSleeps(s)).toEqual([1, 2, 4, 8]);
  });

  it("counts a reject timer swallowed by try/catch, .catch(noop) or .then(null, …) as a sleep", () => {
    const s = src(
      "try { await new Promise((_, reject) => setTimeout(reject, 2000)); } catch {}", // 1
      "try {",
      "  await new Promise((_, reject) => setTimeout(reject, 2000));", // 3
      "} catch (e) {",
      "}",
      "await new Promise((_, reject) => setTimeout(reject, 5)).catch(noop);", // 6
      "await new Promise((_, reject) => setTimeout(reject, 5)).then(null, () => {});", // 7
      "await new Promise((_, reject) => setTimeout(reject, 5)).then(go).catch(() => {});", // 8
      "const p = new Promise((_, reject) => setTimeout(reject, 5));", // 9
      "try { await p; } catch {}",
      "const q = new Promise((_, reject) => setTimeout(reject, 5));", // 11
      "await q.then(undefined, noop);",
      "const ignore = () => {};",
      "await new Promise((_, reject) => setTimeout(reject, 5)).catch(ignore);", // 14
    );
    expect(findSleeps(s)).toEqual([1, 3, 6, 7, 8, 9, 11, 14]);
  });

  it("finds a wait whose condition reads only the clock", () => {
    expect(findSleeps('await a.waitFor("performance.now() - window.__t0 > 550");')).toEqual([1]);
    expect(findSleeps("await until(a, () => Date.now() - start > 500);")).toEqual([1]);
    expect(findSleeps("await vi.waitFor(function () { return performance.now() > t; });")).toEqual([
      1,
    ]);
    // a condition that reads state as well is a real wait; one with no clock is not this rule's
    expect(
      findSleeps("await a.waitFor(\"performance.now() > 0 && !!document.querySelector('p')\");"),
    ).toEqual([]);
    expect(findSleeps('await a.waitFor("window.__runs === 1");')).toEqual([]);
    expect(findSleeps("await vi.waitFor(async () => expect(await count()).toBe(1));")).toEqual([]);
  });

  it("finds a clock wait wrapped in an assertion or arithmetic: they only pass the value on", () => {
    expect(
      findSleeps(
        "await vi.waitFor(() => expect(Date.now() - t0).toBeGreaterThan(500), { timeout: INPUT_WAIT_MS });",
      ),
    ).toEqual([1]);
    expect(
      findSleeps(
        "await vi.waitFor(() => expect(Math.floor(performance.now() / 100)).not.toBe(5));",
      ),
    ).toEqual([1]);
    expect(findSleeps("await until(a, () => Number(Date.now()) > deadline);")).toEqual([1]);
    // a state read inside the assertion is a real wait
    expect(
      findSleeps("await vi.waitFor(() => expect(Date.now() > t && ready()).toBe(true));"),
    ).toEqual([]);
    expect(
      findSleeps(
        "await vi.waitFor(async () => expect(await count()).toBeGreaterThan(Date.now()));",
      ),
    ).toEqual([]);
  });

  it("mutation: a state wait turned into a clock wait is found", () => {
    const state = 'await a.waitFor("window.__seen === 2", { label: "both" });';
    expect(findSleeps(state)).toEqual([]);
    expect(
      findSleeps(state.replace("window.__seen === 2", "performance.now() > window.__t + 500")),
    ).toEqual([1]);
  });

  it("is not fooled by quotes in a regex or a string", () => {
    const s = src(
      "expect(x).toThrow(/e1's y, already true/);",
      "await sleep(1);",
      'const s = "it\'s // not a comment"; await sleep(2);',
      "const d = a / b; await sleep(3);",
    );
    expect(findSleeps(s)).toEqual([2, 3, 4]);
  });
});

describe("the // wait-loop marker", () => {
  const one = (s: string) => scanTree({ "x.ts": s })["x.ts"];
  const POLL = "  await new Promise((r) => setTimeout(r, 10)); // wait-loop";

  it("exempts a timer in a loop that exits on polled state (a call, or a value read in the loop)", () => {
    const harness = src("for (;;) {", "  if (await cond()) return;", POLL, "}");
    expect(one(harness)).toMatchObject({ sleeps: [], loops: [{ line: 3 }], badMarkers: [] });
    const reads = src(
      "for (let i = 0; i < 100; i++) {",
      "  const r = (await a.ui('x')) as string;",
      '  if (r !== "" && r === last) return JSON.parse(r);',
      "  last = r;",
      POLL,
      "}",
    );
    expect(one(reads)).toMatchObject({ sleeps: [], loops: [{ line: 5 }], badMarkers: [] });
    const cond = src("while (!(await ready())) {", POLL, "}");
    expect(one(cond)).toMatchObject({ sleeps: [], loops: [{ line: 2 }], badMarkers: [] });
    const brk = src("do {", POLL, "  if (found()) {", "    break;", "  }", "} while (true);");
    expect(one(brk)).toMatchObject({ sleeps: [], loops: [{ line: 2 }], badMarkers: [] });
  });

  it("a marked sleep outside a loop is a sleep, and a bad marker", () => {
    const s = src(
      "it('x', async () => {",
      "  a.input(ev);",
      "  await new Promise((r) => setTimeout(r, 2000)); // wait-loop",
      "});",
    );
    const r = one(s);
    expect(r?.sleeps.map((x) => x.line)).toEqual([3]);
    expect(r?.badMarkers).toEqual([{ line: 3, text: expect.stringContaining("not in a loop") }]);
  });

  it("a marked sleep in a loop that only counts or watches the clock is a bad marker", () => {
    const counter = src("for (let i = 0; i < 20; i++) {", POLL, "}");
    expect(one(counter)?.badMarkers.map((b) => b.line)).toEqual([2]);
    const counterExit = src("for (let i = 0; ; i++) {", "  if (i > 5) break;", POLL, "}");
    expect(one(counterExit)?.badMarkers.map((b) => b.line)).toEqual([3]);
    const clock = src(
      "const deadline = Date.now() + 2000;",
      "for (;;) {",
      "  if (Date.now() > deadline) return;",
      POLL,
      "}",
    );
    expect(one(clock)?.badMarkers.map((b) => b.line)).toEqual([4]);
    const whileClock = src("while (performance.now() < end) {", POLL, "}");
    expect(one(whileClock)?.sleeps.map((b) => b.line)).toEqual([2]);
  });

  it("a marker on a line without a sleep is a bad marker; a marker in a string is no marker", () => {
    expect(one("doThing(); // wait-loop")?.badMarkers).toEqual([
      { line: 1, text: expect.stringContaining("no sleep") },
    ]);
    const inString = src(
      "for (;;) {",
      "  if (await cond()) return;",
      "  await a.ui('new Promise((r) => setTimeout(r, 10)) // wait-loop');",
      "}",
    );
    expect(one(inString)).toMatchObject({ sleeps: [{ line: 3 }], loops: [], badMarkers: [] });
  });

  it("a verified poll does not make its function a sleep helper", () => {
    const s = src(
      "async function until(js) {",
      "  for (;;) {",
      "    if (await a.ui(js)) return;",
      "    await new Promise((r) => setTimeout(r, 10)); // wait-loop",
      "  }",
      "}",
      "await until('x');",
    );
    expect(one(s)).toMatchObject({ sleeps: [], loops: [{ line: 4 }] });
  });
});

describe("scanTree: helpers imported from other integration files", () => {
  const H = "apps/desktop/test/integration/h.ts";
  const T = "apps/desktop/test/integration/a.test.ts";
  const lines = (r: ReturnType<typeof scanTree>, f: string) => r[f]?.sleeps.map((s) => s.line);
  const helper = src(
    "export const nap = (ms: number) =>",
    "  new Promise((r) => setTimeout(r, ms));", // 2
    "export function launch() {",
    "  return { nap };",
    "}",
    "export const fine = () => 1;",
  );

  it("a named import, renamed or not, is a sleep helper", () => {
    const r = scanTree({
      [H]: helper,
      [T]: src('import { fine, nap as rest } from "./h.js";', "await rest(5);", "fine();"),
    });
    expect(lines(r, H)).toEqual([2]);
    expect(lines(r, T)).toEqual([2]);
  });

  it("a namespace import's member, and a method of the same name (`app.nap()`)", () => {
    const r = scanTree({
      [H]: helper,
      [T]: src(
        'import * as h from "./h.js";',
        "await h.nap(1);", // 2
        "const app = h.launch();",
        "await app.nap(2);", // 4
        "app.fine();",
      ),
    });
    expect(lines(r, T)).toEqual([2, 4]);
  });

  it("through a chain of files, and from a subfolder", () => {
    const H2 = "apps/desktop/test/integration/sub/h2.ts";
    const r = scanTree({
      [H]: helper,
      [H2]: src(
        'import { nap } from "../h.js";',
        "export async function idle() {",
        "  await nap(9);",
        "}",
      ),
      [T]: src('import { idle } from "./sub/h2.js";', "await idle();"),
    });
    expect(lines(r, H2)).toEqual([3]);
    expect(lines(r, T)).toEqual([2]);
  });

  it("an import of a name that is not a sleep helper is not a sleep", () => {
    const r = scanTree({ [H]: helper, [T]: src('import { fine } from "./h.js";', "fine();") });
    expect(lines(r, T)).toEqual([]);
  });
});

describe("checkSleeps", () => {
  const files = {
    "a.test.ts": "await sleep(1);\nawait sleep(2); // a comment",
    "b.test.ts": "ok();",
  };
  const A = { reason: "r", lines: ["await sleep(1);", "await sleep(2);"] };
  const clean = { over: [], stale: [], noReason: [], badMarkers: [] };

  it("passes when each file's sleeps are the listed lines (comments do not matter)", () => {
    expect(checkSleeps(files, { "a.test.ts": A }, {})).toEqual(clean);
  });

  it("fails on an unlisted sleep, naming the file, line and text", () => {
    const r = checkSleeps(files, { "a.test.ts": { reason: "r", lines: ["await sleep(1);"] } }, {});
    expect(r.over).toEqual(["a.test.ts:2: sleep not listed: await sleep(2);"]);
    expect(checkSleeps(files, {}, {}).over).toHaveLength(2);
  });

  it("fails when a listed sleep is swapped for a new one (lines, not counts)", () => {
    const swapped = { "a.test.ts": "await sleep(1);\nawait sleep(5000);" };
    const r = checkSleeps(swapped, { "a.test.ts": A }, {});
    expect(r.over).toEqual(["a.test.ts:2: sleep not listed: await sleep(5000);"]);
    expect(r.stale).toEqual(["a.test.ts: lists a sleep it no longer has: await sleep(2);"]);
  });

  it("counts a line listed once as one sleep (a repeated line is listed again)", () => {
    const twice = { "a.test.ts": "await sleep(1);\nawait sleep(1);" };
    const r = checkSleeps(twice, { "a.test.ts": { reason: "r", lines: ["await sleep(1);"] } }, {});
    expect(r.over).toEqual(["a.test.ts:2: sleep not listed: await sleep(1);"]);
  });

  it("fails on a stale entry: a line no longer there, or a file with no sleeps", () => {
    const r = checkSleeps(
      files,
      { "a.test.ts": A, "gone.test.ts": { reason: "r", lines: ["x"] } },
      {},
    );
    expect(r.stale).toEqual(["gone.test.ts: lists a sleep it no longer has: x"]);
  });

  it("fails on an entry without a reason, in either list", () => {
    const r = checkSleeps(
      files,
      { "a.test.ts": { ...A, reason: "  " } },
      {
        "b.test.ts": { reason: "", lines: [] },
      },
    );
    expect(r.noReason).toEqual(["a.test.ts", "b.test.ts (wait-loop)"]);
  });

  it("lists wait-loops by line too, and reports bad markers", () => {
    const poll = src(
      "for (;;) {",
      "  if (await cond()) return;",
      "  await new Promise((r) => setTimeout(r, 10)); // wait-loop",
      "}",
    );
    const line = "await new Promise((r) => setTimeout(r, 10));";
    expect(checkSleeps({ "p.ts": poll }, {}, { "p.ts": { reason: "r", lines: [line] } })).toEqual(
      clean,
    );
    expect(checkSleeps({ "p.ts": poll }, {}, {}).over).toEqual([
      `p.ts:3: wait-loop not listed: ${line}`,
    ]);
    const stale = checkSleeps({ "p.ts": "ok();" }, {}, { "p.ts": { reason: "r", lines: [line] } });
    expect(stale.stale).toEqual([`p.ts: lists a wait-loop it no longer has: ${line}`]);
    const bad = checkSleeps({ "p.ts": "x(); // wait-loop" }, {}, {});
    expect(bad.badMarkers).toEqual(["p.ts:1: // wait-loop marks no sleep"]);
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
  const files = Object.fromEntries(
    integrationSources()
      .map((f) => relative(ROOT, f).split("\\").join("/"))
      .filter((f) => f !== LIST) // the list holds the listed code as text
      .map((f) => [f, readFileSync(join(ROOT, f), "utf8")]),
  );
  const DRAG = "apps/desktop/test/integration/app-drag.test.ts";
  const HARNESS = "apps/desktop/test/integration/app-harness.ts";
  const plant = (file: string, code: string) => ({ ...files, [file]: `${files[file]}\n${code}\n` });
  const check = (f: Record<string, string>) => checkSleeps(f, SLEEP_OPT_OUTS, WAIT_LOOPS);

  it("have no sleeps beyond the listed opt-outs (and the lists are current)", () => {
    expect(Object.keys(files).length).toBeGreaterThan(10);
    expect(check(files)).toEqual({ over: [], stale: [], noReason: [], badMarkers: [] });
  });

  it("mutation: a planted sleep fails, naming the file", () => {
    expect(
      check(plant(DRAG, "await new Promise((r) => setTimeout(() => r(0), 300));")).over,
    ).toEqual([
      expect.stringMatching(
        /^apps\/desktop\/test\/integration\/app-drag\.test\.ts:\d+: sleep not listed/,
      ),
    ]);
  });

  it("mutation: a marked 2000 ms sleep outside a loop fails", () => {
    const r = check(plant(DRAG, "await new Promise((r) => setTimeout(r, 2000)); // wait-loop"));
    expect(r.badMarkers).toEqual([
      expect.stringMatching(/app-drag\.test\.ts:\d+: .*not in a loop/),
    ]);
    expect(r.over).toHaveLength(1);
  });

  it("mutation: a timers/promises helper added to the harness fails in the harness", () => {
    const r = check(
      plant(
        HARNESS,
        'import { setTimeout as pause } from "node:timers/promises";\nawait pause(100);',
      ),
    );
    expect(r.over.every((o) => o.startsWith(HARNESS))).toBe(true);
    expect(r.over).toHaveLength(2);
  });

  it("mutation: a harness helper over two lines makes every test's call a sleep", () => {
    const helper = "export const nap = (ms: number) =>\n  new Promise((r) => setTimeout(r, ms));";
    const withCall = plant(DRAG, 'import { nap } from "./app-harness.js";\nawait nap(5);');
    const r = check({ ...withCall, [HARNESS]: `${files[HARNESS]}\n${helper}\n` });
    expect(r.over).toEqual([
      expect.stringMatching(
        /^apps\/desktop\/test\/integration\/app-drag\.test\.ts:\d+: sleep not listed: await nap\(5\);/,
      ),
      expect.stringMatching(
        /^apps\/desktop\/test\/integration\/app-harness\.ts:\d+: sleep not listed/,
      ),
    ]);
  });
});
