/**
 * Which changes of a draft still go in once another is left out or the creator edited the project
 * (#401): the ones that would do exactly what the agent proposed, and depend on nothing that
 * differs. Everything else is held back, with what holds it.
 */
import { env } from "node:process";
import { p, TRANSFORM_FIELDS } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import { FREE, kindsOf, SHOWN } from "../src/draft-independence.js";
import { draftObservations, replayDraft, stageDraft } from "../src/draft-replay.js";
import {
  applyBatch,
  changedSince,
  exampleProject,
  getOperation,
  type Operation,
  type OperationCall,
  type ProjectDoc,
  publicOperationTypes,
  registerOperation,
  touchedValues,
} from "../src/index.js";
import { sameDocument } from "../src/operations/self-check.js";
import { audioClipSchema, projectSchema, visualClipSchema } from "../src/schema.js";
import { isKeyFrameLeaf, type Touched } from "../src/touched.js";
import { editingDoc } from "./fixtures.js";
import { noNewIds, testContext } from "./operation-kit.js";
import { clipOf, randomCall, seeded } from "./random-edits.js";

const call = (type: string, payload: object): OperationCall => ({ type, payload });
const text = (value: string, clip = "title") =>
  call("setProp", { clip, path: ["props", "text"], value });
const rect = (from: number, extra: object = {}, track = "main") =>
  call("addClip", {
    track,
    clip: { component: "Rect", from, duration: 30, props: {}, ...extra },
  });
const move = (clip: string, from: number) => call("moveClip", { clip, from });
const settings = (payload: object) => call("updateSettings", payload);
const nameClip = (clip: string, name: string) => call("setClipMeta", { clip, name });
const nameTrack = (track: string, name: string) => call("setTrackMeta", { track, name });
const fill = call("setProp", { clip: "box", path: ["props", "fill"], value: "#112233" });
const boxProp = (name: string, value: unknown) =>
  call("setProp", { clip: "box", path: ["props", name], value });
const turn = call("setProp", { clip: "box", path: ["transform", "rotation"], value: 5 });
const hide = call("setTrackMeta", { track: "main", hidden: true });
const mute = (clip: string, check = "clip-out-of-range") =>
  call("muteCheck", { check, clip, reason: "A" });
const trim = (clip: string, frame: number, edge = "end") => call("trimClip", { clip, edge, frame });
const volume = call("setAudioClip", { clip: "song", volume: 2 });
const silence = call("setTrackMeta", { track: "audio", muted: true });
const track = (id: string) => call("addTrack", { track: { id, name: id, kind: "visual" } });
const relink = (asset: string, path: string) => call("setAssetPath", { asset, path });
const lose = (asset: string) => call("removeAsset", { asset });

function run(doc: ProjectDoc, ...calls: OperationCall[]) {
  const r = applyBatch(doc, calls, testContext());
  if ("problem" in r) throw new Error(r.problem);
  return r;
}

// biome-ignore lint/suspicious/noExplicitAny: a document changed by hand
type Loose = any;

/** The draft of `calls` on the example, replayed without the changes at `off` once the creator
    made `mine`, took back the last `undone` of them, and `byHand` what no operation does. `seen`:
    each edit was seen as it was made, also one that a later edit hides. */
function review(
  calls: OperationCall[],
  {
    off = [],
    mine = [],
    base = exampleProject(),
    ctx = testContext(),
    byHand,
    undone = 0,
    seen = false,
  }: {
    off?: number[];
    mine?: OperationCall[];
    base?: ProjectDoc;
    ctx?: ReturnType<typeof testContext>;
    byHand?: ((doc: Loose) => void) | undefined;
    undone?: number;
    seen?: boolean;
  },
) {
  const staged = stageDraft(base, calls, ctx);
  if ("problem" in staged) throw new Error(staged.problem);
  const steps = staged.steps.map((s, i) =>
    off.includes(i) ? { ...s, choice: "skip" as const } : s,
  );
  let n = 0;
  const own = { ...ctx, newId: (k: string) => `${k}_mine${++n}` };
  const edits: Touched[][] = [];
  const undos: OperationCall[][] = [];
  let edited = base;
  const edit = (made: OperationCall[]) => {
    const applied = applyBatch(edited, made, own);
    if ("problem" in applied) throw new Error(applied.problem);
    edits.push(changedSince(edited, applied.doc));
    edited = applied.doc;
    return applied.inverse;
  };
  for (const c of mine) undos.push(edit([c]));
  for (let i = 0; i < undone; i++) edit(undos.pop() ?? []);
  const current = byHand ? structuredClone(edited) : edited;
  byHand?.(current);
  const r = replayDraft(
    base,
    current,
    steps,
    { ...noNewIds(), components: ctx.components },
    draftObservations(base, current, [], undone || seen ? edits : []),
  );
  if ("problem" in r) throw new Error(r.problem);
  return { ...r, current, statuses: r.changes.map((c) => c.status) };
}

const unrelated = [
  text("New title"),
  fill,
  move("box", 200),
  rect(240, {}, "background2"),
  nameTrack("main", "Titles"),
  nameClip("title", "Opening"),
];
const six = [track("background2"), ...unrelated];

describe("unrelated changes", () => {
  it("each stay when any one of the others is left out", () => {
    const base = run(exampleProject(), track("background2")).doc;
    for (const off of unrelated.keys()) {
      const r = review(unrelated, { off: [off], base });
      expect(r.statuses).toEqual(unrelated.map((_, i) => (i === off ? "skipped" : "selected")));
      const by = applyBatch(
        base,
        unrelated.filter((_, i) => i !== off),
        testContext(),
      );
      expect(r.doc).toEqual("doc" in by && by.doc);
      const undone = applyBatch(r.doc, r.inverse, noNewIds());
      expect("doc" in undone && undone.doc).toEqual(base);
    }
  });

  it("all stay after an unrelated edit of the creator's, which is kept", () => {
    const mine = [call("setProp", { clip: "bg", path: ["transform", "rotation"], value: 5 })];
    const r = review(six, { mine });
    expect(r.statuses).toEqual(six.map(() => "selected"));
    expect(r.doc).toEqual(run(r.current, ...six).doc);
  });

  it("a name, a switch and a layer's flag stay after the creator moved the clip", () => {
    const calls = [
      nameClip("title", "Opening"),
      call("setModifierEnabled", { clip: "title", modifier: "blur", enabled: false }),
      call("setTrackMeta", { track: "main", hidden: true }),
    ];
    expect(review(calls, { mine: [move("title", 10)] }).statuses).toEqual(
      calls.map(() => "selected"),
    );
  });

  it("a background needs no text, and a text no background", () => {
    const background = settings({ background: "#222222" });
    expect(review([text("A"), background], { off: [0] }).statuses[1]).toBe("selected");
    expect(review([background, nameTrack("main", "T")], { off: [0] }).statuses[1]).toBe("selected");
    expect(review([background, rect(200)], { off: [0] }).statuses[1]).toBe("selected");
  });
});

