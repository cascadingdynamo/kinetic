/**
 * Format v3 (ADR 0014): a clip's content time. `offset` (whole frames ≥ 0, absent = 0) on every
 * clip, `contentLength` (whole frames ≥ 1, absent = offset + duration) and `seed` (a non-empty
 * string, absent = the clip's id) on visual clips, and what code time they give.
 */
import { BUILTIN_MODIFIERS, contentTime, resolveFrame } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import { exampleProject, type Problem, validateProject } from "../src/index.js";
import {
  migrate as v0192Migrate,
  readOnlyOf as v0192ReadOnlyOf,
} from "./fixtures/v0192-read-only.js";
import { clip, minimal, registry } from "./fixtures.js";

type Json = Record<string, unknown>;
const view = (ps: Problem[]) => ps.map((x) => [x.code, x.severity, x.path.join(".")]);

/** `minimal()` with its clip's extra members, and an audio track with one clip. */
function withMembers(visual: Json, audio: Json = {}): Json {
  const j = minimal();
  j.assets = [{ id: "a", type: "audio", path: "a.wav" }];
  ((j.tracks as Json[])[0] as Json).clips = [clip("c1", 10, 30, visual)];
  j.tracks = [
    ...(j.tracks as Json[]),
    {
      id: "t2",
      name: "Sound",
      kind: "audio",
      clips: [{ id: "s1", asset: "a", from: 0, duration: 30, ...audio }],
    },
  ];
  return j;
}
const problemsOf = (j: Json) => view(validateProject(j, registry, BUILTIN_MODIFIERS).problems);

describe("format v3: clip content time", () => {
  it("takes offset, contentLength and seed on a visual clip and offset on an audio clip, and keeps them", () => {
    const j = withMembers({ offset: 12, contentLength: 90, seed: "title" }, { offset: 4 });
    const r = validateProject(j, registry, BUILTIN_MODIFIERS);
    expect(view(r.problems)).toEqual([]);
    expect(r.project?.tracks[0]?.clips[0]).toMatchObject({
      offset: 12,
      contentLength: 90,
      seed: "title",
    });
    expect(r.project?.tracks[1]?.clips[0]).toMatchObject({ offset: 4 });
  });

  it("refuses an offset that is not a whole number of frames ≥ 0", () => {
    for (const offset of [-1, 1.5, "3", null]) {
      expect(problemsOf(withMembers({ offset }))).toEqual([
        ["schema", "error", "tracks.0.clips.0.offset"],
      ]);
      expect(problemsOf(withMembers({}, { offset }))).toEqual([
        ["schema", "error", "tracks.1.clips.0.offset"],
      ]);
    }
  });

  it("refuses a contentLength that is not a whole number of frames ≥ 1", () => {
    for (const contentLength of [0, -3, 2.5, "90"]) {
      expect(problemsOf(withMembers({ contentLength }))).toEqual([
        ["schema", "error", "tracks.0.clips.0.contentLength"],
      ]);
    }
  });

  it("refuses a seed that is not a non-empty string", () => {
    for (const seed of ["", 7, null, ["a"]]) {
      expect(problemsOf(withMembers({ seed }))).toEqual([
        ["schema", "error", "tracks.0.clips.0.seed"],
      ]);
    }
  });

  it("an audio clip has no contentLength or seed: they are kept as unknown members", () => {
    const r = validateProject(
      withMembers({}, { seed: "x", contentLength: 5 }),
      registry,
      BUILTIN_MODIFIERS,
    );
    expect(view(r.problems)).toEqual([]);
    expect(r.project?.tracks[1]?.clips[0]).toMatchObject({ seed: "x", contentLength: 5 });
  });

  it("absent members mean the defaults: code time from the clip's start, its duration, its id", () => {
    expect(contentTime({ from: 10, duration: 30 }, 10)).toEqual({
      clipFrame: 0,
      clipDuration: 30,
      progress: 0,
    });
    expect(contentTime({ from: 10, duration: 30, offset: 0 }, 25)).toEqual(
      contentTime({ from: 10, duration: 30 }, 25),
    );
    const list = resolveFrame(withMembers({}) as never, registry, 10);
    expect(list.items[0]).toMatchObject({ clipId: "c1", seed: "c1" });
  });

  it("offset shifts code time; contentLength is clipDuration; seed seeds time.random", () => {
    expect(contentTime({ from: 10, duration: 30, offset: 12 }, 10)).toEqual({
      clipFrame: 12,
      clipDuration: 42,
      progress: 12 / 42,
    });
    expect(contentTime({ from: 10, duration: 30, offset: 12, contentLength: 90 }, 20)).toEqual({
      clipFrame: 22,
      clipDuration: 90,
      progress: 22 / 90,
    });
    const j = withMembers({ offset: 12, seed: "title" });
    const item = resolveFrame(j as never, registry, 10).items[0];
    expect(item).toMatchObject({ seed: "title", time: { frame: 10, clipFrame: 12 } });
  });
});

describe("the shipped app and a format 3 file (review M5)", () => {
  it("v0.19.2 opens it read-only: a newer version, every change refused", () => {
    const v3 = exampleProject();
    expect(v3.schemaVersion).toBe(3);
    const r = v0192Migrate(v3);
    expect("problem" in r && r.problem).toMatchObject({
      code: "newer-version",
      message:
        "schemaVersion 3 is newer than this app reads (version 2). Update Kinetic to edit this project.",
    });
    expect(v0192ReadOnlyOf(v3)).toBe("newer-version");
    // the frozen reader is the real old behaviour: it still reads format 2
    const v2 = { ...v3, schemaVersion: 2 };
    expect(v0192Migrate(v2)).toMatchObject({ fromVersion: 2 });
    expect(v0192ReadOnlyOf(v2)).toBeUndefined();
  });
});
