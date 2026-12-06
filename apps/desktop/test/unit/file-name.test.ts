import { describe, expect, it } from "vitest";
import { FILE_NAME_MAX, fileNameFits, fitFileName } from "../../src/shared/file-name.js";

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

describe("fitFileName (#257)", () => {
  it("keeps the name whole when name and suffix fit", () => {
    expect(fitFileName("video.mp4", ".tmp")).toBe("video.mp4.tmp");
    expect(fitFileName("a".repeat(251), ".tmp")).toBe(`${"a".repeat(251)}.tmp`);
  });

  it("cuts the name, never the suffix, so the whole fits", () => {
    expect(fitFileName("a".repeat(252), ".tmp")).toBe(`${"a".repeat(251)}.tmp`);
    expect(fitFileName("a".repeat(255), ".1234.tmp")).toBe(`${"a".repeat(246)}.1234.tmp`);
  });

  it("cuts only between whole characters, never inside one", () => {
    for (const ch of ["é", "汉", "😀"])
      for (let n = 60; n <= 260; n += 7) {
        const got = fitFileName(ch.repeat(n), ".1234.tmp");
        expect(fileNameFits(got)).toBe(true);
        expect(got.endsWith(".1234.tmp")).toBe(true);
        const kept = got.slice(0, -".1234.tmp".length);
        expect(kept).toBe(ch.repeat([...kept].length)); // whole characters only
      }
  });
});
