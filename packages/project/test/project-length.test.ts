/**
 * The project's length (#273, owner 2026-12-06): `settings.durationFrames` is a frame count (a set
 * length) or "fit" (Match length to final clip). v2 files keep their count, so no project changes
 * length on upgrade. A set length rescales with the frame rate (#107); "fit" stays "fit" and
 * follows the clips. Only a set length can end before a clip.
 */
import { BUILTIN_MODIFIERS, FIT_TO_CLIPS, projectLength } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import { type ProjectDoc, updateSettings, validateProject } from "../src/index.js";
import { clip, minimal, registry } from "./fixtures.js";
import { describeOperation } from "./operation-kit.js";

type Obj = Record<string, unknown>;
const settingsOf = (d: ProjectDoc) => d.settings as Obj;

/** `minimal()` with a length of `length` and one clip from 10 for 30 frames. */
function doc(length: unknown): ProjectDoc {
  const d = minimal() as ProjectDoc;
  (d.settings as Obj).durationFrames = length;
  ((d.tracks as Obj[])[0] as Obj).clips = [clip("c1", 10, 30)];
  return d;
}
const codes = (d: ProjectDoc) =>
  validateProject(d, registry, BUILTIN_MODIFIERS).problems.map((p) => p.code);

describe("the project's length in the format", () => {
  it('takes "fit" or a whole number of frames, nothing else', () => {
    expect(codes(doc(FIT_TO_CLIPS))).toEqual([]);
    expect(codes(doc(300))).toEqual([]);
    expect(codes(doc("long")).length).toBeGreaterThan(0);
    expect(codes(doc(0)).length).toBeGreaterThan(0);
  });
  it("only a set length can end before a clip", () => {
    expect(codes(doc(20))).toContain("clip-out-of-range");
    expect(codes(doc(FIT_TO_CLIPS))).not.toContain("clip-out-of-range");
    expect(projectLength(doc(FIT_TO_CLIPS))).toBe(40);
  });
});

describeOperation(updateSettings, {
  applies: [
    {
      name: 'Match length to final clip: "fit"; undo puts the set length back',
      doc: () => doc(300),
      payload: { durationFrames: FIT_TO_CLIPS },
      check: (after) => expect(settingsOf(after).durationFrames).toBe(FIT_TO_CLIPS),
    },
    {
      name: "a set length again",
      doc: () => doc(FIT_TO_CLIPS),
      payload: { durationFrames: 90 },
      check: (after) => expect(settingsOf(after).durationFrames).toBe(90),
    },
    {
      name: 'a new frame rate: "fit" stays "fit", the clips rescale',
      doc: () => doc(FIT_TO_CLIPS),
      payload: { fps: 60 },
      check: (after) => {
        expect(settingsOf(after).durationFrames).toBe(FIT_TO_CLIPS);
        expect(projectLength(after)).toBe(80);
      },
    },
    {
      name: "a new frame rate: a set length rescales",
      doc: () => doc(300),
      payload: { fps: 60 },
      check: (after) => expect(settingsOf(after).durationFrames).toBe(600),
    },
  ],
  refuses: [
    {
      name: "a length that is neither a frame count nor fit",
      doc: () => doc(300),
      payload: { durationFrames: "long" } as never,
    },
  ],
});
