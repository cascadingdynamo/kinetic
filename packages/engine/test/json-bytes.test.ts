/**
 * `jsonBytes` (#78): the written size of a value, measured without writing it, so a value built
 * from shared references (a few hundred bytes over IPC, billions once written) is refused at once.
 * Seeded: `KINETIC_FUZZ=large` runs many more values.
 */
import { jsonBytes, seededRandom } from "@kinetic/engine";
import { describe, expect, it, vi } from "vitest";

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

const TYPED = [
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float16Array,
  Float32Array,
  Float64Array,
] as const;

/** Values of every kind structured clone carries, shared ones included, sent through it. */
function kinds(r: () => number, depth = 0): unknown {
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)] as T;
  const typed = () => {
    const T = pick(TYPED);
    const a = new T(Math.floor(r() * 40));
    const extremes = [0, -1, 1e-45, -3.4e38, 65504, -2.2250738585072014e-308, Number.NaN, 255];
    for (let i = 0; i < a.length; i++) a[i] = r() < 0.5 ? pick(extremes) : (r() - 0.5) * 2 ** 40;
    return a;
  };
  const make = (): unknown => {
    switch (Math.floor(r() * (depth > 3 ? 15 : 18))) {
      case 0:
        return typed();
      case 1:
        return new DataView(new ArrayBuffer(Math.floor(r() * 64)));
      case 2:
        return new ArrayBuffer(Math.floor(r() * 64));
      case 3:
        return pick([new Date(r() * 2 ** 44), new Date(Number.NaN), new Date(-8.64e15)]);
      case 4:
        return new Map([[pick(["k", 1]), "v"]]);
      case 5:
        return new Set([1, "a"]);
      case 6:
        return pick([/a+/giu, /x/]);
      case 7:
        return pick([new Error("e"), new TypeError("t", { cause: 1 })]);
      case 8:
        return new Blob(["blob"]);
      case 9:
        return pick([new BigInt64Array(3), new BigUint64Array(1), 12n]);
      case 10:
        // boxed primitives
        return pick([Object(1.5), Object("s\u0001é"), Object(false), Object(-0), Object(7n)]);
      case 11:
        return value(r, depth + 1);
      case 12:
        return pick([Number.NaN, Number.POSITIVE_INFINITY, undefined, null, "x"]);
      case 13:
        return pick([new Uint8Array(0), new Float64Array(1)]);
      case 14:
        return new Uint8Array(new ArrayBuffer(16), 4, 4);
      case 15: {
        const shared = kinds(r, depth + 1);
        return Array.from({ length: Math.floor(r() * 5) }, () =>
          r() < 0.5 ? shared : kinds(r, depth + 1),
        );
      }
      default: {
        const o: Record<string, unknown> = {};
        for (let i = Math.floor(r() * 5); i > 0; i--)
          o[pick(["k", "é", `${i}`])] = kinds(r, depth + 1);
        return o;
      }
    }
  };
  const v = make();
  try {
    return structuredClone(v);
  } catch {
    return v;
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

  it(`${RUNS} seeded values of every kind structured clone carries: never under what JSON writes`, () => {
    for (let i = 0; i < RUNS; i++) {
      let n = 0;
      const r = () => seededRandom("json-bytes-kinds", i * 1000 + n++);
      const v = kinds(r);
      let bytes: number;
      try {
        bytes = written(v);
      } catch {
        bytes = Number.POSITIVE_INFINITY; // a BigInt: JSON can't write it, so it is over any cap
      }
      const measured = jsonBytes(v, 1e9);
      if (bytes === Number.POSITIVE_INFINITY) expect(measured, `seed ${i}`).toBe(1e9 + 1);
      else expect(measured, `seed ${i}`).toBeGreaterThanOrEqual(Math.min(bytes, 1e9 + 1));
    }
  });

  it("1000 references to one 1 MB typed array are over 32 MiB, its items never read", () => {
    const many = structuredClone(Array(1000).fill(new Uint8Array(1e6)));
    const values = vi.spyOn(Object, "values");
    expect(jsonBytes(many, 32 * 1024 * 1024)).toBe(32 * 1024 * 1024 + 1);
    expect(jsonBytes(new Uint8Array(1e6), 1e9)).toBeGreaterThanOrEqual(
      written(new Uint8Array(1e6)),
    );
    expect(jsonBytes([new Date()], 1e9)).toBe(written([new Date()]));
    expect(Math.max(0, ...values.mock.results.map((r) => (r.value as unknown[]).length))).toBe(0);
    values.mockRestore();
  });

  it("a cycle is over any cap", () => {
    const o: Record<string, unknown> = {};
    o.self = [o];
    expect(jsonBytes(o, 1e9)).toBe(1e9 + 1);
  });
});
