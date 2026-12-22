/**
 * The Inspector's model (plan Task 31), pure so it is tested without a window: which control a
 * prop's kind gets, what several selected clips show for one value (the common value or a mixed
 * mark), a keyframed value at the playhead, how a unit word is shown in a field's unit slot, the
 * Live Checks findings at a value, the edit calls that set a value on every selected clip (one
 * batch, one Undo step), and the fold memory: each kind of section remembers whether it is
 * folded, for the whole session (app state, never the project's).
 */
import {
  defaultTransform,
  formatColor,
  isKeyframed,
  parseColor,
  resolveAnimatable,
  type TransformKey,
} from "@kinetic/engine";
import type { OperationCall, Problem } from "@kinetic/project";
import { t, type UiText } from "../../../shared/strings/index.js";
import {
  formatTime,
  framesPerSecond,
  parseTime,
  type TimeFormat,
} from "../../../shared/time-format.js";
import { interpolationOf } from "../../editing/key-schema.js";
import { isAnimated, type ValueInterp } from "../../editing/keyframes.js";
import type { ApiPropDef } from "../../extension-api/index.js";

/** Where a value is in its clip: `["props", name]`, `["transform", key]`,
    `["modifiers", id, "props", name]`. */
export type FieldPath = readonly string[];

export type Control =
  | "number"
  | "string"
  | "color"
  | "toggle"
  | "select"
  | "asset"
  | "object"
  | "list";

const CONTROLS: Record<ApiPropDef["kind"], Control> = {
  number: "number",
  int: "number",
  text: "string",
  color: "color",
  boolean: "toggle",
  select: "select",
  asset: "asset",
  object: "object",
  list: "list",
};

export const controlOf = (def: Pick<ApiPropDef, "kind">): Control => CONTROLS[def.kind];

export type SectionField = { path: string[] } & (
  | { kind: ApiPropDef["kind"]; raw: unknown }
  | { kind?: never; raw: null }
);

/** One count per path, even when multiple selected clips animate it. */
export function animatedCount(values: readonly SectionField[]): number {
  return new Set(
    values
      .filter((v) => v.kind !== undefined && isAnimated(v.raw, interpolationOf(v.kind)))
      .map((v) => pathKey(v.path)),
  ).size;
}

/** What several clips show for one value: the value they all hold, or each clip's (mixed). */
export type Shared = { mixed: false; value: unknown } | { mixed: true; values: unknown[] };

export function shared(values: readonly unknown[]): Shared {
  const [first] = values;
  if (values.length === 0) return { mixed: true, values: [] };
  const key = JSON.stringify(first);
  return values.every((v) => JSON.stringify(v) === key)
    ? { mixed: false, value: first }
    : { mixed: true, values: [...values] };
}

/** How a value reads at the playhead: keys are in project frames, as the engine resolves them
    (project-format.md, content time). */
export function valueAtFrame(
  raw: unknown,
  frame: number,
  kind: ValueInterp,
): { animated: boolean; value: unknown } {
  if (!isKeyframed(raw)) return { animated: false, value: raw };
  if (!isAnimated(raw, kind)) return { animated: false, value: undefined };
  return { animated: true, value: resolveAnimatable(raw, frame, kind) };
}

/** How a unit word (`PropMeta.unit`, `UNIT_WORDS`) shows in a field's unit slot: a short mark,
    and the factor from the stored value to the shown one (a fraction shows as a percentage). */
export function shownUnit(word: string | undefined): {
  unit: "px" | "°" | "%" | "×" | "fr" | "fps" | undefined;
  factor: number;
} {
  switch (word) {
    case "pixels":
      return { unit: "px", factor: 1 };
    case "degrees":
      return { unit: "°", factor: 1 };
    case "percent":
      return { unit: "%", factor: 1 };
    case "fraction 0–1":
      return { unit: "%", factor: 100 };
    case "multiplier":
      return { unit: "×", factor: 1 };
    case "frames":
      return { unit: "fr", factor: 1 };
    case "frames per second":
      return { unit: "fps", factor: 1 };
    default:
      return { unit: undefined, factor: 1 };
  }
}

