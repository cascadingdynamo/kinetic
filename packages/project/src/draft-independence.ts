/**
 * Whether a proposed change can go into a project that isn't the one it was made for (#401): an
 * earlier change was left out, or the creator edited since. It goes in only when every value that
 * differs is shown to say nothing about it, so whatever nobody thought of is held back:
 *
 * 1. No file changed, its operation is one whose effect tells all it read (`SHOWN`), and Kinetic
 *    knows what each value it writes and each value that differs is (`kindsOf`).
 * 2. Nothing it writes, or its undo puts back, differs.
 * 3. Nothing it names differs: a clip, track, modifier, key, asset or group.
 * 4. Each difference is of a kind listed as saying nothing about each value it writes (`FREE`).
 * 5. Run on both projects it does exactly the same, with the same undo. Only a whole move of a
 *    clip the creator made is followed, by the same frames.
 */
import { type PropDef, TRANSFORM_FIELDS, type UnitWord } from "@kinetic/engine";
import { assetUses } from "./asset-uses.js";
import {
  changedSince,
  clashOf,
  isObj,
  type Obj,
  type Value,
  valueAt,
  withFrameRate,
} from "./conflicts.js";
import { rescaleFrames } from "./frame-values.js";
import { isRenamedOldKey } from "./migrate.js";
import { registryOf, tracksOf, withOnlyClips } from "./operations/clips.js";
import type { OperationContext } from "./operations/context.js";
import { sameDocument } from "./operations/self-check.js";
import type { OperationCall, ProjectDoc } from "./operations/types.js";
import { rebaseCalls, shiftValueAt } from "./shift.js";
import {
  FPS,
  isKeyFrameLeaf,
  isShiftMarker,
  shiftsOf,
  type Touched,
  touchesOverlap,
  undoReach,
} from "./touched.js";

/** One run of a change: the documents around it and its undo. */
export interface Ran {
  before: ProjectDoc;
  after: ProjectDoc;
  inverse: OperationCall[];
}

/** What a change can't be told independent of. */
export interface Dependence {
  /**
   * - `written`: it writes the value at `at`, or its undo puts it back.
   * - `named`: it names what that value is about.
   * - `measured`: that value may give what it writes another meaning.
   * - `effect`: it would write something else than was proposed, or its undo would.
   * - `refused`: its operation refuses it here, such as at a place that is taken.
   * - `unknown`: Kinetic can't tell what it depends on: a new operation, or a value it doesn't know.
   */
  why: "written" | "named" | "measured" | "effect" | "refused" | "unknown";
  /** The value that differs. */
  at?: Touched;
}

/** `about`: the reason took all of these values together, not `at` by itself. None: it can't be told
    whose doing it is. */
export type Reason = Dependence & { about?: readonly Touched[] };

/**
 * Why a change is held back, for the review to word. It names only what would hold the change back
 * by itself, so it may name less than there is, never something that doesn't matter. For a text the
 * draft sets on the clip "title":
 *
 * - The creator trimmed the clip: `{ why: "measured", at: { clip: "title", path: ["duration"] },
 *   leftOut: [], edited: true }`.
 * - The draft's own trim, its change 0, is left out: the same with `leftOut: [0], edited: false`.
 * - Both, each of which is enough: `leftOut: [0], edited: true`.
 * - It can't be told: no `at`, `leftOut: [], edited: false`. Say only that something it depends on
 *   is different, never whose doing it is.
 *
 * Without an `at` but with a cause, only which value it is can't be told. In a clip `at` is:
 *
 * - Its "duration": each one named trimmed or split it.
 * - Its "from": its start changed. One named alone moved it; of several, some may have trimmed it.
 * - The whole clip, `path: []`: it came, went or was replaced. One that isn't in the project now is
 *   gone, never trimmed or moved. One that is there may have been taken out and brought back.
 */
export interface HeldBack extends Dependence {
  /** The changes of the draft that are out and hold it back, by index. */
  leftOut: number[];
  /** What the creator edited since the draft was made holds it back. */
  edited: boolean;
}

