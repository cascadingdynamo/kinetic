/**
 * The window's own background (shown before the page paints, and in areas a resize exposes
 * before a repaint) is the page's --k-bg, so a retheme of tokens.css can't leave it behind.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { WINDOW_BACKGROUND } from "../../src/main/window-background.js";
import { stripComments, UI_DIR, uiFiles } from "./look-scan.js";

describe("window background", () => {
  it("equals --k-bg in tokens.css", () => {
    const css = readFileSync(join(UI_DIR, "look", "tokens.css"), "utf8");
    const bg = /--k-bg:\s*(#[0-9a-f]{3,8})\s*;/i.exec(css)?.[1];
    expect(bg).toBeDefined();
    expect(WINDOW_BACKGROUND.toLowerCase()).toBe(bg?.toLowerCase());
  });

  it("is the only background colour main gives a window", () => {
    const src = readFileSync(join(UI_DIR, "..", "main", "ui-window.ts"), "utf8");
    expect(src).toMatch(/backgroundColor:\s*WINDOW_BACKGROUND\b/);
    expect(src).not.toMatch(/backgroundColor:\s*["'`]/);
  });

  it("is the only background colour any main file gives a window, by option or by call", () => {
    const main = join(UI_DIR, "..", "main");
    const found = uiFiles(/\.[mc]?ts$/, main).flatMap((file) =>
      stripComments(readFileSync(file, "utf8"), "ts")
        .split("\n")
        .flatMap((line, i) =>
          [...line.matchAll(/\b(?:set)?backgroundColor\b\s*(?::|\()?\s*([^,)}\s]*)/gi)]
            .filter((m) => m[1] !== "WINDOW_BACKGROUND")
            .map(() => `${file.slice(main.length + 1)}:${i + 1}: ${line.trim()}`),
        ),
    );
    expect(found).toEqual([]);
  });
});
