/**
 * The operation registry and `setProjectPref`: apply, reject, and undo (undo gives back the
 * original), on the parsed document and on the file's text.
 */
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  applyBatchToText,
  applyOperationToText as applyToTextWith,
  applyOperation as applyWith,
  createOperationContext,
  getOperation,
  isPlainJson,
  isSettingId,
  MAX_PREF_BYTES,
  type OperationCall,
  type ProjectDoc,
  prefCallOf,
  registerOperation,
  restorePref,
  setProjectPref,
  setTopLevelMember,
} from "../src/index.js";
import { sameDocument } from "../src/operations/self-check.js";
import { minimal } from "./fixtures.js";
import { describeOperation } from "./operation-kit.js";

// setProjectPref needs nothing from the context: every call here runs with the one main uses
const ctx = createOperationContext();
const applyOperation = (doc: ProjectDoc, call: OperationCall) => applyWith(doc, call, ctx);
const applyOperationToText = (t: string, call: OperationCall) => applyToTextWith(t, call, ctx);

const set = (id: string, value?: unknown): OperationCall =>
  value === undefined
    ? { type: "setProjectPref", payload: { id } }
    : { type: "setProjectPref", payload: { id, value } };

function applied(doc: ProjectDoc, call: OperationCall) {
  const r = applyOperation(doc, call);
  if ("problem" in r) throw new Error(`unexpected problem: ${r.problem}`);
  return r;
}

function text(r: { text: string } | { problem: string }): string {
  if ("problem" in r) throw new Error(`unexpected problem: ${r.problem}`);
  return r.text;
}

function problem(r: object): string {
  if (!("problem" in r)) throw new Error("expected a problem");
  return (r as { problem: string }).problem;
}

describe("the operation registry", () => {
  it("knows setProjectPref", () => {
    expect(getOperation("setProjectPref")).toBe(setProjectPref);
    expect(getOperation("nope")).toBeUndefined();
  });

  it("refuses a second operation with the same type", () => {
    expect(() => registerOperation(setProjectPref)).toThrow(/setProjectPref/);
  });

  it("refuses an unknown operation and a payload of the wrong shape", () => {
    expect(problem(applyOperation(minimal(), { type: "nope", payload: {} }))).toMatch(/nope/);
    expect(problem(applyOperation(minimal(), { type: "setProjectPref", payload: 5 }))).toBeTruthy();
    expect(
      problem(applyOperation(minimal(), { type: "setProjectPref", payload: { value: 1 } })),
    ).toBeTruthy();
  });
});

describe("setProjectPref's undo gives back the document exactly (#261)", () => {
  const cases: [string, ProjectDoc, OperationCall][] = [
    [
      "a removed pref goes back at its place",
      { ...minimal(), prefs: { "acme.a.a": 1, "acme.a.b": 2, "acme.a.c": 3 } },
      set("acme.a.b"),
    ],
    ["a hand-written empty prefs stays", { ...minimal(), prefs: {} }, set("acme.a.b", 1)],
    [
      "prefs removed with its only pref goes back at its place among the members",
      { schemaVersion: 3, prefs: { "acme.a.b": 1 }, ...minimal() },
      set("acme.a.b"),
    ],
    [
      "a changed pref keeps its place",
      { ...minimal(), prefs: { "acme.a.a": 1, "acme.a.b": 2 } },
      set("acme.a.a", 5),
    ],
  ];
  for (const [name, doc, call] of cases)
    it(name, () => {
      const r = applied(doc, call);
      const back = applied(r.doc, r.inverse);
      expect(sameDocument(back.doc, doc), "undo didn't give back the document").toBe(true);
      const again = applied(back.doc, back.inverse);
      expect(sameDocument(again.doc, r.doc), "redo didn't give back the change").toBe(true);
    });

  it("an old value over the limits goes back by restorePref, which runs without kept bytes", () => {
    const deep = JSON.parse(`${"[".repeat(101)}1${"]".repeat(101)}`) as unknown;
    const doc = { ...minimal(), prefs: { "acme.a.b": deep, "acme.a.c": 1 } };
    for (const call of [set("acme.a.b", 1), set("acme.a.b")]) {
      const r = applied(doc, call);
      expect(r.inverse.type).toBe("restorePref");
      // the undo is accepted on its own, also after another change (two-track undo)
      const later = applied(r.doc, set("acme.a.c", 2)).doc;
      const back = applied(later, r.inverse).doc;
      expect(back.prefs).toEqual({ "acme.a.b": deep, "acme.a.c": 2 });
      expect(Object.keys(back.prefs as object)).toEqual(["acme.a.b", "acme.a.c"]);
    }
    // agents can't write such a value: restorePref is internal, setProjectPref refuses it
    expect(getOperation("restorePref")?.internal).toBe(true);
    expect(problem(applyOperation(minimal(), set("acme.a.b", deep)))).toMatch(/too deep/);
  });

  it("an undo that is exact as a setProjectPref stays one", () => {
    const doc = { ...minimal(), prefs: { "acme.a.a": 1, "acme.a.b": 2 } };
    expect(applied(doc, set("acme.a.b", 3)).inverse).toEqual(set("acme.a.b", 2));
    expect(applied(doc, set("acme.a.b")).inverse).toEqual(set("acme.a.b", 2));
    expect(applied(minimal(), set("acme.a.b", 1)).inverse).toEqual(set("acme.a.b"));
  });
});

