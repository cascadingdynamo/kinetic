/**
 * What an agent has been shown of a project (spec 2026-12-15-mcp-server, section 3): the pure part
 * of the MCP server's record. A chain of reads has a list of values that are unseen for it, named as
 * the conflict rule names them (`Touched`); these say what is in that list at the start, and what a
 * read that showed some values takes out of it.
 */
import {
  changesFrom,
  clashOf,
  isObj,
  noValue,
  type Obj,
  upgraded,
  type Value,
  valueAt,
} from "./conflicts.js";
import type { Conflict } from "./operations/refusal.js";
import type { ProjectDoc } from "./operations/types.js";
import {
  audioClipSchema,
  audioTrackSchema,
  projectSchema,
  visualClipSchema,
  visualTrackSchema,
} from "./schema.js";
import { isKeyFrameLeaf, isShiftMarker, type Touched } from "./touched.js";

/** Shown: everything an item, or the project itself, has of its own: all of it but what is listed
    apart (a track's clips; the project's tracks, assets and markers). */
export const OWN = "#own";
/** Unseen: whatever an item has beside the members named here. Only a change of all of it meets it. */
const REST = "#rest";

const membersOf = (...schemas: { shape: object }[]): string[] => [
  ...new Set(schemas.flatMap((s) => Object.keys(s.shape))),
];
const own = (names: string[]) => [...names.filter((k) => k !== "id" && k !== "clips"), REST];
const CLIP = ["#place", ...own(membersOf(visualClipSchema, audioClipSchema))];
const TRACK = own(membersOf(visualTrackSchema, audioTrackSchema));
const ASSET = own(membersOf(projectSchema.shape.assets.element));
const MARKER = own(membersOf(projectSchema.shape.markers.unwrap().element));
const SETTINGS = membersOf(projectSchema.shape.settings);
const LISTS = new Set(["tracks", "assets", "markers"]);

const listOf = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);
const trackPath = (id: string): string[] => ["tracks", id];
const orderOf = (path: string[], list: unknown): Value[] =>
  listOf(list).length > 1 ? [{ path: [...path, "#order"] }] : [];

/** `t`, which is all of an item, as its members; null when it isn't all of one. */
function parts(t: Value): Value[] | null {
  const { clip, path } = t;
  if (clip !== undefined) return path.length === 0 ? CLIP.map((k) => ({ clip, path: [k] })) : null;
  if (path.length !== 2) return null;
  const each = (names: string[]): Value[] => names.map((k) => ({ path: [...path, k] }));
  if (path[0] === "assets") return each(ASSET);
  if (path[0] === "markers") return each(MARKER);
  return path[0] === "tracks" ? [...each(TRACK), { path: [...path, "clips", "#order"] }] : null;
}

/**
 * Every value `doc` has, and each place where one could be: what is unseen for a chain that has been
 * shown nothing. Something new (a clip, a track, an asset, a marker) meets none of it; a new key, modifier or
 * setting does, as the one that was there may have been taken away.
 */
export function everyValue(doc: ProjectDoc): Touched[] {
  const top = new Set(["prefs", "checks", ...Object.keys(doc)]);
  for (const k of ["schemaVersion", "settings", ...LISTS]) top.delete(k);
  const extra = isObj(doc.settings) ? Object.keys(doc.settings) : [];
  return [
    ...[...new Set([...SETTINGS, ...extra])].map((k) => ({ path: ["settings", k] })),
    ...[...top].map((k) => ({ path: [k] })),
    ...orderOf(["tracks"], doc.tracks),
    ...orderOf(["assets"], doc.assets),
    ...listOf(doc.tracks).flatMap((t) => [
      ...TRACK.map((k) => ({ path: [...trackPath(String(t.id)), k] })),
      ...orderOf([...trackPath(String(t.id)), "clips"], t.clips),
      ...listOf(t.clips).map((c) => ({ clip: String(c.id), path: [] })),
    ]),
    ...listOf(doc.assets).map((a) => ({ path: ["assets", String(a.id)] })),
    ...listOf(doc.markers).map((m) => ({ path: ["markers", String(m.id)] })),
  ];
}

const starts = (path: readonly string[], whole: readonly string[]): boolean =>
  path.length <= whole.length && path.every((k, i) => k === whole[i]);

/** Whether showing `s` showed all of `u`, of the same clip or both of none. */
function covers(s: readonly string[], u: Value): boolean {
  // a whole-clip move is told by where the clip is now
  if (isShiftMarker(u)) return s.length === 0 || (s.length === 1 && s[0] === "from");
  if (s.at(-1) !== OWN) return starts(s, u.path);
  // all of `markers` is only a list that came or went empty: no marker was in it
  if (s.length === 1)
    return !LISTS.has(u.path[0] as string) || (u.path.length === 1 && u.path[0] === "markers");
  return u.path.length > 2 && u.path[2] !== "clips" && starts(s.slice(0, -1), u.path);
}

