import { quoted, type Sentence, say } from "@kinetic/engine";
import { type Member, type ObjectSpan, readJsonText, type TextEdit } from "./json-edit.js";
import { sameDocument } from "./operations/self-check.js";
import { parseProjectText } from "./parse.js";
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
  audioClip: ["name", "label", "enabled", "group", "modifiers"],
} as const;

/**
 * Keys a v2 file could hold as unknown members that v3 gives a meaning: a clip's content time
 * (ADR 0014) and the project's markers (ADR 0021). The upgrade moves each aside (`v2_<key>`), as
 * for v1. By the clip's kind (its track's): an audio clip has only `offset`, so its `seed` and
 * `contentLength` stay as they were, unknown members, with no warning.
 */
export const V2_COLLIDING_KEYS = {
  project: ["markers"],
  track: [],
  clip: ["offset", "contentLength", "seed"],
  audioClip: ["offset"],
} as const;

/** The colliding keys of a clip on a track of `kind` (its `kind` member, as read). */
const clipKeys = (
  colliding: typeof V1_COLLIDING_KEYS | typeof V2_COLLIDING_KEYS,
  kind: unknown,
): readonly string[] => (kind === "audio" ? colliding.audioClip : colliding.clip);

/** Whether an upgrade gives a track's or a clip's member this name (`renamedOldKey`): it is kept,
    and nothing reads it. */
export function isRenamedOldKey(level: "track" | "clip", name: string): boolean {
  const [, from, key] = /^v([12])_(.+?)(?:_(?:[2-9]|[1-9]\d+))?$/.exec(name) ?? [];
  const keys: readonly string[] = (from === "1" ? V1_COLLIDING_KEYS : V2_COLLIDING_KEYS)[level];
  return key !== undefined && keys.includes(key);
}

/** Where a colliding v1 key moves: `v1_<key>`, or `v1_<key>_2`, `_3`, ... when that is taken. */
export function renamedV1Key(key: string, taken: ReadonlySet<string>): string {
  return renamedOldKey(1, key, taken);
}

