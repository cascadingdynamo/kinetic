import { describe, expect, it } from "vitest";
import { FILE_NAME_MAX, fileNameFits } from "../../src/shared/file-name.js";
import {
  BUILD_RANDOM_LENGTH,
  buildFolderName,
  freeName,
  projectNameProblem,
} from "../../src/shared/templates/index.js";

describe("projectNameProblem", () => {
  it.each([
    ["", "empty"],
    ["   ", "empty"],
    ["a:b", "badChars"],
    ["a/b", "badChars"],
    ["a\\b", "badChars"],
    ["a?b", "badChars"],
    ["a<b", "badChars"],
    ["a>b", "badChars"],
    ['a"b', "badChars"],
    ["a|b", "badChars"],
    ["a*b", "badChars"],
    ["a\u0001b", "badChars"],
    ["name.", "trailing"],
    ["name ", "trailing"],
    ["con", "reserved"],
    ["CON", "reserved"],
    ["nul.txt", "reserved"],
    ["COM1", "reserved"],
    ["lpt9", "reserved"],
    ["a".repeat(101), "tooLong"],
    // #215: the build folder `.<name>.creating-<12 hex>` must fit 255 UTF-8 bytes
    ["汉".repeat(78), "tooLong"], // 234 bytes + 23
    ["😀".repeat(59), "tooLong"], // 236 bytes + 23
    ["汉".repeat(100), "tooLong"], // 100 characters, 300 bytes
  ] as const)("%j → %s", (name, problem) => {
    expect(projectNameProblem(name)).toBe(problem);
  });

  it.each([
    "My video",
    "Kinetic ünïcode",
    "console",
    "com10",
    "a".repeat(100),
    "Conference.v2",
    "é".repeat(100), // 200 bytes
    "汉".repeat(77), // 231 bytes + 23 = 254
    "😀".repeat(58), // 232 bytes + 23 = 255
  ])("%j is fine", (name) => {
    expect(projectNameProblem(name)).toBeNull();
  });
});

describe("projectNameProblem: names that become folders", () => {
  const random = "0".repeat(BUILD_RANDOM_LENGTH);
  const samples = ["a", "é", "汉", "😀", "\u0301"];

  it("every accepted name has a build folder that fits a file name, wherever it is cut", () => {
    for (const ch of samples) {
      for (let n = 1; n <= 260; n++) {
        const name = `x${ch.repeat(n)}`;
        const fits = fileNameFits(buildFolderName(name, random));
        const problem = projectNameProblem(name);
        if (problem === null) expect(fits).toBe(true);
        if (!fits) expect(problem).toBe("tooLong");
      }
    }
  });

  it("a build folder that fits in UTF-8 bytes also fits Windows' 255 UTF-16 units", () => {
    for (const ch of samples) {
      for (let n = 1; n <= 260; n++) {
        const folder = buildFolderName(`x${ch.repeat(n)}`, random);
        if (fileNameFits(folder)) expect(folder.length).toBeLessThanOrEqual(FILE_NAME_MAX);
      }
    }
  });
});

describe("freeName", () => {
  it("gives the base when it is free", () => {
    expect(freeName("Untitled", new Set())).toBe("Untitled");
  });

  it("gives the next free number, comparing case-insensitively", () => {
    expect(freeName("Untitled", new Set(["untitled", "Untitled 2"]))).toBe("Untitled 3");
    expect(freeName("Example", new Set(["EXAMPLE", "example 3"]))).toBe("Example 2");
  });
});
