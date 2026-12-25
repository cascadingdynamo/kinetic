/**
 * The project operations (spec §4.1): addAsset, removeAsset, setAssetPath, updateSettings,
 * muteCheck, unmuteCheck and the internal replaceDocument, each through the operation kit; then the rules
 * every operation shares: a locked track refuses every change to its clips with the lock as the
 * reason, and only public operations are offered to agents and extensions.
 */
import { BUILTIN_MODIFIERS, say } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import {
  addAsset,
  applyBatch,
  applyOperation,
  getOperation,
  lockedTrackOfRefusal,
  muteCheck,
  type OperationCall,
  operationTypes,
  type ProjectDoc,
  publicOperationTypes,
  registerOperation,
  removeAsset,
  replaceDocument,
  restoreAsset,
  setAssetPath,
  unmuteCheck,
  updateSettings,
  validateProject,
} from "../src/index.js";
import { sameDocument } from "../src/operations/self-check.js";
import { clip, editingDoc as doc, minimal, registry } from "./fixtures.js";
import { describeOperation, testContext } from "./operation-kit.js";

type Obj = Record<string, unknown>;

const settingsOf = (d: ProjectDoc) => d.settings as Obj;
const mutedOf = (d: ProjectDoc) => (d.checks as { muted: Obj[] } | undefined)?.muted;
const withoutChecks = (): ProjectDoc => {
  const d = doc();
  delete d.checks;
  return d;
};

it("tracks each inverse's input position even when a History call does nothing", () => {
  const move = (from: number) => ({ type: "moveClip", payload: { clip: "c1", from } });
  const inverseOrigins = new Map<OperationCall, number>();
  const r = applyBatch(minimal(), [move(1), move(1), move(0)], testContext(), {
    step: "undo",
    inverseOrigins,
  });
  if ("problem" in r) throw new Error(r.problem);
  expect(r.inverse.map((call) => inverseOrigins.get(call))).toEqual([2, 1, 0]);
});

it.each(["touched", "document"] as const)(
  "refuses a move or a switch to fit beyond the frame range (%s checks)",
  (checkScope) => {
    const ctx = { ...testContext(), checkScope };
    const start = minimal();
    const move = { type: "moveClip", payload: { clip: "c1", from: Number.MAX_SAFE_INTEGER } };
    const fit = { type: "updateSettings", payload: { durationFrames: "fit" } };
    const moved = applyOperation(start, move, ctx);
    const fitted = applyOperation(start, fit, ctx);
    if ("problem" in moved || "problem" in fitted) throw new Error("valid edit refused");
    const refused = { problem: expect.stringMatching(/frame range/) };
    expect(applyOperation(fitted.doc, move, ctx)).toMatchObject(refused);
    expect(applyOperation(moved.doc, fit, ctx)).toMatchObject(refused);
  },
);

