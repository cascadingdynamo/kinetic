/* biome-ignore-all lint/suspicious/noTemplateCurlyInString: the fixtures hold template syntax as plain text */
/**
 * No vitest poll on its 1 s default in integration tests (issue #26): `vi.waitFor`,
 * `vi.waitUntil` and `expect.poll` must name one of the harness's wait bounds as their timeout.
 * Integration files also keep literal test titles unique and in-page frame polls bounded (#335).
 * Rules in wait-bounds.ts and integration-scan.ts.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { duplicateTests, unboundedFrames } from "./integration-scan.js";
import { findDefaultWaits, waitBounds } from "./wait-bounds.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const INTEGRATION = join(ROOT, "apps", "desktop", "test", "integration");
const BOUNDS = new Set(["INPUT_WAIT_MS", "OPEN_WAIT_MS"]);
const lines = (src: string) => findDefaultWaits(src, BOUNDS).map((f) => f.line);

describe("waitBounds", () => {
  it("reads the harness's exported *_WAIT_MS constants, and nothing else", () => {
    const src = [
      "export const INPUT_WAIT_MS = 10_000;",
      "export const OPEN_WAIT_MS = 20_000;",
      "const LOCAL_WAIT_MS = 5;",
      "export const ANIMATIONS_DONE = `x`;",
    ].join("\n");
    expect([...waitBounds(src)]).toEqual(["INPUT_WAIT_MS", "OPEN_WAIT_MS"]);
  });

  it("finds the bounds the real harness exports", () => {
    const harness = readFileSync(join(INTEGRATION, "app-harness.ts"), "utf8");
    expect(waitBounds(harness)).toEqual(
      new Set([...BOUNDS, "FIRST_FRAME_WAIT_MS", "FRAMES_WAIT_MS"]),
    );
  });
});

describe("findDefaultWaits", () => {
  it("passes a poll bounded by a named bound, on one line or many", () => {
    expect(lines("await vi.waitFor(() => ok(), { timeout: INPUT_WAIT_MS });")).toEqual([]);
    expect(
      lines(
        [
          "await vi.waitFor(",
          "  async () => expect(await a.ui(`f(${x})`)).toBe(true),",
          "  { timeout: OPEN_WAIT_MS, interval: 20 },",
          ");",
        ].join("\n"),
      ),
    ).toEqual([]);
    expect(lines("await expect.poll(() => n(), { timeout: INPUT_WAIT_MS }).toBe(1);")).toEqual([]);
    expect(lines("await vi.waitFor(() => ok(), INPUT_WAIT_MS);")).toEqual([]);
  });

  it("finds a poll on vitest's default (no options, or options without a timeout)", () => {
    expect(lines("await vi.waitFor(() => ok());")).toEqual([1]);
    expect(lines("x;\nawait vi.waitFor(() => ok(),);")).toEqual([2]);
    expect(lines("await vi.waitFor(() => ok(), { interval: 5 });")).toEqual([1]);
    expect(lines("await vi.waitUntil(() => ok());")).toEqual([1]);
    expect(lines("await expect.poll(() => n()).toBe(1);")).toEqual([1]);
  });

  it("finds a timeout written as a number or another name (it says how long, not why)", () => {
    expect(lines("await vi.waitFor(() => ok(), { timeout: 15000 });")).toEqual([1]);
    expect(lines("await vi.waitFor(() => ok(), { timeout: 2 * INPUT_WAIT_MS });")).toEqual([1]);
    expect(lines("await vi.waitFor(() => ok(), { timeout: MY_MS });")).toEqual([1]);
    expect(lines("await vi.waitFor(() => ok(), { timeout });")).toEqual([1]);
    expect(lines("await vi.waitFor(() => ok(), opts);")).toEqual([1]);
    expect(lines("await vi.waitFor(() => ok(), 5000);")).toEqual([1]);
  });

  it("names the problem", () => {
    expect(findDefaultWaits("vi.waitFor(() => 1)", BOUNDS)[0]?.problem).toMatch(
      /1 s default timeout/,
    );
    expect(findDefaultWaits("vi.waitFor(() => 1, { timeout: 500 })", BOUNDS)[0]?.problem).toMatch(
      /not a named wait bound .*timeout: 500/,
    );
  });

  it("finds a poll passed on uncalled, whose bound it cannot check", () => {
    expect(lines("const w = vi.waitFor;\nawait w(() => ok());")).toEqual([1]);
  });

  it("finds a poll reached another way (destructured, aliased, bracketed), whose bound it cannot check", () => {
    expect(lines("const { waitFor } = vi;\nawait waitFor(() => ok());")).toEqual([1]);
    expect(lines("const { waitUntil: w } = vi;")).toEqual([1]);
    expect(lines("const { poll } = expect;")).toEqual([1]);
    expect(lines('import { describe, vi as v } from "vitest";')).toEqual([1]);
    expect(lines("await vi['waitFor'](() => ok(), { timeout: INPUT_WAIT_MS });")).toEqual([1]);
    expect(lines("await expect['poll'](() => n(), { timeout: INPUT_WAIT_MS }).toBe(1);")).toEqual([
      1,
    ]);
    // other destructuring from them is not a poll
    expect(lines("const { fn, spyOn } = vi;")).toEqual([]);
  });

  it("finds options that may change the timeout after naming a bound (a spread, a second timeout)", () => {
    expect(lines("await vi.waitFor(() => ok(), { timeout: INPUT_WAIT_MS, ...o });")).toEqual([1]);
    expect(lines("await vi.waitFor(() => ok(), { ...o, timeout: INPUT_WAIT_MS });")).toEqual([1]);
    expect(
      lines("await vi.waitFor(() => ok(), { timeout: INPUT_WAIT_MS, timeout: 500 });"),
    ).toEqual([1]);
  });

  it("ignores comments and strings, and the harness's own waits", () => {
    expect(lines("// vi.waitFor(() => ok())\n/* expect.poll(x) */")).toEqual([]);
    expect(lines('const s = "vi.waitFor(() => ok())";')).toEqual([]);
    expect(lines("await a.waitFor('x');\nawait app.expectChange('y');")).toEqual([]);
  });

  it("is not thrown off by parentheses and commas inside the callback", () => {
    const src =
      "await vi.waitFor(async () => expect(f(a, (b, c))).toEqual([1, 2]), { timeout: INPUT_WAIT_MS });";
    expect(lines(src)).toEqual([]);
    expect(lines("await vi.waitFor(async () => expect(f(a, (b, c))).toEqual([1, 2]));")).toEqual([
      1,
    ]);
  });
});

