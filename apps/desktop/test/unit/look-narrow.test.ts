/**
 * The narrow width is one value (review m5). Container query conditions can't read a token, so
 * the kit's narrow rule (kit.css: a field's name stacks over its box) and the Inspector's own
 * (inspector.css: its rows do the same) each write the width out. They must agree, or a row and
 * the field in it would stack at different panel widths.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { stripComments, UI_DIR } from "./look-scan.js";

const widths = (file: string): string[] =>
  [
    ...stripComments(readFileSync(join(UI_DIR, file), "utf8"), "css").matchAll(
      /@container\s*\(\s*max-width:\s*([^)]+?)\s*\)/g,
    ),
  ].map((m) => m[1] ?? "");

describe("the narrow width", () => {
  it("the Inspector's rows stack at the kit's narrow width", () => {
    const kit = widths(join("look", "kit.css"));
    expect(kit).toHaveLength(1);
    const inspector = widths(join("panels", "inspector", "inspector.css"));
    expect(inspector.length).toBeGreaterThan(0);
    expect(new Set(inspector)).toEqual(new Set(kit));
  });
});
