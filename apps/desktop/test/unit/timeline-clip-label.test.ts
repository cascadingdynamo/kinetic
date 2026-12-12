/**
 * A Timeline clip's accessible name (panels/timeline/clip-label.ts, review I5): its name, its
 * track, where it starts and ends in the time format, its colour label, Grouped, and Off and Locked when they apply, so
 * two clips with the same name sound different and a screen reader hears what a sighted user sees.
 */
import { CLIP_LABELS } from "@kinetic/project";
import { describe, expect, it } from "vitest";
import { labelName } from "../../src/ui/editing/label-names.js";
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
      "Title, Main, 30 to 90, Off and Locked",
    );
  });
  it("says its colour label and that it is grouped (Task 37), before Off and Locked", () => {
    expect(clipLabel({ ...base, label: "teal" }, 30, "frames")).toBe("Title, Main, 30 to 90, Teal");
    expect(clipLabel({ ...base, grouped: true }, 30, "frames")).toBe(
      "Title, Main, 30 to 90, Grouped",
    );
    expect(
      clipLabel(
        { ...base, label: "gray", grouped: true, enabled: false, locked: true },
        30,
        "frames",
      ),
    ).toBe("Title, Main, 30 to 90, Gray, Grouped, Off and Locked");
  });
});

describe("the colour labels' names", () => {
  it("each label of the project's list has its own name, in the list's order", () => {
    expect(CLIP_LABELS.map(labelName)).toEqual([
      "Red",
      "Orange",
      "Yellow",
      "Green",
      "Teal",
      "Blue",
      "Purple",
      "Pink",
      "Gray",
    ]);
  });
});