describe("prefCallOf: the pref a call writes (#261)", () => {
  it("reads setProjectPref and restorePref, and nothing else", () => {
    expect(prefCallOf(set("acme.a.b", 1))).toEqual({ id: "acme.a.b", value: 1 });
    expect(prefCallOf(set("acme.a.b"))).toEqual({ id: "acme.a.b" });
    expect(
      prefCallOf({ type: "restorePref", payload: { id: "acme.a.b", value: 2, index: 0 } }),
    ).toEqual({ id: "acme.a.b", value: 2 });
    expect(prefCallOf({ type: "restorePref", payload: { id: "acme.a.b", keep: true } })).toEqual({
      id: "acme.a.b",
    });
    expect(prefCallOf({ type: "updateSettings", payload: { fps: 30 } })).toBeNull();
    expect(prefCallOf({ type: "setProjectPref", payload: { value: 1 } })).toBeNull();
  });
});

describe("the undo check asks for the document back, not only an accepted undo (#261)", () => {
  it("refuses a change whose undo is accepted but gives back another document", () => {
    registerOperation<{ n: number }>({
      type: "testUndoElsewhere",
      internal: true,
      schema: z.object({ n: z.number() }) as z.ZodType<{ n: number }>,
      validate: () => null,
      apply: (d, p) => ({ ...d, note: p.n }),
      invert: () => ({ type: "testUndoElsewhere", payload: { n: 2 } }),
    });
    const r = applyOperation(minimal(), { type: "testUndoElsewhere", payload: { n: 1 } });
    expect(r).toMatchObject({ kind: "undo-impossible", problem: /give back/ });
  });
});