/** A unit mark's text. */
export const UNIT_TEXT = {
  px: () => t("inspector.unit.px"),
  "°": () => t("inspector.unit.deg"),
  "%": () => t("inspector.unit.percent"),
  "×": () => t("inspector.unit.times"),
  fr: () => t("inspector.unit.frames"),
  fps: () => t("inspector.unit.fps"),
} as const;

/** The findings of `clips` at `path` or inside it (a prop, an object's member, a whole section). */
export function fieldFindings(
  problems: readonly Problem[],
  clips: readonly string[],
  path: FieldPath,
): Problem[] {
  return problems.filter((p) => {
    if (p.clipId === undefined || !clips.includes(p.clipId)) return false;
    // project.json's path: ["tracks", ti, "clips", ci, ...the value's path in the clip]
    const at = p.path.indexOf("clips");
    const inClip = (at < 0 ? [] : p.path.slice(at + 2)).map(String);
    return path.every((name, i) => inClip[i] === name);
  });
}

/** The calls that set the value at `path` on every clip, in order: one batch. */
export function valueCalls(
  clips: readonly string[],
  path: FieldPath,
  value: unknown,
): OperationCall[] {
  return clips.map((clip) => ({ type: "setProp", payload: { clip, path: [...path], value } }));
}

/** A copy of `root` with the member at `path` (object keys, list indexes as text) set to `value`. */
export function withMember(root: unknown, path: readonly string[], value: unknown): unknown {
  const [head, ...rest] = path;
  if (head === undefined) return value;
  if (Array.isArray(root)) {
    const i = Number(head);
    return root.map((item, j) => (j === i ? withMember(item, rest, value) : item));
  }
  const obj = (typeof root === "object" && root !== null ? root : {}) as Record<string, unknown>;
  return { ...obj, [head]: withMember(obj[head], rest, value) };
}

/** Whether `v` holds a keyframed value at any depth: a clip whose values all stand still needs
    no redraw as the playhead moves (review M9). */
export function hasKeys(v: unknown): boolean {
  if (Array.isArray(v)) return v.some(hasKeys);
  if (typeof v !== "object" || v === null) return false;
  if (Array.isArray((v as { keyframes?: unknown }).keyframes)) return true;
  return Object.values(v).some(hasKeys);
}

export interface FoldMemory {
  /** Whether `kind` is folded: its own fold, else `fallback`'s (a modifier block's type). */
  folded(kind: string, fallback?: string): boolean;
  /** Folds or opens `kind`; `fallback` takes the same state, where a new block of it starts. */
  toggle(kind: string, fallback?: string): void;
  /** Folds (true) or opens every kind given: Alt+click on a header. */
  setAll(kinds: readonly string[], folded: boolean): void;
  subscribe(l: () => void): () => void;
  /** Changes with every fold, for a snapshot read. */
  version(): number;
}

/**
 * Each section kind's fold, by kind (a section id), for one app session. A modifier block folds
 * on its own (review M2: two Shadows no longer fold together); its type's last fold is where a
 * block that was never folded starts.
 */
export function createFoldMemory(): FoldMemory {
  const state = new Map<string, boolean>();
  const listeners = new Set<() => void>();
  let v = 0;
  const changed = () => {
    v++;
    for (const l of [...listeners]) l();
  };
  const folded = (kind: string, fallback?: string): boolean =>
    state.get(kind) ?? (fallback !== undefined ? (state.get(fallback) ?? false) : false);
  return {
    folded,
    toggle(kind, fallback) {
      const next = !folded(kind, fallback);
      state.set(kind, next);
      if (fallback !== undefined) state.set(fallback, next);
      changed();
    },
    setAll(kinds, f) {
      for (const k of kinds) state.set(k, f);
      changed();
    },
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    version: () => v,
  };
}

