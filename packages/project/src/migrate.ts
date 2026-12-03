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
 * Brings a parsed document to the current version, in memory (the file is not touched; writing
 * the upgrade is the writer's job). v1 to v2: every keyframe gains an `id` from `newId`, as its
 * first key, and `schemaVersion` becomes 2. The input is never changed. Shapes the upgrade does
 * not recognise are left as they are, for validation to report.
 */
export function migrate(
  json: unknown,
  newId: () => string = newKeyframeId,
): { json: unknown; fromVersion: number } | { problem: Problem } {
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
  let doc: Obj = json;
  if (v === 1) doc = v1ToV2(doc, newId);
  return { json: doc, fromVersion: v };
}

/** v1 keyframes live in visual clips' `props` and `transform` values. */
function v1ToV2(doc: Obj, newId: () => string): Obj {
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
  const values = (o: unknown): unknown => {
    if (!isObj(o)) return o;
    const out: Obj = {};
    for (const [key, value] of Object.entries(o)) {
      // defineProperty, not assignment: an own "__proto__" key is data and must survive
      Object.defineProperty(out, key, {
        value: withIds(value),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  };
  const clip = (c: unknown): unknown => {
    if (!isObj(c)) return c;
    const out: Obj = { ...c };
    if ("props" in c) out.props = values(c.props);
    if ("transform" in c) out.transform = values(c.transform);
    return out;
  };
  const track = (t: unknown): unknown =>
    isObj(t) && Array.isArray(t.clips) ? { ...t, clips: t.clips.map(clip) } : t;
  return {
    ...doc,
    schemaVersion: 2,
    ...(Array.isArray(doc.tracks) ? { tracks: doc.tracks.map(track) } : {}),
  };
}

function bad(code: Problem["code"], message: string, path: Problem["path"]): Problem {
  return { severity: "error", code, message, path };
}