/**
 * The operations whose effect, names and undo show all they read. A new one is held back whenever
 * anything differs until it is listed here: list it once a value it reads always shows up in its
 * payload, in what it writes or in its undo.
 */
export const SHOWN: ReadonlySet<string> = new Set([
  "addAsset",
  "addClip",
  "addMarker",
  "addModifier",
  "addTrack",
  "moveClip",
  "moveClips",
  "moveMarker",
  "moveModifier",
  "muteCheck",
  "removeAsset",
  "removeClip",
  "removeKeyframe",
  "removeMarker",
  "removeModifier",
  "removeTrack",
  "reorderTracks",
  "setAnimated",
  "setAssetPath",
  "setAudioClip",
  "setClipGroup",
  "setClipMeta",
  "setKeyframe",
  "setMarkerName",
  "setModifierEnabled",
  "setProp",
  "setTrackMeta",
  "splitClip",
  "trimClip",
  "unmuteCheck",
  "updateSettings",
]);

const indexes = new WeakMap<ProjectDoc, Map<unknown, unknown>>();

/** `valueAt`, finding a clip without a walk over all of them each time. */
function read(doc: ProjectDoc, t: Value): unknown {
  if (t.clip === undefined) return valueAt(doc, t);
  let clips = indexes.get(doc);
  if (!clips) {
    clips = new Map(tracksOf(doc).flatMap((x) => x.clips.map((c) => [c.id, c] as const)));
    indexes.set(doc, clips);
  }
  return valueAt({ tracks: [{ clips: [clips.get(t.clip)] }] }, t);
}

/** What a value is, for what may differ around it. `look`: a prop shown to count no pixels.
    `extent`: which part of its content a clip shows. `frames`: any value holding frames. A new
    one needs a row in `FREE`, and holds every other row back until a list below names it. */
type Kind =
  | "words"
  | "checks"
  | "background"
  | "size"
  | "rate"
  | "length"
  | "asset"
  | "flag"
  | "layer"
  | "layerOrder"
  | "lane"
  | "start"
  | "extent"
  | "content"
  | "sound"
  | "look"
  | "pixels"
  | "switch"
  | "volume"
  | "group"
  | "place"
  | "modifierOrder"
  | "frames";

const TELLS: readonly Kind[] = ["words", "checks", "background"];
const LOOKS: readonly Kind[] = [
  "words",
  "look",
  "pixels",
  "switch",
  "volume",
  "group",
  "modifierOrder",
];
/** In the clip a value is in: not how much of it shows, what is in it, nor whether its track is
    hidden or muted, for what puts it in the picture or the sound. */
const SAME_SHOWN: readonly Kind[] = [...LOOKS, "start", "place"];
/** The same for any other value: it may go into a clip whose track is hidden. */
const SAME_CLIP: readonly Kind[] = [...SAME_SHOWN, "flag"];
const CLIP: readonly Kind[] = [...SAME_CLIP, "extent", "content", "sound"];
const ANY: readonly Kind[] = [
  ...TELLS,
  "size",
  "rate",
  "length",
  "asset",
  "layer",
  "layerOrder",
  "lane",
  ...CLIP,
];

const free = (own: readonly Kind[], others: readonly Kind[], ...not: Kind[]) => ({
  own: new Set(own.filter((k) => !not.includes(k))),
  others: new Set(others.filter((k) => !not.includes(k))),
});

/**
 * For each kind of value written, the kinds of difference shown to say nothing about it: in the
 * same clip or track (`own`, for a clip also its track's flags) and elsewhere (`others`). A kind
 * that isn't listed holds it back. The rate and assets are free here because frames get a row of
 * their own and assets go by name.
 */