/** How the Clip section's Start and Duration read and are typed, in the user's time format. */
export interface ClipTime {
  /** The unit key shown after the number (seconds), or none (a frame count). */
  unit: "s" | undefined;
  decimals: number;
  /** One frame. */
  step: number;
  /** Frames as the field shows them. */
  shown(frames: number): number;
  /** A shown value back to whole frames (hard rule 1). */
  frames(shown: number): number;
  /** Typed text as a shown value: a bare number in the field's own unit, or any written time. */
  parse(text: string): number | undefined;
  /** How a shown value is written, when not as a plain number (a timecode). */
  format?: (shown: number) => string;
  /** The room its box holds, when it is not the Inspector's usual. */
  chars?: number;
  /** The error's fix line: what a bare number means in this format, and the other forms. */
  fix(): UiText<"errorFix">;
}

/**
 * The time format's field, as the transport readout shows time (review M8): a frame count in
 * `frames`; a timecode in `timecode` (a frame a step, written by the readout's formatter);
 * seconds in `seconds`, a frame a step. Any written time is read; a bare number is the field's
 * own unit (a frame, or seconds in `seconds`).
 */
export function clipTime(format: TimeFormat, fps: number): ClipTime {
  const perSecond = framesPerSecond(fps);
  const read = (text: string) => parseTime(text, fps, Number.MAX_SAFE_INTEGER);
  if (format === "frames")
    return {
      unit: undefined,
      decimals: 0,
      step: 1,
      shown: (f) => f,
      frames: (n) => Math.round(n),
      parse: read,
      fix: () => t("inspector.time.fixFrames"),
    };
  if (format === "timecode")
    return {
      unit: undefined,
      decimals: 0,
      step: 1,
      shown: (f) => f,
      frames: (n) => Math.round(n),
      parse: read,
      format: (f) => formatTime(f, fps, "timecode"),
      chars: formatTime(0, fps, "timecode").length,
      fix: () => t("inspector.time.fixTimecode"),
    };
  return {
    fix: () => t("inspector.time.fixSeconds"),
    unit: "s",
    decimals: perSecond > 100 ? 3 : 2,
    step: 1 / perSecond,
    shown: (f) => f / perSecond,
    frames: (n) => Math.round(n * perSecond),
    parse(text) {
      const t = text.trim();
      // a bare number is seconds here, snapped to a frame
      const f = /^[+-]?\d+(\.\d+)?$/.test(t)
        ? Math.max(0, Math.round(Number(t) * perSecond))
        : read(t);
      return f === undefined ? undefined : f / perSecond;
    },
  };
}

interface Timed {
  id: string;
  from: number;
  duration: number;
}

/** One value for every clip, or each clip's own (in the clips' order). */
type PerClip = number | readonly number[];
const nth = (v: PerClip, i: number): number => (typeof v === "number" ? v : (v[i] ?? Number.NaN));

/** Every clip to start at `from` (one for all, or each its own): one batch (a clip already
    there gets no call). */
export function startCalls(clips: readonly Timed[], from: PerClip): OperationCall[] {
  return clips.flatMap((c, i) => {
    const to = nth(from, i);
    return c.from === to || Number.isNaN(to)
      ? []
      : [{ type: "moveClip", payload: { clip: c.id, from: to } }];
  });
}

/** Every clip to last `duration` frames (one for all, or each its own), each from its own
    start: its end edge trimmed. */
export function durationCalls(clips: readonly Timed[], duration: PerClip): OperationCall[] {
  return clips.flatMap((c, i) => {
    const d = nth(duration, i);
    return c.duration === d || Number.isNaN(d)
      ? []
      : [{ type: "trimClip", payload: { clip: c.id, edge: "end", frame: c.from + d } }];
  });
}