/** Every path the rule for a new asset path refuses, and what it says. */
const BAD_PATHS = [
  ["a POSIX absolute path", "/home/me/logo.png", /relative to the project folder/],
  ["a Windows drive path", "C:/logo.png", /relative to the project folder/],
  ["a lower-case drive with a backslash", "c:\\logo.png", /relative to the project folder/],
  ["a UNC path", "\\\\server\\share\\logo.png", /relative to the project folder/],
  ["a '..' segment", "../logo.png", /can't go up a folder/],
  ["a '..' segment inside", "art/../../logo.png", /can't go up a folder/],
  ["a backslash between folders", "art\\logo.png", /"\/" between folders/],
  ["an empty segment", "art//logo.png", /empty part/],
  ["a trailing slash", "art/", /empty part/],
] as const;

describeOperation(addAsset, {
  applies: [
    {
      name: "an image, with a new id, last",
      doc,
      payload: { asset: { type: "image", path: "logo.png" } },
      check: (after) =>
        expect((after.assets as Obj[]).at(-1)).toEqual({
          id: "a_1",
          type: "image",
          path: "logo.png",
        }),
    },
    {
      name: "with its id, at a place",
      doc,
      payload: { asset: { id: "vo", type: "audio", path: "vo.wav" }, index: 0 },
      check: (after) => expect((after.assets as Obj[])[0]?.id).toBe("vo"),
    },
  ],
  refuses: [
    {
      name: "a type that isn't image, font or audio",
      doc,
      payload: { asset: { type: "video", path: "v.mp4" } },
      problem: /image, font or audio/,
    },
    { name: "no path", doc, payload: { asset: { type: "image" } }, problem: /path/ },
    {
      name: "an id in use",
      doc,
      payload: { asset: { id: "t1", type: "image", path: "x.png" } },
      problem: /"t1" is already used/,
    },
    {
      name: "an index past the end",
      doc,
      payload: { asset: { type: "image", path: "x.png" }, index: 4 },
      problem: /index 4/,
    },
    ...BAD_PATHS.map(([name, path, problem]) => ({
      name: `an asset path that is ${name}`,
      doc,
      payload: { asset: { type: "image", path } },
      problem,
    })),
  ],
});

describe("asset paths", () => {
  it("takes a relative path with folders and a '.' in a name", () => {
    const r = applyOperation(
      doc(),
      { type: "addAsset", payload: { asset: { type: "font", path: "fonts/My.Font.v2.ttf" } } },
      testContext(),
    );
    expect(r).not.toHaveProperty("problem");
  });

  it("still records an outside edit that wrote an absolute path (the file is what the user made it)", () => {
    const d = doc();
    (d.assets as Obj[]).push({ id: "abs", type: "image", path: "/tmp/x.png" });
    const r = applyOperation(
      doc(),
      { type: "replaceDocument", payload: { doc: d } },
      testContext(),
    );
    expect(r).not.toHaveProperty("problem");
  });

  it("removes a hand-written absolute-path asset; its undo, restoreAsset, puts the path back (#206)", () => {
    const d = doc();
    (d.assets as Obj[]).push({ id: "abs", type: "image", path: "/tmp/x.png" });
    const r = applyOperation(d, { type: "removeAsset", payload: { asset: "abs" } }, testContext());
    if ("problem" in r) throw new Error(r.problem);
    expect(r.inverse).toEqual({
      type: "restoreAsset",
      payload: {
        assets: [
          {
            asset: { id: "abs", type: "image", path: "/tmp/x.png" },
            index: 3,
            after: "font",
            before: null,
          },
        ],
      },
    });
    const undone = applyOperation(r.doc, r.inverse, testContext());
    if ("problem" in undone) throw new Error(undone.problem);
    expect(undone.doc).toEqual(d);
  });

  it("restoreAsset is internal: agents still can't add an absolute path through it", () => {
    expect(getOperation("restoreAsset")?.internal).toBe(true);
    expect(publicOperationTypes()).not.toContain("restoreAsset");
  });

  it("only an internal operation may put back asset paths the rule would refuse", () => {
    expect(() =>
      registerOperation({ ...restoreAsset, type: "testPublicPutsBack", internal: false }),
    ).toThrow(/putsBackAssets/);
  });

  it("keeps a hand-written absolute path that an edit doesn't touch", () => {
    const d = doc();
    (d.assets as Obj[]).push({ id: "abs", type: "image", path: "/tmp/x.png" });
    const r = applyOperation(
      d,
      { type: "addAsset", payload: { asset: { type: "image", path: "ok.png" } } },
      testContext(),
    );
    expect(r).not.toHaveProperty("problem");
  });
});

describeOperation(restoreAsset, {
  applies: [
    {
      name: "an asset as the file held it, at its place",
      doc,
      payload: { assets: [{ asset: { id: "vo", type: "audio", path: "vo.wav" }, index: 1 }] },
      check: (after) =>
        expect((after.assets as Obj[]).map((a) => a.id)).toEqual(["snd", "vo", "pic", "font"]),
    },
    {
      name: "a hand-written absolute path the file held (#206)",
      doc,
      payload: {
        assets: [{ asset: { id: "abs", type: "image", path: "/home/me/logo.png" }, index: 3 }],
      },
      check: (after) =>
        expect((after.assets as Obj[]).at(-1)).toEqual({
          id: "abs",
          type: "image",
          path: "/home/me/logo.png",
        }),
    },
  ],
  refuses: [
    {
      name: "an asset without its id",
      doc,
      payload: { assets: [{ asset: { type: "image", path: "x.png" }, index: 0 }] },
      problem: /needs its id/,
    },
    {
      name: "an id in use",
      doc,
      payload: { assets: [{ asset: { id: "pic", type: "image", path: "x.png" }, index: 0 }] },
      problem: /"pic" is already used/,
    },
    {
      name: "an index past the end",
      doc,
      payload: { assets: [{ asset: { id: "x", type: "image", path: "x.png" }, index: 4 }] },
      problem: /index 4/,
    },
    {
      name: "assets with different ids",
      doc,
      payload: {
        assets: [
          { asset: { id: "x", type: "image", path: "x.png" }, index: 0 },
          { asset: { id: "y", type: "image", path: "y.png" }, index: 1 },
        ],
      },
      problem: /share one id/,
    },
    {
      name: "places out of order",
      doc,
      payload: {
        assets: [
          { asset: { id: "x", type: "image", path: "x.png" }, index: 2 },
          { asset: { id: "x", type: "image", path: "y.png" }, index: 1 },
        ],
      },
      problem: /order of their places/,
    },
  ],
});

describeOperation(removeAsset, {
  applies: [
    {
      name: "an asset no clip uses",
      doc,
      payload: { asset: "font" },
      check: (after) => expect((after.assets as Obj[]).map((a) => a.id)).toEqual(["snd", "pic"]),
    },
    {
      name: "a hand-written absolute-path asset (#206: undo writes its path back)",
      doc: () => {
        const d = doc();
        (d.assets as Obj[]).splice(1, 0, { id: "abs", type: "image", path: "C:\\art\\x.png" });
        return d;
      },
      payload: { asset: "abs" },
      check: (after) =>
        expect((after.assets as Obj[]).map((a) => a.id)).toEqual(["snd", "pic", "font"]),
    },
  ],
  refuses: [
    {
      name: "the sound of an audio clip",
      doc,
      payload: { asset: "snd" },
      problem: /"snd" is used by clip "s1"/,
    },
    {
      name: "an image a prop uses",
      doc,
      payload: { asset: "pic" },
      problem: /"pic" is used by clip "c2"/,
    },
    {
      name: "a sound many clips use, naming the first five",
      doc: () => {
        const d = doc();
        const audio = (d.tracks as Obj[]).find((t) => t.kind === "audio") as Obj;
        const [first] = audio.clips as Obj[];
        audio.clips = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ ...first, id: `s${n}` }));
        return d;
      },
      payload: { asset: "snd" },
      problem: /used by 7 clips: "s1", "s2", "s3", "s4", "s5" and 2 more\. Change or remove them/,
    },
    {
      name: "an image a project component's prop may use, without a component table",
      doc,
      components: null,
      payload: { asset: "pic" },
      problem: /"pic" is used by clip "c2"/,
    },
    {
      name: "an image a key of a prop uses",
      doc: () => {
        const d = doc();
        const t1 = (d.tracks as { clips: Obj[] }[])[0];
        t1?.clips.push(
          clip("c5", 200, 10, {
            props: {
              img: {
                keyframes: [
                  { id: "k50", frame: 200, value: "pic" },
                  { id: "k51", frame: 205, value: "pic" },
                ],
              },
            },
          }),
        );
        // c2 stops using it, so c5's keys are the only use
        const c2 = (d.tracks as { clips: Obj[] }[])[0]?.clips[1] as Obj;
        delete (c2.props as Obj).img;
        return d;
      },
      payload: { asset: "pic" },
      problem: /"pic" is used by clip "c5"/,
    },
    { name: "an unknown asset", doc, payload: { asset: "zz" }, problem: /asset "zz"/ },
  ],
});