describe("markers", () => {
  const mk = (id: string, frame: number) => ({ id, frame });
  const [a, b, c] = [mk("mk_a", 1), mk("mk_b", 2), mk("mk_c", 3)];
  const base = (...markers: object[]) => ({ ...exampleProject(), markers }) as ProjectDoc;
  const remove = (marker: string) => call("removeMarker", { marker });
  const add = (marker: object) => call("addMarker", { marker });
  const left = (r: ReturnType<typeof review>) => r.doc.markers;

  it("never wait for another, whichever are left out", () => {
    const all = [remove("mk_a"), remove("mk_b"), remove("mk_c")];
    for (const off of [[0], [1], [2], [0, 1], [0, 2], [1, 2]]) {
      const r = review(all, { off, base: base(a, b, c) });
      expect(r.statuses).toEqual(all.map((_, i) => (off.includes(i) ? "skipped" : "selected")));
      expect(left(r)).toEqual([a, b, c].filter((_, i) => off.includes(i)));
    }
    const calls = [
      add(mk("mk_x", 5)),
      call("moveMarker", { marker: "mk_b", frame: 9 }),
      remove("mk_c"),
    ];
    for (const off of [0, 1, 2])
      expect(review(calls, { off: [off], base: base(a, b, c) }).statuses.toSorted()).toEqual([
        "selected",
        "selected",
        "skipped",
      ]);
  });

  it("never wait for one the creator added, moved or removed", () => {
    for (const mine of [
      remove("mk_a"),
      remove("mk_c"),
      add(mk("mk_mine", 7)),
      call("moveMarker", { marker: "mk_a", frame: 8 }),
    ])
      expect(review([remove("mk_b")], { mine: [mine], base: base(a, b, c) }).statuses).toEqual([
        "selected",
      ]);
    // into a hand-written empty list: only its undo's `keepList` differs
    const r = review([add(a)], { mine: [add(b)], base: base() });
    expect(r.statuses).toEqual(["selected"]);
    expect(left(r)).toEqual([b, a]);
  });

  it("wait for a change of the same one", () => {
    const moved = call("moveMarker", { marker: "mk_b", frame: 9 });
    expect(review([remove("mk_b")], { mine: [moved], base: base(a, b) }).statuses).not.toEqual([
      "selected",
    ]);
  });
});

describe("shown to say nothing", () => {
  const cases: [string, OperationCall[], OperationCall[] | "first"][] = [
    ["a size to a text", [settings({ width: 1080 }), text("A")], "first"],
    ["a size to a turn", [turn], [settings({ width: 1080 })]],
    ["a text to a size", [text("A"), settings({ width: 1080 })], "first"],
    ["a rate to a text and a colour", [text("A"), fill], [settings({ fps: 60 })]],
    ["a rate left out to a name", [settings({ fps: 60 }), nameClip("title", "A")], "first"],
    ["one place in a clip to another", [turn, boxProp("w", 9)], "first"],
    [
      "one new transform value to another",
      [turn, call("setProp", { clip: "box", path: ["transform", "opacity"], value: 0.5 })],
      "first",
    ],
    [
      "a clip's name to its colour label",
      [nameClip("box", "A"), call("setClipMeta", { clip: "box", label: "red" })],
      "first",
    ],
    [
      "a text to a trim",
      [text("A"), call("trimClip", { clip: "title", edge: "end", frame: 60 })],
      "first",
    ],
    ["a name to a muted check", [mute("box")], [nameClip("bg", "A")]],
    ["a hidden layer to a text on it", [hide, text("A")], "first"],
    ["another layer's flag to a new clip", [rect(310, {}, "background")], [hide]],
    ["a muted sound to its name", [silence, nameClip("song", "A")], "first"],
    ...[
      trim("title", 60),
      move("title", 10),
      text("Mine"),
      call("setClipGroup", { clips: ["title", "bg"], group: "g" }),
    ].map((c): [string, OperationCall[], OperationCall[]] => [
      `${c.type} of a neighbour to taking out a clip with a muted check`,
      [call("removeClip", { clip: "box" })],
      [c],
    ]),
    ["a clip elsewhere to a layer's flag", [hide], [rect(320, {}, "background")]],
    [
      "a text that reads like an id that is gone",
      [text("box")],
      [call("removeClip", { clip: "box" })],
    ],
    ["one asset's file to another's", [relink("logo", "a.png"), relink("music", "b.mp3")], "first"],
    ["an asset's file to a text", [relink("logo", "a.png"), text("A")], "first"],
    ["a trim to the file of the clip's font", [relink("heading", "a.ttf")], [trim("title", 60)]],
    ["an asset that is gone to another's file", [relink("logo", "a.png")], [lose("inter")]],
  ];
  it.each(cases)("%s", (_, calls, mine) => {
    const r = review(calls, mine === "first" ? { off: [0] } : { mine });
    expect(r.changes.slice(mine === "first" ? 1 : 0)).toEqual(
      calls.slice(mine === "first" ? 1 : 0).map(() => ({ status: "selected" })),
    );
    const undone = applyBatch(r.doc, r.inverse, noNewIds());
    expect("doc" in undone && undone.doc).toEqual(r.current);
  });
});

