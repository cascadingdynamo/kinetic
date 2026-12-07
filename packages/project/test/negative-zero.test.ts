/**
 * A hand-written -0 or own "__proto__" key survives every operation (#264): operations copy
 * values structurally (`copyOf`), never through JSON, so an undo gives the document back exactly
 * and the exact-undo rule (#261) doesn't refuse removing something that holds one. The text
 * writer prints -0 as written.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  applyBatchToText,
  applyOperation,
  applyOperationToText,
  type OperationCall,
  type ProjectDoc,
  registerOperation,
} from "../src/index.js";
import { sameDocument } from "../src/operations/self-check.js";
import { copyOf } from "../src/operations/values.js";
import { editingDoc } from "./fixtures.js";
import { noNewIds, testContext } from "./operation-kit.js";

// biome-ignore lint/suspicious/noExplicitAny: hand-written documents
type Doc = Record<string, any>;

/** An object with an own "__proto__" key, as JSON.parse makes one. */
const protoKey = () => JSON.parse('{"__proto__": {"a": -0}, "b": 1}') as Doc;

const cases: [string, (d: Doc) => void, OperationCall][] = [
  [
    "removeClip of a clip with a -0 prop",
    (d) => {
      d.tracks[0].clips[0].props.size = -0;
    },
    { type: "removeClip", payload: { clip: "c1" } },
  ],
  [
    "removeTrack of a track whose clip holds a -0",
    (d) => {
      d.tracks[0].clips[0].props.size = -0;
      d.tracks[0].clips.pop();
    },
    { type: "removeTrack", payload: { track: "t1" } },
  ],
  [
    "removeAsset of an asset with a -0 member",
    (d) => {
      d.assets[2].x = -0;
    },
    { type: "removeAsset", payload: { asset: "font" } },
  ],
  [
    "removeModifier of a modifier with a -0 prop",
    (d) => {
      d.tracks[0].clips[1].modifiers[0].props.x = -0;
    },
    { type: "removeModifier", payload: { clip: "c2", modifier: "m1" } },
  ],
  [
    "removeClip of a clip with an own __proto__ key",
    (d) => {
      d.tracks[0].clips[0].x = protoKey();
    },
    { type: "removeClip", payload: { clip: "c1" } },
  ],
  [
    "setProp over a -0 value",
    (d) => {
      d.tracks[0].clips[0].props.size = -0;
    },
    { type: "setProp", payload: { clip: "c1", path: ["props", "size"], value: 3 } },
  ],
  [
    "setProjectPref over a -0 old value",
    (d) => {
      d.prefs = { "acme.a.b": -0 };
    },
    { type: "setProjectPref", payload: { id: "acme.a.b", value: 1 } },
  ],
];

describe("a hand-written -0 or __proto__ key comes back exactly (#264)", () => {
  for (const [name, breakIt, call] of cases) {
    it(`${name}: undo and redo give back the document exactly`, () => {
      const d = editingDoc() as Doc;
      breakIt(d);
      const r = applyOperation(d, call, testContext());
      if ("problem" in r) throw new Error(r.problem);
      const undone = applyOperation(r.doc, r.inverse, noNewIds());
      if ("problem" in undone) throw new Error(undone.problem);
      expect(sameDocument(undone.doc, d)).toBe(true);
      const redone = applyOperation(undone.doc, undone.inverse, noNewIds());
      if ("problem" in redone) throw new Error(redone.problem);
      expect(sameDocument(redone.doc, r.doc)).toBe(true);
    });

    it(`${name}: undo gives back the same bytes`, () => {
      const d = editingDoc() as Doc;
      breakIt(d);
      // JSON.stringify writes -0 as 0: the file holds "-0"
      const text = `${JSON.stringify(d, null, 2).replace(/"(size|x|acme\.a\.b)": 0\b/g, '"$1": -0')}\n`;
      const r = applyOperationToText(text, call, testContext());
      if ("problem" in r) throw new Error(r.problem);
      const undone = applyBatchToText(r.text, [r.inverse], noNewIds());
      if ("problem" in undone) throw new Error(undone.problem);
      expect(undone.text).toBe(text);
    });
  }

  it("setKeyframe next to a -0 key writes, and the -0 stays", () => {
    const d = editingDoc() as Doc;
    d.tracks[0].clips[1].props.size.keyframes[0].value = -0;
    const text = `${JSON.stringify(d, null, 2).replace('"value": 0', '"value": -0')}\n`;
    const r = applyOperationToText(
      text,
      {
        type: "setKeyframe",
        payload: { clip: "c2", path: ["props", "size"], frame: 70, value: 4 },
      },
      testContext(),
    );
    if ("problem" in r) throw new Error(r.problem);
    expect(r.text).toContain('"value": -0');
    expect(Object.is(JSON.parse(r.text).tracks[0].clips[1].props.size.keyframes[0].value, -0)).toBe(
      true,
    );
  });
});

describe("copyOf: a structural copy (#264)", () => {
  it("keeps -0 and own __proto__ keys, and shares nothing", () => {
    const v = { a: [-0, { b: -0 }], c: protoKey() };
    const c = copyOf(v);
    expect(sameDocument(c, v)).toBe(true);
    expect(Object.is(c.a[0], -0)).toBe(true);
    expect(Object.hasOwn(c.c, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(c.c)).toBe(Object.prototype);
    expect(c.a).not.toBe(v.a);
    expect(c.c).not.toBe(v.c);
  });

  it("copies a value nested 100000 levels deep without overflowing", () => {
    const deep = JSON.parse(`${"[".repeat(100000)}-0${"]".repeat(100000)}`) as unknown;
    expect(sameDocument(copyOf(deep), deep)).toBe(true);
  });
});

describe("the refusal of an undo that doesn't give the document back names where (#264)", () => {
  it("names the first path where the documents differ", () => {
    registerOperation<{ n: number }>({
      type: "testUndoDiffersAt",
      internal: true,
      schema: z.object({ n: z.number() }) as z.ZodType<{ n: number }>,
      validate: () => null,
      apply: (d: ProjectDoc, p) => ({ ...d, settings: { ...(d.settings as Doc), fps: p.n } }),
      invert: () => ({ type: "testUndoDiffersAt", payload: { n: 31 } }),
    });
    const r = applyOperation(
      editingDoc(),
      { type: "testUndoDiffersAt", payload: { n: 60 } },
      testContext(),
    );
    expect(r).toMatchObject({ kind: "undo-impossible", problem: /\(at settings\.fps\)/ });
  });
});
