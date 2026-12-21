import { expect, it } from "vitest";
import { checkAnswerText, updateBadgeText } from "../../src/shared/update-notice.js";

it("names the version found", () => {
  const words = "Verified release 0.60.0 is available";
  expect(updateBadgeText({ version: "0.60.0", bytes: 1 })).toBe(words);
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

it("says how the download goes; aloud, without the percentages", () => {
  const at = { version: "0.60.0", bytes: 1 };
  const running = { ...at, download: { kind: "running", percent: 42 } } as const;
  expect(updateBadgeText(running)).toBe("Downloading release 0.60.0, 42%");
  expect(updateBadgeText(running, false)).toBe("Downloading release 0.60.0");
  expect(updateBadgeText({ ...at, download: { kind: "failed", problem: "connection" } })).toBe(
    "Release 0.60.0 wasn't downloaded",
  );
  expect(updateBadgeText({ ...at, download: { kind: "done" } })).toBe(
    "Release 0.60.0 downloaded and verified",
  );
});

it("promises neither that this is the newest release nor that a failed check found none", () => {
  const failed = "Couldn't check for updates; try again later";
  expect(checkAnswerText({ kind: "current" })).toBe("No newer verified release found");
  expect(checkAnswerText({ kind: "unavailable" })).toBe(failed);
  expect(checkAnswerText({ kind: "rate-limited", retryAt: 1 })).toBe(failed);
  expect(checkAnswerText({ kind: "unsupported" })).toMatch(/can't check/);
  expect(checkAnswerText({ kind: "cancelled" })).toBeUndefined();
});