describe("setProjectPref", () => {
  const cases: [string, ProjectDoc][] = [
    ["no prefs", minimal()],
    ["prefs with another key", { ...minimal(), prefs: { "acme.other.key": [1, { a: 2 }] } }],
    ["the same key with an old value", { ...minimal(), prefs: { "acme.a.b": "old" } }],
  ];

  for (const [name, doc] of cases) {
    it(`apply then undo gives back the original (${name})`, () => {
      const before = structuredClone(doc);
      const r = applied(doc, set("acme.a.b", { on: true }));
      expect((r.doc.prefs as Record<string, unknown>)["acme.a.b"]).toEqual({ on: true });
      expect(doc).toEqual(before); // the input is never changed
      const back = applied(r.doc, r.inverse);
      expect(back.doc).toEqual(before);
      // and redo (the inverse of the undo) sets it again
      expect(applied(back.doc, back.inverse).doc).toEqual(r.doc);
    });
  }

  it("removes a pref when the value is left out, and removes prefs with the last one", () => {
    const doc = { ...minimal(), prefs: { "acme.a.b": 1, "acme.a.c": 2 } };
    const one = applied(doc, set("acme.a.b")).doc;
    expect(one.prefs).toEqual({ "acme.a.c": 2 });
    const none = applied(one, set("acme.a.c")).doc;
    expect("prefs" in none).toBe(false);
    expect(applied(minimal(), set("acme.a.b")).doc).toEqual(minimal());
  });

  it("does not share the value it was given", () => {
    const value = { list: [1] };
    const r = applied(minimal(), set("acme.a.b", value));
    value.list.push(2);
    expect((r.doc.prefs as Record<string, unknown>)["acme.a.b"]).toEqual({ list: [1] });
  });

  it("rejects a bad id with a reason", () => {
    for (const id of ["acme", "acme.b", "Acme.a.b", "acme..b", "__proto__", "acme.a.b ", ""])
      expect(problem(applyOperation(minimal(), set(id, 1)))).toMatch(/id/);
  });

  it("rejects a value over 64 KiB, counted in UTF-8 bytes", () => {
    expect(problem(applyOperation(minimal(), set("acme.a.b", "x".repeat(70 * 1024))))).toMatch(
      /64 KiB/,
    );
    expect(problem(applyOperation(minimal(), set("acme.a.b", "é".repeat(33 * 1024))))).toMatch(
      /64 KiB/,
    );
    expect("doc" in applyOperation(minimal(), set("acme.a.b", "x".repeat(60 * 1024)))).toBe(true);
  });

  it("rejects a value that is not plain JSON", () => {
    const holey = [1, 2, 3];
    delete holey[1];
    for (const v of [Number.NaN, new Date(0), { a: undefined }, holey, -0])
      expect(problem(applyOperation(minimal(), set("acme.a.b", v)))).toMatch(/JSON/);
  });

  it("rejects a value nested deeper than 100 levels, without throwing", () => {
    const nest = (n: number): unknown => {
      let v: unknown = 1;
      for (let i = 0; i < n; i++) v = [v];
      return v;
    };
    expect(problem(applyOperation(minimal(), set("acme.a.b", nest(20000))))).toMatch(/deep/);
    expect(problem(applyOperation(minimal(), set("acme.a.b", nest(101))))).toMatch(/deep/);
    expect("doc" in applyOperation(minimal(), set("acme.a.b", nest(99)))).toBe(true);
  });

  it("refuses when prefs in the file is not an object", () => {
    for (const prefs of [5, [1], null, "x"])
      expect(problem(applyOperation({ ...minimal(), prefs }, set("acme.a.b", 1)))).toMatch(/prefs/);
  });

  it("uses the setting-id rule", () => {
    expect(isSettingId("kinetic.preview.safeZones.lastSet")).toBe(true);
    expect(isSettingId("acme.a")).toBe(false);
  });
});

/** A hand-written project: tabs, CRLF, its own key order and spacing. */
const HAND = [
  "{",
  '\t"tracks" : [ { "id": "t1", "name": "Main", "kind": "visual", "clips": [] } ],',
  '\t"settings" : { "width": 1920, "height": 1080, "fps": 30, "durationFrames": 450, "background": "#000000" },',
  '\t"schemaVersion" : 1,',
  '\t"assets" : [],',
  '\t"x-notes" : "keep me"',
  "}",
  "",
].join("\r\n");