/** Which track a clip is on is told by its place, so showing the clip shows that it came or went. */
const memberOf = ({ clip, path }: Value): string | undefined =>
  clip === undefined && path.length === 4 && path[0] === "tracks" && path[2] === "clips"
    ? path[3]
    : undefined;

/** What is left of `unseen` once `shown` has been shown, each value whole. */
export function withoutShown(unseen: readonly Touched[], shown: readonly Touched[]): Touched[] {
  const byClip = new Map<string | undefined, string[][]>();
  for (const s of shown) {
    if ("file" in s) continue;
    const paths = byClip.get(s.clip);
    if (paths) paths.push(s.path);
    else byClip.set(s.clip, [s.path]);
  }
  const left = (u: Value): Value[] => {
    const member = memberOf(u);
    const placed = (p: string[]) => p.length === 0 || p[0] === "#place";
    if (member !== undefined && member !== "#order" && byClip.get(member)?.some(placed)) return [];
    const paths = byClip.get(u.clip);
    if (paths === undefined) return [u];
    if (paths.some((s) => covers(s, u))) return [];
    const inside = paths.some((s) => s.length > u.path.length && starts(u.path, s));
    return (inside ? parts(u) : null)?.flatMap(left) ?? [u];
  };
  return unseen.flatMap((u): Touched[] => ("file" in u ? [u] : left(u)));
}

/** Whether changes in `doc` can be told apart: each track, clip and marker has an id of its own. */
function comparable(doc: ProjectDoc): boolean {
  const { markers = [] } = doc;
  if (!Array.isArray(doc.tracks) || !Array.isArray(markers)) return false;
  const ids = (list: unknown[]) => list.map((x) => (isObj(x) ? x.id : undefined));
  const unique = (all: unknown[]) =>
    all.every((id) => typeof id === "string") && new Set(all).size === all.length;
  return (
    unique(ids(doc.tracks)) &&
    unique(ids(markers)) &&
    doc.tracks.every((t) => Array.isArray(t.clips)) &&
    unique(doc.tracks.flatMap((t) => ids(t.clips)))
  );
}

/** The lists whose order is a value of its own; the order of markers or an object's names says
    nothing. */
const ORDERED = new Set(["tracks", "assets", "clips", "modifiers", "keyframes"]);

/** Every value that differs from `before` to `after`, whole-clip moves marked; null when the two
    can't be compared. `before` may be in an older format. */
export function changedBetween(before: ProjectDoc, after: ProjectDoc): Touched[] | null {
  const from = upgraded(before, after);
  if (from === null || !comparable(from) || !comparable(after)) return null;
  return changesFrom(from, after).filter(
    (t) => "file" in t || t.path.at(-1) !== "#order" || ORDERED.has(t.path.at(-2) as string),
  );
}

/** How many changes `unseen` tells of: a clip that came, went or moved is one, though several
    values name it (its place in a track, its start, its keys' frames, the whole clip). */
export function countChanged(unseen: readonly Touched[]): number {
  const values = unseen.filter((t): t is Value => {
    if ("file" in t) return false;
    const member = memberOf(t);
    return member === undefined || member === "#order";
  });
  const clipsWith = (is: (t: Value) => boolean) => new Set(values.filter(is).map((t) => t.clip));
  const isWhole = (t: Value) => t.path.length === 0 || isShiftMarker(t);
  const whole = clipsWith(isWhole);
  const inPart = clipsWith((t) => !isWhole(t));
  const started = clipsWith((t) => t.path[0] === "from");
  return values.filter((t) => {
    if (t.clip === undefined || !whole.has(t.clip)) return true;
    // what changed in it says more than the whole; its keys moved with its start
    if (isWhole(t)) return !inPart.has(t.clip);
    return !(started.has(t.clip) && isKeyFrameLeaf(t.path));
  }).length;
}

/**
 * The values of a planned write (`planned`: what it touches on `now`) that are unseen, by the one
 * conflict rule (`clashOf`), each with what it is now. Of a whole item that is unseen it names the
 * part the write touches.
 */
export function unseenConflicts(
  unseen: readonly Touched[],
  planned: readonly Touched[],
  now: ProjectDoc,
): Conflict[] {
  const groups = (all: readonly Touched[]) =>
    Map.groupBy(
      all.filter((t): t is Value => !("file" in t)),
      (t) => t.clip,
    );
  const writes = groups(planned);
  const out = new Map<string, Conflict>();
  // clip by clip: values of two clips never meet, and there may be thousands of each
  for (const [clip, values] of groups(unseen)) {
    const here = writes.get(clip) ?? [];
    for (const u of clashOf(values, here)) {
      const at = u.path.at(-1) === REST ? u.path.slice(0, -1) : u.path;
      const inside = here.filter((w) => w.path.length > at.length && starts(at, w.path));
      for (const t of inside.length > 0 ? inside : [{ ...u, path: at }])
        out.set(JSON.stringify([clip, t.path]), {
          ...(clip === undefined ? {} : { clip }),
          path: t.path,
          ...(noValue(t) ? {} : { now: valueAt(now, t) }),
        });
    }
  }
  return [...out.values()];
}
