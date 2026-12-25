/**
 * An object's own members, written and put back exactly, key order included: the shared part of
 * the operations that change members of one object (clip meta and group, a modifier's enabled,
 * track flags, an asset's path, a marker's name and frame, settings, the muted checks) and of
 * their undo, `restoreMembers`.
 *
 * A target is a clip `{ clip }`, a clip's modifier `{ clip, modifier }`, a track `{ track }`, an
 * asset `{ asset }`, a marker `{ marker }`, `"settings"` or `"project"` (the document itself).
 */

import { joined, quoted, type Sentence, say } from "@kinetic/engine";
import { z } from "zod";
import {
  assetsIn,
  findClip,
  findTrack,
  idField,
  isObj,
  noAsset,
  noClip,
  noTrack,
  type Obj,
  withClips,
} from "./clips.js";
import { noMarker } from "./markers.js";
import { isReason, type Refusal, reasonText } from "./refusal.js";
import type { OperationCall, ProjectDoc } from "./types.js";

export type Target =
  | { clip: string; modifier: string }
  | { clip: string }
  | { track: string }
  | { asset: string }
  | { marker: string }
  | "settings"
  | "project";

export const targetField: z.ZodType<Target> = z.union([
  z.literal("settings"),
  z.literal("project"),
  z.strictObject({ clip: idField, modifier: idField }),
  z.strictObject({ clip: idField }),
  z.strictObject({ track: idField }),
  z.strictObject({ asset: idField }),
  z.strictObject({ marker: idField }),
]);

export type TargetKind =
  | "clip"
  | "modifier"
  | "track"
  | "asset"
  | "marker"
  | "settings"
  | "project";

/** A modifier's target names its clip too, so it is looked for first. */
export const kindOf = (t: Target): TargetKind =>
  isReason(t)
    ? t
    : ((["modifier", "clip", "track", "asset"] as const).find((k) => k in t) ?? "marker");

/** A modifier of a clip, or the reason it isn't there. */
export function findModifier(
  doc: ProjectDoc,
  clipId: string,
  id: string,
):
  | { at: NonNullable<ReturnType<typeof findClip>>; list: Obj[]; mi: number; modifier: Obj }
  | Refusal {
  const at = findClip(doc, clipId);
  if (!at) return noClip(doc, clipId);
  const list = Array.isArray(at.clip.modifiers) ? (at.clip.modifiers as Obj[]) : [];
  const mi = list.findIndex((m) => isObj(m) && m.id === id);
  if (mi < 0) {
    const ids = list.flatMap((m) => (isObj(m) && typeof m.id === "string" ? [m.id] : []));
    return {
      code: "modifier.notFound",
      message: say`Clip ${quoted(clipId)} has no modifier ${quoted(id)}. ${
        ids.length === 0
          ? "It has no modifiers."
          : say`Its modifiers: ${joined(ids.map(quoted), ", ")}.`
      }`,
      field: "modifier",
      accepted: ids,
    };
  }
  return { at, list, mi, modifier: list[mi] as Obj };
}

