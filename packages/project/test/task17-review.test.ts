/**
 * Task 17 review, round 2: a member put back mid-object, many nested edits, a clip moved to
 * another track, a two-item swap, the span reuse inside a batch, asset paths that name no file,
 * and asset ids deep in a prop Kinetic has no table for.
 */
import { defineComponent, p } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import {
  applyOperation,
  applyOperationToText,
  assetPathProblem,
  createOperationContext,
  type JsonEdit,
  type ProjectDoc,
} from "../src/index.js";
import { applyJsonEdits } from "../src/json-edit.js";
import { writeDocumentChange } from "../src/text-diff.js";
import { editingDoc } from "./fixtures.js";
import { untouchedByteProblems } from "./untouched-bytes.js";

type Obj = Record<string, unknown>;
const parse = (t: string): Obj => JSON.parse(t.replace(/^﻿/, ""));

function written(text: string, change: (d: Obj) => void): string {
  const before = parse(text);
  const after = structuredClone(before);
  change(after);
  const r = writeDocumentChange(text, before, after);
  if ("problem" in r) throw new Error(r.problem);
  expect(untouchedByteProblems(text, r.text)).toEqual([]);
  return r.text;
}

describe("a member put back in the middle of an object", () => {
  const Box = defineComponent<unknown>({
    name: "Box",
    props: { size: p.number(), label: p.text(), glow: p.number() },
    draw: () => {},
  });
  const ctx = createOperationContext(new Map([["Box", Box]]));
  const text = `{
  "schemaVersion": 2,
  "settings": {"width": 1920, "height": 1080, "fps": 30, "durationFrames": 450, "background": "#000000"},
  "assets": [],
  "tracks": [
    {"id": "t1", "name": "Main", "kind": "visual", "clips": [
      {"id":"c1", "name":"Hello", "component":"Box","from":0,"duration":30,"props":{"size":50.0,"label":"caf\\u00e9","glow":1}}
    ]}
  ]
}
`;

  it("undoing a cleared name gives the file back byte for byte", () => {
    const r = applyOperationToText(
      text,
      { type: "setClipMeta", payload: { clip: "c1", name: null } },
      ctx,
    );
    if ("problem" in r) throw new Error(r.problem);
    const u = applyOperationToText(r.text, r.inverse, ctx);
    if ("problem" in u) throw new Error(u.problem);
    expect(u.text).toBe(text);
  });

  it("a key moved inside an object moves as its own text", () => {
    const out = written('{"o":{"b":1.0, "a":[ 2 ]},"z":1.0}', (d) => {
      d.o = { a: [2], b: 1 };
    });
    expect(out).toBe('{"o":{"a":[ 2 ], "b":1.0},"z":1.0}');
  });

  it("a new key goes at its place among the others", () => {
    const out = written('{\n  "a": 1.0,\n  "c": 3.0\n}\n', (d) => {
      const { a, c } = d;
      for (const k of Object.keys(d)) delete d[k];
      Object.assign(d, { a, b: 2, c });
    });
    expect(out).toBe('{\n  "a": 1.0,\n  "b": 2,\n  "c": 3.0\n}\n');
  });
});

describe("many nested edits", () => {
  it("25 clips moved on each of 3 tracks keep every untouched byte", () => {
    const mk = () => ({
      settings: { fps: 30 },
      tracks: [0, 1, 2].map((t) => ({
        id: `t${t}`,
        clips: Array.from({ length: 25 }, (_, i) => ({
          id: `c${t}_${i}`,
          from: i * 10,
          props: { size: 1 },
        })),
      })),
    });
    const text = JSON.stringify(mk(), null, "\t").replace(/"size": 1/g, '"size": 1.0');
    written(text, (d) => {
      for (const t of d.tracks as { clips: Obj[] }[]) for (const c of t.clips) (c.from as number)++;
    });
  });
});

