/**
 * The text diff on hand-spaced files (Task 17 review round 2): random documents written with odd
 * spacing (tabs, CRLF, a BOM, "1.0", escaped letters), then random changes of their lists (items
 * added, taken out, moved, moved to a sibling list, reversed) and objects. Every write must read
 * back as the change, keep every untouched byte, and give what scanning every edit's path would.
 * Seeded; `KINETIC_FUZZ_SEEDS` runs more documents.
 */
import { env } from "node:process";
import { describe, expect, it } from "vitest";
import { applyJsonEdits } from "../src/json-edit.js";
import { diffDocuments, writeDocumentChange } from "../src/text-diff.js";
import { seeded } from "./random-edits.js";
import { untouchedByteProblems } from "./untouched-bytes.js";

type Obj = Record<string, unknown>;

const DOCS = 40 * Number(env.KINETIC_FUZZ_SEEDS ?? 3);
const STEPS = 15;

function writer(rnd: () => number) {
  const ri = (n: number) => Math.floor(rnd() * n);
  const WS = ["", " ", "  ", "\t", "\n", "\r\n", "\r\n\t\t", "\n  ", " \n"];
  const ws = () => WS[ri(WS.length)] as string;
  const fmt = (v: unknown): string => {
    if (typeof v === "number" && Number.isInteger(v)) {
      const r = ri(4);
      if (r === 0) return `${v}.0`;
      if (r === 1 && v > 0) return `${v}e0`;
    }
    if (typeof v === "string")
      return `"${[...v]
        .map((c) =>
          ri(3) === 0
            ? `\\u${(c.codePointAt(0) as number).toString(16).padStart(4, "0")}`
            : JSON.stringify(c).slice(1, -1),
        )
        .join("")}"`;
    if (Array.isArray(v)) return `[${ws()}${v.map((x) => fmt(x) + ws()).join(`,${ws()}`)}]`;
    if (v !== null && typeof v === "object")
      return `{${ws()}${Object.entries(v)
        .map(([k, x]) => `${fmt(k)}${ws()}:${ws()}${fmt(x)}${ws()}`)
        .join(`,${ws()}`)}}`;
    return JSON.stringify(v);
  };
  return { ri, ws, fmt };
}

function run(seed: number): string[] {
  const rnd = seeded(seed);
  const { ri, ws, fmt } = writer(rnd);
  let nid = 0;
  const clip = (): Obj => ({
    id: `c${nid++}`,
    from: ri(100),
    props: { x: ri(5), s: 'é"\\', l: [1, 2] },
    ...(ri(2)
      ? {
          keyframes: [
            { id: `k${nid++}`, frame: 1 },
            { id: `k${nid++}`, frame: 3 },
          ],
        }
      : {}),
  });
  let doc: Obj = {
    schemaVersion: 2,
    tracks: Array.from({ length: 1 + ri(3) }, () => ({
      id: `t${nid++}`,
      clips: Array.from({ length: ri(5) }, clip),
    })),
    list: [1, 2, 3],
    o: { a: 1, b: { c: 2 } },
  };
  let text = (ri(2) ? "﻿" : "") + ws() + fmt(doc) + ws();
  const problems: string[] = [];
  for (let s = 0; s < STEPS; s++) {
    const after = structuredClone(doc);
    const tracks = after.tracks as { clips: Obj[] }[];
    for (let i = 1 + ri(3); i > 0; i--) {
      const t = tracks[ri(tracks.length)] as { clips: Obj[] };
      const c = t.clips;
      switch (ri(10)) {
        case 0:
          c.splice(ri(c.length + 1), 0, clip());
          break;
        case 1:
          if (c.length) c.splice(ri(c.length), 1);
          break;
        case 2:
          if (c.length > 1) c.splice(ri(c.length), 0, ...c.splice(ri(c.length), 1));
          break;
        case 3:
          if (c.length) (c[ri(c.length)] as Obj).from = ri(100);
          break;
        case 4: {
          const u = tracks[ri(tracks.length)] as { clips: Obj[] };
          if (c.length) u.clips.splice(ri(u.clips.length + 1), 0, ...c.splice(ri(c.length), 1));
          break;
        }
        case 5:
          tracks.reverse();
          break;
        case 6:
          after.list = ri(2)
            ? [...(after.list as number[]), ri(9)]
            : (after.list as number[]).slice(1);
          break;
        case 7:
          after.o = ri(2) ? { ...(after.o as Obj), z: [ri(3)] } : { z: 1, ...(after.o as Obj) };
          break;
        case 8: {
          const x = c[ri(c.length)];
          if (!x) break;
          if (x.keyframes) (x.keyframes as Obj[]).reverse();
          else delete (x.props as Obj).x;
          break;
        }
        default: {
          const x = c[ri(c.length)];
          if (x) x.props = Object.fromEntries(Object.entries(x.props as Obj).reverse());
        }
      }
    }
    const w = writeDocumentChange(text, doc, after);
    if ("problem" in w) {
      problems.push(`seed ${seed} step ${s}: ${w.problem}`);
      break;
    }
    for (const p of untouchedByteProblems(text, w.text))
      problems.push(`seed ${seed} step ${s}: ${p}`);
    const fresh = applyJsonEdits(text, diffDocuments(doc, after), { reuseSpans: false });
    if (!("text" in fresh) || fresh.text !== w.text)
      problems.push(`seed ${seed} step ${s}: the reused spans gave another text`);
    text = w.text;
    doc = after;
  }
  return problems;
}

describe("the text diff on hand-spaced files", () => {
  it(
    `${DOCS} random documents, ${STEPS} changes each, keep every untouched byte`,
    () => {
      const problems: string[] = [];
      for (let seed = 1; seed <= DOCS; seed++) problems.push(...run(seed * 7919));
      expect(problems.slice(0, 5)).toEqual([]);
    },
    60_000 * Math.max(1, DOCS / 120),
  );
});
