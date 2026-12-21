/**
 * What a person's split does to the selection (#683): the later half, which starts at the playhead,
 * takes the clip's place, so the Inspector and the Preview show the same clip. Undo selects the
 * whole clip again and Redo the later half, while the clip they change is still selected. Only
 * splits told here count, so an agent's split never moves the selection.
 */
import { eachKeyframeId } from "@kinetic/project";
import { type ProjectSelection, replaceSelection } from "../shared/selection.js";
import { selectedClips } from "./editing/selected-clips.js";

/** Each later half a person's split made, and the clip it was cut from. */
const cutFrom = new Map<string, string>();

const clipOf = (doc: unknown, id: string) => selectedClips(doc, [id])[0]?.clip;

/** `s` with `to` in the place of `from`: `from`'s keyframes (as `doc` holds them, if given)
    leave, or a nudge would still move them, and a focused value follows. */
function swapClip(s: ProjectSelection, from: string, to: string, doc?: unknown): ProjectSelection {
  if (!s.clips.includes(from)) return s;
  const keys = new Set<unknown>();
  const clip = clipOf(doc, from);
  if (clip) eachKeyframeId(clip, (id) => keys.add(id));
  const focused = s.focusedValue;
  return replaceSelection({
    ...s,
    clips: s.clips.map((id) => (id === from ? to : id)),
    keyframes: s.keyframes.filter((id) => !keys.has(id)),
    ...(focused?.clip === from ? { focusedValue: { ...focused, clip: to } } : {}),
  });
}

/** `s` after a person's split of `first`, shown in `doc`, made `second`. */
export function selectionAfterSplit(
  s: ProjectSelection,
  first: string,
  second: string,
  doc: unknown,
): ProjectSelection {
  cutFrom.set(second, first);
  return swapClip(s, first, second, doc);
}

/** Whether `second` is cut off `first` in `cut` and still part of it in `whole`. */
function isCut(whole: unknown, cut: unknown, first: string, second: string): boolean {
  if (clipOf(whole, second)) return false;
  const [was, left, right] = [clipOf(whole, first), clipOf(cut, first), clipOf(cut, second)];
  if (!was || !left || !right) return false;
  const at = Number(right.from);
  const end = (c: typeof was) => Number(c.from) + Number(c.duration);
  return end(was) > at && end(left) <= at;
}

/** `s` as the shown document goes from `before` to `after`: a split taken back (or refused) or
    redone changes which clip stands for the selected one. */
export function followSplits(
  s: ProjectSelection,
  before: unknown,
  after: unknown,
): ProjectSelection {
  let next = s;
  for (const [second, first] of cutFrom) {
    if (next.clips.includes(second) && isCut(after, before, first, second))
      // the whole clip has the later half's keys again, so they stay selected
      next = swapClip(next, second, first);
    else if (next.clips.includes(first) && isCut(before, after, first, second))
      next = swapClip(next, first, second, after);
  }
  return next;
}