/** Places a moved value keeps: enough for any step, no float noise (0.1 + 0.2). */
const MOVED_PLACES = 9;

/**
 * What a number edit makes of each clip's shown value (review C1): a typed value (`by`
 * undefined) sets them all to `n`; a step or a scrub on a mixed field (`by`, how far it moved)
 * moves each clip's own value by that much, kept in min..max. Never the first clip's value for
 * the others.
 */
export function nextShown(
  values: readonly number[],
  n: number,
  by: number | undefined,
  range: { min: number; max: number },
): number[] {
  if (by === undefined) return values.map(() => n);
  return values.map((v) => {
    const f = 10 ** MOVED_PLACES;
    const moved = Math.round((v + by) * f) / f;
    return Math.min(range.max, Math.max(range.min, moved));
  });
}

/** Which part of several colours differs: the RGB, the alpha, or both. */
export function colorMixed(values: readonly string[]): { rgb: boolean; alpha: boolean } {
  const read = values.map((v) => parseColor(v) ?? [0, 0, 0, 255]);
  const [first] = read;
  if (!first) return { rgb: false, alpha: false };
  return {
    rgb: read.some((c) => c[0] !== first[0] || c[1] !== first[1] || c[2] !== first[2]),
    alpha: read.some((c) => c[3] !== first[3]),
  };
}

/**
 * One clip's colour after an edit of one part (review C1): a new RGB (`next`'s) keeps the clip's
 * own alpha; a new alpha keeps its own RGB. `alphaBy` (a step or scrub on mixed alphas) moves the
 * clip's own alpha by that many percent, in 0..100.
 */
export function mergeColor(
  own: string,
  next: string,
  part: "rgb" | "alpha",
  alphaBy?: number,
): string {
  const o = parseColor(own) ?? [0, 0, 0, 255];
  const n = parseColor(next) ?? o;
  if (part === "rgb") return formatColor([n[0], n[1], n[2], o[3]]);
  if (alphaBy === undefined) return formatColor([o[0], o[1], o[2], n[3]]);
  const pct = Math.min(100, Math.max(0, Math.round((o[3] / 255) * 100) + alphaBy));
  return formatColor([o[0], o[1], o[2], Math.round((pct / 100) * 255)]);
}

/** One of the transform's members as the Transform section shows it. */
export interface TransformField {
  key: TransformKey;
  /** Its name and unit, in the current language. */
  title: () => UiText<"label">;
  unit: () => UiText<"label">;
  /** Stored value to shown value (a scale of 1 shows as 100%). */
  factor: number;
  min?: number;
  max?: number;
  step: number;
}

const px = () => t("inspector.unit.px");
const percent = () => t("inspector.unit.percent");

/** The transform's members in the engine's order (`TRANSFORM_KEYS`, checked by a test). */
export const TRANSFORM_FIELDS: readonly TransformField[] = [
  { key: "x", title: () => t("inspector.transform.x"), unit: px, factor: 1, step: 1 },
  { key: "y", title: () => t("inspector.transform.y"), unit: px, factor: 1, step: 1 },
  {
    key: "scale",
    title: () => t("inspector.transform.scale"),
    unit: percent,
    factor: 100,
    min: 0,
    step: 1,
  },
  {
    key: "rotation",
    title: () => t("inspector.transform.rotation"),
    unit: () => t("inspector.unit.deg"),
    factor: 1,
    step: 1,
  },
  {
    key: "opacity",
    title: () => t("inspector.transform.opacity"),
    unit: percent,
    factor: 100,
    min: 0,
    max: 100,
    step: 1,
  },
  { key: "anchorX", title: () => t("inspector.transform.anchorX"), unit: px, factor: 1, step: 1 },
  { key: "anchorY", title: () => t("inspector.transform.anchorY"), unit: px, factor: 1, step: 1 },
];

