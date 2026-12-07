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
import {
  applyOperationToText,
  diffDocuments,
  type OperationCall,
  type ProjectDoc,
} from "../src/index.js";
import { applyJsonEdits } from "../src/json-edit.js";
import { editingDoc, registry } from "./fixtures.js";
import { testContext } from "./operation-kit.js";
import { randomCall, seeded } from "./random-edits.js";
import { untouchedByteProblems } from "./untouched-bytes.js";

type Obj = Record<string, unknown>;

const parse = (t: string): ProjectDoc => JSON.parse(t.startsWith("﻿") ? t.slice(1) : t);

const STEPS = Number(env.KINETIC_FUZZ_STEPS ?? 40);
const SEEDS = Number(env.KINETIC_FUZZ_SEEDS ?? 3);

/**
 * A writer failure (not a refusal of the edit itself): these must never happen. (A key written
 * twice in an object the edit goes through is refused on purpose; unknown-keys.json has one.)
 */
const WRITER_FAILURE =
  /nothing was written|Couldn't edit the JSON|nested too deep|wouldn't give back the project/;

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
    // the spans a batch reuses between its edits give what scanning every edit's path would
    const fresh = applyJsonEdits(text, diffDocuments(parse(text), parse(r.text)), {
      reuseSpans: false,
    });
    if (!("text" in fresh) || fresh.text !== r.text)
      run.problems.push(`step ${n} ${call.type}: the reused spans gave another text`);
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

/** A stand-in number the hand-written text holds as -0 (JSON.stringify writes -0 as 0). */
const MINUS_ZERO = 0.000123456789;

/** The editing fixture as a person might hand-write it: -0 values and own "__proto__" keys (#264). */
function handWrittenDoc(): ProjectDoc {
  const d = generatedDoc() as Record<string, any>; // biome-ignore lint/suspicious/noExplicitAny: fixture
  d.tracks[0].clips[0].props.size = MINUS_ZERO;
  d.tracks[0].clips[0].x = JSON.parse(`{"__proto__": {"a": ${MINUS_ZERO}}, "b": 1}`);
  d.tracks[0].clips[1].modifiers[0].props.x = MINUS_ZERO;
  d.assets[2].x = MINUS_ZERO;
  return d;
}
const withMinusZero = (text: string) => text.replaceAll(String(MINUS_ZERO), "-0");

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
  for (const seed of seeds)
    it(`hand-written -0 and __proto__ keys, seed ${seed}: every undo gives back the same bytes (#264)`, () => {
      const run = session(
        withMinusZero(`${JSON.stringify(handWrittenDoc(), null, 2)}\n`),
        seed,
        true,
      );
      expect(run.problems).toEqual([]);
      expect(run.undone).toBeGreaterThan(0);
    });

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
