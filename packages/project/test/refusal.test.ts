/**
 * One refusal shape (Task 47): every refused operation gives a `Refusal { code, message, field?,
 * accepted? }`. A `validate` or `check` that still answers a string is wrapped as `<type>.refused`.
 * The shared helpers name what would be accepted: a missing clip or track lists the candidates,
 * an overlap names the nearest free start, and a payload of the wrong shape names every issue
 * once, without repeating the field's name.
 */
import { BUILTIN_COMPONENTS, say } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  applyBatch,
  applyOperation,
  asRefusal,
  createOperationContext,
  exampleProject,
  type OperationCall,
  type ProjectDoc,
  schemaRefusal,
} from "../src/index.js";

const ctx = () => createOperationContext(BUILTIN_COMPONENTS);
const run = (call: OperationCall, doc: ProjectDoc = exampleProject()) => {
  const r = applyOperation(doc, call, ctx());
  if (!("problem" in r)) throw new Error("accepted");
  return r;
};

describe("asRefusal", () => {
  it("wraps a plain reason as <type>.refused and keeps a Refusal as it is", () => {
    expect(asRefusal("moveClip", say`No.`)).toEqual({ code: "moveClip.refused", message: "No." });
    const r = { code: "clip.notFound", message: say`x`, field: "clip" };
    expect(asRefusal("moveClip", r)).toBe(r);
  });
});

describe("every refusal carries the shape", () => {
  it("the problem text is the refusal's message, and an unknown operation has a code", () => {
    const r = run({ type: "deleteClip", payload: {} });
    expect(r.refusal).toMatchObject({ code: "operation.unknown" });
    expect(r.problem).toBe(r.refusal.message);
  });

  it("a batch keeps the call's own refusal beside its index", () => {
    const r = applyBatch(
      exampleProject(),
      [
        { type: "moveClip", payload: { clip: "box", from: 150 } },
        { type: "removeClip", payload: { clip: "nope" } },
      ],
      ctx(),
    );
    expect(r).toMatchObject({
      at: { index: 1 },
      refusal: { code: "clip.notFound", field: "clip" },
    });
  });
});

describe("a missing clip or track names the candidates", () => {
  it("lists the clips by track", () => {
    const r = run({ type: "removeClip", payload: { clip: "titel" } });
    expect(r.refusal).toMatchObject({ code: "clip.notFound", field: "clip" });
    expect(r.problem).toBe(
      'There is no clip "titel". Clips on track "Background": "bg"; on track "Main": "title", "box"; on track "Locked": "mark"; on track "Music": "song".',
    );
    expect(r.refusal.accepted).toEqual(["bg", "title", "box", "mark", "song"]);
  });

  it("keeps the closest few when a project has many clips", () => {
    const doc = exampleProject();
    const main = (doc.tracks as { id: string; clips: object[] }[])[1] as { clips: object[] };
    for (let i = 0; i < 30; i++)
      main.clips.push({ id: `extra${i}`, component: "Rect", from: 500 + i * 10, duration: 5 });
    const r = run({ type: "removeClip", payload: { clip: "titel" } }, doc);
    expect(r.problem).toMatch(/^There is no clip "titel"\. Clips on .*track "Main": "title"/);
    expect((r.refusal.accepted as string[]).length).toBeLessThanOrEqual(8);
    expect(r.problem.length).toBeLessThanOrEqual(200);
  });

  it("lists the tracks", () => {
    const r = run({ type: "removeTrack", payload: { track: "mian" } });
    expect(r.refusal).toMatchObject({ code: "track.notFound", field: "track" });
    expect(r.problem).toBe(
      'There is no track "mian". Tracks: "background" ("Background"), "main" ("Main"), "locked" ("Locked"), "audio" ("Music").',
    );
  });
});

describe("an overlap names the nearest free start", () => {
  it("moving onto another clip", () => {
    // box is 60 frames long at 120; title covers 0-89 on Main, so 90 is the nearest free start
    const r = run({ type: "moveClip", payload: { clip: "box", from: 30 } });
    expect(r.refusal).toMatchObject({
      code: "clip.overlap",
      field: "from",
      accepted: 90,
      overlap: { moved: "box", other: "title", track: "Main" },
    });
    expect(r.problem).toBe(
      'Clip "box" would overlap clip "title" on track "Main". The nearest free start is frame 90.',
    );
  });
});

describe("an overlap says what would work for the operation that caused it", () => {
  it("trimClip names its frame: the latest end, or the earliest start, that fits", () => {
    // title covers 0-89 and box 120-179 on Main
    const end = run({ type: "trimClip", payload: { clip: "title", edge: "end", frame: 150 } });
    expect(end.refusal).toMatchObject({ code: "clip.overlap", field: "frame", accepted: 120 });
    expect(end.problem).toMatch(/The latest end that fits is frame 120\.$/);
    const start = run({ type: "trimClip", payload: { clip: "box", edge: "start", frame: 60 } });
    expect(start.refusal).toMatchObject({ code: "clip.overlap", field: "frame", accepted: 90 });
    expect(start.problem).toMatch(/The earliest start that fits is frame 90\.$/);
  });

  it("addClip names the new clip's start", () => {
    const r = run({
      type: "addClip",
      payload: {
        track: "main",
        clip: { component: "Rect", from: 100, duration: 30, props: {} },
      },
    });
    expect(r.refusal).toMatchObject({ code: "clip.overlap", field: "clip.from", accepted: 90 });
  });

  it("replaceClips names the start of the put clip at fault", () => {
    const r = run({
      type: "replaceClips",
      payload: {
        remove: [],
        put: [
          {
            track: "main",
            index: 1,
            clip: { id: "c_new", component: "Rect", from: 100, duration: 30, props: {} },
          },
        ],
      },
    });
    expect(r.refusal).toMatchObject({
      code: "clip.overlap",
      field: "put.0.clip.from",
      accepted: 90,
    });
  });
});

describe("a payload of the wrong shape", () => {
  it("names the field once, not twice", () => {
    const r = run({ type: "moveClip", payload: { clip: "box", from: "soon" } });
    expect(r.refusal).toMatchObject({ code: "moveClip.badPayload", field: "from" });
    expect(r.problem).toBe(
      "Bad moveClip payload: from must be a whole number of frames (0 or more)",
    );
    expect(r.refusal.accepted).toEqual({ type: "moveClip", payload: { clip: "box", from: 150 } });
  });

  it("reports every issue, not just the first", () => {
    const r = run({ type: "moveClip", payload: { clip: 5, from: "soon" } });
    expect(r.problem).toMatch(/^Bad moveClip payload: clip: .+; from must be a whole number/);
  });

  it("schemaRefusal keeps a nested path whole", () => {
    const s = z.object({ put: z.array(z.object({ from: z.number({ error: "from is bad" }) })) });
    const parsed = s.safeParse({ put: [{ from: "x" }] });
    if (parsed.success) throw new Error("accepted");
    expect(schemaRefusal("x", parsed.error)).toEqual({
      code: "x.badPayload",
      field: "put.0.from",
      message: "Bad x payload: put.0.from is bad",
    });
  });
});
