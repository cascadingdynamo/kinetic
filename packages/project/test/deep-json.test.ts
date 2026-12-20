/**
 * A value nested far too deep (#263): every place user JSON enters refuses one deeper than
 * `MAX_JSON_DEPTH` with a plain reason, and every walk over unknown JSON is a loop or runs after
 * such a gate, so nothing overflows the stack ("Maximum call stack size exceeded").
 */
import {
  copyJson,
  MAX_JSON_DEPTH,
  MAX_PAYLOAD_DEPTH,
  say,
  tooDeepAt,
  tooDeepProblem,
} from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import {
  applyBatchToText,
  applyOperation,
  applyOperationToText,
  isPlainJson,
  isWritableJson,
  parseProjectText,
} from "../src/index.js";
import { firstDifference, sameDocument } from "../src/operations/self-check.js";
import { editingDoc } from "./fixtures.js";
import { noNewIds, testContext } from "./operation-kit.js";

const N = 100_000;
/** An array nested `n` levels deep, as text and parsed. */
const arrays = (n: number) => `${"[".repeat(n)}1${"]".repeat(n)}`;
const objects = (n: number) => `${'{"a":'.repeat(n)}1${"}".repeat(n)}`;
const deepArray = (n: number) => JSON.parse(arrays(n)) as unknown;
const deepObject = (n: number) => JSON.parse(objects(n)) as unknown;

// biome-ignore lint/suspicious/noExplicitAny: hand-written documents
type Doc = Record<string, any>;

const docText = (d: Doc) => `${JSON.stringify(d, null, 2)}\n`;

describe("the shared walks never overflow (#263)", () => {
  for (const [kind, make] of [
    ["arrays", deepArray],
    ["objects", deepObject],
  ] as const) {
    it(`${kind} ${N} deep: measure, copy, compare, check`, () => {
      const v = make(N);
      expect(tooDeepAt(v)?.length).toBe(MAX_JSON_DEPTH);
      expect(tooDeepProblem(v, say`The value`)).toMatch(
        new RegExp(`^The value is nested too deep \\(over ${MAX_JSON_DEPTH} levels\\) \\(at `),
      );
      expect(sameDocument(copyJson(v), v)).toBe(true);
      expect(firstDifference(v, make(N - 1))).not.toBeNull();
      expect(isPlainJson(v)).toBe(false);
      expect(isWritableJson(v)).toBe(false);
    });
  }

  it("a value as deep as allowed passes", () => {
    expect(tooDeepAt(deepArray(MAX_JSON_DEPTH))).toBeNull();
    expect(tooDeepAt(deepArray(MAX_JSON_DEPTH + 1))).not.toBeNull();
    expect(isPlainJson(deepArray(MAX_PAYLOAD_DEPTH))).toBe(true);
    expect(isPlainJson(deepArray(MAX_PAYLOAD_DEPTH + 1))).toBe(false);
  });
});

describe("every entry point refuses a value nested too deep, plainly (#263)", () => {
  it("load: project.json nested too deep is a json-too-deep problem", () => {
    const text = `{"schemaVersion": 2, "prefs": {"acme.a.b": ${arrays(N)}}}`;
    const r = parseProjectText(text, "project.json");
    expect(r).toMatchObject({
      problem: {
        code: "json-too-deep",
        severity: "error",
        file: "project.json",
        message: expect.stringMatching(
          /^project\.json is nested too deep .*\(at prefs\."acme\.a\.b"\.0/,
        ),
      },
    });
  });

  it("apply on the text: a file nested too deep is refused before anything walks it", () => {
    const d = editingDoc() as Doc;
    const text = docText(d).replace("{", `{"x": ${arrays(N)},`);
    const call = { type: "setProjectPref", payload: { id: "acme.a.b", value: 1 } };
    for (const r of [
      applyOperationToText(text, call, testContext()),
      applyBatchToText(text, [call], testContext()),
    ])
      expect(r).toMatchObject({
        refusal: { code: "project.tooDeep" },
        problem: expect.stringMatching(/nested too deep/),
      });
  });

  const calls: [string, unknown][] = [
    ["setProjectPref", { id: "acme.a.b", value: deepArray(N) }],
    ["restorePref", { id: "acme.a.b", value: deepObject(N) }],
    ["setProp", { clip: "c1", path: ["props", "size"], value: deepArray(N) }],
    [
      "addClip",
      {
        track: "t1",
        clip: { component: "Box", from: 0, duration: 5, props: { x: deepObject(N) } },
      },
    ],
  ];
  for (const [type, payload] of calls)
    it(`apply: ${type} with a value ${N} deep is refused as nested too deep`, () => {
      const r = applyOperation(editingDoc(), { type, payload }, testContext());
      expect(r).toMatchObject({
        refusal: { code: `${type}.tooDeep` },
        problem: expect.stringMatching(/^The payload is nested too deep/),
      });
    });

  it("apply: a change that would nest the project too deep is refused (it must load again)", () => {
    // a payload within its bound whose result nests one level past what a file may
    const doc = { ...editingDoc(), x: deepArray(MAX_JSON_DEPTH) };
    const r = applyOperation(
      editingDoc(),
      { type: "replaceDocument", payload: { doc } },
      testContext(),
    );
    expect(r).toMatchObject({ problem: expect.stringMatching(/would be nested too deep/) });
  });

  it("a clip nested as deep as a file may be is removed, and its undo puts it back", () => {
    const d = editingDoc() as Doc;
    // tracks.0.clips.0.props.x: the value starts 6 levels down, its deepest array at 999
    d.tracks[0].clips[0].props.x = deepArray(MAX_JSON_DEPTH - 6);
    expect(parseProjectText(docText(d))).not.toHaveProperty("problem");
    const r = applyOperationToText(
      docText(d),
      { type: "removeClip", payload: { clip: "c1" } },
      testContext(),
    );
    if ("problem" in r) throw new Error(r.problem);
    const back = applyBatchToText(r.text, [r.inverse], noNewIds());
    if ("problem" in back) throw new Error(back.problem);
    expect(back.text).toBe(docText(d));
  });
});