export const FREE: Readonly<Record<Kind, { own: ReadonlySet<Kind>; others: ReadonlySet<Kind> }>> = {
  words: free([...SAME_CLIP, "lane"], ANY),
  background: free([], ANY),
  asset: free([], ANY),
  // a check is muted for what it found, and it may look at anything but a name
  checks: free(["words"], ["words"]),
  // a flag is for every clip on its track
  flag: free([...LOOKS, "start", "flag"], ANY),
  // a size cuts off what is placed in pixels, a length what plays late
  size: free([], ANY, "size", "content", "pixels", "switch"),
  length: free(
    [],
    [...TELLS, "size", "asset", "flag", "layer", "layerOrder", "place", ...LOOKS],
    "switch",
  ),
  rate: free([], ANY, "rate", "length", "lane", "start", "extent"),
  layer: free([], ANY, "layer", "layerOrder"),
  layerOrder: free([], ANY, "layer", "layerOrder", "lane", "place"),
  lane: free(["words", "flag", "lane"], ANY, "layerOrder"),
  place: free([...LOOKS, "start"], ANY, "layerOrder"),
  start: free([...LOOKS, "flag"], ANY, "length"),
  extent: free([...LOOKS, "flag"], ANY, "length"),
  content: free(SAME_CLIP, ANY, "size"),
  // also with another image file under the same id: a width is the clip's box, not its picture
  pixels: free(SAME_CLIP, ANY, "size"),
  sound: free(SAME_CLIP, ANY),
  look: free(SAME_CLIP, ANY),
  switch: free(SAME_SHOWN, ANY),
  volume: free(SAME_SHOWN, ANY),
  group: free(SAME_CLIP, ANY),
  modifierOrder: free(SAME_CLIP, ANY),
  frames: free([...LOOKS, "place", "flag"], ANY, "rate"),
};

const SETTINGS: Readonly<Record<string, Kind>> = {
  width: "size",
  height: "size",
  fps: "rate",
  durationFrames: "length",
  background: "background",
};
const ASSET: Readonly<Record<string, Kind>> = { id: "asset", type: "asset", path: "asset" };
/** Nothing drawn or heard reads a marker, as nothing reads a name; its frame also counts as one. */
const MARKER: Readonly<Record<string, Kind>> = { id: "words", name: "words", frame: "words" };
const TRACK: Readonly<Record<string, Kind>> = {
  id: "layer",
  kind: "layer",
  name: "words",
  hidden: "flag",
  muted: "flag",
  locked: "flag",
  clips: "lane",
};
const CLIP_MEMBERS: Readonly<Record<string, Kind>> = {
  id: "words",
  name: "words",
  label: "words",
  enabled: "switch",
  group: "group",
  component: "content",
  seed: "content",
  asset: "sound",
  from: "start",
  duration: "extent",
  offset: "extent",
  contentLength: "extent",
  volume: "volume",
};
const MODIFIER: Readonly<Record<string, Kind>> = {
  id: "words",
  type: "content",
  enabled: "switch",
};
const MUTED: Readonly<Record<string, Kind>> = {
  check: "checks",
  clip: "checks",
  file: "checks",
  reason: "checks",
};

const kindIn = (table: Readonly<Record<string, Kind>>, name: string): Kind | undefined => {
  if (Object.hasOwn(table, name)) return table[name];
  // what an upgrade moved aside is read by nothing, as a name is
  const level = table === CLIP_MEMBERS ? "clip" : table === TRACK ? "track" : undefined;
  return level && isRenamedOldKey(level, name) ? "words" : undefined;
};
const kindsIn = (table: Readonly<Record<string, Kind>>, item: unknown) =>
  Object.keys(isObj(item) ? item : {}).map((k) => kindIn(table, k));

/** The units a number keeps its meaning in at any size of the picture. */
const SIZELESS: ReadonlySet<UnitWord | undefined> = new Set<UnitWord>([
  "frames",
  "degrees",
  "fraction 0–1",
  "percent",
  "multiplier",
  "count",
]);