describe("held back", () => {
  const lone = { name: "A", kind: "visual" };
  const cases: [string, OperationCall[], OperationCall[] | "first"][] = [
    // the same value
    [
      "the same setting",
      [settings({ background: "#222222" })],
      [settings({ background: "#333333" })],
    ],
    ["the same name", [nameClip("title", "A")], [nameClip("title", "B")]],
    ["a clip the first adds", [rect(200, { id: "c_new" }), nameClip("c_new", "A")], "first"],
    ["a track the first adds", [track("t_new"), rect(0, {}, "t_new")], "first"],
    ["a clip that is gone", [nameClip("box", "A")], [call("removeClip", { clip: "box" })]],
    [
      "a track that is gone",
      [nameTrack("background", "A")],
      [call("removeTrack", { track: "background" })],
    ],
    ["taking out a clip that changed", [call("removeClip", { clip: "box" })], [fill]],
    [
      "a split of a clip that changed",
      [call("splitClip", { clip: "title", at: 45 })],
      [text("Mine")],
    ],
    // time
    ["a place that isn't free now", [move("box", 220), rect(120)], "first"],
    ["a place the creator took", [rect(200)], [rect(210)]],
    [
      "a start after a trim",
      [move("box", 200)],
      [call("trimClip", { clip: "box", edge: "end", frame: 150 })],
    ],
    ["a start after a move", [move("box", 200)], [move("box", 130)]],
    [
      "a trim after a move",
      [call("trimClip", { clip: "box", edge: "end", frame: 150 })],
      [move("box", 125)],
    ],
    // order
    ["a new layer among other layers", [track("a"), track("b")], "first"],
    [
      "an order of other layers",
      [call("reorderTracks", { order: ["main", "background", "locked", "audio"] })],
      [track("mine")],
    ],
    [
      "a clip on layers in another order",
      [call("reorderTracks", { order: ["main", "background", "locked", "audio"] }), rect(200)],
      "first",
    ],
    [
      "a modifier among other modifiers",
      [
        call("removeModifier", { clip: "title", modifier: "blur" }),
        call("addModifier", { clip: "title", modifier: { type: "Blur", props: {} } }),
      ],
      "first",
    ],
    [
      "an order of other modifiers",
      [call("moveModifier", { clip: "title", modifier: "blur", index: 0 })],
      [call("addModifier", { clip: "title", modifier: { type: "Blur", props: {} } })],
    ],
    [
      "clips moved by tracks that moved",
      [call("moveClips", { clips: ["box"], tracks: -1, by: 200 })],
      [call("addTrack", { track: lone, index: 1 })],
    ],
    // what a value is measured by
    ["frames at another rate", [rect(200)], [settings({ fps: 60 })]],
    ["a rate over other frames", [settings({ fps: 60 })], [move("box", 130)]],
    ["pixels of another size", [settings({ width: 1080 }), rect(200)], "first"],
    ["half of another size", [settings({ width: 640 }), settings({ height: 360 })], "first"],
    [
      "a time in a video of another length",
      [settings({ durationFrames: 600 }), rect(400)],
      "first",
    ],
    // what a name stands for
    [
      "an asset the first adds",
      [
        call("addAsset", { asset: { id: "pic", type: "image", path: "p.png" } }),
        rect(200, { component: "Image", props: { asset: "pic" } }),
      ],
      "first",
    ],
    [
      "the file of an asset the first adds",
      [
        call("addAsset", { asset: { id: "pic", type: "image", path: "p.png" } }),
        relink("pic", "q.png"),
      ],
      "first",
    ],
    ["the file of an asset with another one", [relink("logo", "a.png")], [relink("logo", "b.png")]],
    ["the file of an asset that is gone", [relink("inter", "a.ttf")], [lose("inter")]],
    ["taking out an asset with another file", [lose("inter")], [relink("inter", "a.ttf")]],
    [
      "a clip for a file the first sets",
      [relink("logo", "a.png"), rect(200, { component: "Image", props: { asset: "logo" } })],
      "first",
    ],
    ["a muted check of an image with another file", [mute("mark")], [relink("logo", "a.png")]],
    ["a volume for a sound with another file", [volume], [relink("music", "a.mp3")]],
    [
      "a group the first makes",
      [
        call("setClipGroup", { clips: ["bg"], group: "g" }),
        call("setClipGroup", { clips: ["box"], group: "g" }),
      ],
      "first",
    ],
    [
      "a volume for another sound",
      [
        call("addAsset", { asset: { id: "a2", type: "audio", path: "2.mp3" } }),
        call("setAudioClip", { clip: "song", volume: 0.5 }),
      ],
      [
        call("addAsset", { asset: { id: "a3", type: "audio", path: "3.mp3" } }),
        call("setAudioClip", { clip: "song", asset: "a3" }),
      ],
    ],
    // how much of a clip a change is for
    ...(
      [
        ["title", nameClip("title", "A")],
        ["title", call("setClipMeta", { clip: "title", enabled: false })],
        ["title", call("addModifier", { clip: "title", modifier: { type: "Blur" } })],
        ["title", text("A")],
        ["title", call("setClipGroup", { clips: ["title"], group: "g" })],
        ["title", call("setTrackMeta", { track: "main", hidden: true })],
        ["song", call("setAudioClip", { clip: "song", volume: 0 })],
      ] as const
    ).flatMap(([clip, then]): [string, OperationCall[], OperationCall[] | "first"][] => {
      const about = `${then.type} ${JSON.stringify(then.payload)}`;
      const split = call("splitClip", { clip, at: 45 });
      const trim = call("trimClip", { clip, edge: "end", frame: 60 });
      return [
        [`${about}, half the clip in the draft`, [split, then], "first"],
        [`${about}, a trimmed clip in the draft`, [trim, then], "first"],
        [`${about}, half the clip now`, [then], [split]],
        [`${about}, a trimmed clip now`, [then], [trim]],
      ];
    }),
    // what a length or a size was set around
    [
      "a length and a clip of the draft past it",
      [rect(400), settings({ durationFrames: 430 })],
      "first",
    ],
    [
      "a length and a clip of the creator's past it",
      [settings({ durationFrames: 180 })],
      [rect(200)],
    ],
    ["a size and a place in pixels", [settings({ width: 1080 })], [boxProp("w", 1900)]],
    ["a hidden layer and a clip put on it", [hide], [rect(200)]],
    ...[
      boxProp("w", 1900),
      call("setProp", { clip: "box", path: ["transform", "scale"], value: 5 }),
    ].flatMap((c): [string, OperationCall[], OperationCall[] | "first"][] => [
      [`a size and a larger clip by ${JSON.stringify(c.payload)}`, [settings({ width: 640 })], [c]],
      [`${JSON.stringify(c.payload)} and a size left out`, [settings({ width: 640 }), c], "first"],
    ]),
    // whether it shows or sounds at all
    ["a clip on a new layer whose hiding is left out", [hide, rect(200)], "first"],
    ["a clip on a layer hidden since", [rect(200)], [hide]],
    [
      "a clip moved to a layer hidden since",
      [call("moveClip", { clip: "box", track: "background", from: 300 })],
      [call("setTrackMeta", { track: "background", hidden: true })],
    ],
    ["a volume of a track whose muting is left out", [silence, volume], "first"],
    ["a volume of a track muted since", [volume], [silence]],
    [
      "a clip turned on where hiding its layer is left out",
      [hide, call("setClipMeta", { clip: "box", enabled: false })],
      "first",
    ],
    // a check is muted for what it finds
    [
      "a muted check and a length left out",
      [settings({ durationFrames: 60 }), mute("box")],
      "first",
    ],
    [
      "a muted check and a length changed since",
      [mute("box")],
      [settings({ durationFrames: 400 })],
    ],
    ["a muted check and a hidden layer", [mute("box")], [hide]],
    ["a muted check and another clip", [mute("box")], [rect(200)]],
    [
      "a check no longer muted and a trim",
      [call("unmuteCheck", { check: "offscreen", clip: "box" })],
      [trim("title", 60)],
    ],
    // pixels of another size, also of one value
    ...[
      boxProp("w", 1080),
      call("setProp", { clip: "box", path: ["transform", "x"], value: 540 }),
      call("addModifier", { clip: "box", modifier: { type: "Blur" } }),
      call("setAnimated", {
        clip: "box",
        path: ["transform", "anchorX"],
        animated: true,
        frame: 120,
      }),
    ].flatMap((c): [string, OperationCall[], OperationCall[] | "first"][] => [
      [`${c.type} in pixels of a size left out`, [settings({ width: 1080 }), c], "first"],
      [`${c.type} in pixels of a size changed since`, [c], [settings({ width: 1080 })]],
    ]),
    [
      "a volume for another file under the sound's id",
      [call("setAudioClip", { clip: "song", volume: 0.5 })],
      [
        call("addAsset", { asset: { id: "tmp", type: "audio", path: "t.mp3" } }),
        call("setAudioClip", { clip: "song", asset: "tmp" }),
        call("removeAsset", { asset: "music" }),
        call("addAsset", { asset: { id: "music", type: "audio", path: "other.mp3" } }),
        call("setAudioClip", { clip: "song", asset: "music" }),
      ],
    ],
    // a list without ids is one value
    [
      "a list that changed",
      [call("muteCheck", { check: "offscreen", clip: "bg", reason: "A" })],
      [call("unmuteCheck", { check: "offscreen", clip: "box" })],
    ],
  ];
  it.each(cases)("%s", (_, calls, mine) => {
    const r = review(calls, mine === "first" ? { off: [0] } : { mine });
    expect(r.changes.at(-1)).toMatchObject({ status: "blocked" });
    if (calls.length === 1 || mine === "first") expect(r.doc).toEqual(r.current);
  });

  it("a same-id stand-in for a clip, track or asset the first adds", () => {
    const pic = (path: string) => call("addAsset", { asset: { id: "pic", type: "image", path } });
    for (const [first, then, mine] of [
      [rect(200, { id: "n" }), nameClip("n", "A"), rect(230, { id: "n" })],
      [
        rect(200, { id: "n" }),
        call("muteCheck", { check: "offscreen", clip: "n", reason: "A" }),
        rect(230, { id: "n" }),
      ],
      [track("n"), rect(0, {}, "n"), track("n")],
      [pic("A.png"), rect(200, { component: "Image", props: { asset: "pic" } }), pic("B.png")],
    ] as const) {
      const r = review([first, then], { off: [0], mine: [mine] });
      expect(r.statuses).toEqual(["skipped", "blocked"]);
      expect(r.doc).toEqual(r.current);
    }
  });

  it("a clip turned off that came from a hidden layer since, but not from one shown", () => {
    for (const hidden of [true, false]) {
      const base = exampleProject() as Loose;
      base.tracks[1].hidden = hidden;
      const mine = [call("moveClip", { clip: "box", track: "background", from: 300 })];
      const calls = [call("setClipMeta", { clip: "box", enabled: false })];
      expect(review(calls, { base, mine }).statuses).toEqual([hidden ? "blocked" : "selected"]);
    }
  });

  it("anything, once a file of the project changed", () => {
    const base = exampleProject();
    const seen = [{ file: "components/Rect.tsx" }];
    const r = replayDraft(base, base, [{ call: fill }], noNewIds(), seen);
    expect("changes" in r && r.changes).toMatchObject([
      { status: "blocked", held: { why: "measured", at: seen[0], leftOut: [], edited: true } },
    ]);
  });

  it("the switch of a modifier that is another effect now", () => {
    const off = call("setModifierEnabled", { clip: "title", modifier: "blur", enabled: false });
    const base = exampleProject();
    const current = JSON.parse(JSON.stringify(base));
    current.tracks[1].clips[0].modifiers[1].type = "Shadow";
    const r = replayDraft(base, current, [{ call: off }], noNewIds());
    expect("changes" in r && r.changes).toMatchObject([{ status: "blocked" }]);
  });

  it("an asset only a component's default names", () => {
    const props = { logos: p.list(p.asset({ kind: "image" }), { default: ["logo"] }) };
    const ctx = { ...testContext(), components: new Map([["Badge", { props }]]) };
    const base = JSON.parse(JSON.stringify(exampleProject()));
    base.tracks[2].clips = [];
    const calls = [rect(200, { component: "Badge" })];
    const mine = [
      call("removeAsset", { asset: "logo" }),
      call("addAsset", { asset: { id: "logo", type: "image", path: "mine.png" } }),
    ];
    expect(review(calls, { mine, base, ctx: ctx as never }).statuses).toEqual(["blocked"]);
  });
});

