/**
 * How the history names things, in one place: an entry ("Change Opacity"), who made it (the
 * History's tooltip form, "Agent: Claude"), and the values a change touched ("Opacity of
 * “Title”"). The History panel's rows and the conflict question (`commands/defaults.ts`) both read
 * them, so a dialog names a change exactly as its row does. Names, never keys or ids: a prop by
 * the title its component declares, a modifier by its type, a project setting by its title; the
 * key or id only when no definition says more. Pure: what to read names from (`NameSource`) is
 * passed in.
 */
import { getModifier, type PropDef, plain } from "@kinetic/engine";
import { type OperationCall, registryOf, type Touched } from "@kinetic/project";
import type { ProjectChangeBy as ChangeBy } from "../shared/bridge.js";
import { agentOf, DEFAULT_AGENT } from "../shared/change-by.js";
import { clipName as shownClipName } from "../shared/clip-name.js";
import type { ComponentTable } from "../shared/component-table.js";
import { clipIdOf, isObj, type Obj, str } from "../shared/names-before.js";
import { en, listText, type StringKey, t, type UiText, userText } from "../shared/strings/index.js";
import { formatTime, type TimeFormat } from "../shared/time-format.js";

/**
 * What names an entry: who made it and what it did (the fields of `history.ts`'s `Entry` it reads,
 * spelled here so this module needs nothing from the history, which reads it).
 */
export interface Named {
  readonly by: ChangeBy;
  readonly calls: readonly OperationCall[];
  /** Kinetic's strings key or an extension's (`<owner>.<key>`). */
  readonly label?: string;
  /** The label's English text kept when it was recorded: names it once its extension stopped.
      Without a label, the words themselves (they hold a name, which a key can't). */
  readonly labelText?: string;
  readonly title?: string;
  /** The values it changed: what names a save from another process (`kinetic apply`), which
      has no calls. */
  readonly touched?: readonly Touched[];
  /** What names it, kept when the entry was recorded (`namesBefore`): the clips, tracks,
      assets and markers it refers to as they were before the change, so a clip removed later (or by this
      change) or renamed since keeps its name, component, asset and modifiers. Absent: names come from
      the `NameSource`'s document. */
  readonly before?: unknown;
}

/**
 * Where names come from: the document (clip, track and asset names, each clip's component and
 * modifiers), the open project's own components (their props' titles; the built-ins are known
 * here), and a project setting's title by its id (the settings registry's). Each is optional: what
 * is missing falls back to the key or id.
 */
export interface NameSource {
  readonly doc?: unknown;
  /** Documents to look a clip, track or asset up in when `doc` lacks it, first first (the
      conflict question's entries' documents from before: a clip one of them removed). */
  readonly earlier?: readonly unknown[];
  /** Where a marker without a name is looked up for its time, first first; `doc` and `earlier`
      when absent (the conflict question's: where it was last, not before the changes). */
  readonly timesFrom?: readonly unknown[];
  readonly components?: ComponentTable | null;
  readonly settingTitle?: (id: string) => string | undefined;
  /** A project setting's value in words; undefined for one that has none (a list and the like). */
  readonly settingValue?: (id: string, value: unknown) => string | undefined;
  /** How a time is written, for a marker without a name; seconds when absent. */
  readonly timeFormat?: TimeFormat;
  /** A check's name by what a mute calls it; undefined for one that no source names. */
  readonly checkTitle?: (check: string) => string | undefined;
  /** A label key's text in the current language, Kinetic's or a running extension's (the page
      gives the extension host's `extensionText`); undefined when no one has it. Without it, only
      Kinetic's own keys have text. */
  readonly keyText?: (key: string) => string | undefined;
}

/**
 * The agent's name in `by` for a sentence: undefined when no agent made it, null when the agent
 * gave none (`kinetic apply` without `--as` writes as `DEFAULT_AGENT`, a command, not a name to
 * start a sentence with or to put in the possessive): such a change is "the agent's".
 */
export function agentNameOf(by: ChangeBy): string | null | undefined {
  const agent = agentOf(by);
  return agent === DEFAULT_AGENT ? null : agent;
}

/** Who made a change, as the History's source icon's tooltip says it. */
export function sourceName(by: ChangeBy): UiText<"tooltip"> {
  const agent = agentOf(by);
  if (agent !== undefined) return t("history.source.agent", { name: agent });
  if (by === "you") return t("history.source.you");
  if (by === "outside") return t("history.source.outside");
  return t("history.source.extension", { name: by.slice("extension:".length) });
}

