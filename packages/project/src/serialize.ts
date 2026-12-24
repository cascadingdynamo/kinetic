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
  // defineProperty, not assignment: an own "__proto__" key is data and must be written back
  const put = (k: string): void => {
    if (!Object.hasOwn(src, k) || src[k] === undefined || Object.hasOwn(out, k)) return;
    Object.defineProperty(out, k, {
      value: map(k, src[k]),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  };
  for (const k of order) put(k);
  for (const k of Object.keys(src).sort()) put(k);
  return out;
}

const same = (_k: string, v: unknown): unknown => v;

/** Recursively sort object keys; keyframe objects keep id, frame, value, easing. */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (typeof v !== "object" || v === null) return v;
  const o = v as Obj;
  const order = "frame" in o && "value" in o ? ["id", "frame", "value", "easing"] : [];
  return ordered(o, order, (_k, x) => canonical(x));
}

function sortedKeys(o: object): Obj {
  return ordered(o, [], (_k, x) => canonical(x));
}

function clip(c: VisualClip | AudioClip): Obj {
  if ("component" in c) {
    return ordered(
      c,
      [
        "id",
        "component",
        "from",
        "duration",
        "offset",
        "contentLength",
        "seed",
        "props",
        "transform",
      ],
      (k, v) => (k === "props" || k === "transform" ? sortedKeys(v as object) : v),
    );
  }
  return ordered(c, ["id", "asset", "from", "duration", "offset", "volume"], same);
}

function track(t: Track): Obj {
  return ordered(t, ["id", "name", "kind", "clips"], (k, v) =>
    k === "clips" ? (v as (VisualClip | AudioClip)[]).map(clip) : v,
  );
}

/** Stable text form: fixed key order (`prefs` after `tracks`, its keys sorted), 2-space indent,
    trailing newline. For projects Kinetic makes (templates), which hold no -0: JSON.stringify
    writes it as 0. Changes to a file go through the text writer, which keeps it (#264). */
export function serializeProject(proj: Project): string {
  const out = ordered(
    proj,
    ["schemaVersion", "settings", "assets", "tracks", "markers", "prefs"],
    (k, v) => {
      if (k === "settings")
        return ordered(
          v as object,
          ["width", "height", "fps", "durationFrames", "background"],
          same,
        );
      if (k === "assets")
        return (v as object[]).map((a) => ordered(a, ["id", "type", "path"], same));
      if (k === "markers")
        return (v as object[]).map((m) => ordered(m, ["id", "name", "frame"], same));
      if (k === "tracks") return (v as Track[]).map(track);
      if (k === "prefs") return sortedKeys(v as object);
      return v;
    },
  );
  return `${JSON.stringify(out, null, 2)}\n`;
}
