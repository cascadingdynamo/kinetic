/**
 * Which changes of a draft still go in once another is left out or the creator edited the project
 * (#401): the ones that would do exactly what the agent proposed, and depend on nothing that
 * differs. Everything else is held back, with what holds it.
 */
import { env } from "node:process";
import { p } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import { draftObservations, replayDraft, stageDraft } from "../src/draft-replay.js";
import {
  applyBatch,
  changedSince,
  exampleProject,
  type OperationCall,
  type ProjectDoc,
  touchedValues,
} from "../src/index.js";
import { sameDocument } from "../src/operations/self-check.js";
import { isKeyFrameLeaf } from "../src/touched.js";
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
const track = (id: string) => call("addTrack", { track: { id, name: id, kind: "visual" } });

function run(doc: ProjectDoc, ...calls: OperationCall[]) {
  const r = applyBatch(doc, calls, testContext());
  if ("problem" in r) throw new Error(r.problem);
  return r;
}

/** The draft of `calls` on the example, replayed without the changes at `off` once the creator
    made `mine`. */
function review(
  calls: OperationCall[],
  {
    off = [],
    mine = [],
    base = exampleProject(),
    ctx = testContext(),
  }: {
    off?: number[];
    mine?: OperationCall[];
    base?: ProjectDoc;
    ctx?: ReturnType<typeof testContext>;
  },
) {
  const staged = stageDraft(base, calls, ctx);
  if ("problem" in staged) throw new Error(staged.problem);
  const steps = staged.steps.map((s, i) =>
    off.includes(i) ? { ...s, choice: "skip" as const } : s,
  );
  const applied = applyBatch(base, mine, { ...ctx, newId: (k) => `${k}_mine` });
  if ("problem" in applied) throw new Error(applied.problem);
  const current = applied.doc;
  const r = replayDraft(
    base,
    current,
    steps,
    { ...noNewIds(), components: ctx.components },
    draftObservations(base, current, []),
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
});
