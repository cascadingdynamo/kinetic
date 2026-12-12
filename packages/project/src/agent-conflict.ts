import { countsFrames } from "./frame-values.js";
import { findClip, isKeyed, isObj } from "./operations/clips.js";
import type { OperationContext } from "./operations/context.js";
import type { Refusal } from "./operations/refusal.js";
import { type TimingValue, valueAt, valueLabel } from "./operations/restore-timing.js";
import type { ProjectDoc } from "./operations/types.js";
import { locateValue, valueDef } from "./operations/values.js";
import { changedValues, FPS, FRAME_REACH, overlaps, touchesOverlap } from "./touched.js";

// Creating a container does not claim every field in it. Only compare these
// defaults, never write them back to the project or use them for an inverse.
function comparisonDoc(doc: ProjectDoc, ambiguous?: Set<string>): ProjectDoc {
  const ids = new Set<string>();
  const tracks = Array.isArray(doc.tracks)
    ? doc.tracks.map((track) => {
        if (!isObj(track) || !Array.isArray(track.clips)) return track;
        return {
          ...track,
          clips: track.clips.map((clip: unknown) => {
            if (!isObj(clip)) return clip;
            if (ambiguous && typeof clip.id === "string") {
              if (ids.has(clip.id)) ambiguous.add(clip.id);
              ids.add(clip.id);
            }
            return { transform: {}, modifiers: [], ...clip };
          }),
        };
      })
    : doc.tracks;
  return { prefs: {}, checks: {}, ...doc, tracks };
}

function currentValue(doc: ProjectDoc, t: TimingValue): unknown {
  const actual = valueAt(doc, t);
  if (actual !== undefined) return actual;
  if (t.clip !== undefined && t.path[0] === "#place") return findClip(doc, t.clip)?.track.id;
  if (t.path.at(-1) !== "#order") return undefined;
  const parent = valueAt(doc, { ...t, path: t.path.slice(0, -1) });
  return Array.isArray(parent)
    ? parent.map((item) => item.id)
    : isObj(parent)
      ? Object.keys(parent)
      : undefined;
}

// History must assume a prop can count frames. The writer can also check its actual definition.
function usesFrames(
  t: TimingValue,
  doc: ProjectDoc,
  next: ProjectDoc,
  ctx?: OperationContext,
): boolean {
  if (!touchesOverlap([t], FRAME_REACH)) return false;
  if (!ctx || t.clip === undefined || !t.path.includes("props")) return true;
  const v = locateValue(doc, t.clip, t.path);
  if (typeof v === "string" || !("at" in v) || isKeyed(v.value) || isKeyed(valueAt(next, t)))
    return true;
  const d = valueDef(doc, v, ctx);
  return typeof d === "string" || countsFrames(d.def);
}

/**
 * Compare what an agent read with the document its batch actually ran on. Use the
 * proposed write, not the original intent: a no-op at read time can now overwrite a
 * user edit. History's cap on displayed changes must not broaden this comparison.
 */
export function agentConflict(
  seen: ProjectDoc | null,
  current: ProjectDoc,
  next: ProjectDoc,
  ctx?: OperationContext,
): Refusal | null {
  if (seen === null)
    return {
      code: "conflict.userChanged",
      field: "project.json",
      message:
        "The project could not be read before this edit. Read it again and reconsider the change.",
    };
  const ambiguous = new Set<string>();
  const now = comparisonDoc(current);
  const user = changedValues(comparisonDoc(seen, ambiguous), now);
  // The first and last occurrence of a duplicate id cannot both be the clip the agent saw.
  for (const clip of ambiguous) user.push({ clip, path: [] });
  if (!user.length) return null;
  const changes = changedValues(now, comparisonDoc(next));
  const reach = [...changes];
  if (
    user.some((t) => overlaps(t, FPS, false)) &&
    changes.some((t) => usesFrames(t, current, next, ctx))
  )
    reach.push(FPS);
  for (const t of changes) {
    if (t.clip === undefined) continue;
    if (t.path[0] === "props") reach.push({ clip: t.clip, path: ["component"] });
    if (t.path[0] === "modifiers" && t.path[2] === "props")
      reach.push({ clip: t.clip, path: [...t.path.slice(0, 2), "type"] });
  }
  const hit = user.find((t) =>
    reach.some(
      (target) =>
        overlaps(t, target, false) ||
        (t.clip === undefined &&
          t.path.length === 1 &&
          t.path[0] === "tracks" &&
          target.clip !== undefined),
    ),
  );
  if (!hit) return null;
  const field = valueLabel(hit);
  const value = currentValue(current, hit);
  const text = value === undefined ? "absent" : JSON.stringify(value);
  const shown = text.length > 120 ? `${text.slice(0, 119)}…` : text;
  return {
    code: "conflict.userChanged",
    field,
    message: `${field} changed since you read the project and is now ${shown}. Read the project again and reconsider the change.`,
  };
}