describe("whatever nobody thought of", () => {
  const held = (calls: OperationCall[], mine: OperationCall[]) =>
    review(calls, { mine }).changes[0];
  const blind = (r: ReturnType<typeof held>) =>
    expect(r).toMatchObject({ status: "blocked", held: { why: "unknown" } });

  it("every public operation is one a reviewer looked at", () => {
    // left out here: held back until someone checks that all it reads shows (`SHOWN`)
    const types = publicOperationTypes().filter((t) => t !== "setProjectPref");
    expect([...SHOWN].sort()).toEqual(types.sort());
  });

  it("every member of the format is a kind of value", () => {
    const { settings, assets, tracks, ...top } = projectSchema.shape;
    const lost = (doc: ProjectDoc, t: { clip?: string; path: string[] }) =>
      kindsOf(doc, t, testContext()).includes(undefined);
    const of = (shape: object, at: string[], clip?: string) =>
      Object.keys(shape)
        .map((k) => ({ ...(clip ? { clip } : {}), path: [...at, k] }))
        .filter((t) => lost(exampleProject(), t));
    const [visual, audio] = tracks.element.options;
    expect([
      ...of(settings.shape, ["settings"]),
      ...of(assets.element.shape, ["assets", "logo"]),
      ...of(visual.shape, ["tracks", "main"]),
      ...of(audio.shape, ["tracks", "audio"]),
      ...of(visualClipSchema.shape, [], "title"),
      ...of(audioClipSchema.shape, [], "song"),
      ...of(TRANSFORM_FIELDS, ["transform"], "title"),
      ...of(
        visualClipSchema.shape.modifiers.unwrap().element.shape,
        ["modifiers", "blur"],
        "title",
      ),
      ...of(top.checks.unwrap().shape, ["checks"]),
      ...of(top.markers.unwrap().element.shape, ["markers", "mk_drop"]),
    ]).toEqual([]);
    // the entries of a list without ids are one value: each of their members is known too
    const { muted, mutedFiles } = top.checks.unwrap().shape;
    for (const [name, list] of Object.entries({ muted, mutedFiles }))
      for (const [members, known] of [
        [Object.keys(list.unwrap().element.shape), true],
        [["check", "until"], false],
      ] as const) {
        const entry = Object.fromEntries(members.map((m) => [m, "a"]));
        const doc = { ...exampleProject(), checks: { [name]: [entry] } } as ProjectDoc;
        for (const path of [["checks"], ["checks", name]])
          expect(!lost(doc, { path }), `${path}: ${members}`).toBe(known);
      }
    expect(Object.keys(top).sort()).toEqual(["checks", "markers", "schemaVersion"]);
    // and one that isn't is none
    for (const t of [
      { path: ["colorSpace"] },
      { path: ["settings", "x"] },
      { path: ["assets", "logo", "x"] },
      { path: ["tracks", "main", "x"] },
      { path: ["checks", "x"] },
      { path: ["markers", "mk_drop", "x"] },
      { clip: "title", path: ["x"] },
      { clip: "title", path: ["transform", "z"] },
      { clip: "title", path: ["modifiers", "blur", "x"] },
    ])
      expect(lost(exampleProject(), t), t.path.join(".")).toBe(true);
  });

  it("a new member, written or changed since, inside a new clip too", () => {
    const added = run(exampleProject(), rect(200, { id: "n" })).doc as ReturnType<
      typeof JSON.parse
    >;
    added.tracks[1].clips.at(-1).matte = "title";
    expect(kindsOf(added, { clip: "n", path: [] }, testContext())).toContain(undefined);
    for (const change of [
      (d: ReturnType<typeof JSON.parse>) => (d.settings.colorSpace = "p3"),
      (d: ReturnType<typeof JSON.parse>) => (d.tracks[1].clips[1].matte = "title"),
      (d: ReturnType<typeof JSON.parse>) => (d.tracks[1].clips[0].transform = { z: 1 }),
    ]) {
      const base = exampleProject();
      const current = JSON.parse(JSON.stringify(base));
      change(current);
      const r = replayDraft(base, current, [{ call: nameClip("bg", "A") }], noNewIds());
      expect("changes" in r && r.changes).toMatchObject([
        { status: "blocked", held: { why: "measured" } },
      ]);
    }
  });

  it("a new operation, whatever it does", () => {
    const about = getOperation("setClipMeta")?.about;
    // it reads the width and tells nobody
    registerOperation({
      ...(getOperation("setClipMeta") as Operation<unknown>),
      type: "nameByWidth",
      about,
    } as Operation<unknown>);
    const calls = [call("nameByWidth", { clip: "title", name: "Wide" })];
    blind(held(calls, [turn]));
    expect(review(calls, {}).statuses).toEqual(["selected"]);
    expect(review([turn, ...calls], { off: [0] }).statuses).toEqual(["skipped", "blocked"]);
  });
});