/** A clip transform's value by its key: Kinetic's own names, so they are translated. */
const TRANSFORM_NAMES: Record<string, () => UiText<"label">> = {
  x: () => t("history.value.x"),
  y: () => t("history.value.y"),
  scale: () => t("history.value.scale"),
  rotation: () => t("history.value.rotation"),
  opacity: () => t("history.value.opacity"),
  anchorX: () => t("history.value.anchorX"),
  anchorY: () => t("history.value.anchorY"),
};

/** The item of `list` (an array of objects with ids) with this id. */
const byId = (list: unknown, id: string): Obj | undefined =>
  Array.isArray(list) ? list.find((x): x is Obj => isObj(x) && x.id === id) : undefined;

/** The clip with this id in `doc`, on any track. */
function clipIn(doc: unknown, id: string | undefined): Obj | undefined {
  if (id === undefined) return undefined;
  const tracks = isObj(doc) && Array.isArray(doc.tracks) ? doc.tracks : [];
  for (const track of tracks) {
    const c = isObj(track) ? byId(track.clips, id) : undefined;
    if (c) return c;
  }
  return undefined;
}

/** The documents `src` reads names from, in order. */
const docsOf = (src: NameSource): unknown[] => [src.doc, ...(src.earlier ?? [])];

/** The clip with this id in the first of `src`'s documents that has it. */
function clipOf(src: NameSource, id: string | undefined): Obj | undefined {
  for (const doc of docsOf(src)) {
    const c = clipIn(doc, id);
    if (c) return c;
  }
  return undefined;
}

/** The item with this id in the list `key` (tracks, assets, markers) of the first document that has it. */
function itemOf(src: NameSource, key: string, id: string): Obj | undefined {
  for (const doc of docsOf(src)) {
    const item = isObj(doc) ? byId(doc[key], id) : undefined;
    if (item) return item;
  }
  return undefined;
}

/** `src` reading `e`'s document from before first, then `src`'s own (re-review N1). */
function fromBefore(e: Named, src: NameSource): NameSource {
  if (e.before === undefined) return src;
  return { ...src, doc: e.before, earlier: docsOf(src) };
}

/** The title a definition gives its prop `key`, if it gives one. */
function titleIn(props: Record<string, PropDef> | undefined, key: string): UiText | undefined {
  const title = props && Object.hasOwn(props, key) ? props[key]?.meta.title : undefined;
  return title ? userText(title) : undefined;
}

/** The props that `clip`'s component declares, when it is known. */
function propsOf(clip: Obj | undefined, src: NameSource): Record<string, PropDef> | undefined {
  const component = str(clip?.component);
  if (component === undefined) return undefined;
  const def = registryOf({ components: src.components ?? null }).get(component);
  return def?.props as Record<string, PropDef> | undefined;
}

/** The type of a clip's modifier in the first of `src`'s documents whose clip has it: a draft can add
    one to a clip that the project has without it. */
function modifierType(src: NameSource, clipId: string | undefined, id: string): string | undefined {
  for (const doc of docsOf(src)) {
    const m = byId(clipIn(doc, clipId)?.modifiers, id);
    if (m) return str(m.type);
  }
  return undefined;
}

/** A clip's modifier by its type ("Shadow"), else its id; and its props' definitions. */
function modifierNamed(
  src: NameSource,
  clipId: string | undefined,
  id: string,
): { name: UiText; props?: Record<string, PropDef> } {
  const type = modifierType(src, clipId, id);
  if (type === undefined) return { name: userText(id) };
  return { name: userText(type), props: getModifier(type)?.props as Record<string, PropDef> };
}

/** A modifier of a clip by its type; undefined when no document of `src` has it. */
export function knownModifier(
  src: NameSource,
  clipId: string | undefined,
  id: string | undefined,
): UiText | undefined {
  const type = id === undefined ? undefined : modifierType(src, clipId, id);
  return type === undefined ? undefined : userText(type);
}

/** What declares the prop at `path` of a clip or of its modifier, when that is known. */
export function valueDef(
  path: readonly unknown[],
  clipId: string,
  src: NameSource,
): PropDef | undefined {
  const [where, a, , b] = path.map(str);
  const props =
    where === "modifiers"
      ? modifierNamed(src, clipId, a ?? "").props
      : propsOf(clipOf(src, clipId), src);
  const key = where === "modifiers" ? b : a;
  return props && key !== undefined && Object.hasOwn(props, key) ? props[key] : undefined;
}