describe("applyOperationToText", () => {
  it("adds prefs and leaves settings, assets, tracks and every other byte alone", () => {
    const out = text(applyOperationToText(HAND, set("acme.a.b", true)));
    expect(out).toBe(
      HAND.replace(
        '"keep me"\r\n}',
        '"keep me",\r\n\t"prefs" : {\r\n\t\t"acme.a.b": true\r\n\t}\r\n}',
      ),
    );
  });

  it("set then undo gives back the file byte for byte", () => {
    const withPrefs = HAND.replace(
      '"keep me"\r\n}',
      '"keep me",\r\n\t"prefs" : { "acme.z.z": 1.0, "acme.big.n": 12345678901234567890 }\r\n}',
    );
    const calls = [set("acme.a.b", { deep: [1, "two"] }), set("acme.z.z", 2), set("acme.z.z")];
    for (const call of calls) {
      const r = applyOperationToText(HAND, call);
      if ("problem" in r) throw new Error(r.problem);
      expect(text(applyOperationToText(r.text, r.inverse))).toBe(HAND);
    }
    const r = applyOperationToText(withPrefs, set("acme.a.b", { deep: [1, "two"] }));
    if ("problem" in r) throw new Error(r.problem);
    expect(r.text).toContain(
      '"acme.big.n": 12345678901234567890, "acme.a.b": {"deep": [1, "two"]} }',
    );
    expect(text(applyOperationToText(r.text, r.inverse))).toBe(withPrefs);
    // a changed or removed pref comes back as the same value (1.0 is written 1)
    for (const call of calls.slice(1)) {
      const c = applyOperationToText(withPrefs, call);
      if ("problem" in c) throw new Error(c.problem);
      const undone = text(applyOperationToText(c.text, c.inverse));
      expect(JSON.parse(undone)).toEqual(JSON.parse(withPrefs));
      expect(undone).toContain("12345678901234567890");
    }
  });

  it("changes one pref without touching the others' text", () => {
    const start =
      '{\n  "schemaVersion": 1,\n  "prefs": {\n    "acme.big.n": 12345678901234567890,\n    "acme.z.z" : 1.0\n  }\n}\n';
    expect(text(applyOperationToText(start, set("acme.z.z", 2)))).toBe(
      start.replace('"acme.z.z" : 1.0', '"acme.z.z" : 2'),
    );
    expect(text(applyOperationToText(start, set("acme.a.b", "new")))).toBe(
      start.replace("1.0\n", '1.0,\n    "acme.a.b" : "new"\n'),
    );
    expect(text(applyOperationToText(start, set("acme.z.z")))).toBe(
      start.replace(',\n    "acme.z.z" : 1.0', ""),
    );
  });

  it("changes only the keys inside a pref's object value that changed", () => {
    const start = '{"prefs": {"acme.a.b": {"keep": 1.50, "x": 1}}}';
    expect(text(applyOperationToText(start, set("acme.a.b", { keep: 1.5, x: 2 })))).toBe(
      '{"prefs": {"acme.a.b": {"keep": 1.50, "x": 2}}}',
    );
  });

  it("keeps an outside edit made since Kinetic last read the file", () => {
    const first = applyOperationToText(HAND, set("acme.a.b", 1));
    if ("problem" in first) throw new Error(first.problem);
    // the user's editor saves the file: a new track name and another pref of theirs
    const edited = first.text
      .replace('"name": "Main"', '"name": "Intro"')
      .replace('"acme.a.b": 1', '"acme.a.b": 1,\r\n\t\t"acme.mine.x": "hand"');
    const undone = text(applyOperationToText(edited, first.inverse));
    const doc = JSON.parse(undone);
    expect(doc.tracks[0].name).toBe("Intro");
    expect(doc.prefs).toEqual({ "acme.mine.x": "hand" });
  });

  it("undo after an outside change to the same pref sets the old value", () => {
    const start = '{"prefs": {"acme.a.b": "mine"}}';
    const r = applyOperationToText(start, set("acme.a.b", "kinetic"));
    if ("problem" in r) throw new Error(r.problem);
    const edited = r.text.replace('"kinetic"', '"hand-edit"');
    expect(text(applyOperationToText(edited, r.inverse))).toBe(start);
  });

  it("keeps a BOM and a missing final newline", () => {
    const start = '﻿{\n  "schemaVersion": 1\n}';
    const out = text(applyOperationToText(start, set("acme.a.b", 1)));
    expect(out).toBe('﻿{\n  "schemaVersion": 1,\n  "prefs": {\n    "acme.a.b": 1\n  }\n}');
  });

  it("refuses a damaged file, a file with prefs twice and a non-object", () => {
    expect(problem(applyOperationToText('{"schemaVersion": 1,', set("acme.a.b", 1)))).toBeTruthy();
    expect(problem(applyOperationToText('{"prefs": {}, "prefs": {}}', set("acme.a.b", 1)))).toMatch(
      /twice/,
    );
    expect(
      problem(
        applyOperationToText('{"prefs": {"acme.a.b": 1, "acme.a.b": 2}}', set("acme.a.b", 3)),
      ),
    ).toMatch(/twice/);
    expect(problem(applyOperationToText("[]", set("acme.a.b", 1)))).toBeTruthy();
  });

  it("passes an operation's own refusal through", () => {
    expect(problem(applyOperationToText("{}", set("bad", 1)))).toMatch(/id/);
  });

  it("keeps unknown members and own __proto__ keys", () => {
    const start = '{"__proto__": 1, "prefs": {"__proto__": {"a": 1}}, "zz": [true]}';
    const r = applyOperationToText(start, set("acme.a.b", 2));
    if ("problem" in r) throw new Error(r.problem);
    expect(r.text).toBe(
      '{"__proto__": 1, "prefs": {"__proto__": {"a": 1}, "acme.a.b": 2}, "zz": [true]}',
    );
    expect(text(applyOperationToText(r.text, r.inverse))).toBe(start);
  });
});

