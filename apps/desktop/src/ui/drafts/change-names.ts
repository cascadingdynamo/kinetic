/**
 * What a row of the draft review says its change does (#401): the clip, the value and what it
 * becomes, "Move Title to 2.00s". One text per operation, with the names History uses
 * (`history-names.ts`), times in the user's format and numbers in the Inspector's units. What no
 * document has a name for falls back to History's plain name ("Move Clip"), never to an id.
 */
import { type PropDef, plain } from "@kinetic/engine";
import { CLIP_LABELS, type OperationCall, sameDocument, zoneText } from "@kinetic/project";
import { clipsBefore, isObj, keyBefore, type Obj, str } from "../../shared/names-before.js";
import { listText, t, type UiText, userText } from "../../shared/strings/index.js";
import { formatTime, type TimeFormat } from "../../shared/time-format.js";
import { easingName } from "../editing/easing-names.js";
import { labelName } from "../editing/label-names.js";
import {
  clipNameIn,
  entryName,
  knownAsset,
  knownClip,
  knownMarker,
  knownModifier,
  knownTrack,
  type NameSource,
  valueDef,
  valueName,
} from "../history-names.js";
import {
  KEPT_PLACES,
  shownUnit,
  TRANSFORM_FIELDS,
  UNIT_TEXT,
} from "../panels/inspector/inspector-model.js";
import { rateOf } from "./review-model.js";

export interface ChangeSource {
  names: NameSource;
  /** The step's `names` (`DraftReview`): the keyframe, the frame rate and how many clips a track
      had, as the draft had them. */
  before?: unknown;
  /** The call as the agent proposed it, at the frames of `before`; the call itself when absent. */
  asked?: OperationCall | undefined;
  /** The frame rate the call's frames are at. */
  fps: number;
  format: TimeFormat;
}

/** The most characters of a value (a clip's whole text) a row says. */
const VALUE_MAX = 60;

export function changeName(call: OperationCall, src: ChangeSource): UiText {
  const words = isObj(call.payload) ? PARTS[call.type]?.(call.payload, src) : undefined;
  if (words && words.length > 0) return userText(zoneText(listText(words)));
  // without its payload it has no id to show
  return entryName({ by: "you", calls: [{ ...call, payload: {} }] });
}

type Parts = (p: Obj, src: ChangeSource) => UiText[] | undefined;

const timeOf = (frame: unknown, { fps, format }: ChangeSource) =>
  formatTime(Number(frame), fps, format);
const one = (text: UiText | undefined | false) => (text ? [text] : undefined);

/** A text on one line, cut when it is very long; empty when nothing of it can be seen. */
function short(text: string): UiText {
  const line = plain(text).trim() && text.trim().replace(/\s+/g, " ");
  return userText(line.length > VALUE_MAX ? `${line.slice(0, VALUE_MAX).trimEnd()}…` : line);
}

/** A clip's name, or how many when there are more; undefined when one isn't known. */
function clipsText(ids: unknown, src: ChangeSource): string | undefined {
  if (!Array.isArray(ids) || ids.length === 0) return undefined;
  return ids.length === 1
    ? knownClip(src.names, str(ids[0]))
    : t("drafts.change.clips", { count: ids.length });
}

function amount(value: number, factor: number, unit: string | undefined): string {
  const number = String(Number((value * factor).toFixed(KEPT_PLACES)));
  // "12 px", but "80%" and "90°"
  return `${number}${/^\w/.test(unit ?? "") ? " " : ""}${unit ?? ""}`;
}

/** What the value at `path` becomes, as the Inspector shows it; undefined for a list and the like. */
function valueText(path: readonly unknown[], value: unknown, clip: string, src: ChangeSource) {
  if (path[0] === "transform") {
    const field = TRANSFORM_FIELDS.find((f) => f.key === path[1]);
    return field && typeof value === "number"
      ? amount(value, field.factor, field.unit())
      : undefined;
  }
  const def: PropDef | undefined = valueDef(path, clip, src.names);
  if (typeof value === "number") {
    const { unit, factor } = shownUnit(def?.meta.unit);
    return amount(value, factor, unit && UNIT_TEXT[unit]());
  }
  if (typeof value === "boolean") return value ? t("drafts.change.on") : t("drafts.change.off");
  if (typeof value !== "string") return undefined;
  return def?.kind === "asset" ? knownAsset(src.names, value) : short(value);
}

