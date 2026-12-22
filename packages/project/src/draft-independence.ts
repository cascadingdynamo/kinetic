/**
 * Whether a proposed change can go into a project that isn't the one it was made for (#401): an
 * earlier change was left out, or the creator edited since. The rule is about what the change did,
 * never about which operation it is, so a new operation is held to it too:
 *
 * 1. Nothing it writes, or its undo puts back, differs between the two projects.
 * 2. Nothing it depends on differs: what its call or its new values name (a clip, track, modifier,
 *    key, asset or group), and what they are measured by (`measuredBy`).
 * 3. Run on both projects it does exactly the same: the same values, from the same, to the same,
 *    with the same undo, among the same items where their order shows. What an operation reads
 *    without naming it shows up here, as a result that differs.
 *
 * Anything else is held back: a doubt is a yes to "depends".
 */
import { isObj, type Value, valueAt, withFrameRate } from "./conflicts.js";
import { registryOf } from "./operations/clips.js";
import type { OperationContext } from "./operations/context.js";
import { sameDocument } from "./operations/self-check.js";
import type { OperationCall, ProjectDoc } from "./operations/types.js";
import { mentions } from "./shift.js";
import {
  FPS,
  isShiftMarker,
  type Touched,
  touchedValues,
  touchesOverlap,
  undoReach,
} from "./touched.js";

/** One run of a change: the documents around it and its undo. */
export interface Ran {
  before: ProjectDoc;
  after: ProjectDoc;
  inverse: OperationCall[];
}

const TIMING = ["from", "duration", "offset", "contentLength"];
const DRAWN = ["props", "transform", "modifiers"];
const SIZE = ["width", "height"];
const setting = (name: string): Value => ({ path: ["settings", name] });

/** What the value written at `w` means something by, beyond itself. `after`: with it written. */
function measuredBy(w: Value, after: ProjectDoc): Value[] {
  const [a, b, c] = w.path;
  const { clip } = w;
  if (clip === undefined) {
    // a picture's size is one thing
    if (a === "settings" && SIZE.includes(b as string)) return SIZE.map(setting);
    // which layer a clip lands on
    return a === "tracks" && c === "clips" ? [{ path: ["tracks", "#order"] }] : [];
  }
  // a clip taken out is measured by nothing
  if (valueAt(after, { clip, path: [] }) === undefined) return [];
  const whole = a === undefined;
  const timed = whole || TIMING.includes(a);
  return [
    // a volume is for one sound, and a modifier's switch for one effect
    ...(a === "volume" ? [{ clip, path: ["asset"] }] : []),
    ...(a === "modifiers" && c !== undefined ? [{ clip, path: [a, b as string, "type"] }] : []),
    // when a clip plays is one thing
    ...(timed ? TIMING.map((k) => ({ clip, path: [k] })) : []),
    ...(timed ? [setting("durationFrames")] : []),
    ...(whole || DRAWN.includes(a) ? SIZE.map(setting) : []),
  ];
}

/** What a change in `t` gives another meaning to wherever it is named: the id of a whole item that
    came, went or was replaced, an asset's, or the group a clip joined or left. */
function namesIn(t: Value, docs: readonly ProjectDoc[]): string[] {
  const [a, b] = t.path;
  if (isShiftMarker(t) || t.path.at(-1)?.startsWith("#")) return [];
  const groups = (path: string[]) =>
    docs.flatMap((d) => {
      const group = valueAt(d, { ...t, path });
      return typeof group === "string" ? [group] : [];
    });
  if (t.clip !== undefined) {
    if (a === undefined) return [t.clip, ...groups(["group"])];
    if (a === "group") return groups(["group"]);
    if (a === "modifiers" && t.path.length === 2) return [b as string];
    return t.path.at(-2) === "keyframes" ? [t.path.at(-1) as string] : [];
  }
  return b !== undefined && (a === "assets" || (a === "tracks" && t.path.length === 2)) ? [b] : [];
}

/** The defaults behind the values a clip or modifier written at `w` doesn't set; undefined when
    its definition isn't known. */
function defaultsAt(w: Value, after: ProjectDoc, ctx: OperationContext): unknown[] | undefined {
  const value = valueAt(after, w);
  if (w.clip === undefined || !isObj(value)) return [];
  const isModifier = w.path[0] === "modifiers" && w.path.length === 2;
  if (w.path.length > 0 && !isModifier) return [];
  const items = isModifier ? [value] : Array.isArray(value.modifiers) ? value.modifiers : [];
  const defs = items.map((m) => ctx.modifiers.get(String(isObj(m) ? m.type : ""))?.props);
  if (!isModifier && value.component !== undefined)
    defs.push(registryOf(ctx).get(String(value.component))?.props);
  return defs.every((d) => d !== undefined)
    ? defs.flatMap((d) => Object.values(d).map((def) => def.default))
    : undefined;
}

/** The ids of the list whose membership or order `w` changes, in `doc`; null where the place shows
    nowhere: assets, and a track's clips, which never overlap. */
function orderAt(w: Value, doc: ProjectDoc): unknown[] | null {
  if (w.path.length === 0 || w.path.at(-1) === "#place") return null;
  const list = valueAt(doc, { ...w, path: w.path.slice(0, -1) });
  const free = w.clip === undefined && (w.path[0] === "assets" || w.path[2] === "clips");
  if (!Array.isArray(list) || (free && w.path.at(-1) !== "#order")) return null;
  return list.map((x) => (isObj(x) ? x.id : x));
}

const isValue = (t: Touched): t is Value => !("file" in t);
const sorted = (touched: readonly Touched[]) => touched.map((t) => JSON.stringify(t)).sort();

/**
 * What keeps `call` out of a project that differs from its own in `theirs`: the first of those
 * values it depends on, "effect" when it would only do something else there, or null when it is
 * independent of them all. `proposed`: its run where the agent made it; `now`: its run here.
 */
export function dependence(
  call: OperationCall,
  theirs: readonly Touched[],
  proposed: Ran,
  now: Ran,
  ctx: OperationContext,
): Touched | "effect" | null {
  const { before, after } = proposed;
  const docs = [before, after, now.before, now.after];
  const wrote = touchedValues(before, after);
  const values = wrote.filter(isValue);
  const reach = [...wrote, ...undoReach(proposed.inverse), ...undoReach(now.inverse)];
  const planned = withFrameRate(
    [...reach, ...values.flatMap((w) => measuredBy(w, after))],
    docs,
    ctx,
  );
  // the rate first: it is why the frames beside it differ
  const differs = theirs.toSorted(
    (x, y) => Number(touchesOverlap([y], [FPS])) - Number(touchesOverlap([x], [FPS])),
  );
  const met = differs.find((t) => touchesOverlap([t], planned));
  if (met) return met;

  const named = [call.payload, ...values.map((w) => valueAt(after, w))];
  const defaults = values.map((w) => defaultsAt(w, after, ctx));
  const meant = differs.find(
    (t) =>
      isValue(t) &&
      (namesIn(t, docs).some((id) => mentions([named, defaults], id)) ||
        (t.path[0] === "assets" && defaults.includes(undefined))),
  );
  if (meant) return meant;

  const same =
    sameDocument(sorted(wrote), sorted(touchedValues(now.before, now.after))) &&
    sameDocument(proposed.inverse, now.inverse) &&
    // the undo holds the old values
    values.every(
      (w) =>
        sameDocument(valueAt(after, w), valueAt(now.after, w)) &&
        sameDocument(orderAt(w, before), orderAt(w, now.before)),
    );
  return same ? null : "effect";
}