/** `doc()` with the image "pic" changed by hand. */
const withPic = (pic: Obj) => (): ProjectDoc => {
  const d = doc();
  (d.assets as Obj[])[1] = pic;
  return d;
};
/** `doc()` with a second asset called "pic". */
const twoPics = (): ProjectDoc => {
  const d = doc();
  (d.assets as Obj[]).push({ id: "pic", type: "audio", path: "p.wav" });
  return d;
};

describeOperation(setAssetPath, {
  applies: [
    {
      name: "another file for an image a clip uses: only the asset changes",
      doc,
      payload: { asset: "pic", path: "art/p 2.png" },
      check: (after, before) => {
        expect(after.assets).toEqual([
          { id: "snd", type: "audio", path: "a.wav" },
          { id: "pic", type: "image", path: "art/p 2.png" },
          { id: "font", type: "font", path: "f.ttf" },
        ]);
        expect(after).toEqual({ ...before, assets: after.assets });
      },
    },
    {
      name: "an asset no clip uses",
      doc,
      payload: { asset: "font", path: "fonts/g.ttf" },
      check: (after) => expect((after.assets as Obj[])[2]?.path).toBe("fonts/g.ttf"),
    },
    {
      name: "the file another asset has: two assets may share one, as addAsset lets them",
      doc: () => {
        const d = doc();
        (d.assets as Obj[]).push({ id: "pic2", type: "image", path: "q.png" });
        return d;
      },
      payload: { asset: "pic2", path: "p.png" },
      check: (after) =>
        expect((after.assets as Obj[]).map((a) => a.path)).toEqual([
          "a.wav",
          "p.png",
          "f.ttf",
          "p.png",
        ]),
    },
    {
      name: "an asset with members Kinetic doesn't know: they stay, each at its place",
      doc: withPic({ note: "mine", id: "pic", path: "p.png", type: "image", size: { w: 1 } }),
      payload: { asset: "pic", path: "q.png" },
      check: (after) =>
        expect(JSON.stringify((after.assets as Obj[])[1])).toBe(
          '{"note":"mine","id":"pic","path":"q.png","type":"image","size":{"w":1}}',
        ),
    },
    {
      name: "a hand-written absolute path (#206: undo writes it back)",
      doc: withPic({ id: "pic", type: "image", path: "C:\\art\\p.png" }),
      payload: { asset: "pic", path: "art/p.png" },
    },
  ],
  refuses: [
    {
      name: "an unknown asset",
      doc,
      payload: { asset: "pik", path: "p.png" },
      problem: /^There is no asset "pik"\. Assets: "snd", "pic", "font"\.$/,
    },
    {
      name: "an id two assets have (#259): it can't say which one is meant",
      doc: twoPics,
      payload: { asset: "pic", path: "q.png" },
      problem: /^2 assets have the id "pic"\. Give each its own id in project\.json first\.$/,
    },
    { name: "no path", doc, payload: { asset: "pic" }, problem: /path/ },
    { name: "an empty path", doc, payload: { asset: "pic", path: "" }, problem: /empty/ },
    ...BAD_PATHS.map(([name, path, problem]) => ({
      name: `a path that is ${name}`,
      doc,
      payload: { asset: "pic", path },
      problem,
    })),
  ],
});

