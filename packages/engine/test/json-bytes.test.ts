/**
 * `jsonBytes` (#78): the written size of a value, measured without writing it, so a value built
 * from shared references (a few hundred bytes over IPC, billions once written) is refused at once.
 * Seeded: `KINETIC_FUZZ=large` runs many more values.
 */
import { jsonBytes, seededRandom } from "@kinetic/engine";
import { describe, expect, it } from "vitest";

const RUNS = process.env.KINETIC_FUZZ === "large" ? 20_000 : 500;
const written = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

/** A random plain JSON value: odd numbers, escapes, astral and lone surrogates, shared members. */
function value(r: () => number, depth = 0): unknown {
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)] as T;
  switch (Math.floor(r() * (depth > 4 ? 4 : 7))) {
    case 0:
      return pick([0, -0, 1, -1.5, 1e21, 1e-7, 2 ** 53, 123456.789]);
    case 1:
      return pick(["", "a", 'q"\\', "\n\t\u0001", "é", "€", "😀", "\ud800", "x\udc00y", "<>&"]);
    case 2:
      return pick([null, true, false]);
    case 3:
      return "s".repeat(Math.floor(r() * 40));
    case 4: {
      const shared = value(r, depth + 1);
      return Array.from({ length: Math.floor(r() * 5) }, () =>
        r() < 0.3 ? shared : value(r, depth + 1),
      );
    }
    default: {
      const o: Record<string, unknown> = {};
      for (let i = Math.floor(r() * 5); i > 0; i--)
        o[pick(["k", "é", '"', "__proto_", `${i}`])] = value(r, depth + 1);
      return o;
    }
  }
}

/** `levels` of `width` copies of one shared child: tiny in memory, width^levels leaves written. */
function shared(levels: number, width = 2): unknown {
  let v: unknown = 0;
  for (let i = 0; i < levels; i++) v = Array(width).fill(v);
  return v;
}

describe("jsonBytes", () => {
  it(`${RUNS} seeded values: the bytes JSON.stringify writes, or over the cap`, () => {
    for (let i = 0; i < RUNS; i++) {
      let n = 0;
      const r = () => seededRandom("json-bytes", i * 1000 + n++);
      const v = value(r);
      const bytes = written(v);
      expect(jsonBytes(v, 1e9), `seed ${i}`).toBe(bytes);
      const cap = Math.floor(r() * bytes);
      expect(jsonBytes(v, cap), `seed ${i}, cap ${cap}`).toBe(cap + 1);
    }
  });

  it("a value of shared references is measured once per object, never written out", () => {
    // each list counts the members read from it: a written-out walk reads one per leaf
    let reads = 0;
    const counted = (levels: number, width = 2) => {
      let v: unknown = 0;
      for (let i = 0; i < levels; i++)
        v = new Proxy(Array(width).fill(v), {
          get: (t, k, r) => {
            if (typeof k === "string" && /^\d+$/.test(k)) reads++;
            return Reflect.get(t, k, r);
          },
        });
      return v;
    };
    expect(jsonBytes(counted(60), 32 * 1024 * 1024)).toBe(32 * 1024 * 1024 + 1);
    expect(jsonBytes(counted(7, 1000), 1e15)).toBeGreaterThan(1e21 / 1e15);
    expect(reads).toBeLessThan(60 * 2 + 7 * 1000 + 100);
    expect(jsonBytes(shared(20), 1e9)).toBe(written(shared(20)));
  });

  it("a cycle is over any cap", () => {
    const o: Record<string, unknown> = {};
    o.self = [o];
    expect(jsonBytes(o, 1e9)).toBe(1e9 + 1);
  });
});