/**
 * A clip value's name by its path in a value operation's payload: a transform key by its name
 * ("Opacity"), a component prop by the title its component declares ("Offset Y"), a
 * modifier's prop by its title with the modifier's type ("Blur of Shadow"). The prop's key or the
 * modifier's id only when the clip or its definition can't be found. Undefined for a path of
 * another shape.
 */
export function valueName(
  path: readonly unknown[],
  clipId?: string,
  src: NameSource = {},
): UiText | undefined {
  const [where, a, , b] = path.map(str);
  if (where === "transform" && a !== undefined) return TRANSFORM_NAMES[a]?.() ?? userText(a);
  if (where === "props" && a !== undefined)
    return titleIn(propsOf(clipOf(src, clipId), src), a) ?? userText(a);
  if (where === "modifiers" && a !== undefined && b !== undefined) {
    const modifier = modifierNamed(src, clipId, a);
    const prop = titleIn(modifier.props, b) ?? userText(b);
    return t("history.value.modifierProp", { prop, modifier: modifier.name });
  }
  return undefined;
}

const pathOf = (c: OperationCall): readonly unknown[] =>
  isObj(c.payload) && Array.isArray(c.payload.path) ? c.payload.path : [];

/**
 * The one value all of `calls` changed, or undefined when they changed different values (or
 * one without a value path). Paths only, not clips: Opacity changed on three clips at once is
 * still "Opacity"; the first call's clip names it.
 */
function oneValue(calls: readonly OperationCall[], src: NameSource): UiText | undefined {
  const paths = new Set(calls.map((c) => JSON.stringify(pathOf(c))));
  const [first] = calls;
  return paths.size === 1 && first ? valueName(pathOf(first), clipIdOf(first), src) : undefined;
}

/** An edit operation's name in the History, by its type and payloads (the internal ones have none). */
const OP_NAMES: Record<
  string,
  (calls: readonly OperationCall[], src: NameSource) => UiText<"label">
> = {
  addAsset: () => t("history.op.addAsset"),
  addClip: () => t("history.op.addClip"),
  addModifier: () => t("history.op.addModifier"),
  addMarker: () => t("history.op.addMarker"),
  addTrack: () => t("history.op.addTrack"),
  moveClip: () => t("history.op.moveClip"),
  moveMarker: () => t("history.op.moveMarker"),
  moveModifier: () => t("history.op.moveModifier"),
  muteCheck: () => t("history.op.muteCheck"),
  unmuteCheck: () => t("history.op.unmuteCheck"),
  removeAsset: () => t("history.op.removeAsset"),
  removeClip: (calls, src) => {
    const ids = new Set(calls.map(clipIdOf));
    const [id] = ids;
    return ids.size === 1 && id !== undefined
      ? t("history.op.removeClipNamed", { clip: clipName(src, id) })
      : t("history.op.removeClip");
  },
  removeKeyframe: (calls, src) => {
    const value = oneValue(calls, src);
    return value !== undefined
      ? t("history.op.removeKeyframeOf", { value, count: calls.length })
      : t("history.op.removeKeyframe");
  },
  removeMarker: () => t("history.op.removeMarker"),
  removeModifier: () => t("history.op.removeModifier"),
  removeTrack: () => t("history.op.removeTrack"),
  reorderTracks: () => t("history.op.reorderTracks"),
  setAnimated: (calls, src) => {
    const value = oneValue(calls, src);
    const on = new Set(calls.map((c) => isObj(c.payload) && c.payload.animated === true));
    if (value === undefined || on.size !== 1) return t("history.op.setAnimated");
    return on.has(true)
      ? t("history.op.animate", { value })
      : t("history.op.stopAnimating", { value });
  },
  setAssetPath: () => t("history.op.setAssetPath"),
  setClipGroup: () => t("history.op.setClipGroup"),
  setClipMeta: () => t("history.op.setClipMeta"),
  setKeyframe: (calls, src) => {
    const value = oneValue(calls, src);
    return value !== undefined
      ? t("history.op.setKeyframeOf", { value, count: calls.length })
      : t("history.op.setKeyframe");
  },
  setMarkerName: () => t("history.op.setMarkerName"),
  setModifierEnabled: (calls, src) => {
    const ids = new Set(
      calls.map((c) => (isObj(c.payload) ? `${clipIdOf(c)}/${str(c.payload.modifier)}` : "")),
    );
    const on = new Set(calls.map((c) => isObj(c.payload) && c.payload.enabled === true));
    const [first] = calls;
    const id = first && isObj(first.payload) ? str(first.payload.modifier) : undefined;
    if (ids.size !== 1 || on.size !== 1 || id === undefined)
      return t("history.op.setModifierEnabled");
    const modifier = modifierNamed(src, clipIdOf(first as OperationCall), id).name;
    return on.has(true)
      ? t("history.op.modifierOn", { modifier })
      : t("history.op.modifierOff", { modifier });
  },
  setProjectPref: () => t("history.op.setProjectPref"),
  setProp: (calls, src) => {
    const value = oneValue(calls, src);
    if (value !== undefined) return t("history.op.setProp", { value });
    const count = new Set(calls.map((c) => JSON.stringify(pathOf(c)))).size;
    // one value without a value path: an op this version can't name
    return count > 1 ? t("history.op.setProps", { count }) : t("history.op.other");
  },
  setTrackMeta: () => t("history.op.setTrackMeta"),
  splitClip: () => t("history.op.splitClip"),
  trimClip: () => t("history.op.trimClip"),
  updateSettings: () => t("history.op.updateSettings"),
};