/** `look` when nothing `def` holds can count pixels; a number without a unit may. */
function lookOf(def: PropDef | undefined): Kind {
  const stack = [def];
  while (stack.length > 0) {
    const d = stack.pop();
    if (d === undefined) return "pixels";
    if (d.kind === "number" || d.kind === "int") {
      if (!SIZELESS.has(d.meta.unit)) return "pixels";
    } else if (d.kind === "list") stack.push(d.item);
    else if (d.kind === "object") stack.push(...(d.shape ? Object.values(d.shape) : [undefined]));
    else if (!["text", "color", "boolean", "select", "asset"].includes(d.kind)) return "pixels";
  }
  return "look";
}

interface Prop {
  def: PropDef | undefined;
  value: unknown;
}

/** The props the value at `path` of `clip` holds, with the defaults of those a whole clip or
    modifier doesn't set. One without a `def` can't be told: not even what it leaves unset. */
function propsAt(clip: Obj, [a, b, c, e]: readonly string[], ctx: OperationContext): Prop[] {
  const of = (props: unknown, defs: Record<string, PropDef> | undefined, name?: string): Prop[] => {
    const set = isObj(props) ? props : {};
    const names =
      name === undefined ? new Set([...Object.keys(defs ?? {}), ...Object.keys(set)]) : [name];
    const out = [...names].map((n) => {
      const def = defs && Object.hasOwn(defs, n) ? defs[n] : undefined;
      return { def, value: Object.hasOwn(set, n) ? set[n] : def?.default };
    });
    return defs ? out : [...out, { def: undefined, value: undefined }];
  };
  const ofModifier = (m: unknown, name?: string) =>
    isObj(m) ? of(m.props, ctx.modifiers.get(String(m.type))?.props, name) : [];
  const modifiers = Array.isArray(clip.modifiers) ? clip.modifiers : [];
  const component = (name?: string) =>
    clip.component === undefined
      ? []
      : of(clip.props, registryOf(ctx).get(String(clip.component))?.props, name);
  if (a === undefined) return [...component(), ...modifiers.flatMap((m) => ofModifier(m))];
  if (a === "props") return component(b);
  if (a !== "modifiers" || b?.startsWith("#")) return [];
  if (b === undefined) return modifiers.flatMap((m) => ofModifier(m));
  return c === undefined || c === "props"
    ? ofModifier(
        modifiers.find((m) => isObj(m) && m.id === b),
        e,
      )
    : [];
}

/** What the value at `t` is in `doc`: a whole item is all it holds. `undefined` among them is
    something Kinetic doesn't know, which says nothing safe about anything. */
export function kindsOf(doc: ProjectDoc, t: Value, ctx: OperationContext): (Kind | undefined)[] {
  const [a, b, c] = t.path;
  if (t.clip === undefined) {
    if (a === "tracks" && b === "#order") return ["layerOrder"];
    if (t.path.at(-1) === "#order" && c !== "clips") return ["words"];
    if (a === "prefs") return ["words"];
    if (a === "checks") {
      const checks = read(doc, { path: ["checks"] });
      const lists = b === undefined ? Object.keys(isObj(checks) ? checks : {}) : [b];
      const known = lists.every(
        (name) =>
          (name === "muted" || name === "mutedFiles") &&
          [isObj(checks) ? checks[name] : []]
            .flat()
            .every((entry) => !kindsIn(MUTED, entry).includes(undefined)),
      );
      return [known ? "checks" : undefined];
    }
    if (a === "markers") {
      const at = read(doc, t);
      if (c !== undefined) return [kindIn(MARKER, c)];
      return ["words", ...[at].flat().flatMap((m) => kindsIn(MARKER, m))];
    }
    if (b === undefined) return [undefined];
    if (a === "settings") return [kindIn(SETTINGS, b)];
    const table = a === "assets" ? ASSET : a === "tracks" ? TRACK : undefined;
    if (!table) return [undefined];
    if (c !== undefined) return [kindIn(table, c)];
    return [
      a === "assets" ? "asset" : "layer",
      ...kindsIn(table, read(doc, t)).filter((k) => k === undefined),
    ];
  }
  if (a !== undefined) return kindsInClip(doc, t.clip, t.path, ctx);
  const clip = read(doc, { clip: t.clip, path: [] });
  if (!isObj(clip)) return ["start", "extent", "content", "pixels", "place"];
  const { clip: id } = t;
  return ["place", ...Object.keys(clip).flatMap((k) => kindsInClip(doc, id, [k], ctx))];
}