describe("setAssetPath", () => {
  const run = (d: ProjectDoc, payload: unknown) =>
    applyBatch(d, [{ type: "setAssetPath", payload }], testContext());

  it("names the nearest ids when there are many assets", () => {
    const d = doc();
    d.assets = Array.from({ length: 30 }, (_, i) => ({
      id: `shot-${i}`,
      type: "image",
      path: `${i}.png`,
    }));
    const r = run(d, { asset: "shot-17x", path: "q.png" });
    if (!("refusal" in r)) throw new Error("not refused");
    expect(r.refusal).toMatchObject({ code: "asset.notFound", field: "asset" });
    expect(r.refusal.accepted).toHaveLength(8);
    expect(r.refusal.accepted).toContain("shot-17");
  });

  it("a path the rule refuses names the member that holds it, as addAsset does", () => {
    const refusal = (type: string, payload: unknown) => {
      const r = applyOperation(doc(), { type, payload }, testContext());
      return "refusal" in r ? r.refusal : undefined;
    };
    const path = "../q.png";
    expect(refusal("setAssetPath", { asset: "pic", path })).toMatchObject({
      code: "asset.badPath",
      field: "path",
    });
    expect(refusal("addAsset", { asset: { type: "image", path } })).toMatchObject({
      code: "asset.badPath",
      field: "asset.path",
    });
  });

  it("takes the path it already has, also one the rule refuses, and leaves nothing to undo", () => {
    for (const path of ["p.png", "/home/me/p.png"]) {
      const d = withPic({ id: "pic", type: "image", path })();
      const r = run(d, { asset: "pic", path });
      if ("problem" in r) throw new Error(r.problem);
      expect(sameDocument(r.doc, d), path).toBe(true);
      expect(r.inverse, path).toEqual([]);
    }
  });

  it("is undone by restoreMembers, which puts back only a path, never an asset's id or type", () => {
    const r = run(doc(), { asset: "pic", path: "q.png" });
    if ("problem" in r) throw new Error(r.problem);
    const undo = (name: string, value: unknown) => ({
      type: "restoreMembers",
      payload: { restore: [{ target: { asset: "pic" }, members: [{ name, value, index: 2 }] }] },
    });
    expect(r.inverse).toEqual([undo("path", "p.png")]);
    for (const name of ["id", "type", "note"])
      expect(applyOperation(r.doc, undo(name, "font"), testContext())).toMatchObject({
        problem: `"${name}" can't be restored on an asset`,
      });
  });

  it("swaps two assets' files, and its undo swaps them back", () => {
    const d = doc();
    const r = applyBatch(
      d,
      [
        { type: "setAssetPath", payload: { asset: "pic", path: "f.ttf" } },
        { type: "setAssetPath", payload: { asset: "font", path: "p.png" } },
      ],
      testContext(),
    );
    if ("problem" in r) throw new Error(r.problem);
    const undone = applyBatch(r.doc, r.inverse, testContext());
    expect("doc" in undone && sameDocument(undone.doc, d)).toBe(true);
  });
});