describe("says what holds a change back, and whose doing it is", () => {
  const at = (clip: string, ...path: string[]) => ({ clip, path });
  const length = { path: ["settings", "durationFrames"] };
  const mine = { leftOut: [], edited: true };
  const out = { leftOut: [0], edited: false };
  const cases: [string, OperationCall[], OperationCall[], object][] = [
    [
      "a trim",
      [text("A")],
      [trim("title", 60)],
      { why: "measured", at: at("title", "duration"), ...mine },
    ],
    [
      "a trim left out",
      [trim("title", 60), text("A")],
      [],
      { why: "measured", at: at("title", "duration"), ...out },
    ],
    [
      "one left out and one made since",
      [trim("title", 60), text("A")],
      [trim("title", 50)],
      { why: "measured", at: at("title", "duration"), leftOut: [0], edited: true },
    ],
    [
      "a length",
      [settings({ durationFrames: 600 }), rect(400)],
      [],
      { why: "measured", at: length, ...out },
    ],
    [
      "a name",
      [nameClip("box", "A")],
      [nameClip("box", "B")],
      { why: "written", at: at("box", "name"), ...mine },
    ],
    [
      "a clip the draft adds",
      [turn, rect(200, { id: "n" }), nameClip("n", "A")],
      [],
      { why: "written", leftOut: [1], edited: false },
    ],
    [
      "a group",
      [call("setClipGroup", { clips: ["box"], group: "g" })],
      [call("setClipGroup", { clips: ["bg"], group: "g" })],
      { why: "named", at: at("bg", "group"), ...mine },
    ],
    [
      "an asset's file",
      [relink("logo", "a.png")],
      [relink("logo", "b.png")],
      { why: "written", at: { path: ["assets", "logo", "path"] }, ...mine },
    ],
    [
      "the file of an asset that is gone",
      [relink("inter", "a.ttf")],
      [lose("inter")],
      { why: "refused", at: { path: ["assets", "inter"] }, ...mine },
    ],
    // "The timing changed."
    [
      "a move after a move",
      [move("box", 200)],
      [move("box", 130)],
      { why: "measured", at: at("box", "from"), ...mine },
    ],
    [
      "a move after a trim",
      [move("box", 200)],
      [trim("box", 130, "start")],
      { why: "measured", at: at("box", "duration"), ...mine },
    ],
    [
      "a trim after a trim",
      [trim("box", 150)],
      [trim("box", 130, "start")],
      { why: "measured", at: at("box", "duration"), ...mine },
    ],
    [
      "a value of a clip that is gone, another one left out",
      [fill, settings({ durationFrames: 90 })],
      [call("removeClip", { clip: "box" })],
      { why: "measured", at: at("box"), ...mine },
    ],
    [
      "a name of a clip that is gone, a value of it left out",
      [fill, nameClip("box", "A")],
      [call("removeClip", { clip: "box" })],
      { why: "refused", at: at("box"), ...mine },
    ],
    [
      "the place of a clip whose removal is left out, recoloured since",
      [call("removeClip", { clip: "box" }), rect(130)],
      [fill],
      { why: "refused", at: at("box"), ...out },
    ],
    [
      "a rate after a move of a clip at 0, a name left out",
      [nameClip("bg", "A"), settings({ fps: 60 })],
      [move("title", 10)],
      { why: "written", at: at("title", "from"), ...mine },
    ],
    [
      "a move left out after a rate that is left out",
      [settings({ fps: 60 }), move("box", 300)],
      [],
      { why: "written", at: { path: ["settings", "fps"] }, ...out },
    ],
    [
      "a move at another rate",
      [move("box", 200)],
      [settings({ fps: 60 })],
      { at: { path: ["settings", "fps"] }, ...mine },
    ],
    // an overlap
    [
      "a clip in the way",
      [rect(200)],
      [move("box", 190)],
      { why: "refused", at: at("box", "from"), ...mine },
    ],
    [
      "a new clip in the way",
      [rect(200)],
      [rect(210)],
      { why: "refused", at: at("c_mine1"), ...mine },
    ],
    [
      "a clip in the way that got longer",
      [rect(90)],
      [trim("title", 100)],
      { why: "refused", at: at("title", "duration"), ...mine },
    ],
    [
      "a clip in the way whose move is left out",
      [move("box", 220), rect(120)],
      [],
      { why: "refused", at: at("box", "from"), ...out },
    ],
    // its undo would give back another clip
    [
      "a move to another layer after a name",
      [call("moveClip", { clip: "box", track: "background", from: 300 })],
      [nameClip("box", "A")],
      { why: "effect", at: at("box", "name"), ...mine },
    ],
    // another refusal
    [
      "a lock",
      [rect(200)],
      [call("setTrackMeta", { track: "main", locked: true })],
      { why: "refused", at: { path: ["tracks", "main", "locked"] }, ...mine },
    ],
    [
      "a clip that is gone",
      [nameClip("box", "A")],
      [call("removeClip", { clip: "box" }), text("A")],
      { why: "refused", at: at("box"), ...mine },
    ],
  ];
  // which of two moved or trimmed it into the way can't be told: no `at`, nobody
  it("nobody, when a clip in the way was moved by one and trimmed by another", () => {
    const calls = [move("box", 220), rect(120)];
    const { changes } = review(calls, { off: [0], mine: [trim("box", 170)] });
    expect(changes[1]).toMatchObject({ status: "blocked" });
    expect(changes[1]).toHaveProperty("held", { why: "refused", leftOut: [], edited: false });
  });

  // the creator's move alone is followed: with only it the key goes in
  it("not the creator's own move beside one that is left out", () => {
    const key = call("setAnimated", {
      clip: "title",
      path: ["transform", "rotation"],
      animated: true,
      frame: 20,
    });
    const calls = [move("title", 5), key];
    const edit = { mine: [move("title", 9)] };
    expect(review([key], edit).statuses).toEqual(["selected"]);
    expect(review(calls, { ...edit, off: [0] }).changes[1]).toMatchObject({
      held: { why: "measured", at: at("title", "from"), ...out },
    });
  });

  describe("a deleted clip is gone, not trimmed or moved", () => {
    const gone = call("removeClip", { clip: "title" });
    const noTrack = call("removeTrack", { track: "main" });
    const start = trim("title", 5, "start");
    const slide = move("title", 5);
    const long = settings({ durationFrames: 500 });
    const whole = { at: at("title"), ...mine };
    const cases: [string, OperationCall[], OperationCall[]][] = [
      ["a trim after a trim", [trim("title", 50)], [trim("title", 60), gone]],
      ["a trim after a move", [trim("title", 50)], [slide, gone]],
      ["a removal after a move", [gone], [slide, gone]],
      ["a move after both at once", [move("title", 12)], [slide, trim("title", 20, "start"), gone]],
      ["a trim after its track went", [trim("title", 50)], [slide, noTrack]],
      ["a project length", [long], [trim("title", 60), gone]],
      ["a hidden track", [hide], [start, gone]],
      ["a trim, another left out", [trim("title", 60), trim("title", 50)], [start, gone]],
      ["a trim, a move left out", [slide, trim("title", 50)], [move("title", 9), gone]],
    ];
    it.each(cases)("%s", (_, calls, edits) => {
      const off = calls.length > 1 ? [0] : [];
      const { held } = review(calls, { off, mine: edits, seen: true }).changes.at(-1) as Loose;
      expect(held).toEqual({ why: expect.any(String), ...whole });
    });

    const last = (calls: OperationCall[], edits: OperationCall[], undone: number) =>
      review(calls, { mine: edits, undone }).changes.at(-1);
    it("one that Undo brought back is there: what was done to it before counts again", () => {
      const cut = [trim("title", 50)];
      expect(last(cut, [gone], 1)).toMatchObject({ held: { why: "written", ...whole } });
      expect(last(cut, [trim("title", 60), gone], 1)).toMatchObject({
        held: { why: "measured", at: at("title", "duration"), ...mine },
      });
      expect(last(cut, [slide, gone], 1)).toMatchObject({
        held: { why: "measured", at: at("title", "from"), ...mine },
      });
    });

    it("one the draft puts back, its removal left out", () => {
      const clip = structuredClone(clipOf(exampleProject(), "title"));
      const calls = [gone, call("addClip", { track: "main", clip }), trim("title", 50)];
      expect(review(calls, { off: [0] }).changes[2]).toMatchObject({
        held: { why: "written", at: at("title"), leftOut: [0, 1], edited: false },
      });
    });
  });

  // so a "from" isn't always a move
  it("both, when one moved the clip and the other trimmed its start", () => {
    const calls = [move("title", 5), settings({ durationFrames: 500 })];
    expect(review(calls, { off: [0], mine: [trim("title", 5, "start")] }).changes[1]).toMatchObject(
      {
        held: { at: at("title", "from"), leftOut: [0], edited: true },
      },
    );
  });

  it("not a change that is only out because of the same edit", () => {
    const mine = [call("removeClip", { clip: "box" })];
    const { changes } = review([fill, nameClip("box", "A")], { mine });
    expect(changes).toMatchObject(
      [0, 1].map(() => ({ held: { at: at("box"), leftOut: [], edited: true } })),
    );
  });

  it.each(cases)("%s", (_, calls, edits, held) => {
    const off = calls.length > 1 ? [calls.length - 2] : [];
    const change = review(calls, { off, mine: edits }).changes.at(-1);
    expect(change).toMatchObject({ status: "blocked", held });
  });
});