/** `kindsOf` for a value inside a clip. */
function kindsInClip(
  doc: ProjectDoc,
  id: string,
  path: string[],
  ctx: OperationContext,
): (Kind | undefined)[] {
  const [a = "", b, c] = path;
  if (a === "#place") return ["place"];
  if (path.at(-1) === "#order")
    return [a === "modifiers" && b === "#order" ? "modifierOrder" : "words"];
  const clip = read(doc, { clip: id, path: [] });
  const looks = () =>
    isObj(clip) ? propsAt(clip, path, ctx).map((p) => lookOf(p.def)) : (["pixels"] as Kind[]);
  if (a === "props") return ["look", ...looks()];
  if (a === "transform") {
    const held = read(doc, { clip: id, path: ["transform"] });
    return (b === undefined ? Object.keys(isObj(held) ? held : {}) : [b]).map((k) =>
      Object.hasOwn(TRANSFORM_FIELDS, k)
        ? // a scale makes a clip as many pixels larger as a width does
          k !== "scale" && SIZELESS.has(TRANSFORM_FIELDS[k as keyof typeof TRANSFORM_FIELDS].unit)
          ? "look"
          : "pixels"
        : undefined,
    );
  }
  if (a !== "modifiers") return [kindIn(CLIP_MEMBERS, a)];
  if (c === "#place") return ["modifierOrder"];
  if (c !== undefined && c !== "props") return [kindIn(MODIFIER, c)];
  const at = read(doc, { clip: id, path: path.slice(0, 2) });
  const members =
    c === undefined
      ? (Array.isArray(at) ? at : [at]).flatMap((m) => {
          const { props: _, ...rest } = isObj(m) ? m : {};
          return kindsIn(MODIFIER, rest).filter((k) => k === undefined);
        })
      : [];
  return ["look", ...looks(), ...members];
}

/** Every string in `payload` but the props' values, which `namesAt` reads by what they are. */
function namesGiven(payload: unknown, out: Set<string>) {
  const stack = [payload];
  while (stack.length > 0) {
    const x = stack.pop();
    if (typeof x === "string") out.add(x);
    else if (Array.isArray(x)) for (const v of x) stack.push(v);
    else if (isObj(x))
      for (const [k, v] of Object.entries(x)) if (k !== "props" && k !== "value") stack.push(v);
  }
}

/** Adds the ids the value written at `w` holds in `doc`: the assets of its props (a text that
    reads like an id is none), its other members' strings, and the sound an audio clip plays,
    which is what a volume or a cut in it is for. False when it can't tell what a prop holds. */
function namesAt(doc: ProjectDoc, w: Value, ctx: OperationContext, out: Set<string>): boolean {
  // the muted checks are one list: the call names the clip it is about
  const list = w.clip === undefined && w.path[0] === "checks";
  if (!list && !w.path.includes("props")) namesGiven(read(doc, w), out);
  const clip = w.clip === undefined ? undefined : read(doc, { clip: w.clip, path: [] });
  if (!isObj(clip)) return true;
  if (typeof clip.asset === "string") out.add(clip.asset);
  const props = propsAt(clip, w.path, ctx);
  for (const { def, value } of props)
    if (def) for (const { id } of assetUses(def, value, [])) out.add(id);
  return props.every((p) => p.def);
}

/** What a change in `t` gives another meaning to wherever it is named: the id of a whole item that
    came, went or was replaced, an asset's, or the group a clip joined or left. */