describeOperation(updateSettings, {
  applies: [
    {
      // with the lock off: a new frame rate rescales every clip (#107, fps-rescale.test.ts)
      name: "fps",
      doc: () => {
        const d = doc();
        delete (d.tracks as Obj[])[1]?.locked;
        return d;
      },
      payload: { fps: 60 },
      check: (after) => expect(settingsOf(after).fps).toBe(60),
    },
    {
      name: "size and background at once",
      doc,
      payload: { width: 1280, height: 720, background: "#112233" },
    },
    {
      name: "a duration that ends before a clip (allowed; a check flags it)",
      doc,
      payload: { durationFrames: 50 },
      check: (after) => {
        const { problems } = validateProject(after, registry, BUILTIN_MODIFIERS);
        expect(problems).toContainEqual(
          expect.objectContaining({ severity: "warning", code: "clip-out-of-range" }),
        );
      },
    },
  ],
  refuses: [
    {
      name: "fps 0",
      doc,
      payload: { fps: 0 },
      problem: /fps must be a whole number from 1 to 240/,
    },
    {
      name: "fps 241",
      doc,
      payload: { fps: 241 },
      problem: /fps must be a whole number from 1 to 240/,
    },
    {
      name: "fps 29.97",
      doc,
      payload: { fps: 29.97 },
      problem: /fps must be a whole number from 1 to 240/,
    },
    { name: "width 0", doc, payload: { width: 0 }, problem: /width/ },
    { name: "a duration of 0 frames", doc, payload: { durationFrames: 0 }, problem: /duration/ },
    {
      name: "a background that isn't a colour",
      doc,
      payload: { background: "red" },
      problem: /background/,
    },
    { name: "nothing to change", doc, payload: {}, problem: /Give at least one setting/ },
  ],
});

