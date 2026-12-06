import { describe, expect, it } from "vitest";
import { FILE_NAME_MAX, fileNameFits } from "../../src/shared/file-name.js";

describe("fileNameFits (#215)", () => {
  it("counts UTF-8 bytes, not characters", () => {
    expect(FILE_NAME_MAX).toBe(255);
    expect(fileNameFits("a".repeat(255))).toBe(true);
    expect(fileNameFits("a".repeat(256))).toBe(false);
    expect(fileNameFits("é".repeat(127))).toBe(true); // 254 bytes
    expect(fileNameFits("é".repeat(128))).toBe(false); // 256 bytes
    expect(fileNameFits("汉".repeat(85))).toBe(true); // 255 bytes
    expect(fileNameFits("汉".repeat(86))).toBe(false); // 258 bytes, 86 characters
    expect(fileNameFits("😀".repeat(63))).toBe(true); // 252 bytes
    expect(fileNameFits("😀".repeat(64))).toBe(false); // 256 bytes, 128 UTF-16 units
  });

  it("an empty name fits (whether it is allowed is the caller's rule)", () => {
    expect(fileNameFits("")).toBe(true);
  });
});
