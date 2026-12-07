/**
 * The project's length (#273): one resolver, `projectLength`, that every reader uses. A set length
 * is its frame count; "fit" ends where the last clip ends, over every track (audio too); an empty
 * project is 0 frames long.
 */
import { describe, expect, it } from "vitest";
import { FIT_TO_CLIPS, projectLength } from "../src/length.js";

const project = (durationFrames: unknown, tracks: { clips: unknown[] }[] = []) => ({
  settings: { durationFrames },
  tracks,
});

describe("projectLength", () => {
  it("a set length is its frame count, whatever the clips", () => {
    expect(projectLength(project(300, [{ clips: [{ from: 0, duration: 900 }] }]))).toBe(300);
  });
  it("fit: the end of the last clip over every track, audio too", () => {
    expect(
      projectLength(
        project(FIT_TO_CLIPS, [
          {
            clips: [
              { from: 10, duration: 20 },
              { from: 0, duration: 5 },
            ],
          },
          { clips: [{ from: 40, duration: 60 }] },
        ]),
      ),
    ).toBe(100);
  });
  it("fit with no clips is 0; clips without numbers count for nothing", () => {
    expect(projectLength(project(FIT_TO_CLIPS))).toBe(0);
    expect(projectLength(project(FIT_TO_CLIPS, [{ clips: [{ from: "x" }, null] }]))).toBe(0);
  });
  it("anything else (a malformed file) is 0", () => {
    expect(projectLength(project("long"))).toBe(0);
    expect(projectLength(project(1.5))).toBe(0);
    expect(projectLength({ settings: null, tracks: null })).toBe(0);
  });
});