function namesIn(t: Value, docs: readonly ProjectDoc[]): string[] {
  const [a, b] = t.path;
  if (t.path.at(-1)?.startsWith("#")) return [];
  const groups = () =>
    docs.flatMap((d) => {
      const group = read(d, { ...t, path: ["group"] });
      return typeof group === "string" ? [group] : [];
    });
  if (t.clip !== undefined) {
    if (a === undefined) return [t.clip, ...groups()];
    if (a === "group") return groups();
    if (a === "modifiers" && t.path.length === 2) return [b as string];
    return t.path.at(-2) === "keyframes" ? [t.path.at(-1) as string] : [];
  }
  if (a === "markers") return b !== undefined && t.path.length === 2 ? [b] : [];
  return b !== undefined && (a === "assets" || (a === "tracks" && t.path.length === 2)) ? [b] : [];
}

/** The ids of the list whose membership or order `w` changes, in `doc`; null where the place shows
    nowhere: assets, markers, and a track's clips, which never overlap. */
function orderAt(w: Value, doc: ProjectDoc): unknown[] | null {
  if (w.path.length === 0 || w.path.at(-1) === "#place") return null;
  const list = read(doc, { ...w, path: w.path.slice(0, -1) });
  const anywhere =
    w.clip === undefined &&
    (["assets", "markers"].includes(w.path[0] as string) || w.path[2] === "clips");
  if (!Array.isArray(list) || (anywhere && w.path.at(-1) !== "#order")) return null;
  return list.map((x) => (isObj(x) ? x.id : x));
}

/** An undo call without where a member goes among the others of its object, or a marker in its list
    (and whether that list stays when it is empty): that is each project's own, and says nothing. */
function placeless(c: OperationCall): OperationCall {
  const p = c.payload;
  if (!isObj(p)) return c;
  if (c.type === "restoreValue") {
    const { index: _, container: _c, ...rest } = p;
    return { ...c, payload: rest };
  }
  if (c.type === "addMarker" || c.type === "removeMarker")
    return { ...c, payload: { marker: p.marker } };
  if (c.type !== "restoreMembers" || !Array.isArray(p.restore)) return c;
  const restore = p.restore.map((r) => ({
    ...r,
    members: r.members.map(({ index: _, ...m }: Obj) => m),
  }));
  return { ...c, payload: { ...p, restore } };
}

const EXTENT = Object.keys(CLIP_MEMBERS).filter((k) => CLIP_MEMBERS[k] === "extent");
const fpsOf = (doc: ProjectDoc) => Number(isObj(doc.settings) ? doc.settings.fps : Number.NaN);

/** Whether each clip of `ids` shows the same part of its content at the same speed in both
    documents, whose frame rates differ: one is the other rescaled. */
function retimed(
  a: ProjectDoc,
  b: ProjectDoc,
  ids: ReadonlySet<string>,
): (clip: string) => boolean {
  const [x, y] = [withOnlyClips(a, ids), withOnlyClips(b, ids)];
  const as = (from: ProjectDoc, to: ProjectDoc) => {
    const r = rescaleFrames(from, fpsOf(from), fpsOf(to));
    return (clip: string) =>
      "doc" in r &&
      EXTENT.every((k) => {
        const t = { clip, path: [k] };
        return Object.is(read(r.doc, t), read(to, t));
      });
  };
  const [there, back] = [as(x, y), as(y, x)];
  return (clip) => there(clip) || back(clip);
}

const isValue = (t: Touched): t is Value => !("file" in t);
const keyOf = (t: Touched) => JSON.stringify(t);
/** The value `differs` holds when it is just one, also when it is in it twice. */
export const onlyOne = (differs: readonly Value[]): Value | undefined =>
  new Set(differs.map(keyOf)).size === 1 ? differs[0] : undefined;
const isRate = (t: Touched) => touchesOverlap([t], [FPS]);

/**
 * What keeps `call` out of a project that differs from its own in what `changed` there and what
 * was `omitted`, or null when it is independent of it all. `proposed`: its run where the agent
 * made it; `now`: its run here. `chosen`: a value the creator is asked about, so that one may differ.
 */