/** Kinetic's own text for `key`, or undefined for a key that isn't Kinetic's. */
const kineticKeyText = (key: string): string | undefined =>
  Object.hasOwn(en, key) ? t(key as StringKey) : undefined;

/**
 * An entry's own name, before its calls are read: an agent's own words (`title`), else its
 * label's text in the current language (`keyText`: Kinetic's or a running extension's key), else
 * the label's English text kept when it was recorded (the extension stopped and its strings
 * went). Undefined: no name of its own. `historyLabel` in the extension host is this with the
 * host's `extensionText`.
 */
export function labelName(
  e: Pick<Named, "title" | "label" | "labelText">,
  keyText: (key: string) => string | undefined = kineticKeyText,
): string | undefined {
  if (e.title !== undefined) return e.title;
  return (e.label === undefined ? undefined : keyText(e.label)) ?? e.labelText;
}

/**
 * How the History names an entry: its own name (`labelName`), else what its
 * calls did (one kind by its name, naming the value when they all changed one, several kinds by
 * how many changes), else, for a save from another process (no calls: an agent's
 * `kinetic apply`, or another program's), what it touched (`savedName`), else plainly. Names come
 * from the document before the change (`Named.before`), then `src`'s. The one place a row's name comes
 * from.
 */
export function entryName(e: Named, src: NameSource = {}): UiText {
  const own = labelName(e, src.keyText);
  if (own !== undefined) return userText(own);
  const s = fromBefore(e, src);
  const types = new Set(e.calls.map((c) => c.type));
  if (types.size > 1) return t("history.op.several", { count: e.calls.length });
  const [only] = types;
  if (only !== undefined) return OP_NAMES[only]?.(e.calls, s) ?? t("history.op.other");
  const saved = savedName(e.touched ?? [], s, e.before);
  if (saved !== undefined) return saved;
  // another program's save of nothing Kinetic names one by one (the whole file): who, plainly
  if (e.by === "outside") return t("history.op.outside");
  return (e.touched ?? []).length > 0
    ? t("history.op.changeValue", { value: userText("project.json") })
    : t("history.op.other");
}

/** Is `v` the whole document (a change past `MAX_TOUCHED` values)? */
const isWhole = (v: Touched): boolean =>
  !("file" in v) && v.clip === undefined && v.path.length === 0;

/**
 * A save's name by the values it touched (`touched`; `before`: the document before it, which
 * tells a removed clip from an added one): one value as "Change Opacity" (a clip value by its own
 * name, as a call that set it is named), "Change Timing of Title", "Remove Clip Title"; several
 * values of one clip as "Change Clip Title", else how many values. Names hold no quotes: the
 * sentences that embed them quote them. Undefined when it touched nothing, or the whole file.
 */
