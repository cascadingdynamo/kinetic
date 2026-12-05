/**
 * Real-window tests click an element only through the harness's `clickOn` (raw-click-scan.ts says why).
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findRawClicks, RAW_CLICK_FILES } from "./raw-click-scan.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const INTEGRATION = join(ROOT, "apps", "desktop", "test", "integration");
const src = (...lines: string[]) => lines.join("\n");

describe("findRawClicks", () => {
  it("finds a hand-made press, over one line or several (reported at its type line)", () => {
    const s = src(
      "it('x', () => {",
      '  a.input({ type: "mouseDown", x, y, button: "left", clickCount: 1 });',
      "  a.input({",
      "    type: 'mouseDown',",
      "    x,",
      "  });",
      "});",
    );
    expect(findRawClicks(s)).toEqual([2, 4]);
  });

  it("a marker covers the presses under it, through a for loop; one without a reason covers nothing", () => {
    const covered = src(
      "  // raw-click: a double click at a divider",
      "  for (const clickCount of [1, 2]) {",
      '    a.input({ type: "mouseDown", x, y, button: "left", clickCount });',
      "  }",
    );
    expect(findRawClicks(covered)).toEqual([]);
    // mutation: without the marker the press is reported
    expect(
      findRawClicks(covered.replace("// raw-click: a double click at a divider", "// x")),
    ).toEqual([3]);
    expect(
      findRawClicks(src("  // raw-click:", '  a.input({ type: "mouseDown", x, y });')),
    ).toEqual([2]);
  });

  it("a marker stops at the first other line", () => {
    expect(
      findRawClicks(
        src(
          "  // raw-click: the press that starts a drag",
          "  await a.settle();",
          '  a.input({ type: "mouseDown", x, y });',
        ),
      ),
    ).toEqual([3]);
  });

  it("clickOn calls, moves and releases are not presses", () => {
    expect(
      findRawClicks(
        src(
          'await clickOn(a, "#ok");',
          'a.input({ type: "mouseMove", x, y });',
          'a.input({ type: "mouseUp", x, y });',
        ),
      ),
    ).toEqual([]);
  });
});

describe("the real-window tests", () => {
  it("click only through clickOn, or under a raw-click marker", () => {
    const bad: string[] = [];
    for (const name of readdirSync(INTEGRATION)) {
      if (!name.endsWith(".ts") || RAW_CLICK_FILES.has(name)) continue;
      const text = readFileSync(join(INTEGRATION, name), "utf8");
      for (const line of findRawClicks(text))
        bad.push(`apps/desktop/test/integration/${name}:${line}`);
    }
    expect(bad, "use clickOn() from app-harness.ts, or mark it `// raw-click: <reason>`").toEqual(
      [],
    );
  });
});