export function dependence(
  call: OperationCall,
  changed: readonly Touched[],
  omitted: readonly Touched[],
  proposed: Ran,
  now: Ran,
  ctx: OperationContext,
  chosen?: Value,
): Reason | null {
  if (!changed.length && !omitted.length) return null;
  // a component's code or another file may change what anything looks like
  const file = [...changed, ...omitted].find((t) => !isValue(t));
  if (file) return { why: "measured", at: file };
  if (!SHOWN.has(call.type)) return { why: "unknown" };
  const wrote = changedSince(proposed.before, proposed.after);
  const values = wrote.filter(isValue).filter((t) => !isShiftMarker(t));

  // only the clips it is about are read, however many the project has
  const clips = new Set(
    [...values, ...changed, ...omitted].flatMap((t) =>
      isValue(t) && t.clip !== undefined ? [t.clip] : [],
    ),
  );
  const [before, after, nowBefore, nowAfter] = [
    proposed.before,
    proposed.after,
    now.before,
    now.after,
  ].map((d) => withOnlyClips(d, clips)) as [ProjectDoc, ProjectDoc, ProjectDoc, ProjectDoc];
  const docs = [before, after, nowBefore, nowAfter];

  const isChosen = (t: Touched) => chosen !== undefined && keyOf(t) === keyOf(chosen);
  const reach = [...wrote, ...undoReach(proposed.inverse), ...undoReach(now.inverse)];
  const planned = withFrameRate(reach, docs, ctx);
  const left = omitted.filter((t) => touchesOverlap([t], planned));
  const met = [...clashOf(changed, planned), ...left].filter((t) => !isChosen(t));
  // the rate first: it is why the frames beside it differ
  const written = met.find(isRate) ?? met[0];
  if (written) {
    // `clashOf` gives a length it writes for a clip that only moved: the start is what differs
    const differs = [...changed, ...omitted].some((t) => keyOf(t) === keyOf(written));
    const at = differs ? written : { ...written, path: ["from"] };
    // an undo that puts it back only here may do so for something else that differs
    const own = withFrameRate([...wrote, ...undoReach(proposed.inverse)], docs, ctx);
    return { why: "written", at, ...(touchesOverlap([written], own) ? {} : { about: [] }) };
  }

  // a whole move the creator made is followed; one that was left out is not
  const leftOut = new Set(omitted.map(keyOf));
  const moves = shiftsOf(changed);
  const followed = (t: Value) =>
    t.clip !== undefined &&
    moves.has(t.clip) &&
    (t.path[0] === "from" || isKeyFrameLeaf(t.path)) &&
    !leftOut.has(keyOf(t));
  let differs = [...omitted, ...changed]
    .filter((t): t is Value => isValue(t) && !isShiftMarker(t) && !isChosen(t))
    .sort((x, y) => Number(isRate(y)) - Number(isRate(x)));

  const names = new Set<string>();
  namesGiven(call.payload, names);
  namesGiven(
    proposed.inverse.map((c) => placeless(c).payload),
    names,
  );
  let clear = true;
  const seen = [before, after];
  const collect = (from: readonly ProjectDoc[]) => {
    for (const w of values) for (const d of from) if (!namesAt(d, w, ctx, names)) clear = false;
  };
  const meets = (t: Value, from: readonly ProjectDoc[]) =>
    namesIn(t, from).some((id) => names.has(id));
  collect(seen);
  const named = differs.find((t) => meets(t, seen));
  if (named) return { why: "named", at: named };
  const joined = differs.find((t) => t.path[0] === "group" && meets(t, docs));
  if (joined) return { why: "named", at: joined, about: [joined] };
  // named only by what is here: another difference may have made it so
  collect(docs);
  const here = differs.find((t) => meets(t, docs));
  if (here) return { why: "named", at: here, about: [] };

  const framed = planned.length > reach.length;
  const parts = values.map((w) => {
    // a clip taken out is measured by nothing, nor are its muted checks, which go with it: its
    // undo puts them back as they were
    const gone =
      w.clip === undefined
        ? w.path[0] === "checks" && ["removeClip", "removeTrack"].includes(call.type)
        : read(after, { clip: w.clip, path: [] }) === undefined;
    const kinds = new Set(gone ? [] : kindsOf(after, w, ctx));
    if (!gone && framed && withFrameRate([w], [before, after], ctx).length > 1) kinds.add("frames");
    return { w, kinds };
  });
  if (!clear || parts.some((p) => p.kinds.has(undefined))) return { why: "unknown" };

  // a new rate keeps what each clip shows; the rate may also stand for frames too many to list
  if (differs.some(isRate)) {
    const flagged = parts.flatMap(({ w, kinds }) => (kinds.has("flag") ? [w.path[1]] : []));
    const about = new Set([
      ...values.flatMap((w) => w.clip ?? []),
      ...[proposed.before, now.before].flatMap((d) =>
        tracksOf(d).flatMap((t) =>
          flagged.includes(t.id) ? t.clips.map((c) => String(c.id)) : [],
        ),
      ),
    ]);
    const kept = retimed(proposed.before, now.before, new Set([...clips, ...about]));
    // the new rate, a trim or both: it can't be told which
    if ([...about].some((clip) => !kept(clip))) return { why: "measured" };
    differs = differs.filter(
      (t) => t.clip === undefined || !EXTENT.includes(String(t.path[0])) || !kept(t.clip),
    );
  }

  const trackOf = (clip: string) =>
    docs.flatMap((d) =>
      tracksOf(d).flatMap((t) => (t.clips.some((c) => c.id === clip) ? [t.id] : [])),
    );
  const isOwn = (w: Value, k: Kind, t: Value): boolean => {
    if (t.clip === undefined && t.path[0] !== "tracks") return false;
    if (w.clip !== undefined) {
      if (t.clip !== undefined) return w.clip === t.clip;
      return (
        kindIn(TRACK, t.path[2] ?? "") === "flag" && trackOf(w.clip).some((id) => id === t.path[1])
      );
    }
    if (t.clip === undefined) return w.path[0] === "tracks" && w.path[1] === t.path[1];
    return k === "flag" && trackOf(t.clip).some((id) => id === w.path[1]);
  };
  for (const t of differs) {
    const kinds = new Set([before, nowBefore].flatMap((d) => kindsOf(d, t, ctx)));
    // a clip that came from a hidden or muted track, or went to one
    if (kinds.has("place") && t.clip !== undefined) {
      const flags = [before, nowBefore].map((d) => {
        const on = tracksOf(d).find((x) => x.clips.some((c) => c.id === t.clip));
        return [on?.hidden === true, on?.muted === true];
      });
      if (!sameDocument(flags[0], flags[1])) kinds.add("flag");
    }
    const holds = parts.some(({ w, kinds: mine }) =>
      [...mine].some((k) => {
        const row = FREE[k as Kind][isOwn(w, k as Kind, t) ? "own" : "others"];
        return [...kinds].some(
          (d) =>
            d === undefined || !(row.has(d) || (k === "frames" && d === "start" && followed(t))),
        );
      }),
    );
    if (holds) return { why: "measured", at: t };
  }

  const list = (touched: readonly Touched[]) => touched.map(keyOf).sort();
  const same =
    sameDocument(list(wrote), list(changedSince(now.before, now.after))) &&
    // the undo of a value the creator chose over their own gives theirs back
    (chosen !== undefined ||
      sameDocument(
        rebaseCalls(proposed.inverse, moves)?.map(placeless),
        now.inverse.map(placeless),
      )) &&
    values.every(
      (w) =>
        sameDocument(
          shiftValueAt(w.path, read(after, w), moves.get(w.clip ?? "") ?? 0),
          read(nowAfter, w),
        ) && sameDocument(orderAt(w, before), orderAt(w, nowBefore)),
    );
  if (same) return null;
  const only = onlyOne(differs);
  return { why: "effect", ...(only ? { at: only, about: [only] } : {}) };
}
