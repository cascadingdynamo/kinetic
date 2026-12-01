import type { AudioClip, Project, Track, VisualClip } from "./schema.js";

type Obj = Record<string, unknown>;

/** Known keys first in the given order, then any extra keys alphabetically. */
function ordered(
  o: object,
  order: readonly string[],
  map: (k: string, v: unknown) => unknown,
): Obj {
  const src = o as Obj;
  const out: Obj = {};
  for (const k of order) if (src[k] !== undefined) out[k] = map(k, src[k]);
  for (const k of Object.keys(src).sort()) {
    if (!(k in out) && src[k] !== undefined) out[k] = map(k, src[k]);
  }
  return out;
}

const same = (_k: string, v: unknown): unknown => v;

/** Recursively sort object keys; keyframe objects keep frame, value, easing. */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (typeof v !== "object" || v === null) return v;
  const o = v as Obj;
  const order = "frame" in o && "value" in o ? ["frame", "value", "easing"] : [];
  return ordered(o, order, (_k, x) => canonical(x));
}

function sortedKeys(o: object): Obj {
  return ordered(o, [], (_k, x) => canonical(x));
}

function clip(c: VisualClip | AudioClip): Obj {
  if ("component" in c) {
    return ordered(c, ["id", "component", "from", "duration", "props", "transform"], (k, v) =>
      k === "props" || k === "transform" ? sortedKeys(v as object) : v,
    );
  }
  return ordered(c, ["id", "asset", "from", "duration", "volume"], same);
}

function track(t: Track): Obj {
  return ordered(t, ["id", "name", "kind", "clips"], (k, v) =>
    k === "clips" ? (v as (VisualClip | AudioClip)[]).map(clip) : v,
  );
}

/** Stable text form: fixed key order, 2-space indent, trailing newline. */
export function serializeProject(proj: Project): string {
  const out = ordered(proj, ["schemaVersion", "settings", "assets", "tracks"], (k, v) => {
    if (k === "settings")
      return ordered(v as object, ["width", "height", "fps", "durationFrames", "background"], same);
    if (k === "assets") return (v as object[]).map((a) => ordered(a, ["id", "type", "path"], same));
    if (k === "tracks") return (v as Track[]).map(track);
    return v;
  });
  return `${JSON.stringify(out, null, 2)}\n`;
}