function savedName(
  touched: readonly Touched[],
  src: NameSource,
  before: unknown,
): UiText | undefined {
  if (touched.length === 0 || touched.some(isWhole)) return undefined;
  const values = clipsSayAll(touched);
  const clipIds = new Set(values.flatMap((v) => ("clip" in v && v.clip ? [v.clip] : [])));
  const names = valueNames(values, src);
  const [first] = values;
  if (first === undefined) return undefined;
  if (names.length === 1) return oneSavedName(first, src, before);
  const [clip, ...more] = clipIds;
  if (
    more.length === 0 &&
    clip !== undefined &&
    values.every((v) => "clip" in v && v.clip === clip)
  )
    return t("history.op.changeClip", { clip: clipName(src, clip) });
  return t("history.op.several", { count: names.length });
}

/** `values` without the track's member a clip that entered or left it brings along: the clip
    says it all (so a removed clip is "Clip “Logo”", not also "Track “One”"). */
function clipsSayAll(values: readonly Touched[]): Touched[] {
  const clipIds = new Set(values.flatMap((v) => ("clip" in v && v.clip ? [v.clip] : [])));
  return values.filter(
    (v) =>
      "file" in v ||
      v.clip !== undefined ||
      !(v.path[0] === "tracks" && v.path[2] === "clips" && clipIds.has(v.path[3] as string)),
  );
}

/** The name of a save that touched one value, unquoted (`savedName`). */
function oneSavedName(v: Touched, src: NameSource, before: unknown): UiText {
  if ("file" in v) return t("history.op.changeValue", { value: touchedName(v, src) });
  const { clip, path } = v;
  const [first, second] = path;
  if (clip !== undefined) {
    const value = valueOfClip(path, clip, src);
    if (value !== undefined) return t("history.op.changeValue", { value });
    const name = clipName(src, clip);
    if (first !== undefined && TIMING.has(first))
      return t("history.op.changeTiming", { clip: name });
    if (first === "#place") return t("history.op.changePlace", { clip: name });
    if (first === undefined && before !== undefined)
      return clipIn(before, clip) !== undefined
        ? t("history.op.removeClipNamed", { clip: name })
        : t("history.op.addClipNamed", { clip: name });
    return t("history.op.changeClip", { clip: name });
  }
  if (first === "tracks" && second !== undefined)
    return t("history.op.changeTrack", { track: trackName(src, second) });
  if (first === "prefs" && second !== undefined)
    return t("history.op.changePref", { setting: settingName(src, second) });
  return t("history.op.changeValue", { value: touchedName(v, src) });
}

/** A clip's name as the Timeline shows it; undefined when no document of `src` has the clip. */
export function knownClip(src: NameSource, id: string | undefined): string | undefined {
  const clip = clipOf(src, id);
  return clip && clipNameIn(src, clip);
}
/** `clip`'s name as the Timeline shows it, its sound's file looked up in `src`'s documents. */
export const clipNameIn = (src: NameSource, clip: Obj): string =>
  shownClipName(clip, src.components, [itemOf(src, "assets", str(clip.asset) ?? "")]);
/** A track's name; undefined when no document of `src` has one for it. */
export const knownTrack = (src: NameSource, id: string): string | undefined =>
  str(itemOf(src, "tracks", id)?.name) || undefined;
/** The most characters of a value (a clip's whole text) or a marker's name a sentence says. */
const TEXT_MAX = 60;

/** A text on one line, cut when it is very long; empty when nothing of it can be seen. */
export function short(text: string): UiText {
  const line = plain(text).trim() && text.trim().replace(/\s+/g, " ");
  return userText(line.length > TEXT_MAX ? `${line.slice(0, TEXT_MAX).trimEnd()}…` : line);
}

/** A marker's name (`short`) from the first document of `src` that has it, or its time when it has
    none there (`timesFrom`); undefined when none has it. */
export function knownMarker(
  src: NameSource,
  id: string,
): { name: string } | { time: string } | undefined {
  const name = short(str(itemOf(src, "markers", id)?.name) ?? "");
  if (name) return { name };
  for (const doc of src.timesFrom ?? docsOf(src)) {
    const marker = isObj(doc) ? byId(doc.markers, id) : undefined;
    if (!isObj(doc) || !marker) continue;
    const fps = isObj(doc.settings) ? doc.settings.fps : undefined;
    if (typeof marker.frame === "number" && typeof fps === "number")
      return { time: formatTime(marker.frame, fps, src.timeFormat ?? "seconds") };
  }
  return undefined;
}
/** An asset's path; undefined when no document of `src` has the asset. */
export const knownAsset = (src: NameSource, id: string): string | undefined =>
  str(itemOf(src, "assets", id)?.path) || undefined;

