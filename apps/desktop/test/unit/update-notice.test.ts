import { expect, it } from "vitest";
import { checkAnswerText, updateBadgeText } from "../../src/shared/update-notice.js";

it("names the version found", () => {
  const words = "Verified release 0.60.0 is available";
  expect(updateBadgeText({ version: "0.60.0", url: "" })).toBe(words);
  const found = {
    tag: "v0.60.0",
    commit: "",
    name: "",
    bytes: 1,
    sha256: "",
    platform: "",
    url: "",
  };
  expect(checkAnswerText({ kind: "verified", arch: "x64", ...found })).toBe(words);
});

it("promises neither that this is the newest release nor that a failed check found none", () => {
  const failed = "Couldn't check for updates; try again later";
  expect(checkAnswerText({ kind: "current" })).toBe("No newer verified release found");
  expect(checkAnswerText({ kind: "unavailable" })).toBe(failed);
  expect(checkAnswerText({ kind: "rate-limited", retryAt: 1 })).toBe(failed);
  expect(checkAnswerText({ kind: "unsupported" })).toMatch(/can't check/);
  expect(checkAnswerText({ kind: "cancelled" })).toBeUndefined();
});
