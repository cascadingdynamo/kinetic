/**
 * An undo that gives back exactly the document the change started from is always allowed, even
 * when that document was already broken (#259): the undo check judges an undo against the
 * document it returns to. So a hand-broken thing the file holds can be removed or fixed, and the
 * change undone byte for byte, as main runs an undo whose earlier bytes it holds (`returnsTo`).
 *
 * The table is driven from the registry: every registered operation has a row, either cases that
 * break by hand what its undo puts back, or why its undo puts back nothing the file held. A new
 * operation without a row fails the first test.
 */
import { describe, expect, it } from "vitest";
import {
  applyBatch,
  applyBatchToText,
  applyOperation,
  getOperation,
  type OperationCall,
  operationTypes,
  type ProjectDoc,
} from "../src/index.js";
import { sameDocument } from "../src/operations/self-check.js";
import { editingDoc } from "./fixtures.js";
import { noNewIds, testContext } from "./operation-kit.js";

// biome-ignore lint/suspicious/noExplicitAny: hand-written broken documents
type Doc = Record<string, any>;

interface Broken {
  name: string;
  /** Breaks `editingDoc()` by hand, as a person editing project.json might. */
  breakIt: (d: Doc) => void;
  call: OperationCall;
}

const deep = (n: number): unknown => (n === 0 ? 1 : [deep(n - 1)]);