/** Use the Timeline's name from the same document as the rest of this entry. */
const clipName = (src: NameSource, id: string): string => knownClip(src, id) ?? id;

/** A track's name, else its id. */
const trackName = (src: NameSource, id: string): string => knownTrack(src, id) ?? id;

/** A project setting's title, else its id. */
const settingName = (src: NameSource, id: string): string => src.settingTitle?.(id) || id;

/** A value of a clip by its own name (a whole modifier by its type), or undefined for one of
    another kind (timing, track, the whole clip). */
function valueOfClip(path: readonly string[], clip: string, src: NameSource): UiText | undefined {
  const [first, second] = path;
  return first === "modifiers" && path[2] !== "props" && second !== undefined
    ? modifierNamed(src, clip, second).name
    : valueName(path, clip, src);
}

/** The fields of a clip that say when it plays. */
const TIMING = new Set(["from", "duration"]);

/**
 * A touched value's name ("Opacity of “Title”", "Track “Music”", "Video Settings",
 * project.json): a clip by its Timeline name; each name the same however deep the path goes
 * inside it (a keyframe of Opacity is Opacity).
 */
export function touchedName(touched: Touched, src: NameSource = {}, useIds = false): UiText {
  if ("file" in touched) return userText(touched.file.split(/[\\/]/).at(-1) ?? touched.file);
  const { clip, path } = touched;
  const [first, second] = path;
  if (clip !== undefined) {
    const name = useIds ? clip : clipName(src, clip);
    const value = valueOfClip(path, clip, src);
    if (value !== undefined) return t("history.value.ofClip", { value, clip: name });
    if (first !== undefined && TIMING.has(first)) return t("history.value.timing", { clip: name });
    if (first === "#place") return t("history.value.place", { clip: name });
    return t("history.value.clip", { clip: name });
  }
  if (first === "settings") return t("history.value.settings");
  // the lock by its toggle's name: the question says it comes off or on (review I2)
  if (first === "tracks" && second !== undefined && path[2] === "locked")
    return t("history.value.trackLock", { track: trackName(src, second) });
  if (first === "tracks" && second !== undefined)
    return t("history.value.track", { track: trackName(src, second) });
  if (first === "prefs" && second !== undefined)
    return t("history.value.pref", { setting: settingName(src, second) });
  if (first === "assets" && second !== undefined)
    return t("history.value.asset", { asset: knownAsset(src, second) ?? second });
  if (first === "markers") {
    const id = markerIdOf(touched);
    if (id === undefined) return t("history.value.markers");
    const marker = (useIds ? undefined : knownMarker(src, id)) ?? { name: id };
    return "time" in marker
      ? t("history.value.markerAt", marker)
      : t("history.value.marker", { marker: marker.name });
  }
  // the whole file: its name, never translated
  return userText("project.json");
}

/** The marker a value belongs to; undefined for the list, its order and any other value. */
const markerIdOf = (v: Touched): string | undefined =>
  !("file" in v) && v.path[0] === "markers" && v.path[1] !== "#order" ? v.path[1] : undefined;

/** The most values a sentence names; the rest are counted. */
export const VALUES_NAMED = 3;

/** Start and length are one timing change per clip. If two clips or two markers
    share a value label, use ids throughout the list so one's id can't collide with another's name. */
function valueNames(
  values: readonly Touched[],
  src: NameSource,
  named?: (v: Touched) => string | undefined,
): string[] {
  const owners = new Map<string, string | undefined>();
  for (const value of values) {
    const name = named?.(value) ?? touchedName(value, src);
    const owner = "clip" in value ? value.clip : markerIdOf(value);
    if (owners.has(name) && owners.get(name) !== owner)
      return [...new Set(values.map((v) => named?.(v) ?? touchedName(v, src, true)))];
    owners.set(name, owner);
  }
  return [...owners.keys()];
}

/** Values as one list for a sentence: each named once, up to `VALUES_NAMED`, then how many more.
    `named`: a value's own name when the caller has one (Settings' Video rows: "Length"). */
export function valuesText(
  values: readonly Touched[],
  src: NameSource = {},
  named?: (v: Touched) => string | undefined,
): UiText {
  const names = valueNames(clipsSayAll(values), src, named);
  const shown = names.slice(0, VALUES_NAMED);
  if (names.length > VALUES_NAMED)
    shown.push(t("history.value.more", { count: names.length - VALUES_NAMED }));
  return listText(shown);
}