describe("each kind that holds a change back does so by itself", () => {
  const base = exampleProject() as Loose;
  const box = base.tracks[1].clips[1];
  box.modifiers = ["m1", "m2"].map((id) => ({ id, type: "Shadow", props: {} }));
  const at120 = { keyframes: [{ id: "k1", frame: 120, value: 0 }] };
  box.transform = { y: 0, opacity: at120 };
  base.assets.push({ id: "snd2", type: "audio", path: "2.mp3" });
  base.tracks[3].clips[0].duration = 100;
  for (const id of ["empty", "empty2"])
    base.tracks.push({ id, name: id, kind: "visual", clips: [] });
  const meta = (clip: string, x: object) => call("setClipMeta", { clip, ...x });
  const order = call("reorderTracks", {
    order: ["main", "background", "locked", "audio", "empty", "empty2"],
  });

  /** Calls that write a value of each kind, which are also what may differ. */
  const by: Record<string, OperationCall[]> = {
    words: [nameClip("box", "A"), nameClip("song", "A")],
    background: [settings({ background: "#222222" })],
    asset: [call("addAsset", { asset: { id: "n", type: "image", path: "n.png" } })],
    checks: [mute("box")],
    flag: [hide, silence],
    size: [settings({ width: 640 }), settings({ height: 640 })],
    length: [settings({ durationFrames: 400 })],
    layer: [track("n")],
    layerOrder: [order],
    lane: [call("removeClip", { clip: "box" }), call("moveClip", { clip: "box", track: "empty" })],
    place: [call("moveClip", { clip: "box", track: "empty" })],
    start: [move("box", 140), move("song", 50)],
    extent: [trim("box", 170), trim("song", 90)],
    content: [rect(320, { component: "Gradient" }, "background")],
    pixels: [call("setProp", { clip: "box", path: ["transform", "x"], value: 5 })],
    sound: [call("setAudioClip", { clip: "song", asset: "snd2" })],
    look: [fill],
    switch: [meta("box", { enabled: false }), meta("song", { enabled: false })],
    volume: [volume],
    group: ["box", "song"].map((id) => call("setClipGroup", { clips: [id], group: "g" })),
    frames: [
      call("setKeyframe", { clip: "box", path: ["transform", "opacity"], frame: 140, value: 1 }),
    ],
    modifierOrder: [call("moveModifier", { clip: "box", modifier: "m2", index: 0 })],
  };
  const reseed = (d: Loose) => {
    for (const clip of [d.tracks[1].clips[1], d.tracks[3].clips[0]]) clip.seed = "s";
  };

  // a start alone, with the clip's keys where they were: no move to follow
  const restart = (d: Loose) => {
    d.tracks[1].clips[1].from += 2;
  };

  /** What holds each kind back, in the same clip or track and elsewhere: all `FREE` leaves out. */
  const holds: Record<string, string[]> = {
    own: [
      "words: extent content sound",
      "flag: extent content sound",
      "extent: place",
      "place: flag",
      "pixels: extent content",
      "sound: extent content",
      "look: extent content",
      "switch: flag extent content sound",
      "volume: flag extent content sound",
      "group: extent content sound",
      "modifierOrder: extent content",
      "frames: start",
    ],
    others: [
      "checks: background flag size length asset layer layerOrder start extent content pixels sound look switch volume group modifierOrder",
      "size: size content pixels switch",
      "length: lane start extent content sound switch",
      "lane: layerOrder",
      "start: length",
      "extent: length",
      "content: size",
      "pixels: size",
      "layer: layer",
    ],
  };
  /** The rest, which another rule holds back as well. */
  const also: Record<string, string[]> = {
    own: [
      // a start or a length is a frame too, and a key is what its value is too: two rows hold
      "start: extent content sound",
      "extent: content sound",
      "frames: extent content sound",
      // the same value: written
      "start: place start",
      "extent: start extent",
      "place: place",
      "sound: sound",
      // it wouldn't do the same, or with another undo
      "place: extent content sound",
      // a new clip is nowhere else
      "content: extent content sound",
      // a clip that comes to a track or leaves it is also one in the track's list, which holds
      "flag: place lane",
    ],
    others: [
      // the same value: written
      "checks: checks",
      "length: length",
      "rate: rate",
      // a rate writes and moves every frame, and frames are written for their rate
      "checks: rate",
      "length: rate",
      "rate: length lane start extent",
      "frames: rate",
      // it wouldn't do the same, or with another undo
      "layer: layerOrder",
      "layerOrder: layer layerOrder",
      // a clip that comes to a track or leaves it has a place there and is in its list: two hold
      "checks: lane place",
      "layerOrder: lane place",
      "place: layerOrder",
    ],
  };
  const entries = (table: Record<string, string[]>) =>
    Object.entries(table).flatMap(([side, rows]) =>
      rows.flatMap((row) => {
        const [kind, differ = ""] = row.split(": ");
        return differ.split(" ").map((d) => `${side} ${kind} ${d}`);
      }),
    );

  const IN_CLIP =
    "words place start extent content pixels sound look switch volume group modifierOrder frames";
  /** Whether a difference of kind `d` can be met there at all. */
  function possible(side: string, kind: string, d: string) {
    // frames are only ever written: what differs is a start, a length or a value
    if (d === "frames") return false;
    if (side === "others") return true;
    // only a clip and a track have anything of their own
    if (!`${IN_CLIP} flag`.split(" ").includes(kind)) return false;
    // no sound in a clip that has a look
    if (d === "sound" && ["look", "pixels", "modifierOrder"].includes(kind)) return false;
    return `${IN_CLIP} flag${kind === "flag" ? " lane" : ""}`.split(" ").includes(d);
  }

  it("the table is complete: a kind freed by mistake is missed here", () => {
    const missing = Object.entries(FREE).flatMap(([kind, row]) =>
      (["own", "others"] as const).flatMap((side) =>
        Object.keys(FREE)
          .filter((d) => !row[side].has(d as never) && possible(side, kind, d))
          .map((d) => `${side} ${kind} ${d}`),
      ),
    );
    expect(missing.sort()).toEqual([...entries(holds), ...entries(also)].sort());
  });

  it.each(entries(holds))("%s", (entry) => {
    const [side, kind, d] = entry.split(" ") as ["own" | "others", keyof typeof FREE, never];
    type Pair = { calls: OperationCall[] } & Omit<Parameters<typeof review>[1], "base">;
    const pairs: Pair[] = (by[kind] ?? []).flatMap((write): Pair[] => [
      ...(d === "content" ? [{ calls: [write], byHand: reseed }] : []),
      ...(d === "start" ? [{ calls: [write], byHand: restart }] : []),
      ...(by[d] ?? []).map((edit) => ({ calls: [write], mine: [edit] })),
    ]);
    // the creator took out the same layer as the change that is out: the lists are alike
    const [one, other] = ["empty", "empty2"].map((id) => call("removeTrack", { track: id }));
    if (one && other && kind === "layer" && d === "layer")
      pairs.push({ calls: [one, other], off: [0], mine: [one] });
    const status = ({ calls, ...edits }: Pair) => review(calls, { base, ...edits }).statuses.at(-1);
    const held = pairs.filter((p) => status(p) === "blocked");
    const row = FREE[kind][side] as Set<string>;
    row.add(d);
    try {
      expect(held.some((p) => status(p) === "selected")).toBe(true);
    } finally {
      row.delete(d);
    }
  });
});