/** The clip and the value a call names, and what it becomes when the path names all of it. */
function namedValue(p: Obj, src: ChangeSource) {
  const id = str(p.clip);
  const clip = knownClip(src.names, id);
  const path = Array.isArray(p.path) ? p.path : [];
  if (path[0] === "modifiers" && !knownModifier(src.names, id, str(path[1]))) return undefined;
  const value = valueName(path, id, src.names);
  if (id === undefined || clip === undefined || value === undefined) return undefined;
  const whole = path.length === (path[0] === "modifiers" ? 4 : 2);
  const to = whole ? valueText(path, p.value, id, src) : undefined;
  return { names: { clip, value }, to };
}

function valueSet(p: Obj, src: ChangeSource): UiText | undefined {
  const v = namedValue(p, src);
  if (!v) return undefined;
  if (v.to === undefined) return t("drafts.change.value", v.names);
  if (v.to === "") return t("drafts.change.clear", v.names);
  return t("drafts.change.set", { ...v.names, to: v.to });
}

/** The modifier and its clip, when both are known. */
function modifierOf(p: Obj, src: ChangeSource) {
  const clip = knownClip(src.names, str(p.clip));
  const modifier = knownModifier(src.names, str(p.clip), str(p.modifier));
  return clip !== undefined && modifier !== undefined ? { clip, modifier } : undefined;
}

/** The name of the track a call names, when it is known. */
const trackOf = (p: Obj, src: ChangeSource) => {
  const id = str(p.track);
  return short((id !== undefined && knownTrack(src.names, id)) || "") || undefined;
};

/** The marker a call names, else its time: one without a name is told by where it is. */
const markerOf = (p: Obj, src: ChangeSource): string | undefined => {
  const id = String(p.marker);
  const name = short(knownMarker(src.names, id) ?? "");
  if (name) return name;
  const { doc } = src.names;
  const all = isObj(doc) && Array.isArray(doc.markers) ? doc.markers : [];
  const marker = all.find((m) => isObj(m) && m.id === id);
  return marker && timeOf(marker.frame, { ...src, fps: rateOf(doc) ?? src.fps });
};

/** The keyframe a call names, in the project and as the draft had it, each with its frame rate. */
const keysOf = (p: Obj, { names, before }: ChangeSource) =>
  [
    { key: keyBefore(names.doc, p), fps: rateOf(names.doc) },
    { key: isObj(before) ? before.key : undefined, fps: rateOf(before) },
  ].flatMap(({ key, fps }) => (isObj(key) ? [{ key, fps }] : []));

/** What the switches of a track `p` holds do to it. */
function trackSwitches(track: string, p: Obj): UiText[] {
  const said: UiText[] = [];
  if (p.locked !== undefined)
    said.push(
      p.locked ? t("drafts.change.lock", { track }) : t("drafts.change.lockOff", { track }),
    );
  if (p.hidden !== undefined)
    said.push(p.hidden ? t("drafts.change.hide", { track }) : t("drafts.change.show", { track }));
  if (p.muted !== undefined)
    said.push(p.muted ? t("drafts.change.mute", { track }) : t("drafts.change.unmute", { track }));
  return said;
}

