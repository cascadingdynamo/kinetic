/**
 * Review Focus 1: a hand-formatted project.json survives a long editing session byte for byte
 * outside the edited members. Seeded random edit sequences (operations and their undos, as the
 * history runs them) over Task 5's odd fixtures and over generated layouts (indent 0, 2, 4 and
 * tabs, CRLF, BOM, one line). After every accepted write, every value the edit didn't change
 * keeps its bytes; on the generated layouts, every undo also gives back the very bytes before.
 *
 * Deterministic: the same seeds every run. `KINETIC_FUZZ_STEPS=<n>` makes each sequence longer
 * (and `KINETIC_FUZZ_SEEDS=<n>` adds seeds) for a longer run by hand.
 */
import { readdirSync, readFileSync } from "node:fs";
import { env } from "node:process";
import { BUILTIN_COMPONENTS } from "@kinetic/engine";
import { describe, expect, it } from "vitest";
import { applyOperationToText, type OperationCall, type ProjectDoc } from "../src/index.js";
import { editingDoc, registry } from "./fixtures.js";
import { testContext } from "./operation-kit.js";
import { untouchedByteProblems } from "./untouched-bytes.js";

type Obj = Record<string, unknown>;

const STEPS = Number(env.KINETIC_FUZZ_STEPS ?? 40);
const SEEDS = Number(env.KINETIC_FUZZ_SEEDS ?? 3);

/** mulberry32: a small seeded generator, the same numbers on every machine. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const parse = (t: string): ProjectDoc => JSON.parse(t.startsWith("﻿") ? t.slice(1) : t);

/** One random call that fits the document; many are refused, which is fine (and checked). */
function randomCall(doc: ProjectDoc, rnd: () => number, n: number): OperationCall | null {
  const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
  const pick = <T>(xs: readonly T[]): T | undefined => xs[Math.floor(rnd() * xs.length)];
  const tracks = (Array.isArray(doc.tracks) ? doc.tracks : []) as Obj[];
  const clips = tracks.flatMap((t) =>
    (Array.isArray(t.clips) ? (t.clips as Obj[]) : []).map((c) => ({ t, c })),
  );
  const visual = clips.filter((x) => x.t.kind === "visual");
  const one = pick(clips);
  const v = pick(visual);
  const from = (x: { c: Obj }) => Number(x.c.from);
  const dur = (x: { c: Obj }) => Number(x.c.duration);
  const modsOf = (x: { c: Obj }) => (Array.isArray(x.c.modifiers) ? (x.c.modifiers as Obj[]) : []);
  const assets = (Array.isArray(doc.assets) ? doc.assets : []) as Obj[];
  switch (int(0, 18)) {
    case 0:
      return one ? { type: "moveClip", payload: { clip: one.c.id, from: int(0, 300) } } : null;
    case 1: {
      const other = pick(tracks.filter((t) => one && t.kind === one.t.kind && t.id !== one.t.id));
      return one && other
        ? { type: "moveClip", payload: { clip: one.c.id, track: other.id, from: int(0, 300) } }
        : null;
    }
    case 2:
      return one
        ? {
            type: "trimClip",
            payload: {
              clip: one.c.id,
              edge: rnd() < 0.5 ? "end" : "start",
              frame: from(one) + int(1, Math.max(1, dur(one) - 1)),
            },
          }
        : null;
    case 3:
      return v && dur(v) > 1
        ? { type: "splitClip", payload: { clip: v.c.id, at: from(v) + int(1, dur(v) - 1) } }
        : null;
    case 4:
      return one ? { type: "setClipMeta", payload: { clip: one.c.id, name: `n${n}` } } : null;
    case 5:
      return one ? { type: "removeClip", payload: { clip: one.c.id } } : null;
    case 6: {
      const t = pick(tracks.filter((x) => x.kind === "visual"));
      return t
        ? {
            type: "addClip",
            payload: {
              track: t.id,
              clip: { component: "Box", from: int(0, 400), duration: int(2, 20), props: {} },
            },
          }
        : null;
    }
    case 7: {
      const order = tracks.map((t) => t.id);
      for (let i = order.length - 1; i > 0; i--) {
        const j = int(0, i);
        [order[i], order[j]] = [order[j], order[i]];
      }
      return { type: "reorderTracks", payload: { order } };
    }
    case 8:
      return {
        type: "addTrack",
        payload: { track: { name: `T${n}`, kind: rnd() < 0.7 ? "visual" : "audio" } },
      };
    case 9: {
      const t = pick(tracks);
      return t ? { type: "removeTrack", payload: { track: t.id } } : null;
    }
    case 10:
      return {
        type: "updateSettings",
        payload: { background: `#${int(0, 0xffffff).toString(16).padStart(6, "0")}` },
      };
    case 11:
      return v
        ? {
            type: "setAnimated",
            payload: { clip: v.c.id, path: ["transform", "x"], animated: true, frame: from(v) },
          }
        : null;
    case 12:
      return v
        ? {
            type: "setKeyframe",
            payload: {
              clip: v.c.id,
              path: ["transform", "x"],
              frame: from(v) + int(0, Math.max(0, dur(v) - 1)),
              value: int(-50, 50),
            },
          }
        : null;
    case 13:
      return v
        ? { type: "addModifier", payload: { clip: v.c.id, modifier: { type: "Shadow" } } }
        : null;
    case 14: {
      const m = v && pick(modsOf(v));
      return v && m ? { type: "removeModifier", payload: { clip: v.c.id, modifier: m.id } } : null;
    }
    case 15: {
      const m = v && pick(modsOf(v));
      return v && m
        ? {
            type: "moveModifier",
            payload: { clip: v.c.id, modifier: m.id, index: int(0, modsOf(v).length - 1) },
          }
        : null;
    }
    case 16:
      return { type: "addAsset", payload: { asset: { type: "image", path: `img/x${n}.png` } } };
    case 17: {
      const a = pick(assets);
      return a ? { type: "removeAsset", payload: { asset: a.id } } : null;
    }
    default: {
      const t = pick(tracks);
      return t ? { type: "setTrackMeta", payload: { track: t.id, name: `Track ${n}` } } : null;
    }
  }
}