// more than the 125,000 or so a call takes: about 1 s on a fast Mac, 6 s on CI's
it("a list or keys longer than a call's arguments", () => {
  const long = Array.from({ length: 200_000 }, (_, i) => i % 7);
  const ctx = {
    ...testContext(),
    components: new Map([["L", { props: { xs: p.list(p.number(), { default: [] }) } }]]),
  };
  const list = rect(200, { component: "L", props: { xs: long } });
  const keyframes = long
    .slice(0, 150_000)
    .map((v, i) => ({ id: `q${i}`, frame: 200 + i, value: v }));
  const keys = rect(200, { props: { w: { keyframes } } });
  for (const c of [list, keys])
    expect(review([rect(240), c], { off: [0], ctx: ctx as never }).statuses).toEqual([
      "skipped",
      "selected",
    ]);
}, 30_000);

it("random drafts, with any changes left out and any edits of the creator's: nothing is lost", () => {
  const seeds = 600 * Number(env.KINETIC_FUZZ_SEEDS ?? 1);
  let clean = 0;
  for (let seed = 1; seed <= seeds; seed++) {
    const rnd = seeded(seed);
    const base = editingDoc() as ProjectDoc;
    let n = 0;
    const ctx = { ...testContext(), newId: (k: string) => `${k}_r${++n}` };
    const steps: { call: OperationCall; ids?: readonly string[]; choice?: "skip" }[] = [];
    let view = base;
    for (let i = 0; i < 5; i++) {
      const c = randomCall(view, rnd, i);
      const s = c && stageDraft(view, [c], ctx);
      if (!s || "problem" in s) continue;
      view = s.doc;
      steps.push(...s.steps.map((x) => (rnd() < 0.4 ? { ...x, choice: "skip" as const } : x)));
    }
    let current = base;
    for (let i = 0; i < 2 && rnd() < 0.7; i++) {
      const c = randomCall(current, rnd, 100 + i);
      const r = c && applyBatch(current, [c], ctx);
      if (r && !("problem" in r)) current = r.doc;
    }
    const seen = rnd() < 0.5 ? draftObservations(base, current, []) : [];
    const r = replayDraft(base, current, steps, noNewIds(), seen);
    if ("problem" in r) throw new Error(`seed ${seed}: ${r.problem}`);
    const said = `seed ${seed}: ${JSON.stringify({ steps, changes: r.changes })}`;

    // what it writes is those calls by hand, and its undo gives the project back
    const back = applyBatch(r.doc, r.inverse, noNewIds());
    expect("doc" in back && sameDocument(back.doc, current), said).toBe(true);
    const wrote = touchedValues(current, r.doc, Number.POSITIVE_INFINITY);
    if (r.calls.length === 0) continue;
    clean++;

    // no value the creator changed is written over; keys ride a clip the draft moves
    const theirs = changedSince(base, current).filter(
      (t) => !("file" in t) && !t.path[0]?.startsWith("#") && t.path.length > 0,
    );
    for (const t of theirs) {
      if ("file" in t || isKeyFrameLeaf(t.path)) continue;
      const key = JSON.stringify(t);
      expect(
        wrote.some((w) => JSON.stringify(w) === key),
        `${said} lost ${key}`,
      ).toBe(false);
    }
    // nor does a clip they took out come back
    for (const t of theirs)
      if (!("file" in t) && t.clip !== undefined && clipOf(current, t.clip) === undefined)
        expect(clipOf(r.doc, t.clip), said).toBeUndefined();

    // without edits of the creator's, it is the draft without what was left out or held back
    if (current === base) {
      const ids = steps.flatMap((s, i) =>
        r.changes[i]?.status === "selected" ? (s.ids ?? []) : [],
      );
      const kept = steps.filter((_, i) => r.changes[i]?.status === "selected").map((s) => s.call);
      const hand = applyBatch(base, kept, { ...noNewIds(), newId: () => ids.shift() ?? "none" });
      expect("doc" in hand && sameDocument(hand.doc, r.doc), said).toBe(true);
    }
  }
  expect(clean).toBeGreaterThan(seeds / 4);
}, 20_000);