describeOperation(muteCheck, {
  applies: [
    {
      name: "a check for another clip, last",
      doc,
      payload: { check: "offscreen", clip: "c2", reason: "fades in from outside" },
      check: (after) =>
        expect(mutedOf(after)?.at(-1)).toEqual({
          check: "offscreen",
          clip: "c2",
          reason: "fades in from outside",
        }),
    },
    {
      name: "the first muted check (checks is made)",
      doc: withoutChecks,
      payload: { check: "tiny-text", clip: "c3", reason: "a credit line" },
      check: (after) => expect(mutedOf(after)).toHaveLength(1),
    },
    {
      name: "a suggestion for a component file (its own list, made last)",
      doc,
      payload: { check: "literal-in-draw", file: "components/Title.ts", reason: "the brand red" },
      check: (after) => {
        expect((after.checks as Obj).mutedFiles).toEqual([
          { check: "literal-in-draw", file: "components/Title.ts", reason: "the brand red" },
        ]);
        expect(mutedOf(after)).toEqual(mutedOf(doc()));
      },
    },
  ],
  refuses: [
    {
      name: "a check already muted for that clip",
      doc,
      payload: { check: "offscreen", clip: "c1", reason: "again" },
      problem: /already muted/,
    },
    {
      name: "an unknown clip",
      doc,
      payload: { check: "offscreen", clip: "zz", reason: "x" },
      problem: /clip "zz"/,
    },
    { name: "no check id", doc, payload: { check: "", clip: "c1", reason: "x" }, problem: /check/ },
    {
      name: "an empty reason",
      doc,
      payload: { check: "offscreen", clip: "c2", reason: "  " },
      problem: /reason must say why/,
    },
    {
      name: "both a clip and a file",
      doc,
      payload: { check: "offscreen", clip: "c2", file: "components/A.ts", reason: "x" },
      problem: /not both/,
    },
    {
      name: "neither a clip nor a file",
      doc,
      payload: { check: "offscreen", reason: "x" },
      problem: /Give clip/,
    },
    {
      name: "a file outside the components folder",
      doc,
      payload: { check: "literal-in-draw", file: "../x/Title.ts", reason: "x" },
      problem: /component file/,
    },
  ],
});

describeOperation(unmuteCheck, {
  applies: [
    {
      name: "the only muted check (checks goes too)",
      doc,
      payload: { check: "offscreen", clip: "c1" },
      check: (after) => expect(after).not.toHaveProperty("checks"),
    },
    {
      name: "one of two",
      doc: () => {
        const d = doc();
        mutedOf(d)?.push({ check: "tiny-text", clip: "c2", reason: "x", seenBy: "ai" });
        return d;
      },
      payload: { check: "offscreen", clip: "c1" },
      check: (after) => expect(mutedOf(after)?.map((m) => m.check)).toEqual(["tiny-text"]),
    },
    {
      name: "a suggestion muted for a file (its list goes, the clip list stays)",
      doc: () => {
        const d = doc();
        (d.checks as Obj).mutedFiles = [
          { check: "literal-in-draw", file: "components/Title.ts", reason: "r" },
        ];
        return d;
      },
      payload: { check: "literal-in-draw", file: "components/Title.ts" },
      check: (after) => expect(after.checks).toEqual(doc().checks),
    },
  ],
  refuses: [
    {
      name: "a check that isn't muted",
      doc,
      payload: { check: "offscreen", clip: "c2" },
      problem: /isn't muted/,
    },
  ],
});

describeOperation(replaceDocument, {
  applies: [
    {
      name: "an outside edit, locked tracks included",
      doc,
      payload: {
        doc: (() => {
          const d = doc();
          (d.tracks as { clips: Obj[] }[])[1]?.clips.splice(0, 1);
          settingsOf(d).fps = 25;
          return d;
        })(),
      },
    },
  ],
  refuses: [
    {
      name: "a document with a new error",
      doc,
      payload: {
        doc: (() => {
          const d = doc();
          (d.tracks as { clips: Obj[] }[])[0]?.clips.push(clip("c8", 10, 5));
          return d;
        })(),
      },
      problem: /overlaps/,
    },
    { name: "not an object", doc, payload: { doc: [1, 2] }, problem: /doc/ },
  ],
});

/**
 * One call per operation that changes clips, each on the locked track t2 (c3, its keys k9 k10 and
 * modifiers m3 m4). Every registered operation is here or in `NO_CLIP_CHANGE` (guard below).
 */