/** The object a target names and how to write a new one in its place, or the reason. */
export function targetOf(
  doc: ProjectDoc,
  t: Target,
): { obj: Obj; write(next: Obj): ProjectDoc } | Sentence | Refusal {
  if (t === "project") return { obj: doc, write: (next) => next };
  if (t === "settings") {
    if (!isObj(doc.settings)) return say`settings in project.json is not an object`;
    return { obj: doc.settings, write: (next) => ({ ...doc, settings: next }) };
  }
  if ("marker" in t) {
    const list = Array.isArray(doc.markers) ? (doc.markers as unknown[]) : [];
    const mi = list.findIndex((m) => isObj(m) && m.id === t.marker);
    if (mi < 0) return noMarker(doc, t.marker);
    return {
      obj: list[mi] as Obj,
      write: (next) => ({ ...doc, markers: list.map((m, i) => (i === mi ? next : m)) }),
    };
  }
  if ("track" in t) {
    const found = findTrack(doc, t.track);
    if (!found) return noTrack(doc, t.track);
    return {
      obj: found.track,
      write: (next) => ({
        ...doc,
        tracks: (doc.tracks as unknown[]).map((x, i) => (i === found.ti ? next : x)),
      }),
    };
  }
  if ("asset" in t) {
    const found = assetsIn(doc).filter((a): a is Obj => isObj(a) && a.id === t.asset);
    const [asset] = found;
    if (!asset) return noAsset(doc, t.asset);
    // which of them is meant can't be told (#259)
    if (found.length > 1)
      return say`${found.length} assets have the id ${quoted(t.asset)}. Give each its own id in project.json first.`;
    return {
      obj: asset,
      write: (next) => ({
        ...doc,
        assets: assetsIn(doc).map((a) => (a === asset ? next : a)),
      }),
    };
  }
  const clipAt = (next: Obj, at: NonNullable<ReturnType<typeof findClip>>) => {
    const clips = [...at.track.clips];
    clips[at.ci] = next;
    return withClips(doc, new Map([[at.ti, clips]]));
  };
  if ("modifier" in t) {
    const m = findModifier(doc, t.clip, t.modifier);
    if (isReason(m)) return m;
    return {
      obj: m.modifier,
      write: (next) =>
        clipAt({ ...m.at.clip, modifiers: m.list.map((x, i) => (i === m.mi ? next : x)) }, m.at),
    };
  }
  const at = findClip(doc, t.clip);
  if (!at) return noClip(doc, t.clip);
  return { obj: at.clip, write: (next) => clipAt(next, at) };
}

/** One member to write: `value` undefined takes it out; `index` places it (else it stays, or goes last). */
export interface MemberChange {
  name: string;
  value?: unknown;
  index?: number;
}

/**
 * `obj` with each change made in turn: a member it has keeps its place unless `index` is given; a
 * new one goes at `index`, or last. Entries, not assignment: an own "__proto__" key stays data.
 */
export function withMembers(obj: Obj, changes: readonly MemberChange[]): Obj {
  const entries = Object.entries(obj);
  for (const ch of changes) {
    const i = entries.findIndex(([k]) => k === ch.name);
    if (ch.value === undefined) {
      if (i >= 0) entries.splice(i, 1);
    } else if (i >= 0 && ch.index === undefined) entries[i] = [ch.name, ch.value];
    else {
      if (i >= 0) entries.splice(i, 1);
      entries.splice(Math.min(ch.index ?? entries.length, entries.length), 0, [ch.name, ch.value]);
    }
  }
  return Object.fromEntries(entries);
}

/** The document with the members of each target changed, in order. The targets must exist. */
export function applyMembers(
  doc: ProjectDoc,
  parts: readonly { target: Target; changes: readonly MemberChange[] }[],
): ProjectDoc {
  let out = doc;
  for (const { target, changes } of parts) {
    const t = targetOf(out, target);
    if (isReason(t)) throw new Error(reasonText(t));
    out = t.write(withMembers(t.obj, changes));
  }
  return out;
}

/**
 * The members `names` of `obj` as they are, in the order that puts them back exactly: those it
 * doesn't have first (taken out), then the others by their place.
 */
export function membersNow(
  obj: Obj | undefined,
  names: readonly string[],
): { name: string; value?: unknown; index: number }[] {
  const keys = obj ? Object.keys(obj) : [];
  const list: { name: string; value?: unknown; index: number }[] = names.map((name) =>
    obj && Object.hasOwn(obj, name)
      ? { name, value: obj[name], index: keys.indexOf(name) }
      : { name, index: 0 },
  );
  const present = (m: object) => ("value" in m ? 1 : 0);
  return list.sort((a, b) => present(a) - present(b) || a.index - b.index);
}

/** The call that puts the members `names` of each target back exactly as they are in `doc`. */
export function restoreMembersCall(
  doc: ProjectDoc,
  parts: readonly { target: Target; names: readonly string[] }[],
): OperationCall {
  return {
    type: "restoreMembers",
    payload: {
      restore: parts.map(({ target, names }) => {
        const t = targetOf(doc, target);
        return { target, members: membersNow(isReason(t) ? undefined : t.obj, names) };
      }),
    },
  };
}