describe("a member an upgrade moved aside", () => {
  // biome-ignore lint/suspicious/noExplicitAny: a document changed by hand
  const kinds = (change: (main: any, title: any) => void, path?: string[]) => {
    // biome-ignore lint/suspicious/noExplicitAny: as above
    const doc = structuredClone(exampleProject()) as any;
    const main = doc.tracks.find((t: { id: string }) => t.id === "main");
    change(main, main.clips[0]);
    return kindsOf(doc, path ? { path } : { clip: "title", path: [] }, testContext());
  };
  it.each(["v1_name", "v1_modifiers", "v1_name_2", "v2_offset", "v2_seed_12"])(
    "%s of a clip is known, and says no more than a name",
    (name) => {
      const was = kinds(() => {});
      const now = kinds((_, title) => (title[name] = [1]));
      expect(was).not.toContain(undefined);
      expect(now).not.toContain(undefined);
      expect(now.length).toBe(was.length + 1);
    },
  );
  it.each([
    "note",
    "v1_note",
    "v1_seed",
    "v2_name",
    "v3_name",
    "v1_name_1",
    "v1_name_x",
    "v1_locked",
  ])("%s of a clip, which no upgrade makes, still holds everything back", (name) => {
    expect(kinds((_, title) => (title[name] = 1))).toContain(undefined);
  });
  it("counts only where the upgrade renames", () => {
    const track = ["tracks", "main"];
    expect(kinds((main) => (main.v1_locked = 1), track)).not.toContain(undefined);
    expect(kinds((main) => (main.v1_name = 1), track)).toContain(undefined);
    expect(kinds((_, title) => (title.modifiers[0].v1_name = 1))).toContain(undefined);
    expect(kinds(() => {}, ["settings", "v1_name"])).toContain(undefined);
  });
  it("doesn't let in what depends on the clip that goes with it", () => {
    const doc = structuredClone(exampleProject());
    // biome-ignore lint/suspicious/noExplicitAny: as above
    (doc as any).tracks[1].clips[0].v1_name = "Mine";
    const mine = [call("removeClip", { clip: "title" })];
    const status = (c: OperationCall) => review([c], { base: doc, mine }).statuses[0];
    expect(status(fill)).toBe("selected");
    expect(status(text("A"))).toBe("blocked");
    expect(status(settings({ durationFrames: 200 }))).toBe("blocked");
  });
});
