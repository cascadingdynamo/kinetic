import { describe, expect, it } from "vitest";
import { freeName, projectNameProblem } from "../../src/shared/templates/index.js";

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
  ] as const)("%j → %s", (name, problem) => {
    expect(projectNameProblem(name)).toBe(problem);
  });

  it.each(["My video", "Kinetic ünïcode", "console", "com10", "a".repeat(100), "Conference.v2"])(
    "%j is fine",
    (name) => {
      expect(projectNameProblem(name)).toBeNull();
    },
  );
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
