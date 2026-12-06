/**
 * What is selected in the open project (plan Task 24), as plain data, with the pure helpers every
 * reader and writer shares. The page keeps it in its store (`ui/selection.ts`:
 * `getProjectSelection`, `setProjectSelection`, `subscribeProjectSelection`); it lives here so
 * other windows and, later, an outside agent read the same shape. The names say "project" so
 * they never read as the DOM's text selection (`Selection`, `getSelection`).
 */

import { eachKeyframeId, valuePathProblem } from "@kinetic/project";

/**
 * The selection: plain, serialisable data that names things by their ids in project.json (never
 * by their names, which need not be unique and change). It never names an id the open document
 * doesn't hold: ids that leave the document leave the selection after every change to it, and
 * nothing is selected while no project is open. Changing it is not a project change: it makes no
 * history entry and writes nothing.
 *
 * - `clips`: the selected clips' ids, in the order they were added; the last one is the primary
 *   clip (`primaryClip`), the one a single-clip view such as the Code panel follows.
 * - `keyframes`: the selected keyframes' ids (unique in the whole project, so no clip is needed).
 * - `track`: the track that has focus (a lane's header picked, where new clips go), if any.
 * - `focusedValue`: the one value being looked at or edited, as the clip's id and the value's
 *   path in that clip: `["props", name]`, `["transform", key]` or
 *   `["modifiers", modifierId, "props", name]` (the operations' value path). A value the clip
 *   doesn't set (its default shows) can be focused.
 */
export interface ProjectSelection {
  readonly clips: readonly string[];
  readonly keyframes: readonly string[];
  readonly track?: string;
  readonly focusedValue?: { readonly clip: string; readonly path: readonly string[] };
}

/** The kinds of ids a selection holds as a list. */
export type SelectionList = "clips" | "keyframes";

export const EMPTY_SELECTION: ProjectSelection = Object.freeze({
  clips: Object.freeze([]) as readonly string[],
  keyframes: Object.freeze([]) as readonly string[],
});

/** The ids once each, an id named again counting at its last place. */
function unique(ids: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = ids.length - 1; i >= 0; i--) {
    const id = ids[i] as string;
    if (!out.includes(id)) out.push(id);
  }
  return out.reverse();
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** Whether two selections name the same things in the same order. */
export function sameSelection(a: ProjectSelection, b: ProjectSelection): boolean {
  if (a === b) return true;
  if (!sameList(a.clips, b.clips) || !sameList(a.keyframes, b.keyframes)) return false;
  if (a.track !== b.track) return false;
  const fa = a.focusedValue;
  const fb = b.focusedValue;
  if (!fa || !fb) return fa === fb;
  return fa.clip === fb.clip && sameList(fa.path, fb.path);
}

/** Whether nothing is selected (no clip, keyframe, track or focused value). */
export function isEmptySelection(s: ProjectSelection): boolean {
  return (
    s.clips.length === 0 &&
    s.keyframes.length === 0 &&
    s.track === undefined &&
    s.focusedValue === undefined
  );
}

/** Nothing selected. */
export function clearSelection(): ProjectSelection {
  return EMPTY_SELECTION;
}

/**
 * Only these things are selected (a click): whatever `next` leaves out goes. A list named twice
 * keeps each id once. A keyframe click passes its clip too, `{ clips: [clipOfKey], keyframes:
 * [k] }`, so the views that follow the primary clip keep it.
 */
export function replaceSelection(next: Partial<ProjectSelection>): ProjectSelection {
  const s: ProjectSelection = {
    clips: unique(next.clips ?? []),
    keyframes: unique(next.keyframes ?? []),
    ...(next.track !== undefined ? { track: next.track } : {}),
    ...(next.focusedValue !== undefined ? { focusedValue: next.focusedValue } : {}),
  };
  return isEmptySelection(s) ? EMPTY_SELECTION : s;
}

/** These ids join the selection (Shift+click); one already selected moves to the end. */
export function addToSelection(
  s: ProjectSelection,
  list: SelectionList,
  ids: readonly string[],
): ProjectSelection {
  return { ...s, [list]: unique([...s[list], ...ids]) };
}

/** The id leaves the selection if it is in it, else joins it at the end (Ctrl+click). */
export function toggleInSelection(
  s: ProjectSelection,
  list: SelectionList,
  id: string,
): ProjectSelection {
  const has = s[list].includes(id);
  return { ...s, [list]: has ? s[list].filter((x) => x !== id) : [...s[list], id] };
}

/** The primary clip of a selection: the last one added (undefined when no clip is selected). */
export function primaryClip(s: ProjectSelection): string | undefined {
  return s.clips[s.clips.length - 1];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * `s` without the ids `doc` (a project.json document, or null for none open) doesn't hold: a
 * removed clip, track or keyframe, and a focused value whose clip or path is gone (a keyframe or
 * value of a removed clip goes with it). Gives back `s` itself when nothing goes, so a change that
 * keeps every selected id notifies nobody, and `EMPTY_SELECTION` for any empty result. Every
 * write to the store's selection passes through here, so an empty selection is always that one
 * object and the store's reference check never sees empty → empty as a change.
 */
export function pruneSelection(s: ProjectSelection, doc: unknown): ProjectSelection {
  if (isEmptySelection(s)) return EMPTY_SELECTION;
  const tracks = isObj(doc) && Array.isArray(doc.tracks) ? doc.tracks.filter(isObj) : [];
  const trackIds = new Set<unknown>();
  const clips = new Map<unknown, { clip: Obj; kind: unknown }>();
  for (const t of tracks) {
    trackIds.add(t.id);
    if (!Array.isArray(t.clips)) continue;
    for (const c of t.clips) if (isObj(c)) clips.set(c.id, { clip: c, kind: t.kind });
  }
  // only the selected keys are looked for, and the walk stops once every one is found
  const found = new Set<unknown>();
  if (s.keyframes.length > 0) {
    const wanted = new Set<unknown>(s.keyframes);
    for (const { clip, kind } of clips.values()) {
      if (kind !== "visual") continue;
      eachKeyframeId(clip, (id) => {
        if (wanted.has(id)) found.add(id);
      });
      if (found.size === wanted.size) break;
    }
  }
  const keptClips = s.clips.filter((id) => clips.has(id));
  const keptKeys = s.keyframes.filter((id) => found.has(id));
  const trackGone = s.track !== undefined && !trackIds.has(s.track);
  const fv = s.focusedValue;
  const at = fv ? clips.get(fv.clip) : undefined;
  // the operations' own value-path rule, so a focused value is one an edit could reach
  const valueGone =
    fv !== undefined && !(at && valuePathProblem(at.clip, at.kind, fv.path) === null);
  if (
    keptClips.length === s.clips.length &&
    keptKeys.length === s.keyframes.length &&
    !trackGone &&
    !valueGone
  )
    return s;
  const next: ProjectSelection = {
    clips: keptClips,
    keyframes: keptKeys,
    ...(s.track !== undefined && !trackGone ? { track: s.track } : {}),
    ...(fv && !valueGone ? { focusedValue: fv } : {}),
  };
  return isEmptySelection(next) ? EMPTY_SELECTION : next;
}
