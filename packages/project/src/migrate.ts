import type { Problem } from "./problems.js";
import { CURRENT_SCHEMA_VERSION } from "./schema.js";

export { CURRENT_SCHEMA_VERSION };

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

// `crypto` is a web API (browsers, workers, Node >= 19); the package's lib has no DOM types.
const webCrypto = (
  globalThis as unknown as {
    crypto: { getRandomValues<T extends Uint32Array>(array: T): T };
  }
).crypto;

/** A new keyframe id: "k_" and 8 base-36 characters (about 2.8e12 possible ids). */
export function newKeyframeId(): string {
  const words = webCrypto.getRandomValues(new Uint32Array(8));
  let s = "k_";
  for (const w of words) s += (w % 36).toString(36);
  return s;
}

/**
 * Keys a v1 file could hold as unknown (kept, meaningless) members that v2 gives a meaning, by
 * level. The upgrade moves each aside (`renamedV1Key`), so a v1 file never changes meaning or
 * stops opening because a leftover key now means something.
 */
export const V1_COLLIDING_KEYS = {
  project: ["checks"],
  track: ["locked", "hidden", "muted"],
  clip: ["name", "label", "enabled", "group", "modifiers"],
} as const;

/** Where a colliding v1 key moves: `v1_<key>`, or `v1_<key>_2`, `_3`, ... when that is taken. */
export function renamedV1Key(key: string, taken: ReadonlySet<string>): string {
  const base = `v1_${key}`;
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

/**
 * Brings a parsed document to the current version, in memory (the file is not touched; writing
 * the upgrade is the writer's job). v1 to v2: every keyframe gains an `id` from `newId`, as its
 * first key, `schemaVersion` becomes 2, and each key of `V1_COLLIDING_KEYS` is renamed in place
 * (a `renamed-v1-key` warning each, at the key's path in the file). The input is never changed. Shapes the upgrade does
 * not recognise are left as they are, for validation to report.
 */
export function migrate(
  json: unknown,
  newId: () => string = newKeyframeId,
): { json: unknown; fromVersion: number; problems: Problem[] } | { problem: Problem } {
  if (!isObj(json)) {
    return { problem: bad("schema", "Project must be a JSON object", []) };
  }
  const v = json.schemaVersion;
  if (typeof v !== "number" || !Number.isInteger(v)) {
    return { problem: bad("schema", 'Missing integer "schemaVersion"', ["schemaVersion"]) };
  }
  if (v > CURRENT_SCHEMA_VERSION) {
    return {
      problem: bad(
        "newer-version",
        `schemaVersion ${v} is newer than this app reads (version ${CURRENT_SCHEMA_VERSION}). Update Kinetic to edit this project.`,
        ["schemaVersion"],
      ),
    };
  }
  if (v < 1) {
    return {
      problem: bad(
        "unsupported-version",
        `schemaVersion ${v} is not supported (this app reads versions 1 to ${CURRENT_SCHEMA_VERSION})`,
        ["schemaVersion"],
      ),
    };
  }
  const problems: Problem[] = [];
  const doc = v === 1 ? v1ToV2(json, newId, problems) : json;
  return { json: doc, fromVersion: v, problems };
}

/** A copy of `o` with `map(key, value)` per own key, in order; an own "__proto__" stays data. */
function rebuild(o: Obj, map: (key: string, value: unknown) => [string, unknown]): Obj {
  const out: Obj = {};
  for (const [key, value] of Object.entries(o)) {
    const [k, v] = map(key, value);
    Object.defineProperty(out, k, {
      value: v,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

/** v1 keyframes live in visual clips' `props` and `transform` values. */
function v1ToV2(doc: Obj, newId: () => string, problems: Problem[]): Obj {
  const used = new Set<string>();
  const uniqueId = (): string => {
    let id = newId();
    while (used.has(id)) id = newId();
    used.add(id);
    return id;
  };
  const withIds = (value: unknown): unknown => {
    if (!isObj(value) || !Array.isArray(value.keyframes)) return value;
    return {
      ...value,
      keyframes: value.keyframes.map((k: unknown) => (isObj(k) ? { id: uniqueId(), ...k } : k)),
    };
  };
  const values = (o: unknown): unknown => (isObj(o) ? rebuild(o, (k, v) => [k, withIds(v)]) : o);

  /** `o` rebuilt with its colliding keys renamed in place and `inner` applied to the rest. */
  const level = (
    o: Obj,
    colliding: readonly string[],
    path: Problem["path"],
    inner: (key: string, value: unknown) => unknown,
    clipId?: string,
  ): Obj => {
    const taken = new Set(Object.keys(o));
    return rebuild(o, (key, value) => {
      if (!colliding.includes(key)) return [key, inner(key, value)];
      const to = renamedV1Key(key, taken);
      taken.add(to);
      const pr: Problem = {
        severity: "warning",
        code: "renamed-v1-key",
        message: `Renamed "${key}" to "${to}" when upgrading to format 2, which uses "${key}" for something else`,
        path: [...path, key],
      };
      if (clipId !== undefined) pr.clipId = clipId;
      problems.push(pr);
      return [to, value];
    });
  };

  const clip = (c: unknown, path: Problem["path"]): unknown =>
    isObj(c)
      ? level(
          c,
          V1_COLLIDING_KEYS.clip,
          path,
          (k, v) => (k === "props" || k === "transform" ? values(v) : v),
          typeof c.id === "string" ? c.id : undefined,
        )
      : c;
  const track = (t: unknown, ti: number): unknown =>
    isObj(t)
      ? level(t, V1_COLLIDING_KEYS.track, ["tracks", ti], (k, v) =>
          k === "clips" && Array.isArray(v)
            ? v.map((c: unknown, ci) => clip(c, ["tracks", ti, "clips", ci]))
            : v,
        )
      : t;
  return level(doc, V1_COLLIDING_KEYS.project, [], (k, v) => {
    if (k === "schemaVersion") return 2;
    if (k === "tracks" && Array.isArray(v)) return v.map(track);
    return v;
  });
}

function bad(code: Problem["code"], message: string, path: Problem["path"]): Problem {
  return { severity: "error", code, message, path };
}