const LOCKED_CALLS: Record<string, unknown> = {
  addClip: { track: "t2", clip: clip("c9", 40, 5) },
  removeClip: { clip: "c3" },
  moveClip: { clip: "c3", from: 40 },
  moveClips: { clips: ["c3"], by: 40 },
  trimClip: { clip: "c3", edge: "end", frame: 20 },
  splitClip: { clip: "c3", at: 10 },
  replaceClips: { remove: ["c3"], put: [] },
  restoreRemoved: {
    call: { type: "addClip", payload: { track: "t2", clip: clip("c9", 40, 5) } },
    checks: [],
  },
  setProp: { clip: "c3", path: ["props", "size"], value: 1 },
  setKeyframe: { clip: "c3", path: ["transform", "x"], key: "k9", frame: 0, value: 3 },
  removeKeyframe: { clip: "c3", path: ["transform", "x"], key: "k9" },
  setAnimated: { clip: "c3", path: ["props", "size"], animated: true, frame: 0 },
  restoreValue: { clip: "c3", path: ["props", "size"], value: 1, index: 0 },
  setClipMeta: { clip: "c3", name: "Back" },
  setClipGroup: { clips: ["c1", "c3"], group: "g" },
  addModifier: { clip: "c3", modifier: { type: "Shadow" } },
  removeModifier: { clip: "c3", modifier: "m3" },
  moveModifier: { clip: "c3", modifier: "m3", index: 1 },
  setModifierEnabled: { clip: "c3", modifier: "m3", enabled: false },
  removeTrack: { track: "t2" },
  setAudioClip: { clip: "s1", volume: 0.5 },
  restoreMembers: {
    restore: [{ target: { clip: "c3" }, members: [{ name: "name", value: "x", index: 0 }] }],
  },
  restoreTiming: { values: [{ clip: "c3", path: ["from"], value: 1 }] },
  restoreValues: { values: [{ clip: "c3", path: ["props", "size"], value: 1 }] },
};

/** Operations that change a locked track's clips on purpose: a frame rate change keeps every clip
    at the same time in seconds, so what the track shows stays the same (controller, 2026-12-06). */
const RESCALES_LOCKED: Record<string, unknown> = {
  updateSettings: { fps: 60 },
};

/** Operations that never change a clip. */
const NO_CLIP_CHANGE: Record<string, string> = {
  setProjectPref: "changes only prefs",
  addTrack: "makes a new track",
  reorderTracks: "moves whole tracks; their clips stay as they are",
  setTrackMeta: "changes the track's own flags (toggling the lock itself is allowed)",
  addMarker: "changes only markers",
  setMarkerName: "changes only markers",
  moveMarker: "changes only markers",
  removeMarker: "changes only markers",
  addAsset: "changes only assets",
  removeAsset: "changes only assets",
  setAssetPath: "changes only assets",
  restoreAsset: "changes only assets",
  restorePref: "changes only prefs",
  muteCheck: "changes only checks",
  unmuteCheck: "changes only checks",
  replaceDocument: "an outside edit or a snapshot restore: the file is what the user made it",
};

/** The fixture with its audio track locked too (named so), for the audio clip's operations. */
const lockedAudio = (): ProjectDoc => {
  const d = doc();
  for (const t of d.tracks as Record<string, unknown>[])
    if (t.id === "a3") Object.assign(t, { locked: true, name: "Locked" });
  return d;
};
const LOCKED_DOCS: Record<string, () => ProjectDoc> = { setAudioClip: lockedAudio };

