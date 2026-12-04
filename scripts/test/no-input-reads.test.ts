/**
 * No read of the app straight after raw input without a wait for the effect (issue #149). Rules
 * in input-read-scan.ts.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findInputReads } from "./input-read-scan.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const INTEGRATION = join(ROOT, "apps", "desktop", "test", "integration");
const src = (...lines: string[]) => lines.join("\n");
const lines = (text: string) => findInputReads(text).map((r) => r.line);

describe("findInputReads", () => {
  it("finds a read straight after raw input, naming both lines", () => {
    const s = src(
      "it('x', async () => {",
      "  a.input({ type: 'mouseMove', x: 1, y: 2 });",
      "  expect(await a.ui('window.__hovered')).toBe(true);",
      "});",
    );
    expect(findInputReads(s)).toEqual([{ line: 3, after: 2 }]);
  });

  it("an awaited wait between them is the fix: settle, waitFor, expectChange's promise", () => {
    for (const wait of [
      "await a.settle();",
      "await a.whenSettled();",
      "await a.waitFor('window.__hovered', { label: 'hovered' });",
      "await done;",
      "await vi.waitFor(async () => expect(await a.ui('x')).toBe(1), { timeout: INPUT_WAIT_MS });",
    ])
      expect(
        lines(
          src("  a.input({ type: 'mouseMove', x: 1, y: 2 });", `  ${wait}`, "  await a.ui('x');"),
        ),
        wait,
      ).toEqual([]);
  });

  it("the drag phases are raw input; an awaited drag is a wait", () => {
    expect(lines(src("a.press([1, 2]);", "await a.ui('x');"))).toEqual([2]);
    expect(lines(src("a.moveHeld([3, 4], { steps: 2 });", "await a.ui('x');"))).toEqual([2]);
    expect(lines(src("a.release([3, 4]);", "const png = await a.capture();"))).toEqual([2]);
    expect(
      lines(
        src(
          "a.input({ type: 'mouseMove', x: 1, y: 2 });",
          "await a.drag([1, 2], [3, 4]);",
          "await a.ui('x');",
        ),
      ),
    ).toEqual([]);
  });

  it("press and typeText are not raw input: the harness orders a read after them", () => {
    expect(lines(src("press(a, 'Enter');", "await a.ui('x');"))).toEqual([]);
    expect(lines(src("typeText(a, '12');", "await a.ui('x');"))).toEqual([]);
  });

  it("reads of what is not the page count too: pixels, the clipboard, the title, files", () => {
    for (const read of [
      "await a.capture();",
      "await a.clipboardText();",
      "await a.title();",
      "readFileSync(f, 'utf8');",
    ])
      expect(lines(src("a.input({ type: 'mouseUp', x: 1, y: 2 });", read)), read).toEqual([2]);
  });

  it("a marker with a reason right above the read allows it; one without a reason does not", () => {
    const marked = src(
      "a.input({ type: 'mouseMove', x: 1, y: 1 });",
      "// input-read: the move only takes the pointer away; this sets the focus",
      "await a.ui('el.focus()');",
    );
    expect(lines(marked)).toEqual([]);
    expect(
      lines(marked.replace(" the move only takes the pointer away; this sets the focus", "")),
    ).toEqual([3]);
  });

  it("follows the file's own helpers: one that sends input, one that reads, one that waits", () => {
    const s = src(
      "const click = ([x, y]) => {",
      "  a.input({ type: 'mouseDown', x, y });",
      "  a.input({ type: 'mouseUp', x, y });",
      "};",
      "const value = () => a.ui('v');",
      "const scrubBy = async (at) => {",
      "  a.press(at);",
      "  a.release(at);",
      "  await a.settle();",
      "};",
      "it('x', async () => {",
      "  click([1, 2]);",
      "  expect(await value()).toBe(1);", // 13
      "  click([1, 2]);",
      "  await scrubBy([1, 2]);",
      "  expect(await value()).toBe(2);",
      "});",
    );
    expect(lines(s)).toEqual([13]);
  });

  it("watches past a loop or a branch the input ran in, not past the test it ran in", () => {
    const loop = src(
      "it('x', async () => {",
      "  for (const p of path) {",
      "    a.input({ type: 'mouseMove', x: p[0], y: p[1] });",
      "  }",
      "  expect(await a.ui('x')).toBe(1);",
      "});",
    );
    expect(lines(loop)).toEqual([5]);
    const tests = src(
      "it('x', async () => {",
      "  a.input({ type: 'mouseMove', x: 1, y: 2 });",
      "});",
      "it('y', async () => {",
      "  expect(await a.ui('x')).toBe(1);",
      "});",
    );
    expect(lines(tests)).toEqual([]);
  });

  it("mutation: taking the wait out of a waiting test reports the read", () => {
    const ok = src(
      "a.input({ type: 'mouseMove', x: 1, y: 2 });",
      "await a.settle();",
      "expect(await a.ui('x')).toBe(1);",
    );
    expect(lines(ok)).toEqual([]);
    expect(lines(ok.replace("await a.settle();", "// (no wait)"))).toEqual([3]);
  });
});

describe("the real-window tests", () => {
  const files = readdirSync(INTEGRATION).filter((f) => f.endsWith(".ts"));

  it("read the app after raw input only after a wait for the effect, or under a marker", () => {
    const bad = files.flatMap((f) =>
      findInputReads(readFileSync(join(INTEGRATION, f), "utf8")).map(
        (r) => `apps/desktop/test/integration/${f}:${r.line} (after the input at ${r.after})`,
      ),
    );
    expect(
      bad,
      "wait for the effect (settle, waitFor, expectChange), or mark it `// input-read: <reason>`",
    ).toEqual([]);
  });

  it("mutation: a planted read after raw input fails, naming the file", () => {
    const f = join(INTEGRATION, "app-shell.test.ts");
    const text = readFileSync(f, "utf8");
    const planted = `${text}\nit("planted", async () => {\n  app?.input({ type: "mouseMove", x: 1, y: 1 });\n  await app?.ui("1");\n});\n`;
    const at = planted.split("\n").length - 2;
    expect(findInputReads(planted).map((r) => r.line)).toEqual([
      ...findInputReads(text).map((r) => r.line),
      at,
    ]);
  });
});