describe("integration registration and page waits (#335)", () => {
  it("rejects repeated literal titles, including guarded tests in repeated suites", () => {
    const src = [
      'inWindow("cue", () => { it("draws a ring", fn); });',
      "inWindow(\"cue\", () => { it.skipIf(!enabled())('draws a ring', fn); });",
      '// it("draws a ring", fn)',
      'const page = `it("draws a ring", fn)`;',
      "test.only(`draws a ring`, fn);",
    ].join("\n");
    expect(duplicateTests(src).map((f) => f.line)).toEqual([2, 5]);
  });

  it("finds recursive page waits, even when an adjacent promise has a deadline", () => {
    const src = [
      "new Promise(r => { const poll = () => { if (performance.now() > until) r(null); else requestAnimationFrame(poll); }; poll(); })",
      "new Promise(r => { function look() { if (visible()) r(true); else window.requestAnimationFrame(look); } look(); })",
      "new Promise(r => { const tick = () => { if (ready()) r(1); else requestAnimationFrame(tick); }; tick(); })",
      "const read = `new Promise((resolve) => {",
      "  const loop = () => found() ? resolve(1) : requestAnimationFrame(() => loop());",
      "  loop(); })`;",
    ].join("\n");
    expect(unboundedFrames(src).map((f) => f.line)).toEqual([2, 3, 4]);
  });

  it("allows one-shot frames, frame counters and a bounded clock, not an incidental clock read", () => {
    const src = [
      "new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))",
      "new Promise(r => {let i=0; const f=()=>++i > 4 ? r() : requestAnimationFrame(f); f();})",
      "new Promise(r => {const f=()=>performance.now() - start > 500 ? r(null) : requestAnimationFrame(f); f();})",
      "new Promise(r => {const f=()=>{log(performance.now()); if (visible()) r(); else requestAnimationFrame(f);}; f();})",
    ].join("\n");
    expect(unboundedFrames(src).map((f) => f.line)).toEqual([4]);
  });
});

describe("integration tests", () => {
  const files = readdirSync(INTEGRATION, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts"))
    .map((f) => join(INTEGRATION, f));
  const bounds = waitBounds(readFileSync(join(INTEGRATION, "app-harness.ts"), "utf8"));

  it("have unique test names and bound their in-page frame polls (#335)", () => {
    const found = files.flatMap((f) => {
      const source = readFileSync(f, "utf8");
      return [...duplicateTests(source), ...unboundedFrames(source)].map(
        (w) => `${relative(ROOT, f)}:${w.line}: ${w.problem}`,
      );
    });
    expect(found).toEqual([]);
  });

  it("bound every vitest poll by a named harness wait bound", () => {
    expect(files.length).toBeGreaterThan(10);
    const found = files.flatMap((f) =>
      findDefaultWaits(readFileSync(f, "utf8"), bounds).map(
        (w) => `${relative(ROOT, f).split("\\").join("/")}:${w.line}: ${w.problem}`,
      ),
    );
    expect(found).toEqual([]);
  });

  it("mutation: a planted default-timeout poll fails, naming the file", () => {
    const f = join(INTEGRATION, "app-shell.test.ts");
    const planted = `${readFileSync(f, "utf8")}\nawait vi.waitFor(() => true);\n`;
    const before = findDefaultWaits(readFileSync(f, "utf8"), bounds);
    expect(findDefaultWaits(planted, bounds)).toEqual([
      ...before,
      { line: planted.split("\n").length - 1, problem: expect.stringMatching(/default/) },
    ]);
  });
});
