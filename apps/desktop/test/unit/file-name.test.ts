import { describe, expect, it } from "vitest";
import { copyName, FILE_NAME_MAX, fileNameFits, fitFileName } from "../../src/shared/file-name.js";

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

describe("copyName", () => {
  it.each([
    ["photo.jpg", "photo.jpg"],
    ["Mein Foto (1).jpeg", "Mein Foto (1).jpeg"],
    ["日本.png", "日本.png"],
    ["a:b?c.png", "a_b_c.png"],
    ["a\\b.png", "a_b.png"],
    ["line\nbreak.png", "line_break.png"],
    ["NUL.png", "_NUL.png"],
    ["com1", "_com1"],
    ["photo.png. ", "photo.png"],
    ["...", "file"],
    ["pack.asar", "pack-asar"],
    ["pack.ASAR.", "pack-ASAR"],
    ["e\u0301.png", "\u00e9.png"],
    ["\ud800.png", "\ufffd.png"],
    [".hidden", ".hidden"],
  ])("%j becomes %j", (name, copy) => {
    expect(copyName(name)).toBe(copy);
  });

  it("numbers before the ending, and cuts a long name before both", () => {
    expect(copyName("photo.jpg", 2)).toBe("photo-2.jpg");
    expect(copyName("README", 3)).toBe("README-3");
    const long = copyName(`${"é".repeat(200)}.jpeg`, 12);
    expect(long).toMatch(/é-12\.jpeg$/);
    expect(fileNameFits(long)).toBe(true);
  });
});
