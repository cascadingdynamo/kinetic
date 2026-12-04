/**
 * Real-window tests press keys only through the harness's `press` (raw-key-scan.ts says why).
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findRawKeys, RAW_KEY_FILES } from "./raw-key-scan.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const INTEGRATION = join(ROOT, "apps", "desktop", "test", "integration");
const src = (...lines: string[]) => lines.join("\n");

describe("findRawKeys", () => {
  it("finds a hand-made press: keyDown, char and keyUp", () => {
    const s = src(
      "it('x', () => {",
      '  a.input({ type: "keyDown", keyCode: "Return" });',
      '  a.input({ type: "char", keyCode: "\\r" });',
      "  a.input({ type: 'keyUp', keyCode: 'Return' });",
      "});",
    );
    expect(findRawKeys(s)).toEqual([2, 3, 4]);
  });

  it("a marker covers the key lines under it, through a for loop", () => {
    const s = src(
      "  // raw-key: a held key, its auto-repeats, then its keyup",
      '  a.input({ type: "keyDown", keyCode: "Right" });',
      "  for (let i = 0; i < 4; i++)",
      '    a.input({ type: "keyDown", keyCode: "Right", modifiers: ["isautorepeat"] });',
      '  a.input({ type: "keyUp", keyCode: "Right" });',
    );
    expect(findRawKeys(s)).toEqual([]);
  });

  it("a marker stops at the first other line; one without a reason counts for nothing", () => {
    expect(
      findRawKeys(
        src(
          "  // raw-key: Escape mid-drag",
          "  await a.settle();",
          '  a.input({ type: "keyDown", keyCode: "Escape" });',
        ),
      ),
    ).toEqual([3]);
    expect(
      findRawKeys(src("  // raw-key:", '  a.input({ type: "keyDown", keyCode: "Escape" });')),
    ).toEqual([2]);
  });

  it("mutation: taking the marker away from a covered block reports every line", () => {
    const covered = src(
      "  // raw-key: a held key",
      '  a.input({ type: "keyDown", keyCode: "Delete" });',
      '  a.input({ type: "keyUp", keyCode: "Delete" });',
    );
    expect(findRawKeys(covered)).toEqual([]);
    expect(findRawKeys(covered.replace("// raw-key: a held key", "// a held key"))).toEqual([2, 3]);
  });

  it("press calls and mouse input are not key literals", () => {
    expect(
      findRawKeys(
        src('press(a, "Enter");', 'a.input({ type: "mouseDown", x: 1, y: 2, button: "left" });'),
      ),
    ).toEqual([]);
  });
});

describe("findRawKeys: literals over several lines, and types not written out", () => {
  it("a literal over several lines is one statement, found at its first line", () => {
    const s = src(
      "it('x', () => {",
      "  a.input({",
      '    type: "keyDown",',
      '    keyCode: "Escape",',
      "  });",
      "});",
    );
    expect(findRawKeys(s)).toEqual([2]);
  });

  it("a marker above a literal over several lines covers it", () => {
    const s = src(
      "  // raw-key: Escape mid-drag",
      "  a.input({",
      '    type: "keyDown",',
      '    keyCode: "Escape",',
      "  });",
      "  a.input({",
      '    type: "keyUp",',
      '    keyCode: "Escape",',
      "  });",
    );
    expect(findRawKeys(s)).toEqual([]);
    // mutation: without the marker, both statements are reported
    expect(findRawKeys(s.replace("// raw-key: Escape mid-drag", "// Escape mid-drag"))).toEqual([
      2, 6,
    ]);
  });

  it("finds a key event whose type is not written out: only key events carry a keyCode", () => {
    expect(findRawKeys('for (const type of kinds) a.input({ type, keyCode: "G" });')).toEqual([1]);
    expect(findRawKeys('a.input({ keyCode: "G", type: down ? "keyDown" : "keyUp" });')).toEqual([
      1,
    ]);
    expect(findRawKeys('a.input({ type: "rawKeyDown", keyCode: "G" });')).toEqual([1]);
    expect(findRawKeys("const ev = {\n  type: t,\n  keyCode: k,\n};")).toEqual([1]);
  });

  it("a parameter typed keyCode and mouse input are not key events; in-page text is read too", () => {
    expect(
      findRawKeys(
        src(
          "const key = (keyCode: string, type: Kind) => press(app, keyCode);",
          'a.input({ type: "mouseDown", x: 1, y: 2, button: "left" });',
          "a.input({ type, x: 1, y: 2 });",
          'const text = `{ type: "keyDown" }`; // in-page text counts too',
        ),
      ),
    ).toEqual([4]);
  });
});

describe("the real-window tests", () => {
  it("send keys only through press, or under a raw-key marker", () => {
    const bad: string[] = [];
    for (const name of readdirSync(INTEGRATION)) {
      if (!name.endsWith(".ts") || RAW_KEY_FILES.has(name)) continue;
      const text = readFileSync(join(INTEGRATION, name), "utf8");
      for (const line of findRawKeys(text))
        bad.push(`apps/desktop/test/integration/${name}:${line}`);
    }
    expect(bad, "use press() from app-harness.ts, or mark it `// raw-key: <reason>`").toEqual([]);
  });
});
