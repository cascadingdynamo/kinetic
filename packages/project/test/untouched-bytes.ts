/**
 * The byte check for writes (Review Focus 1): every value an edit didn't change keeps the very
 * bytes it had in the file. Both texts are walked side by side, objects by key and arrays of
 * objects with ids by id (else by place when the length stayed); wherever the two documents hold
 * the same value, the two texts must hold the same characters for it. A value that changed is
 * walked into, so its unchanged parts are held to the same rule.
 */
import { readJsonText } from "../src/json-edit.js";
import { sameDocument } from "../src/operations/self-check.js";

type Obj = Record<string, unknown>;
type Span = { start: number; end: number };

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function idsOf(items: readonly unknown[]): string[] | null {
  const ids = items.map((x) => (isObj(x) && typeof x.id === "string" ? x.id : null));
  if (ids.some((x) => x === null) || new Set(ids).size !== ids.length) return null;
  return ids as string[];
}

const parse = (t: string): unknown => JSON.parse(t.startsWith("﻿") ? t.slice(1) : t);

/** Where the two texts differ for a value both documents hold unchanged; [] when none does. */
export function untouchedByteProblems(beforeText: string, afterText: string): string[] {
  const a = readJsonText(beforeText);
  const b = readJsonText(afterText);
  const problems: string[] = [];
  const stack: [unknown, unknown, Span, Span, string][] = [
    [
      parse(beforeText),
      parse(afterText),
      { start: a.root.open, end: a.root.close + 1 },
      { start: b.root.open, end: b.root.close + 1 },
      "",
    ],
  ];
  while (stack.length > 0) {
    const [x, y, sa, sb, where] = stack.pop() as (typeof stack)[number];
    if (sameDocument(x, y)) {
      const ta = beforeText.slice(sa.start, sa.end);
      const tb = afterText.slice(sb.start, sb.end);
      if (ta !== tb)
        problems.push(
          `${where || "(top)"}: ${JSON.stringify(ta.slice(0, 80))} became ${JSON.stringify(tb.slice(0, 80))}`,
        );
      continue;
    }
    if (isObj(x) && isObj(y)) {
      const ma = new Map(a.objectAt(sa.start).members.map((m) => [m.key, m]));
      const mb = new Map(b.objectAt(sb.start).members.map((m) => [m.key, m]));
      for (const [k, m] of ma) {
        const n = mb.get(k);
        if (!n || !Object.hasOwn(y, k)) continue;
        stack.push([
          x[k],
          y[k],
          { start: m.valueStart, end: m.valueEnd },
          { start: n.valueStart, end: n.valueEnd },
          `${where}.${k}`,
        ]);
      }
    } else if (Array.isArray(x) && Array.isArray(y)) {
      const ia = a.arrayAt(sa.start);
      const ib = b.arrayAt(sb.start);
      const idA = idsOf(x);
      const idB = idsOf(y);
      if (idA && idB) {
        const at = new Map(idB.map((id, j) => [id, j]));
        idA.forEach((id, i) => {
          const j = at.get(id);
          if (j !== undefined)
            stack.push([x[i], y[j], ia[i] as Span, ib[j] as Span, `${where}[${id}]`]);
        });
      } else if (x.length === y.length)
        for (let i = 0; i < x.length; i++)
          stack.push([x[i], y[i], ia[i] as Span, ib[i] as Span, `${where}[${i}]`]);
    }
  }
  return problems;
}