/** Every registered operation: its hand-broken cases, or why its undo puts back nothing it took. */
const ROWS: Record<string, Broken[] | string> = {
  removeAsset: [
    {
      name: "an asset of an unknown type",
      breakIt: (d) => d.assets.push({ id: "v", type: "video", path: "v.mp4" }),
      call: { type: "removeAsset", payload: { asset: "v" } },
    },
    {
      name: "an asset without a path",
      breakIt: (d) => d.assets.push({ id: "v", type: "image" }),
      call: { type: "removeAsset", payload: { asset: "v" } },
    },
    {
      name: "an asset with an absolute path (#206)",
      breakIt: (d) => d.assets.push({ id: "v", type: "image", path: "/home/me/v.png" }),
      call: { type: "removeAsset", payload: { asset: "v" } },
    },
    {
      name: "two assets with the same id",
      breakIt: (d) => d.assets.splice(1, 0, { id: "font", type: "font", path: "g.ttf" }),
      call: { type: "removeAsset", payload: { asset: "font" } },
    },
  ],
  setAssetPath: [
    {
      name: "an asset with an absolute path (#206)",
      breakIt: (d) => {
        d.assets[1].path = "/home/me/v.png";
      },
      call: { type: "setAssetPath", payload: { asset: "pic", path: "v.png" } },
    },
    {
      name: "an asset without a path",
      breakIt: (d) => {
        delete d.assets[1].path;
      },
      call: { type: "setAssetPath", payload: { asset: "pic", path: "v.png" } },
    },
    {
      name: "an asset whose path isn't text, before a member Kinetic doesn't know",
      breakIt: (d) => {
        d.assets[1] = { id: "pic", path: ["v.png"], type: "image", note: "x" };
      },
      call: { type: "setAssetPath", payload: { asset: "pic", path: "v.png" } },
    },
  ],
  removeClip: [
    {
      name: "a clip with a prop of the wrong type",
      breakIt: (d) =>
        d.tracks[0].clips.push({
          id: "cx",
          component: "Box",
          from: 200,
          duration: 5,
          props: { size: "big" },
        }),
      call: { type: "removeClip", payload: { clip: "cx" } },
    },
    {
      name: "a clip that starts before frame 0",
      breakIt: (d) =>
        d.tracks[0].clips.unshift({ id: "cx", component: "Box", from: -5, duration: 2, props: {} }),
      call: { type: "removeClip", payload: { clip: "cx" } },
    },
    {
      name: "a clip with a prop of the wrong type and a muted check (undo: restoreRemoved)",
      breakIt: (d) => {
        d.tracks[0].clips.push({
          id: "cx",
          component: "Box",
          from: 200,
          duration: 5,
          props: { size: "big" },
        });
        d.checks.muted.push({ check: "offscreen", clip: "cx", reason: "x" });
      },
      call: { type: "removeClip", payload: { clip: "cx" } },
    },
  ],
  removeModifier: [
    {
      name: "a modifier of an unknown type, beside another",
      breakIt: (d) => {
        d.tracks[0].clips[0].modifiers = [
          { id: "mx", type: "Nope", props: {} },
          { id: "my", type: "Blur", props: {} },
        ];
      },
      call: { type: "removeModifier", payload: { clip: "c1", modifier: "mx" } },
    },
    {
      name: "the only modifier, of an unknown type",
      breakIt: (d) => {
        d.tracks[0].clips[0].modifiers = [{ id: "mx", type: "Nope", props: {} }];
      },
      call: { type: "removeModifier", payload: { clip: "c1", modifier: "mx" } },
    },
    {
      name: "a modifier with a prop of the wrong type",
      breakIt: (d) => {
        d.tracks[0].clips[0].modifiers = [
          { id: "mx", type: "Blur", props: { radius: "x" } },
          { id: "my", type: "Blur", props: {} },
        ];
      },
      call: { type: "removeModifier", payload: { clip: "c1", modifier: "mx" } },
    },
  ],
  removeTrack: [
    {
      name: "a track whose name isn't text",
      breakIt: (d) => d.tracks.push({ id: "tx", name: 5, kind: "visual", clips: [] }),
      call: { type: "removeTrack", payload: { track: "tx" } },
    },
    {
      name: "a track holding a broken clip",
      breakIt: (d) =>
        d.tracks.push({
          id: "tx",
          name: "Hand",
          kind: "visual",
          clips: [{ id: "cx", component: "Box", from: 0, duration: 5, props: { size: "big" } }],
        }),
      call: { type: "removeTrack", payload: { track: "tx" } },
    },
  ],
  removeKeyframe: [
    {
      name: "a key with a value of the wrong type",
      breakIt: (d) =>
        d.tracks[0].clips[1].props.size.keyframes.splice(1, 0, { id: "k3", frame: 70, value: "x" }),
      call: { type: "removeKeyframe", payload: { clip: "c2", path: ["props", "size"], key: "k3" } },
    },
  ],
  removeMarker: [
    {
      name: "a marker whose name isn't text, between others",
      breakIt: (d) => {
        d.markers = [
          { id: "ma", frame: 1 },
          { id: "mb", name: 5, frame: 2 },
          { id: "mc", frame: 3 },
        ];
      },
      call: { type: "removeMarker", payload: { marker: "mb" } },
    },
    {
      name: "the only marker, at a frame below 0",
      breakIt: (d) => {
        d.markers = [{ id: "ma", frame: -3 }];
      },
      call: { type: "removeMarker", payload: { marker: "ma" } },
    },
  ],
  moveMarker: [
    {
      name: "a marker whose frame isn't whole",
      breakIt: (d) => {
        d.markers = [{ id: "ma", frame: 1.5 }];
      },
      call: { type: "moveMarker", payload: { marker: "ma", frame: 2 } },
    },
  ],
  setProp: [
    {
      name: "fixing a prop of the wrong type",
      breakIt: (d) => {
        d.tracks[0].clips[0].props.size = "big";
      },
      call: { type: "setProp", payload: { clip: "c1", path: ["props", "size"], value: 10 } },
    },
  ],
  setTrackMeta: [
    {
      name: "taking a stray hidden flag off an audio track",
      breakIt: (d) => {
        d.tracks[2].hidden = true;
      },
      call: { type: "setTrackMeta", payload: { track: "a3", hidden: false } },
    },
  ],
  setProjectPref: [
    {
      name: "changing a pref whose old value is deeper than Kinetic writes",
      breakIt: (d) => {
        d.prefs = { "acme.a.b": deep(101) };
      },
      call: { type: "setProjectPref", payload: { id: "acme.a.b", value: 1 } },
    },
  ],
  addMarker: "adds only what it makes: its undo removes it",
  setMarkerName: "its undo is restoreMembers, covered by moveMarker's row (the same undo)",
  addAsset: "adds only what it makes: its undo removes it",
  addClip: "adds only what it makes: its undo removes it",
  addModifier: "adds only what it makes: its undo removes it",
  addTrack: "adds only what it makes: its undo removes it",
  moveClip: "moves a clip: its undo moves it back, as it was",
  moveClips: "moves clips by the same frames and tracks: its undo moves each back, as it was",
  trimClip: "changes the clip's edges and offset, which must be valid frames to trim at all",
  splitClip: "splits a clip it can resolve: its undo is the clips it made, as replaceClips",
  setKeyframe: "a key's undo is restoreValue, covered by setProp's row (the same undo)",
  setAnimated: "its undo is restoreValue, covered by setProp's row (the same undo)",
  setClipMeta: "its undo is restoreMembers, covered by removeModifier's only-modifier row",
  setClipGroup: "its undo is restoreMembers, covered by removeModifier's only-modifier row",
  reorderTracks: "reorders: its undo puts the same tracks back in the old order",
  moveModifier: "moves a modifier: its undo moves it back, as it was",
  setModifierEnabled: "its undo is restoreMembers, covered by removeModifier's only-modifier row",
  setAudioClip: "its undo is restoreMembers, covered by removeModifier's only-modifier row",
  updateSettings:
    "its undo is restoreMembers of the settings (removeModifier's row covers it), or restoreTiming",
  restoreTiming:
    "internal: a frame rate change's undo puts back whole settings and clips, as they were",
  muteCheck: "adds only what it makes: its undo removes it",
  unmuteCheck: "its undo is muteCheck or restoreMembers of the checks (removeModifier's row)",
  restoreValue: "internal: the undo step itself (setProp's row runs it)",
  restoreValues:
    "internal: an agent's save's undo, made only when it gives back the document before exactly (valueUndoCall)",
  restoreMembers: "internal: the undo step itself (removeModifier's only-modifier row runs it)",
  restoreAsset: "internal: the undo step itself (removeAsset's rows run it)",
  restorePref: "internal: the undo step itself (setProjectPref's row runs it)",
  replaceClips: "internal: the undo step itself (splitClip's and trimClip's undo)",
  restoreRemoved: "internal: the undo step itself (removeClip's muted broken-clip row runs it)",
  replaceDocument: "internal outside edit: exempt from the shared rules, its undo the old document",
};

