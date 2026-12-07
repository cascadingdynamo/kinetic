/**
 * How the history names things, in one place: an entry ("Change Opacity"), who made it (the
 * History's tooltip form, "Agent: Claude"), and the values a change touched ("Opacity of
 * “Title”"). The History panel's rows and the conflict question (`commands/defaults.ts`) both read
 * them, so a dialog names a change exactly as its row does. Pure: the document to read clip and
 * track names from is passed in.
 */
import type { OperationCall, Touched } from "@kinetic/project";
import type { ProjectChangeBy as ChangeBy } from "../shared/bridge.js";
import { agentOf } from "../shared/change-by.js";
import { listText, type StringKey, t, type UiText, userText } from "../shared/strings/index.js";

/**
 * What names an entry: who made it and what it did (the fields of `history.ts`'s `Entry` it reads,
 * spelled here so this module needs nothing from the history, which reads it).
 */
export interface Named {
  readonly by: ChangeBy;
  readonly calls: readonly OperationCall[];
  readonly label?: StringKey;
  readonly title?: string;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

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

/**
 * A clip value's name by its path in a value operation's payload: a transform key by its name
 * ("Opacity"), a component prop as the component declares it ("fill"), a modifier's prop with its
 * modifier ("blur of shadow"). Undefined for a path of another shape.
 */
export function valueName(path: readonly unknown[]): UiText | undefined {
  const [where, a, , b] = path.map(str);
  if (where === "transform" && a !== undefined) return TRANSFORM_NAMES[a]?.() ?? userText(a);
  if (where === "props" && a !== undefined) return userText(a);
  if (where === "modifiers" && a !== undefined && b !== undefined)
    return t("history.value.modifierProp", { prop: b, modifier: a });
  return undefined;
}

const pathOf = (c: OperationCall): readonly unknown[] =>
  isObj(c.payload) && Array.isArray(c.payload.path) ? c.payload.path : [];

/**
 * The one value all of `calls` changed, or undefined when they changed different values (or
 * one without a value path).
 */
function oneValue(calls: readonly OperationCall[]): UiText | undefined {
  const paths = new Set(calls.map((c) => JSON.stringify(pathOf(c))));
  const [first] = calls;
  return paths.size === 1 && first ? valueName(pathOf(first)) : undefined;
}

/** An edit operation's name in the History, by its type and payloads (the internal ones have none). */
const OP_NAMES: Record<string, (calls: readonly OperationCall[]) => UiText<"label">> = {
  addAsset: () => t("history.op.addAsset"),
  addClip: () => t("history.op.addClip"),
  addModifier: () => t("history.op.addModifier"),
  addTrack: () => t("history.op.addTrack"),
  moveClip: () => t("history.op.moveClip"),
  moveModifier: () => t("history.op.moveModifier"),
  muteCheck: () => t("history.op.muteCheck"),
  unmuteCheck: () => t("history.op.unmuteCheck"),
  removeAsset: () => t("history.op.removeAsset"),
  removeClip: () => t("history.op.removeClip"),
  removeKeyframe: (calls) => {
    const value = oneValue(calls);
    return value !== undefined
      ? t("history.op.removeKeyframeOf", { value })
      : t("history.op.removeKeyframe");
  },
  removeModifier: () => t("history.op.removeModifier"),
  removeTrack: () => t("history.op.removeTrack"),
  reorderTracks: () => t("history.op.reorderTracks"),
  setAnimated: (calls) => {
    const value = oneValue(calls);
    return value !== undefined
      ? t("history.op.setAnimatedOf", { value })
      : t("history.op.setAnimated");
  },
  setClipGroup: () => t("history.op.setClipGroup"),
  setClipMeta: () => t("history.op.setClipMeta"),
  setKeyframe: (calls) => {
    const value = oneValue(calls);
    return value !== undefined
      ? t("history.op.setKeyframeOf", { value })
      : t("history.op.setKeyframe");
  },
  setModifierEnabled: (calls) => {
    const ids = new Set(calls.map((c) => (isObj(c.payload) ? str(c.payload.modifier) : undefined)));
    const on = new Set(calls.map((c) => isObj(c.payload) && c.payload.enabled === true));
    const [modifier] = ids;
    if (ids.size !== 1 || on.size !== 1 || modifier === undefined)
      return t("history.op.setModifierEnabled");
    return on.has(true)
      ? t("history.op.modifierOn", { modifier })
      : t("history.op.modifierOff", { modifier });
  },
  setProjectPref: () => t("history.op.setProjectPref"),
  setProp: (calls) => {
    const value = oneValue(calls);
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

/**
 * How the History names an entry: an agent's own words (`title`), else its label, else what its
 * calls did (one kind by its name, naming the value when they all changed one, several kinds by
 * how many changes), else plainly. The one place a row's name comes from (the Inspector branch's
 * `historyLabel` takes over the first two steps when it merges: extension labels and their kept
 * English text).
 */
export function entryName(e: Named): UiText {
  if (e.title !== undefined) return userText(e.title);
  if (e.label !== undefined) return t(e.label);
  const types = new Set(e.calls.map((c) => c.type));
  if (types.size > 1) return t("history.op.several", { count: e.calls.length });
  const [only] = types;
  if (only !== undefined) return OP_NAMES[only]?.(e.calls) ?? t("history.op.other");
  return e.by === "outside" ? t("history.op.outside") : t("history.op.other");
}

/** The item of `list` (an array of objects with ids) with this id. */
const byId = (list: unknown, id: string): Obj | undefined =>
  Array.isArray(list) ? list.find((x): x is Obj => isObj(x) && x.id === id) : undefined;

/** A clip's name as the project gives it, else its id. */
function clipName(doc: unknown, id: string): string {
  const tracks = isObj(doc) && Array.isArray(doc.tracks) ? doc.tracks : [];
  for (const track of tracks) {
    const c = isObj(track) ? byId(track.clips, id) : undefined;
    if (c) return str(c.name) || id;
  }
  return id;
}

/** The fields of a clip that say when it plays. */
const TIMING = new Set(["from", "duration"]);

/**
 * A touched value's name ("Opacity of “Title”", "Track “Music”", "Video Settings",
 * project.json): a clip by its name in `doc`, else its id; each name the same however deep the
 * path goes inside it (a keyframe of Opacity is Opacity).
 */
export function touchedName(touched: Touched, doc: unknown): UiText {
  if ("file" in touched) return userText(touched.file.split(/[\\/]/).at(-1) ?? touched.file);
  const { clip, path } = touched;
  const [first, second] = path;
  if (clip !== undefined) {
    const name = clipName(doc, clip);
    const value =
      first === "modifiers" && path[2] !== "props" && second !== undefined
        ? userText(second)
        : valueName(path);
    if (value !== undefined) return t("history.value.ofClip", { value, clip: name });
    if (first !== undefined && TIMING.has(first)) return t("history.value.timing", { clip: name });
    if (first === "#place") return t("history.value.place", { clip: name });
    return t("history.value.clip", { clip: name });
  }
  if (first === "settings") return t("history.value.settings");
  if (first === "tracks" && second !== undefined) {
    const tracks = isObj(doc) ? doc.tracks : undefined;
    return t("history.value.track", { track: str(byId(tracks, second)?.name) || second });
  }
  if (first === "prefs" && second !== undefined)
    return t("history.value.pref", { setting: second });
  if (first === "assets" && second !== undefined) {
    const assets = isObj(doc) ? doc.assets : undefined;
    return t("history.value.asset", { asset: str(byId(assets, second)?.path) || second });
  }
  // the whole file: its name, never translated
  return userText("project.json");
}

/** The most values a sentence names; the rest are counted. */
export const VALUES_NAMED = 3;

/** Values as one list for a sentence: each named once, up to `VALUES_NAMED`, then how many more. */
export function valuesText(values: readonly Touched[], doc: unknown): UiText {
  const names = [...new Set(values.map((v) => touchedName(v, doc) as string))];
  const shown: string[] = names.slice(0, VALUES_NAMED);
  if (names.length > VALUES_NAMED)
    shown.push(t("history.value.more", { count: names.length - VALUES_NAMED }));
  return listText(shown);
}

/**
 * The toast when Redo is refused because `later`, on the other track, changed a value the redo
 * would set since `e` was undone: names both, and says to undo `later` first.
 */
export function redoRefusedText(e: Named, later: Named): UiText<"toast"> {
  const name = entryName(e);
  const agent = agentOf(later.by);
  if (agent !== undefined)
    return t("history.redo.changedSince.agent", { name, agent, later: entryName(later) });
  if (later.by === "outside") return t("history.redo.changedSince.outside", { name });
  return t("history.redo.changedSince.you", { name, later: entryName(later) });
}

/**
 * The toast when Redo of `e` is refused because `undone`, made before it, was undone after it and
 * changed values the redo would set (#282): names both, and whose `undone` is.
 */
export function redoAfterUndoneText(e: Named, undone: Named): UiText<"toast"> {
  const name = entryName(e);
  const agent = agentOf(undone.by);
  if (agent !== undefined)
    return t("history.redo.undoneSince.agent", { name, agent, later: entryName(undone) });
  if (undone.by === "outside") return t("history.redo.undoneSince.outside", { name });
  return t("history.redo.undoneSince.you", { name, later: entryName(undone) });
}

/** A line of the rewind question (#282 fix round 3): `e`, done now, is undone too. */
export function rewindBackText(e: Named): UiText<"description"> {
  const agent = agentOf(e.by);
  if (agent !== undefined) return t("history.rewind.back.agent", { agent, name: entryName(e) });
  if (e.by === "outside") return t("history.rewind.back.outside");
  return t("history.rewind.back.you", { name: entryName(e) });
}

/** A line of the rewind question: `e`, undone after `chosen` was made, comes back as done. */
export function rewindReturnsText(e: Named, chosen: Named): UiText<"description"> {
  const name = entryName(chosen);
  const agent = agentOf(e.by);
  if (agent !== undefined)
    return t("history.rewind.returns.agent", { agent, undone: entryName(e), name });
  if (e.by === "outside") return t("history.rewind.returns.outside", { name });
  return t("history.rewind.returns.you", { undone: entryName(e), name });
}