describe("a clip moved to another track", () => {
  const text =
    '{"tracks":[{"id":"t1","clips":[{"id":"a","from":0,"p":{"s":1.0,"l":"caf\\u00e9"}},{"id":"b","from":10}]},\n {"id":"t2","clips":[]}]}';

  it("moves as its own text", () => {
    const out = written(text, (d) => {
      const [t1, t2] = d.tracks as { clips: Obj[] }[];
      const a = t1?.clips.shift() as Obj;
      a.from = 5;
      t2?.clips.push(a);
    });
    expect(out).toContain('{"id":"a","from":5,"p":{"s":1.0,"l":"caf\\u00e9"}}');
  });

  it("the byte check follows the clip to its new track", () => {
    const after =
      '{"tracks":[{"id":"t1","clips":[{"id":"b","from":10}]},\n {"id":"t2","clips":[{"id":"a","from":0,"p":{"s":1,"l":"café"}}]}]}';
    expect(untouchedByteProblems(text, after).join()).toContain("[a]");
  });
});

describe("a swap of two items", () => {
  it("keeps the array's separator", () => {
    const out = written('{"a":[{"id":"x"} ,\t{"id":"y"}],"b":[1, 2]}', (d) => {
      d.a = [...(d.a as Obj[])].reverse();
    });
    expect(out).toBe('{"a":[{"id":"y"} ,\t{"id":"x"}],"b":[1, 2]}');
  });
});

describe("the spans a batch reuses", () => {
  const text = '{\n  "o": {"a": [1, 2], "b": {"c": 1.0}, "d": [3]},\n  "l": [[1], [2], [3]]\n}';
  const cases: [string, JsonEdit[]][] = [
    [
      "a member taken out, then a later sibling edited",
      [
        { op: "set", path: ["o", "a"], value: undefined },
        { op: "set", path: ["o", "b", "c"], value: 2 },
        { op: "set", path: ["o", "d", 0], value: 4 },
      ],
    ],
    [
      "an item cut, then items at the new indexes edited",
      [
        { op: "set", path: ["l", 1, 0], value: 9 },
        { op: "cut", path: ["l"], index: 0, slot: 0 },
        { op: "set", path: ["l", 0, 0], value: 8 },
        { op: "paste", path: ["l"], index: 2, slot: 0 },
        { op: "set", path: ["l", 2, 0], value: 7 },
      ],
    ],
    [
      "a member grown, then its sibling and an inner edit",
      [
        { op: "set", path: ["o", "a"], value: [1, 2, 3, 4, 5] },
        { op: "set", path: ["o", "b", "c"], value: 5 },
        { op: "insert", path: ["o", "a"], index: 0, value: 0 },
        { op: "set", path: ["o", "a", 0], value: -1 },
      ],
    ],
  ];
  for (const [name, edits] of cases)
    it(name, () => {
      const fresh = applyJsonEdits(text, edits, { reuseSpans: false });
      const reused = applyJsonEdits(text, edits);
      if ("problem" in fresh) throw new Error(fresh.problem);
      expect(reused).toEqual(fresh);
    });
});

describe("asset paths that name no file", () => {
  for (const [path, reason] of [
    [".", /only dots or spaces/],
    ["a/.", /only dots or spaces/],
    ["./a", /only dots or spaces/],
    [".. ", /only dots or spaces/],
    ["a/ /b", /only dots or spaces/],
    ["a/b\u0000", /control character/],
    ["a\tb.png", /control character/],
    ["", /is empty/],
  ] as const)
    it(`refuses ${JSON.stringify(path)}`, () => {
      expect(assetPathProblem(path)).toMatch(reason);
    });

  it("the empty path's reason doesn't talk about slashes", () => {
    expect(assetPathProblem("")).not.toMatch(/\//);
  });

  it("takes names with dots and spaces in them", () => {
    expect(assetPathProblem("my art/.hidden v2.png")).toBeNull();
  });
});

describe("removeAsset and a prop without a table", () => {
  it("refuses an asset id held deep inside the prop", () => {
    const d = editingDoc();
    const t1 = (d.tracks as { clips: Obj[] }[])[0] as { clips: Obj[] };
    for (const c of t1.clips) if (c.props && typeof c.props === "object") (c.props as Obj).img = "";
    t1.clips.push({
      id: "u1",
      component: "Unknown",
      from: 300,
      duration: 10,
      props: { gallery: [{ src: { file: "pic" } }] },
    });
    const r = applyOperation(
      d as ProjectDoc,
      { type: "removeAsset", payload: { asset: "pic" } },
      createOperationContext(new Map()),
    );
    expect(r).toEqual({
      problem: 'Asset "pic" is used by clip "u1". Change or remove that clip first.',
    });
  });
});