/** A clip's transform member as stored, or the engine's default for the video's size. */
export function transformValue(
  transform: Readonly<Record<string, unknown>> | undefined,
  key: TransformKey,
  size: { width: number; height: number },
): unknown {
  const v = transform?.[key];
  return v === undefined ? defaultTransform(size.width, size.height)[key] : v;
}

export { type SelectedClip, selectedClips } from "../../editing/selected-clips.js";

/** A value path as one key (a Set or a React key). */
export const pathKey = (path: readonly string[]): string => JSON.stringify(path);

/** The history's merge key for edits of one value on these clips (review I6): a held arrow or
    quick typing within the history's merge window is one Undo step. `part` names a part of the
    value edited on its own (a colour's `rgb` or `alpha`), so two parts never share a step (R9). */
export const mergeKey = (
  clips: readonly string[],
  path: readonly string[],
  part?: string,
): string =>
  `inspector:${JSON.stringify([...clips].sort())}:${pathKey(path)}${part === undefined ? "" : `#${part}`}`;

/** Places a typed number keeps, whatever its row shows (review I4: display rounding only). */
export const KEPT_PLACES = 3;

/** Characters every number box in the Inspector holds room for, so a column's boxes and units
    line up (review M3). */
export const NUMBER_CHARS = 8;

/** At most this many places after the point, wherever a value has more. */
const MAX_SHOWN_DECIMALS = 2;

/** Places after the point of `n` as written, up to the cap. */
function placesOf(n: number): number {
  for (let d = 0; d < MAX_SHOWN_DECIMALS; d++)
    if (Math.abs(n * 10 ** d - Math.round(n * 10 ** d)) < 1e-9) return d;
  return MAX_SHOWN_DECIMALS;
}

/** How many places a number row shows: those of its step, or more if a value has them (at most
    2), so a whole number reads whole ("10 px", never "10.00 px"). */
export function shownDecimals(values: readonly number[], step: number): number {
  return Math.max(placesOf(step), ...values.map(placesOf));
}

/** A new list item (review I3): the item's default; else an object of its members' defaults, or
    the plainest value of its kind (the least it may be, the first choice). */
export function itemDefault(def: ApiPropDef): unknown {
  if (def.default !== null && def.default !== undefined) return def.default;
  switch (def.kind) {
    case "object":
      return Object.fromEntries(
        Object.entries(def.shape ?? {}).map(([k, d]) => [k, itemDefault(d)]),
      );
    case "list":
      return [];
    case "number":
    case "int":
      return def.min ?? 0;
    case "boolean":
      return false;
    case "select":
      return def.options?.[0] ?? "";
    default:
      return "";
  }
}

/** One edit of a list's items: add one at the end, move one a place, remove one. */
export type ListChange = { add: unknown } | { move: number; by: -1 | 1 } | { remove: number };

/** `list` after `change` (a copy); a place the list doesn't have leaves it as it is. */
export function listEdit(list: unknown, change: ListChange): unknown[] {
  const items = Array.isArray(list) ? [...list] : [];
  if ("add" in change) return [...items, change.add];
  if ("remove" in change) {
    if (change.remove >= 0 && change.remove < items.length) items.splice(change.remove, 1);
    return items;
  }
  const to = change.move + change.by;
  if (change.move < 0 || change.move >= items.length || to < 0 || to >= items.length) return items;
  [items[change.move], items[to]] = [items[to], items[change.move]];
  return items;
}

/**
 * What a text row's commit does with `draft` (null: nothing typed): nothing when it is the value
 * (or an empty mixed box), else write it, or hold it when `mayWrite` (the draft guard) says the
 * value changed since typing began.
 */
export function typedWrite(
  draft: string | null,
  value: string,
  mixed: boolean,
  mayWrite: () => boolean,
): "none" | "write" | "held" {
  if (draft === null || (mixed ? draft === "" : draft === value)) return "none";
  return mayWrite() ? "write" : "held";
}