const PARTS: Record<string, Parts> = {
  moveClip: (p, src) => {
    const clip = knownClip(src.names, str(p.clip));
    const track = trackOf(p, src);
    if (clip === undefined || (p.track !== undefined && track === undefined)) return undefined;
    if (p.from === undefined) return one(!!track && t("drafts.change.moveTrack", { clip, track }));
    const time = timeOf(p.from, src);
    return one(
      track === undefined
        ? t("drafts.change.move", { clip, time })
        : t("drafts.change.moveBoth", { clip, time, track }),
    );
  },
  moveClips: (p, src) => {
    const clip = clipsText(p.clips, src);
    if (clip === undefined) return undefined;
    const by = Number(p.by ?? 0);
    const time = timeOf(Math.abs(by), src);
    const said: UiText[] = [];
    if (by > 0) said.push(t("drafts.change.moveLater", { clip, time }));
    if (by < 0) said.push(t("drafts.change.moveEarlier", { clip, time }));
    if (p.tracks) said.push(t("drafts.change.moveTracks", { clip }));
    return said;
  },
  trimClip: (p, src) => {
    const clip = knownClip(src.names, str(p.clip));
    const time = timeOf(p.frame, src);
    return one(
      clip !== undefined &&
        (p.edge === "start"
          ? t("drafts.change.trimStart", { clip, time })
          : t("drafts.change.trimEnd", { clip, time })),
    );
  },
  splitClip: (p, src) => {
    const clip = knownClip(src.names, str(p.clip));
    return one(clip !== undefined && t("drafts.change.split", { clip, time: timeOf(p.at, src) }));
  },
  removeClip: (p, src) => {
    const name = knownClip(src.names, str(p.clip));
    return one(name !== undefined && t("drafts.change.remove", { name }));
  },
  addClip: (p, src) => {
    const { id: _, ...clip } = isObj(p.clip) ? p.clip : {};
    if ([clip.name, clip.component, clip.asset].every((v) => !str(v))) return undefined;
    const said = { name: clipNameIn(src.names, clip), time: timeOf(clip.from, src) };
    const track = trackOf(p, src);
    const added =
      track === undefined
        ? t("drafts.change.addAt", said)
        : t("drafts.change.addOn", { ...said, track });
    return clip.enabled === false ? [added, turned(said.name, false)] : [added];
  },
  setClipMeta: (p, src) => {
    const clip = knownClip(src.names, str(p.clip));
    if (clip === undefined) return undefined;
    const said: UiText[] = [];
    if (p.name !== undefined) {
      const to = short(str(p.name) ?? "");
      said.push(to ? t("drafts.change.rename", { name: clip, to }) : noName(clip));
    }
    if (p.label !== undefined) {
      const label = CLIP_LABELS.find((l) => l === p.label);
      const to = label === undefined ? t("clip.color.none") : labelName(label);
      said.push(t("drafts.change.set", { value: t("inspector.clip.color"), clip, to }));
    }
    if (p.enabled !== undefined) said.push(turned(clip, p.enabled));
    return said;
  },
  setClipGroup: (p, src) => {
    const clip = clipsText(p.clips, src);
    if (clip === undefined) return undefined;
    return one(
      p.group === null ? t("drafts.change.ungroup", { clip }) : t("drafts.change.group", { clip }),
    );
  },
  setAudioClip: (p, src) => {
    const clip = knownClip(src.names, str(p.clip));
    if (clip === undefined) return undefined;
    const said: UiText[] = [];
    if (p.volume !== undefined) {
      const to = amount(Number(p.volume ?? 1), 100, t("inspector.unit.percent"));
      said.push(t("drafts.change.set", { value: t("inspector.audio.volume"), clip, to }));
    }
    if (p.asset !== undefined) {
      const to = knownAsset(src.names, String(p.asset));
      const value = t("inspector.audio.asset");
      said.push(
        to === undefined
          ? t("drafts.change.value", { value, clip })
          : t("drafts.change.set", { value, clip, to }),
      );
    }
    return said;
  },
  addTrack: (p) => {
    const { name, clips, locked, hidden, muted } = isObj(p.track) ? p.track : {};
    const track = short(str(name) ?? "");
    if (!track) return undefined;
    const count = Array.isArray(clips) ? clips.length : 0;
    return [
      count > 0
        ? t("drafts.change.addTrackWith", { track, clips: t("drafts.change.clips", { count }) })
        : t("drafts.change.addTrack", { track }),
      // one that is off is as a new track always is
      ...trackSwitches(track, {
        locked: locked || undefined,
        hidden: hidden || undefined,
        muted: muted || undefined,
      }),
    ];
  },
  removeTrack: (p, src) => {
    const track = trackOf(p, src);
    if (track === undefined) return undefined;
    const had = isObj(src.before) ? src.before.clips : undefined;
    const count = Number(had ?? clipsBefore(src.names.doc, p) ?? 0);
    return [
      count > 0
        ? t("drafts.change.removeTrackWith", { track, clips: t("drafts.change.clips", { count }) })
        : t("drafts.change.removeTrack", { track }),
    ];
  },
  setTrackMeta: (p, src) => {
    const track = trackOf(p, src);
    if (track === undefined) return undefined;
    const said: UiText[] = [];
    if (p.name !== undefined) {
      const to = short(String(p.name));
      said.push(to ? t("drafts.change.renameTrack", { track, to }) : noName(track));
    }
    return [...said, ...trackSwitches(track, p)];
  },
  addAsset: (p) => {
    const name = isObj(p.asset) ? str(p.asset.path) : undefined;
    return one(!!name && t("drafts.change.add", { name }));
  },
  removeAsset: (p, src) => {
    const name = knownAsset(src.names, String(p.asset));
    return one(name !== undefined && t("drafts.change.remove", { name }));
  },
  addMarker: (p, src) => {
    const added = isObj(p.marker) ? p.marker : {};
    if (added.frame === undefined) return undefined;
    const time = timeOf(added.frame, src);
    const marker = short(str(added.name) ?? "");
    return one(
      marker
        ? t("drafts.change.addMarker", { marker, time })
        : t("drafts.change.addMarkerAt", { time }),
    );
  },
  moveMarker: (p, src) => {
    const marker = markerOf(p, src);
    return one(!!marker && t("drafts.change.moveMarker", { marker, time: timeOf(p.frame, src) }));
  },
  setMarkerName: (p, src) => {
    const marker = markerOf(p, src);
    const to = short(str(p.name) ?? "");
    if (!marker) return undefined;
    return [to ? t("drafts.change.renameMarker", { marker, to }) : noName(marker)];
  },
  removeMarker: (p, src) => {
    const marker = markerOf(p, src);
    return one(!!marker && t("drafts.change.removeMarker", { marker }));
  },
  addModifier: (p, src) => {
    const clip = knownClip(src.names, str(p.clip));
    const added = isObj(p.modifier) ? p.modifier : {};
    const modifier = str(added.type);
    if (!modifier || clip === undefined) return undefined;
    const said = t("drafts.change.addTo", { modifier, clip });
    return added.enabled === false ? [said, turnedOf({ modifier, clip }, false)] : [said];
  },
  removeModifier: (p, src) => {
    const m = modifierOf(p, src);
    return one(m && t("drafts.change.removeFrom", m));
  },
  moveModifier: (p, src) => {
    const m = modifierOf(p, src);
    return one(m && t("drafts.change.reorder", m));
  },
  setModifierEnabled: (p, src) => {
    const m = modifierOf(p, src);
    return one(m && turnedOf(m, p.enabled));
  },
  setProp: (p, src) => one(valueSet(p, src)),
  setKeyframe: (p, src) => {
    const v = namedValue(p, src);
    const change = valueSet(p, src);
    if (!v || !change) return undefined;
    const { clip, value: prop } = v.names;
    const time = timeOf(p.frame, src);
    const keys = keysOf(p, src).map((k) => k.key);
    // told by the draft alone: the project can have it at that frame already, or its clip elsewhere
    const had = isObj(src.before) ? src.before.key : keyBefore(src.names.doc, p);
    const asked = isObj(src.asked?.payload) ? src.asked.payload : p;
    const moves = isObj(had) && had.frame !== asked.frame;
    const to = p.easing ?? "linear";
    const eases =
      p.easing !== undefined &&
      (keys.length > 0
        ? keys.some((k) => !sameDocument(k.easing ?? "linear", to))
        : p.key !== undefined || to !== "linear");
    const sets = keys.length === 0 || keys.some((k) => !sameDocument(k.value, p.value));
    const said: UiText[] = [];
    if (moves)
      said.push(t("drafts.change.move", { clip: t("drafts.change.keyOf", { prop, clip }), time }));
    // the first says the time
    const say = (text: UiText) =>
      said.push(said.length > 0 ? text : t("drafts.change.key", { change: text, time }));
    if (sets || (!moves && !eases)) say(change);
    if (eases)
      say(
        t("drafts.change.set", {
          value: t("drafts.change.easing", { prop }),
          clip,
          to: easingName(to),
        }),
      );
    return said;
  },
  removeKeyframe: (p, src) => {
    const v = namedValue(p, src);
    if (!v) return undefined;
    const change = t("drafts.change.keyRemove", { prop: v.names.value, clip: v.names.clip });
    const [at] = keysOf(p, src);
    if (!at) return [change];
    const time = timeOf(at.key.frame, { ...src, fps: at.fps ?? src.fps });
    return [t("drafts.change.key", { change, time })];
  },
  setAnimated: (p, src) => {
    const v = namedValue(p, src);
    if (!v) return undefined;
    const change = p.animated
      ? t("drafts.change.animate", v.names)
      : t("drafts.change.animateStop", v.names);
    return [t("drafts.change.key", { change, time: timeOf(p.frame, src) })];
  },
  muteCheck: (p, src) => check(p, src, true),
  unmuteCheck: (p, src) => check(p, src, false),
  updateSettings: (p, src) => {
    const set = (value: UiText, to: string) => t("drafts.change.setting", { value, to });
    const said: UiText[] = [];
    const px = t("inspector.unit.px");
    if (p.width !== undefined)
      said.push(set(t("settings.video.width"), amount(Number(p.width), 1, px)));
    if (p.height !== undefined)
      said.push(set(t("settings.video.height"), amount(Number(p.height), 1, px)));
    if (p.fps !== undefined)
      said.push(
        set(t("settings.video.fps.title"), amount(Number(p.fps), 1, t("inspector.unit.fps"))),
      );
    if (p.durationFrames === "fit") said.push(t("settings.video.length.fit"));
    else if (p.durationFrames !== undefined)
      said.push(
        set(
          t("settings.video.length.title"),
          // its frames are at the rate it sets
          timeOf(p.durationFrames, { ...src, fps: Number(p.fps ?? src.fps) }),
        ),
      );
    if (p.background !== undefined)
      said.push(set(t("settings.video.background.title"), short(String(p.background))));
    return said;
  },
  setProjectPref: (p, src) => {
    const id = String(p.id);
    const setting = src.names.settingTitle?.(id);
    if (!setting) return undefined;
    if (p.value === undefined) return [t("drafts.change.reset", { setting })];
    const to = short(src.names.settingValue?.(id, p.value) ?? "");
    return [
      to
        ? t("drafts.change.setting", { value: setting, to })
        : t("history.op.changePref", { setting }),
    ];
  },
};

const noName = (clip: string) =>
  t("drafts.change.clear", { value: t("inspector.clip.name"), clip });

const turned = (name: string, on: unknown) =>
  on
    ? t("history.op.modifierOn", { modifier: name })
    : t("history.op.modifierOff", { modifier: name });

const turnedOf = ({ modifier, clip }: { modifier: string; clip: string }, on: unknown) =>
  turned(t("history.value.modifierProp", { prop: modifier, modifier: clip }), on);

function check(p: Obj, src: ChangeSource, mute: boolean): UiText[] | undefined {
  const name = src.names.checkTitle?.(String(p.check)) ?? t("drafts.change.check");
  // for one clip, or for one component's file
  const clip = p.clip === undefined ? str(p.file) : knownClip(src.names, str(p.clip));
  if (clip === undefined && p.clip !== undefined) return undefined;
  if (clip === undefined)
    return one(
      mute ? t("drafts.change.checkMute", { name }) : t("drafts.change.checkUnmute", { name }),
    );
  return one(
    mute
      ? t("drafts.change.checkMuteOf", { name, clip })
      : t("drafts.change.checkUnmuteOf", { name, clip }),
  );
}