describe("applyOperationToText on many hand-written layouts (seeded)", () => {
  /** mulberry32: a small seeded generator, so a failure repeats. */
  function rng(seed: number): () => number {
    let a = seed;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** Writes `v` with random (valid) whitespace: the layout a person might type. */
  function write(v: unknown, r: () => number, eol: string, depth = 0): string {
    const ws = (): string =>
      [" ", "", "  ", eol, `${eol}\t`, `${eol}${"  ".repeat(depth + 1)}`][Math.floor(r() * 6)] ??
      "";
    if (v === null || typeof v !== "object") {
      if (typeof v === "number" && r() < 0.3 && Number.isInteger(v)) return `${v}.0`;
      return JSON.stringify(v);
    }
    if (Array.isArray(v))
      return `[${ws()}${v.map((x) => write(x, r, eol, depth + 1)).join(`,${ws()}`)}${ws()}]`;
    const parts = Object.entries(v).map(
      ([k, x]) => `${JSON.stringify(k)}${r() < 0.5 ? ":" : " : "}${write(x, r, eol, depth + 1)}`,
    );
    return `{${ws()}${parts.join(`,${ws()}`)}${ws()}}`;
  }

  const values = [true, 0, 12, 'a "q" }{', null, [1, [2]], { x: { y: [] } }, {}];

  it("keeps the file around the edit and undoes a new pref byte for byte", () => {
    const r = rng(9);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
    for (let n = 0; n < 400; n++) {
      const doc: ProjectDoc = { ...minimal(), "x-extra": pick(values) };
      if (r() < 0.6) {
        const prefs: Record<string, unknown> = {};
        for (let i = 0; i <= Math.floor(r() * 4); i++) prefs[`acme.p.k${i}`] = pick(values);
        doc.prefs = prefs;
      }
      // the user's own key order
      const shuffled = Object.fromEntries(Object.entries(doc).sort(() => r() - 0.5));
      const eol = r() < 0.5 ? "\r\n" : "\n";
      const bom = r() < 0.2 ? "\uFEFF" : "";
      const start = bom + write(shuffled, r, eol) + (r() < 0.5 ? eol : "");
      const parse = (t: string): ProjectDoc => JSON.parse(t.replace(/^\uFEFF/, ""));
      const id = `acme.p.k${Math.floor(r() * 5)}`;
      const call = r() < 0.25 ? set(id) : set(id, pick(values));

      const res = applyOperationToText(start, call);
      if ("problem" in res) throw new Error(`${res.problem}\n${start}`);
      const expected = applied(parse(start), call);
      expect(parse(res.text)).toEqual(expected.doc);
      // every byte outside prefs is the same
      const withoutPrefs = (t: string): string => text(setTopLevelMember(t, "prefs", undefined));
      expect(withoutPrefs(res.text)).toBe(withoutPrefs(start));
      expect(res.text.startsWith(bom)).toBe(true);

      const back = text(applyOperationToText(res.text, res.inverse));
      const before = parse(start).prefs as Record<string, unknown> | undefined;
      if (before && Object.hasOwn(before, id)) expect(parse(back)).toEqual(parse(start));
      else expect(back).toBe(start);
    }
  });
});

describe("a change is made only if it can be undone (hard rule 3)", () => {
  const deep = `${"[".repeat(101)}1${"]".repeat(101)}`;
  const big = JSON.stringify("x".repeat(65 * 1024));
  const olds: [string, string][] = [
    ["1e400", "1e400"],
    ["-1e400", "-1e400"],
  ];
  for (const [name, old] of olds) {
    it(`refuses to change or remove a pref whose old value is ${name}`, () => {
      const start = `{\n  "prefs": {\n    "acme.a.b": ${old}\n  }\n}\n`;
      for (const call of [set("acme.a.b", 1), set("acme.a.b")]) {
        const r = applyOperationToText(start, call);
        expect(r).toMatchObject({ kind: "undo-impossible" });
        expect(problem(r)).toMatch(/couldn't be undone.*acme\.a\.b.*Fix it in project\.json/);
      }
      // another pref can still be set
      expect("text" in applyOperationToText(start, set("acme.a.c", 1))).toBe(true);
    });
  }

  // a value Kinetic wouldn't write, but its undo gives it back exactly: what the file held (#259)
  for (const [name, old] of [
    ["deeper than 100 levels", deep],
    ["over 64 KiB", big],
  ] as const) {
    it(`changes or removes a pref whose old value is ${name}: its undo gives it back (#259)`, () => {
      const start = `{\n  "prefs": {\n    "acme.a.b": ${old}\n  }\n}\n`;
      for (const call of [set("acme.a.b", 1), set("acme.a.b")]) {
        const r = applyOperationToText(start, call);
        if ("problem" in r) throw new Error(r.problem);
        const back = applyBatchToText(r.text, [r.inverse], ctx, {
          returnsTo: JSON.parse(start),
        });
        if ("problem" in back) throw new Error(back.problem);
        // the value comes back; main puts back the very bytes it kept
        expect(JSON.parse(back.text)).toEqual(JSON.parse(start));
      }
    });
  }

  it("checks the undo on the parsed document too", () => {
    const doc = { ...minimal(), prefs: { "acme.a.b": Number.POSITIVE_INFINITY } };
    const r = applyOperation(doc, set("acme.a.b", 1));
    expect(r).toMatchObject({ kind: "undo-impossible" });
    expect(problem(r)).toMatch(/couldn't be undone/);
    // a refusal of the change itself has no kind
    expect(applyOperation(doc, set("bad", 1))).not.toHaveProperty("kind");
  });
});

describe("values that are expensive or odd", () => {
  it("names a value that refers to itself", () => {
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    expect(problem(applyOperation(minimal(), set("acme.a.b", cycle)))).toMatch(/refers to itself/);
    const list: unknown[] = [];
    list.push([list]);
    expect(problem(applyOperation(minimal(), set("acme.a.b", list)))).toMatch(/refers to itself/);
  });

  it("checks shared references in linear time", () => {
    // 23 arrays, each holding the one below twice: 2^22 paths, but only 23 values to check.
    // Every read of an element is counted, so the claim is checked without a clock.
    let reads = 0;
    const counted = (a: unknown[]) =>
      new Proxy(a, {
        get(target, key, receiver) {
          if (typeof key === "string" && /^\d+$/.test(key)) reads++;
          return Reflect.get(target, key, receiver);
        },
      });
    let x: unknown = 1;
    for (let i = 0; i < 22; i++) x = counted([x, x]);
    expect(isPlainJson(x)).toBe(true);
    // two elements per array, each read once: linear in the arrays, not in the paths. The exact
    // count follows from isPlainJson's walk (each element read once, in index order, the shared
    // one found plain the second time); another walk that is still linear may read a few more.
    expect(reads).toBe(2 * 22);
    reads = 0;
    expect(problem(applyOperation(minimal(), set("acme.a.b", x)))).toMatch(/64 KiB/);
    // The size check has no cache of its own (a shared array is counted each time it would be
    // written), so it reads one element per node until the 64 KiB node bound stops it (65 544
    // now), instead of walking all 2^23 paths: at most one read per node, and one more per level;
    // the payload's depth check before it (#263) reads each array's two elements once.
    expect(reads).toBeGreaterThan(MAX_PREF_BYTES);
    expect(reads).toBeLessThanOrEqual(MAX_PREF_BYTES + 22 + 2 * 22);
  });

  it("refuses a file nested 10 000 levels deep plainly, as loading it does (#263)", () => {
    const start = `{"schemaVersion": 1, "tracks": ${"[".repeat(10000)}${"]".repeat(10000)}}\n`;
    expect(applyOperationToText(start, set("acme.a.b", 1))).toMatchObject({
      refusal: { code: "project.tooDeep" },
      problem: expect.stringMatching(/^project\.json is nested too deep \(over 1000 levels\)/),
    });
  });

  it("replaces a pref's object whole when many of its keys change: no whole-file parse per key", () => {
    const clips = Array.from({ length: 3000 }, (_, i) => ({
      id: `c${i}`,
      props: { label: `x${i}` },
    }));
    const old = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`k${i}`, i]));
    const doc = { ...minimal(), tracks: [{ id: "t", clips }], prefs: { "acme.a.b": old } };
    const start = `${JSON.stringify(doc, null, 2)}\n`;
    expect(start.length).toBeGreaterThan(200_000);
    // Each minimal edit parses the whole file again, so one edit per changed key would cost a
    // whole-file parse per key. Counted without a clock: the whole-file parses are the same for
    // 250 changed keys as for 1000.
    const wholeFileParses = (keys: number) => {
      const next = Object.fromEntries(
        Array.from({ length: 1000 }, (_, i) => [`k${i}`, i < keys ? i + 1 : i]),
      );
      const parse = vi.spyOn(JSON, "parse");
      try {
        const r = applyOperationToText(start, set("acme.a.b", next));
        if ("problem" in r) throw new Error(r.problem);
        const parses = parse.mock.calls.filter(([t]) => t.length > start.length / 2).length;
        parse.mockRestore();
        expect(JSON.parse(r.text).prefs["acme.a.b"]).toEqual(next);
        expect(text(applyOperationToText(r.text, r.inverse))).toBe(start);
        return parses;
      } finally {
        parse.mockRestore();
      }
    };
    const few = wholeFileParses(250);
    expect(few).toBeGreaterThan(0);
    expect(wholeFileParses(1000)).toBe(few);
  });

  it("rewrites an object whose file key order differs from the new value's", () => {
    const start = '{"prefs": {"acme.n.n": 1.0, "acme.a.b": {"y": 1, "x": 2}}}';
    const r = applyOperationToText(start, set("acme.a.b", { x: 2, y: 1 }));
    if ("problem" in r) throw new Error(r.problem);
    expect(r.text).toBe('{"prefs": {"acme.n.n": 1.0, "acme.a.b": {"x": 2, "y": 1}}}');
    expect(text(applyOperationToText(r.text, r.inverse))).toBe(start);

    const start2 = '{"prefs": {"acme.n.n": 1.0, "acme.a.b": {"o": {"y": 1, "x": 2}, "k": 1}}}';
    const r2 = applyOperationToText(start2, set("acme.a.b", { o: { x: 2, y: 1 }, k: 2 }));
    if ("problem" in r2) throw new Error(r2.problem);
    expect(r2.text).toBe(
      '{"prefs": {"acme.n.n": 1.0, "acme.a.b": {"o": {"x": 2, "y": 1}, "k": 2}}}',
    );
    expect(text(applyOperationToText(r2.text, r2.inverse))).toBe(start2);
  });

  it("moves a pref's key as its own text when its keys move", () => {
    const start = '{"prefs": {"acme.a.b": {"a": 1.0, "b": 1}}}';
    expect(text(applyOperationToText(start, set("acme.a.b", { b: 1, a: 1, c: 2 })))).toBe(
      '{"prefs": {"acme.a.b": {"b": 1, "a": 1.0, "c": 2}}}',
    );
  });

  it("still edits a few changed keys one by one", () => {
    const start = '{"prefs": {"acme.a.b": {"a": 1.0, "b": 1, "c": 1}}}';
    expect(text(applyOperationToText(start, set("acme.a.b", { a: 1, b: 2, c: 3 })))).toBe(
      '{"prefs": {"acme.a.b": {"a": 1.0, "b": 2, "c": 3}}}',
    );
  });
});