/** Where a key colliding in format `from` moves: `v<from>_<key>`, or `..._2`, `_3`, ... */
function renamedOldKey(from: 1 | 2, key: string, taken: ReadonlySet<string>): string {
  const base = `v${from}_${key}`;
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

/**
 * Brings a parsed document to the current version, in memory (the file is not touched; writing
 * the upgrade is the writer's job), one step at a time. v1 to v2: every keyframe gains an `id`
 * from `newId`, as its first key, `schemaVersion` becomes 2, and each key of `V1_COLLIDING_KEYS`
 * is renamed in place (a `renamed-v1-key` warning each, at the key's path in the file). v2 to v3
 * (ADR 0014): `schemaVersion` becomes 3 and each key of `V2_COLLIDING_KEYS` is renamed in place
 * (`renamed-v2-key`); nothing else changes, since absent content-time members mean their
 * defaults. The input is never changed. Shapes the upgrade does not recognize are left as they
 * are, for validation to report.
 */
export function migrate(
  json: unknown,
  newId: () => string = newKeyframeId,
): { json: unknown; fromVersion: number; problems: Problem[] } | { problem: Problem } {
  const problem = versionProblem(json);
  if (problem !== null) return { problem };
  const obj = json as Obj; // versionProblem refuses anything else
  const v = obj.schemaVersion as number;
  const problems: Problem[] = [];
  let doc: unknown = json;
  if (v === 1) doc = v1ToV2(obj, newId, problems);
  if (v <= 2) doc = v2ToV3(doc, problems);
  return { json: doc, fromVersion: v, problems };
}

/**
 * Why parsed project content can't be read as a project at all, or null: not an object, no whole
 * schemaVersion, one below 1, or one newer than this app (`newer-version`: read-only). The one
 * version rule: `migrate` (so the reader) and the writer both refuse by it (#78 P3).
 */
export function versionProblem(json: unknown): Problem | null {
  if (!isObj(json)) return bad("schema", say`Project must be a JSON object`, []);
  const v = json.schemaVersion;
  if (typeof v !== "number" || !Number.isInteger(v))
    return bad("schema", say`Missing integer "schemaVersion"`, ["schemaVersion"]);
  if (v > CURRENT_SCHEMA_VERSION)
    return bad(
      "newer-version",
      say`schemaVersion ${v} is newer than this app reads (version ${CURRENT_SCHEMA_VERSION}). Update Kinetic to edit this project.`,
      ["schemaVersion"],
    );
  if (v < 1)
    return bad(
      "unsupported-version",
      say`schemaVersion ${v} is not supported (this app reads versions 1 to ${CURRENT_SCHEMA_VERSION})`,
      ["schemaVersion"],
    );
  return null;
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

/** Ids from `newId`, skipping any it already gave in this upgrade. */
function uniqueIds(newId: () => string): () => string {
  const used = new Set<string>();
  return () => {
    let id = newId();
    while (used.has(id)) id = newId();
    used.add(id);
    return id;
  };
}

type ColliderLevel = (
  o: Obj,
  colliding: readonly string[],
  path: Problem["path"],
  inner: (key: string, value: unknown) => unknown,
  clipId?: string,
) => Obj;

/**
 * One level of an upgrade from format `from`: `o` rebuilt with its colliding keys renamed in
 * place (a warning each in `problems`) and `inner` applied to the rest.
 */
function renamingLevel(from: 1 | 2, problems: Problem[]): ColliderLevel {
  return (o, colliding, path, inner, clipId) => {
    const taken = new Set(Object.keys(o));
    return rebuild(o, (key, value) => {
      if (!colliding.includes(key)) return [key, inner(key, value)];
      const to = renamedOldKey(from, key, taken);
      taken.add(to);
      const pr: Problem = {
        severity: "warning",
        code: from === 1 ? "renamed-v1-key" : "renamed-v2-key",
        message: say`Renamed ${quoted(key)} to ${quoted(to)} when upgrading to format ${from + 1}, which uses ${quoted(key)} for something else`,
        path: [...path, key],
      };
      if (clipId !== undefined) pr.clipId = clipId;
      problems.push(pr);
      return [to, value];
    });
  };
}

/**
 * v2 to v3 (ADR 0014): only the version and the colliding clip keys change. `v2ToV3Text` walks
 * the same way and must stay in step with this.
 */
function v2ToV3(doc: unknown, problems: Problem[]): unknown {
  if (!isObj(doc)) return doc;
  const level = renamingLevel(2, problems);
  const clip = (c: unknown, path: Problem["path"], kind: unknown): unknown =>
    isObj(c)
      ? level(
          c,
          clipKeys(V2_COLLIDING_KEYS, kind),
          path,
          (_k, v) => v,
          typeof c.id === "string" ? c.id : undefined,
        )
      : c;
  const track = (t: unknown, ti: number): unknown =>
    isObj(t)
      ? level(t, V2_COLLIDING_KEYS.track, ["tracks", ti], (k, v) =>
          k === "clips" && Array.isArray(v)
            ? v.map((c: unknown, ci) => clip(c, ["tracks", ti, "clips", ci], t.kind))
            : v,
        )
      : t;
  return level(doc, V2_COLLIDING_KEYS.project, [], (k, v) => {
    if (k === "schemaVersion") return 3;
    if (k === "tracks" && Array.isArray(v)) return v.map(track);
    return v;
  });
}

/**
 * v1 keyframes live in clips' `props` and `transform` values. A keyframe that already has an
 * `id` (v1 never allowed one) keeps it, where it is; validation checks it like any other.
 * `v1ToV2Text` walks the same way and must stay in step with this.
 */
function v1ToV2(doc: Obj, newId: () => string, problems: Problem[]): Obj {
  const uniqueId = uniqueIds(newId);
  const withIds = (value: unknown): unknown => {
    if (!isObj(value) || !Array.isArray(value.keyframes)) return value;
    return {
      ...value,
      keyframes: value.keyframes.map((k: unknown) =>
        !isObj(k) ? k : Object.hasOwn(k, "id") ? { ...k } : { id: uniqueId(), ...k },
      ),
    };
  };
  const values = (o: unknown): unknown => (isObj(o) ? rebuild(o, (k, v) => [k, withIds(v)]) : o);

  const level = renamingLevel(1, problems);
  const clip = (c: unknown, path: Problem["path"], kind: unknown): unknown =>
    isObj(c)
      ? level(
          c,
          clipKeys(V1_COLLIDING_KEYS, kind),
          path,
          (k, v) => (k === "props" || k === "transform" ? values(v) : v),
          typeof c.id === "string" ? c.id : undefined,
        )
      : c;
  const track = (t: unknown, ti: number): unknown =>
    isObj(t)
      ? level(t, V1_COLLIDING_KEYS.track, ["tracks", ti], (k, v) =>
          k === "clips" && Array.isArray(v)
            ? v.map((c: unknown, ci) => clip(c, ["tracks", ti, "clips", ci], t.kind))
            : v,
        )
      : t;
  return level(doc, V1_COLLIDING_KEYS.project, [], (k, v) => {
    if (k === "schemaVersion") return 2;
    if (k === "tracks" && Array.isArray(v)) return v.map(track);
    return v;
  });
}

/**
 * Brings project text to the current version by minimal edits, for writing back to the file:
 * every other byte stays as the user wrote it (indent, line endings, spacing, key order, a BOM,
 * the final newline), one step at a time. v1 to v2: each keyframe gains `"id"` as its first
 * member, written in that object's own style; `schemaVersion`'s value becomes `2`; each key of
 * `V1_COLLIDING_KEYS` is renamed where it stands (every copy of a key written twice). v2 to v3:
 * `schemaVersion`'s value becomes `3` and each key of `V2_COLLIDING_KEYS` is renamed the same
 * way. Text already at the current version comes back unchanged.
 *
 * The result parses to exactly what `migrate` gives with the same `newId` (same ids, same key
 * order); that is checked before returning, and a mismatch is an `upgrade-mismatch` problem
 * (the file is fine, the upgrade couldn't be written), never a wrong file.
 */
export function migrateText(
  text: string,
  newId: () => string = newKeyframeId,
): { text: string; fromVersion: number; problems: Problem[] } | { problem: Problem } {
  const parsed = parseProjectText(text);
  if ("problem" in parsed) return parsed;
  // migrate() draws the ids; the text walk replays them in the same order
  const drawn: string[] = [];
  const mem = migrate(parsed.json, () => {
    const id = newId();
    drawn.push(id);
    return id;
  });
  if ("problem" in mem) return mem;
  if (mem.fromVersion === CURRENT_SCHEMA_VERSION) {
    return { text, fromVersion: mem.fromVersion, problems: mem.problems };
  }
  const refuse = (why: Sentence): { problem: Problem } => ({
    problem: bad(
      "upgrade-mismatch",
      say`Couldn't write the upgrade to format ${CURRENT_SCHEMA_VERSION} (${why})`,
      [],
    ),
  });
  let out = text;
  let next = 0;
  try {
    if (mem.fromVersion === 1) {
      out = stepText(out, 1, () => {
        const id = drawn[next++];
        if (id === undefined) throw new Error("ran out of keyframe ids");
        return id;
      });
    }
    out = stepText(out, 2, () => {
      throw new Error("the upgrade from format 2 makes no ids");
    });
  } catch (e) {
    return refuse(say`${quoted(e instanceof Error ? e.message : String(e))}`);
  }
  const check = parseProjectText(out);
  // exactly, -0 and key order included (JSON text would call -0 and 0 the same)
  if ("problem" in check || !sameDocument(check.json, mem.json)) {
    return refuse(say`the edited text does not match the upgrade`);
  }
  return { text: out, fromVersion: mem.fromVersion, problems: mem.problems };
}

/**
 * One upgrade step as text edits: `v1ToV2` (from 1) or `v2ToV3` (from 2), the same walk, over
 * byte spans instead of parsed values.
 */
function stepText(text: string, from: 1 | 2, newId: () => string): string {
  const colliding = from === 1 ? V1_COLLIDING_KEYS : V2_COLLIDING_KEYS;
  const doc = readJsonText(text);
  const uniqueId = uniqueIds(newId);
  const edits: TextEdit[] = [];
  const isAt = (m: Member, c: "{" | "["): boolean => text[m.valueStart] === c;

  /**
   * The members as `JSON.parse` sees them: one per key (the last copy wins), keys in JavaScript
   * order (integer-like keys first), so this walk visits values in the order `v1ToV2` does.
   */
  const parsedMembers = (o: ObjectSpan): [string, Member][] => {
    const last: Record<string, Member> = Object.create(null);
    for (const m of o.members) last[m.key] = m;
    return Object.keys(last).map((k) => [k, last[k] as Member]);
  };
  const copies = (o: ObjectSpan, key: string): Member[] => o.members.filter((m) => m.key === key);
  const objects = (m: Member): ObjectSpan[] =>
    doc
      .arrayAt(m.valueStart)
      .filter((item) => text[item.start] === "{")
      .map((item) => doc.objectAt(item.start));

  const withIds = (m: Member): void => {
    if (!isAt(m, "{")) return;
    const kfs = parsedMembers(doc.objectAt(m.valueStart)).find(([k]) => k === "keyframes")?.[1];
    if (!kfs || !isAt(kfs, "[")) return;
    for (const k of objects(kfs)) {
      if (k.members.some((x) => x.key === "id")) continue;
      edits.push(doc.insertFirst(k, "id", uniqueId()));
    }
  };
  const level = (
    o: ObjectSpan,
    colliding: readonly string[],
    inner: (key: string, m: Member) => void,
  ): void => {
    const members = parsedMembers(o);
    const taken = new Set(members.map(([k]) => k));
    for (const [key, m] of members) {
      if (!colliding.includes(key)) {
        inner(key, m);
        continue;
      }
      const to = renamedOldKey(from, key, taken);
      taken.add(to);
      for (const c of copies(o, key)) {
        edits.push({ from: c.keyStart, to: c.keyEnd, text: JSON.stringify(to) });
      }
    }
  };
  const clip = (c: ObjectSpan, kind: unknown): void =>
    level(c, clipKeys(colliding, kind), (k, m) => {
      if (from === 1 && (k === "props" || k === "transform") && isAt(m, "{")) {
        for (const [, v] of parsedMembers(doc.objectAt(m.valueStart))) withIds(v);
      }
    });
  /** The value of `o`'s `key` as JSON.parse reads it (the last copy), or undefined. */
  const memberValue = (o: ObjectSpan, key: string): unknown => {
    const m = parsedMembers(o).find(([k]) => k === key)?.[1];
    return m ? (JSON.parse(text.slice(m.valueStart, m.valueEnd)) as unknown) : undefined;
  };
  const track = (t: ObjectSpan): void =>
    level(t, colliding.track, (k, m) => {
      if (k === "clips" && isAt(m, "["))
        for (const c of objects(m)) clip(c, memberValue(t, "kind"));
    });
  level(doc.root, colliding.project, (k, m) => {
    if (k === "schemaVersion") {
      for (const c of copies(doc.root, k)) {
        edits.push({ from: c.valueStart, to: c.valueEnd, text: String(from + 1) });
      }
    } else if (k === "tracks" && isAt(m, "[")) for (const t of objects(m)) track(t);
  });
  return doc.apply(edits);
}

function bad(code: Problem["code"], message: Sentence, path: Problem["path"]): Problem {
  return { severity: "error", code, message, path };
}