/** Applies the hand-broken case's call; the result, its undo and the document before. */
function removed(c: Broken) {
  const before = editingDoc() as Doc;
  c.breakIt(before);
  const r = applyOperation(before, c.call, testContext());
  if ("problem" in r) throw new Error(`refused: ${r.problem}`);
  return { before, r };
}

describe("an undo that gives back the document it returns to is allowed (#259)", () => {
  it("every registered operation has a row", () => {
    expect(Object.keys(ROWS).sort()).toEqual([...operationTypes()].sort());
  });

  for (const [type, row] of Object.entries(ROWS)) {
    if (typeof row === "string") continue;
    for (const c of row) {
      it(`${type}: ${c.name}, and its undo gives it back`, () => {
        const { before, r } = removed(c);
        const undone = applyBatch(r.doc, [r.inverse], noNewIds(), { returnsTo: before });
        if ("problem" in undone) throw new Error(`undo refused: ${undone.problem}`);
        expect(sameDocument(undone.doc, before), "undo didn't give back the original").toBe(true);
        // redo, as the history runs it: the change again
        const redone = applyBatch(undone.doc, undone.inverse, noNewIds(), { returnsTo: r.doc });
        if ("problem" in redone) throw new Error(`redo refused: ${redone.problem}`);
        expect(sameDocument(redone.doc, r.doc), "redo didn't give back the change").toBe(true);
      });

      it(`${type}: ${c.name}, and its undo gives back the same bytes`, () => {
        const before = editingDoc() as Doc;
        c.breakIt(before);
        const text = `${JSON.stringify(before, null, 2)}\n`;
        const r = applyBatchToText(text, [c.call], testContext());
        if ("problem" in r) throw new Error(`refused: ${r.problem}`);
        const undone = applyBatchToText(r.text, r.inverse, noNewIds(), { returnsTo: before });
        if ("problem" in undone) throw new Error(`undo refused: ${undone.problem}`);
        expect(undone.text).toBe(text);
      });
    }
  }

  it("without the document it returns to, an undo is held to its own rules", () => {
    const c = (ROWS.removeClip as Broken[])[0] as Broken;
    const { r } = removed(c);
    expect(applyOperation(r.doc, r.inverse, noNewIds())).toHaveProperty("problem");
    // nor does a document it doesn't give back exactly let it through
    const other = structuredClone(editingDoc()) as ProjectDoc;
    expect(applyBatch(r.doc, [r.inverse], noNewIds(), { returnsTo: other })).toHaveProperty(
      "problem",
    );
  });
});

describe("removeAsset with a hand-written duplicate id (#259)", () => {
  it("removes every match, and its undo puts each back at its place", () => {
    const d = editingDoc() as Doc;
    d.assets.splice(1, 0, { id: "font", type: "font", path: "g.ttf" });
    const r = applyOperation(d, { type: "removeAsset", payload: { asset: "font" } }, testContext());
    if ("problem" in r) throw new Error(r.problem);
    expect((r.doc.assets as Doc[]).map((a) => a.id)).toEqual(["snd", "pic"]);
    expect(r.inverse).toEqual({
      type: "restoreAsset",
      payload: {
        assets: [
          { asset: { id: "font", type: "font", path: "g.ttf" }, index: 1 },
          { asset: { id: "font", type: "font", path: "f.ttf" }, index: 3 },
        ],
      },
    });
    const undone = applyBatch(r.doc, [r.inverse], noNewIds(), { returnsTo: d });
    if ("problem" in undone) throw new Error(undone.problem);
    expect(sameDocument(undone.doc, d)).toBe(true);
  });
});

describe("putsBackAssets is for internal undo steps only (#206 review M1)", () => {
  it("every registered operation that puts back assets is internal", () => {
    const open = operationTypes().filter((t) => {
      const op = getOperation(t);
      return op?.putsBackAssets === true && op.internal !== true;
    });
    expect(open).toEqual([]);
    expect(operationTypes().filter((t) => getOperation(t)?.putsBackAssets)).toEqual([
      "restoreMembers",
      "restoreAsset",
      "restoreTiming",
      "restoreValues",
    ]);
  });
});
