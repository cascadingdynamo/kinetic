/** A video size in words comes from the strings table (never the user's own text). */
import { describe, expect, it } from "vitest";
import { sizeText } from "../../src/ui/size-text.js";

describe("sizeText", () => {
  it("says the size with its aspect, a vertical frame, and a size with no ratio", () => {
    expect(sizeText(1920, 1080)).toBe("1920 × 1080 px, 16:9");
    expect(sizeText(1080, 1920)).toBe("1080 × 1920 px, 9:16 Vertical");
    expect(sizeText(0, 0)).toBe("0 × 0 px");
  });
});
