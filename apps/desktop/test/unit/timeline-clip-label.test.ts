/**
 * A Timeline clip's accessible name (panels/timeline/clip-label.ts, review I5): its name, its
 * track, where it starts and ends in the time format, and Off and Locked when they apply, so
 * two clips with the same name sound different and a screen reader hears what a sighted user sees.
 */
import { describe, expect, it } from "vitest";
import { clipLabel } from "../../src/ui/panels/timeline/clip-label.js";

const base = { name: "Title", track: "Main", from: 30, end: 90, enabled: true, locked: false };

describe("a Timeline clip's accessible name", () => {
  it("says its name, track, start and end", () => {
    expect(clipLabel(base, 30, "frames")).toBe("Title, Main, 30 to 90");
    expect(clipLabel(base, 30, "seconds")).toBe("Title, Main, 1.00s to 3.00s");
  });
  it("adds off and locked when they apply", () => {
    expect(clipLabel({ ...base, enabled: false }, 30, "frames")).toBe("Title, Main, 30 to 90, Off");
    expect(clipLabel({ ...base, locked: true }, 30, "frames")).toBe(
      "Title, Main, 30 to 90, Locked",
    );
    expect(clipLabel({ ...base, enabled: false, locked: true }, 30, "frames")).toBe(
      "Title, Main, 30 to 90, Off, Locked",
    );
  });
});