describe("a locked track", () => {
  for (const [type, payload] of Object.entries(LOCKED_CALLS)) {
    it(`refuses ${type} on its clips, with the lock as the reason`, () => {
      const r = applyOperation((LOCKED_DOCS[type] ?? doc)(), { type, payload }, testContext());
      expect(r).toMatchObject({
        problem:
          'Track "Locked" is locked, so its clips can\'t change. Ask the user before unlocking it.',
      });
    });
  }

  it("names the track and tells an agent to ask the user, never handing it the unlock call (#55)", () => {
    const one = applyOperation(
      doc(),
      { type: "removeClip", payload: { clip: "c3" } },
      testContext(),
    );
    expect(one).toMatchObject({ refusal: { code: "track.locked", track: "t2" } });
    if (!("refusal" in one)) throw new Error("not refused");
    // a lock is the user's intent: nothing ready to run, the agent asks the user first
    expect(one.refusal.accepted).toBeUndefined();
    expect(one.refusal.field).toBeUndefined();
    expect(one.refusal.message).toMatch(/Track "[^"]+" is locked/);
    // an agent may have locked it too (setTrackMeta): the message never says who did
    expect(one.refusal.message).not.toMatch(/user locked/);
    expect(one.refusal.message).toMatch(/Ask the user before unlocking it/);
    expect(JSON.stringify(one.refusal)).not.toMatch(/setTrackMeta|locked: ?false/);
    expect(lockedTrackOfRefusal(one.refusal)).toBe("t2");
    const batch = applyBatch(
      doc(),
      [
        { type: "moveClip", payload: { clip: "c1", from: 0 } },
        { type: "removeClip", payload: { clip: "c3" } },
      ],
      testContext(),
    );
    if (!("refusal" in batch)) throw new Error("not refused");
    expect(lockedTrackOfRefusal(batch.refusal)).toBe("t2");
    expect(lockedTrackOfRefusal({ code: "clip.notFound", message: say`x` })).toBeUndefined();
    // a hand-made refusal without the track names none
    expect(lockedTrackOfRefusal({ code: "track.locked", message: say`x` })).toBeUndefined();
    expect(
      lockedTrackOfRefusal({ code: "clip.notFound", message: say`x`, track: "t2" }),
    ).toBeUndefined();
  });

  it("setTrackMeta tells agents to unlock only when the user asks (#55)", () => {
    expect(getOperation("setTrackMeta")?.about?.whenToUse).toMatch(
      /unlock .*only when the user asks/i,
    );
  });

  it("refuses a clip moved onto it", () => {
    const r = applyOperation(
      doc(),
      { type: "moveClip", payload: { clip: "c1", track: "t2", from: 40 } },
      testContext(),
    );
    expect(r).toMatchObject({
      problem:
        'Track "Locked" is locked, so its clips can\'t change. Ask the user before unlocking it.',
    });
  });

  it("still takes a lock toggle, a new name, a new place, and a muted check for its clip", () => {
    const ctx = testContext();
    for (const call of [
      { type: "setTrackMeta", payload: { track: "t2", name: "Back" } },
      { type: "reorderTracks", payload: { order: ["t2", "t1", "a3"] } },
      { type: "muteCheck", payload: { check: "offscreen", clip: "c3", reason: "x" } },
      { type: "setTrackMeta", payload: { track: "t2", locked: false } },
    ])
      expect(applyOperation(doc(), call, ctx)).not.toHaveProperty("problem");
  });

  for (const [type, payload] of Object.entries(RESCALES_LOCKED))
    it(`takes ${type}'s frame rate change: the locked clips are rescaled with the rest`, () => {
      const r = applyOperation(doc(), { type, payload }, testContext());
      expect(r).not.toHaveProperty("problem");
    });

  it("every operation either refuses on a locked track or is listed as not changing clips", () => {
    const listed = new Set([
      ...Object.keys(LOCKED_CALLS),
      ...Object.keys(NO_CLIP_CHANGE),
      ...Object.keys(RESCALES_LOCKED),
    ]);
    expect(operationTypes().filter((t) => !listed.has(t))).toEqual([]);
  });
});

/** Every internal operation, and why only the app itself may run it. */
const INTERNAL: Record<string, string> = {
  replaceClips: "the undo of splits and other changes to several clips; puts whole clips back",
  restoreValue: "the undo of the value operations; checks no prop definition",
  restoreMembers:
    "the undo of the meta, modifier, settings, check and asset path operations; may put back a path the file already held (#206)",
  restoreRemoved:
    "the undo of a removal that took muted checks with the clips; puts whole clips and the checks back",
  restoreTiming: "the undo of a frame rate change: the settings and every clip as they were",
  restoreValues:
    "the undo of an agent's save from another process, worked out value by value from the two documents (#282)",
  restoreAsset: "the undo of removeAsset; may put back a path the file already held (#206)",
  restorePref:
    "the undo of setProjectPref where a setProjectPref would not give the document back exactly (#261)",
  replaceDocument: "outside edits and snapshot restores; replaces the whole document",
};

describe("public operations", () => {
  it("every operation is public or internal with a reason", () => {
    const internal = operationTypes().filter((t) => getOperation(t)?.internal === true);
    expect(internal.sort()).toEqual(Object.keys(INTERNAL).sort());
  });

  it("publicOperationTypes lists every operation that isn't internal, and no internal one", () => {
    const pub = publicOperationTypes();
    for (const t of Object.keys(INTERNAL)) expect(pub).not.toContain(t);
    expect(pub.sort()).toEqual(
      operationTypes()
        .filter((t) => !(t in INTERNAL))
        .sort(),
    );
    expect(pub).toContain("setTrackMeta");
  });
});