describe("the self-check", () => {
  it("compares values and key order, deep, without recursion", () => {
    expect(sameDocument({ a: 1, b: [1, { c: 2 }] }, { a: 1, b: [1, { c: 2 }] })).toBe(true);
    expect(sameDocument({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(false);
    expect(sameDocument({ a: { x: 1, y: 2 } }, { a: { y: 2, x: 1 } })).toBe(false);
    expect(sameDocument({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
    expect(sameDocument({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(sameDocument([], {})).toBe(false);
    const deepA = JSON.parse(`${"[".repeat(20000)}${"]".repeat(20000)}`);
    const deepB = JSON.parse(`${"[".repeat(20000)}${"]".repeat(20000)}`);
    expect(sameDocument(deepA, deepB)).toBe(true);
  });
});

describeOperation(setProjectPref, {
  applies: [
    { name: "a new pref", doc: minimal, payload: { id: "acme.a.b", value: { x: [1, "two"] } } },
    {
      name: "a changed pref",
      doc: () => ({ ...minimal(), prefs: { "acme.a.b": 1, "acme.z.z": true } }),
      payload: { id: "acme.a.b", value: 2 },
    },
    {
      name: "the last pref removed",
      doc: () => ({ ...minimal(), prefs: { "acme.a.b": 1 } }),
      payload: { id: "acme.a.b" },
    },
  ],
  refuses: [
    {
      name: "an id without three parts",
      doc: minimal,
      payload: { id: "acme.a", value: 1 },
      problem: /id/,
    },
    {
      name: "prefs that aren't an object",
      doc: () => ({ ...minimal(), prefs: [] }),
      payload: { id: "acme.a.b", value: 1 },
      problem: /prefs/,
    },
  ],
});

describeOperation(restorePref, {
  applies: [
    {
      name: "a pref put back at its place",
      doc: () => ({ ...minimal(), prefs: { "acme.a.a": 1, "acme.a.c": 3 } }),
      payload: { id: "acme.a.b", value: 2, index: 1 },
      check: (after) =>
        expect(Object.keys(after.prefs as object)).toEqual(["acme.a.a", "acme.a.b", "acme.a.c"]),
    },
    {
      name: "prefs put back at its place among the members",
      doc: minimal,
      payload: { id: "acme.a.b", value: 2, at: 1 },
      check: (after) => expect(Object.keys(after)[1]).toBe("prefs"),
    },
    {
      name: "the last pref removed, keeping an empty prefs",
      doc: () => ({ ...minimal(), prefs: { "acme.a.b": 1 } }),
      payload: { id: "acme.a.b", keep: true },
      check: (after) => expect(after.prefs).toEqual({}),
    },
  ],
  refuses: [
    {
      name: "an id that isn't a setting id",
      doc: minimal,
      payload: { id: "zoom", value: 1 },
      problem: /not <owner>/,
    },
    {
      name: "prefs that isn't an object",
      doc: () => ({ ...minimal(), prefs: [] }),
      payload: { id: "acme.a.b", value: 1 },
      problem: /not an object/,
    },
  ],
});