/**
 * The toast when Redo is refused because `later`, on the other track, changed a value the redo
 * would set since `e` was undone: names both, and says to undo `later` first.
 */
export function redoRefusedText(e: Named, later: Named, src: NameSource = {}): UiText<"toast"> {
  const name = entryName(e, src);
  const agent = agentNameOf(later.by);
  if (agent === null)
    return t("history.redo.changedSince.someAgent", { name, later: entryName(later, src) });
  if (agent !== undefined)
    return t("history.redo.changedSince.agent", { name, agent, later: entryName(later, src) });
  if (later.by === "outside") return t("history.redo.changedSince.outside", { name });
  return t("history.redo.changedSince.you", { name, later: entryName(later, src) });
}

/** The document from before a save from another process: its undo (`replaceDocument`) holds it
    whole. Undefined for an undo of another shape. */
export function docBeforeSave(inverse: readonly OperationCall[]): unknown {
  const [only] = inverse;
  return inverse.length === 1 && only?.type === "replaceDocument" && isObj(only.payload)
    ? only.payload.doc
    : undefined;
}

/**
 * How the later changes `others` changed the shared values `values` when each is a whole clip
 * they removed, or each one they added (the latest of them that touched it decides, by whether
 * the clip was in its document from before): "removed" or "added". Undefined when any value is
 * another kind, or they differ: those read as changed. The track a removed or added clip left or
 * joined goes with it (`clipsSayAll`).
 */
export function laterClipChange(
  values: readonly Touched[],
  others: readonly Named[],
): "removed" | "added" | undefined {
  const said = clipsSayAll(values);
  const whole = said.flatMap((v) =>
    !("file" in v) && v.clip !== undefined && v.path.length === 0 ? [{ clip: v.clip }] : [],
  );
  if (whole.length === 0 || whole.length < said.length) return undefined;
  const kinds = new Set(
    whole.map((v) => {
      const last = others.findLast((o) =>
        (o.touched ?? []).some((u) => !("file" in u) && u.clip === v.clip && u.path.length === 0),
      );
      if (last?.before === undefined) return undefined;
      return clipIn(last.before, v.clip) !== undefined ? "removed" : "added";
    }),
  );
  const [only] = kinds;
  return kinds.size === 1 ? only : undefined;
}

/**
 * The toast when Redo of `e` is refused because `undone`, made before it, was undone after it and
 * changed values the redo would set (#282): names both, and whose `undone` is.
 */
export function redoAfterUndoneText(
  e: Named,
  undone: Named,
  src: NameSource = {},
): UiText<"toast"> {
  const name = entryName(e, src);
  const agent = agentNameOf(undone.by);
  if (agent === null)
    return t("history.redo.undoneSince.someAgent", { name, later: entryName(undone, src) });
  if (agent !== undefined)
    return t("history.redo.undoneSince.agent", { name, agent, later: entryName(undone, src) });
  if (undone.by === "outside") return t("history.redo.undoneSince.outside", { name });
  return t("history.redo.undoneSince.you", { name, later: entryName(undone, src) });
}

/** A line of the rewind question (#282 fix round 3): `e`, done now, is undone too; `count`: how
    many changes of its name and author the line stands for (re-review 3, m4). */
export function rewindBackText(e: Named, src: NameSource = {}, count = 1): UiText<"description"> {
  const agent = agentNameOf(e.by);
  if (agent === null) return t("history.rewind.back.someAgent", { name: entryName(e, src), count });
  if (agent !== undefined)
    return t("history.rewind.back.agent", { agent, name: entryName(e, src), count });
  if (e.by === "outside") return t("history.rewind.back.outside", { count });
  return t("history.rewind.back.you", { name: entryName(e, src), count });
}

/** A line of the rewind question: `e`, undone after `chosen` was made, comes back as done;
    `count` as for `rewindBackText`. */
export function rewindReturnsText(
  e: Named,
  chosen: Named,
  src: NameSource = {},
  count = 1,
): UiText<"description"> {
  const name = entryName(chosen, src);
  const undone = entryName(e, src);
  const agent = agentNameOf(e.by);
  if (agent === null) return t("history.rewind.returns.someAgent", { undone, name, count });
  if (agent !== undefined) return t("history.rewind.returns.agent", { agent, undone, name, count });
  if (e.by === "outside") return t("history.rewind.returns.outside", { name, count });
  return t("history.rewind.returns.you", { undone, name, count });
}
