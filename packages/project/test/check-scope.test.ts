/**
 * The targeted result check (only the clips a change touched are validated, spec §4 budgets)
 * gives the same answers as validating the whole document: seeded random edit sequences, plus
 * calls made to break validation, run through both scopes, which must accept and refuse the same
 * calls with the same reasons and give the same documents and undos.
 */
import { readdirSync, readFileSync } from "node:fs";
import { BUILTIN_COMPONENTS, type ComponentRegistry, defineComponent, p } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import {
  applyOperation,
  createOperationContext,
  type OperationCall,
  type OperationContext,
  type ProjectDoc,
} from "../src/index.js";
import { editingDoc, registry } from "./fixtures.js";
import { testContext } from "./operation-kit.js";
import { randomCall, seeded } from "./random-edits.js";

type Obj = Record<string, unknown>;

const STEPS = 60;

/** Calls that a clip's validation (not its own rules) must refuse, for a clip that fits `doc`. */
function badCall(doc: ProjectDoc, rnd: () => number, n: number): OperationCall | null {
  const tracks = (doc.tracks as Obj[]).filter((t) => t.kind === "visual");
  const t = tracks[Math.floor(rnd() * tracks.length)];
  if (!t) return null;
  const clips = t.clips as Obj[];
  const target = clips[Math.floor(rnd() * clips.length)];
  const fresh = (extra: Obj) => ({
    type: "addClip",
    payload: {
      track: t.id,
      clip: {
        id: `bad${n}`,
        component: "Box",
        from: 5000 + n * 10,
        duration: 5,
        props: {},
        ...extra,
      },
    },
  });
  switch (Math.floor(rnd() * 6)) {
    case 0:
      return fresh({ props: { size: "big" } });
    case 1:
      return fresh({ props: { fill: 3 } });
    case 2:
      return fresh({
        transform: { x: { keyframes: [{ id: `kb${n}`, frame: 5000, value: "a" }] } },
      });
    case 3:
      return fresh({ props: { img: "no-such-asset" } });
    case 4:
      return target
        ? {
            type: "addModifier",
            payload: { clip: target.id, modifier: { type: "Shadow", props: { x: "far" } } },
          }
        : null;
    default:
      return fresh({ modifiers: [{ id: `mb${n}`, type: "NoSuchModifier", props: {} }] });
  }
}

const ctxFor = (scope: "touched" | "document"): OperationContext => ({
  ...testContext(new Map([...registry, ...BUILTIN_COMPONENTS])),
  checkScope: scope,
});

function compare(start: ProjectDoc, seed: number): { steps: number; refused: number } {
  const rnd = seeded(seed);
  const touched = ctxFor("touched");
  const whole = ctxFor("document");
  let doc = start;
  const undo: OperationCall[] = [];
  let refused = 0;
  for (let n = 0; n < STEPS; n++) {
    const r = rnd();
    const call =
      r < 0.2 && undo.length > 0
        ? (undo.pop() as OperationCall)
        : r < 0.45
          ? badCall(doc, rnd, n)
          : randomCall(doc, rnd, n);
    if (!call) continue;
    const a = applyOperation(doc, call, touched);
    const b = applyOperation(doc, call, whole);
    expect(a, `step ${n} ${call.type}`).toEqual(b);
    if ("problem" in a) {
      refused++;
      continue;
    }
    undo.push(a.inverse);
    doc = a.doc;
  }
  return { steps: STEPS, refused };
}

const dir = new URL("./fixtures/v1-migrated/", import.meta.url);
const ODD = readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .sort()
  .map((f) => [f, JSON.parse(readFileSync(new URL(f, dir), "utf8").replace(/^﻿/, ""))] as const);

function unlocked(): ProjectDoc {
  const d = editingDoc();
  for (const t of d.tracks as Obj[]) delete t.locked;
  return d;
}

describe("the targeted check gives the whole-document check's answers", () => {
  for (const seed of [11, 22, 33, 44])
    it(`random and invalid edits on the editing fixture, seed ${seed}`, () => {
      const { refused } = compare(unlocked(), seed);
      expect(refused, "no call was refused: the test proves nothing").toBeGreaterThan(5);
    });

  for (const [name, doc] of ODD)
    it(`random and invalid edits on ${name}`, () => {
      compare(doc as ProjectDoc, 7);
    });
});

describe("a keyframe id the whole-document check counts, the targeted check counts too", () => {
  const Mine = defineComponent<unknown>({ name: "Mine", props: { v: p.number() }, draw: () => {} });
  const table = new Map([["Mine", Mine]]) as ComponentRegistry;
  /** Clip X (untouched by every call) holds key "kdup" in a list with a non-object item. */
  const start = (): ProjectDoc => ({
    schemaVersion: 2,
    settings: { width: 100, height: 100, fps: 30, durationFrames: 300, background: "#000000" },
    assets: [],
    tracks: [
      {
        id: "t1",
        name: "T",
        kind: "visual",
        clips: [
          {
            id: "X",
            component: "Mine",
            from: 0,
            duration: 10,
            props: { v: { keyframes: [{ id: "kdup", frame: 0, value: 1 }, 7] } },
          },
          { id: "A", component: "Rect", from: 20, duration: 10, props: {} },
        ],
      },
    ],
  });
  const kv = { keyframes: [{ id: "kdup", frame: 20, value: 5 }] };
  const calls: [string, OperationCall][] = [
    [
      "restoreValue",
      { type: "restoreValue", payload: { clip: "A", path: ["props", "w"], value: kv, index: 0 } },
    ],
    ["setProp", { type: "setProp", payload: { clip: "A", path: ["props", "w"], value: kv } }],
    [
      "addClip",
      {
        type: "addClip",
        payload: {
          track: "t1",
          clip: { id: "B", component: "Rect", from: 40, duration: 5, props: { w: kv } },
        },
      },
    ],
  ];
  for (const [name, call] of calls)
    for (const components of [table, null])
      it(`${name} with ${components ? "a" : "no"} component table`, () => {
        const ctx = (scope: "touched" | "document"): OperationContext => ({
          ...createOperationContext(components),
          checkScope: scope,
        });
        const a = applyOperation(start(), call, ctx("touched"));
        const b = applyOperation(start(), call, ctx("document"));
        expect(a).toEqual(b);
        expect(a).toHaveProperty("problem");
      });
});