/**
 * A writer failure (not a refusal of the edit itself): these must never happen. (A key written
 * twice in an object the edit goes through is refused on purpose; unknown-keys.json has one.)
 */
const WRITER_FAILURE = /nothing was written|Couldn't edit the JSON|nested too deep/;

interface Run {
  accepted: number;
  undone: number;
  problems: string[];
}

/**
 * One editing session on `start`: random calls, and now and then an undo of the latest change,
 * as the history runs it. `exactUndo`: each undo must give back the very bytes before.
 */
function session(start: string, seed: number, exactUndo: boolean): Run {
  const rnd = seeded(seed);
  const ctx = testContext(new Map([...registry, ...BUILTIN_COMPONENTS]));
  const history: { text: string; inverse: OperationCall }[] = [];
  const run: Run = { accepted: 0, undone: 0, problems: [] };
  let text = start;
  for (let n = 0; n < STEPS; n++) {
    const undo = history.length > 0 && rnd() < 0.3;
    const call = undo
      ? (history.at(-1) as { inverse: OperationCall }).inverse
      : randomCall(parse(text), rnd, n);
    if (!call) continue;
    const r = applyOperationToText(text, call, ctx);
    if ("problem" in r) {
      if (undo || WRITER_FAILURE.test(r.problem))
        run.problems.push(`step ${n} ${call.type}: ${r.problem}`);
      if (undo) history.pop();
      continue;
    }
    for (const p of untouchedByteProblems(text, r.text))
      run.problems.push(`step ${n} ${call.type}${undo ? " (undo)" : ""}: ${p}`);
    if (undo) {
      const before = history.pop() as { text: string };
      if (exactUndo && r.text !== before.text)
        run.problems.push(`step ${n} undo of ${call.type} didn't give back the same bytes`);
      run.undone++;
    } else {
      history.push({ text, inverse: r.inverse });
      run.accepted++;
    }
    text = r.text;
  }
  return run;
}

const fixtureDir = new URL("./fixtures/v1-migrated/", import.meta.url);
const ODD = readdirSync(fixtureDir)
  .filter((f) => f.endsWith(".json"))
  .sort()
  .map((f) => [f, readFileSync(new URL(f, fixtureDir), "utf8")] as const);

/** The editing fixture, unlocked so every operation has work to do. */
function generatedDoc(): ProjectDoc {
  const d = editingDoc();
  for (const t of d.tracks as Obj[]) delete t.locked;
  return d;
}

const GENERATED: [string, (d: ProjectDoc) => string][] = [
  ["one line (indent 0)", (d) => JSON.stringify(d)],
  ["indent 2, LF", (d) => `${JSON.stringify(d, null, 2)}\n`],
  ["indent 4, LF", (d) => `${JSON.stringify(d, null, 4)}\n`],
  ["tabs, LF", (d) => `${JSON.stringify(d, null, "\t")}\n`],
  ["indent 2, CRLF", (d) => `${JSON.stringify(d, null, 2).replace(/\n/g, "\r\n")}\r\n`],
  ["BOM, indent 2", (d) => `﻿${JSON.stringify(d, null, 2)}\n`],
  [
    "BOM, tabs, CRLF, no final newline",
    (d) => `﻿${JSON.stringify(d, null, "\t").replace(/\n/g, "\r\n")}`,
  ],
];

const seeds = Array.from({ length: SEEDS }, (_, i) => 1009 * (i + 1));

describe("random edit sequences keep every untouched byte", () => {
  for (const [name, text] of ODD)
    for (const seed of seeds)
      it(`odd fixture ${name}, seed ${seed}`, () => {
        const run = session(text, seed, false);
        expect(run.problems).toEqual([]);
        expect(run.accepted, "too few edits were accepted to mean anything").toBeGreaterThan(
          STEPS / 8,
        );
      });

  for (const [name, write] of GENERATED)
    for (const seed of seeds)
      it(`generated ${name}, seed ${seed}: and every undo gives back the same bytes`, () => {
        const run = session(write(generatedDoc()), seed, true);
        expect(run.problems).toEqual([]);
        expect(run.accepted, "too few edits were accepted to mean anything").toBeGreaterThan(
          STEPS / 4,
        );
        expect(run.undone).toBeGreaterThan(0);
      });
});
