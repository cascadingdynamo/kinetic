/**
 * Why a change of a draft can't go in (#401), in the words of the review's tooltips, and which
 * changes to turn on for it. It says only what replay found: never whose edit it was (`edited` is
 * any edit since, also another agent's), and nothing where the cause can't be told.
 */
import type { HeldBack } from "@kinetic/project";
import type { DraftReview } from "../../shared/bridge.js";
import { isObj } from "../../shared/names-before.js";
import { t, type UiText, userText } from "../../shared/strings/index.js";
import {
  knownAsset,
  knownClip,
  knownMarker,
  knownModifier,
  knownTrack,
  type NameSource,
  touchedName,
} from "../history-names.js";
import { rowsOf } from "./review-model.js";

/** What holds the blocked change `index` back; undefined for a change that isn't blocked. */
function causesOf({ steps }: DraftReview, index: number) {
  const change = steps[index]?.change;
  if (change?.status !== "blocked") return undefined;
  const { needs, held, reason } = change;
  // replay proved `needs`: with that change alone it goes in
  return needs !== undefined
    ? { out: [needs], edited: false, held, reason }
    : { out: held?.leftOut ?? [], edited: held?.edited === true, held, reason };
}

/** The value at `at` by its name; undefined when there is no name for it but an id. */
function valueWords(at: HeldBack["at"], names: NameSource): UiText | undefined {
  if (!at || "file" in at || at.path.includes("#order")) return undefined;
  const [first, second] = at.path;
  if (at.clip !== undefined) {
    const clip = knownClip(names, at.clip);
    if (clip === undefined) return undefined;
    if (first === "duration") return t("drafts.why.length", { clip });
    if (first === "from") return t("drafts.why.start", { clip });
    if (first === "modifiers" && !knownModifier(names, at.clip, second))
      return t("history.value.clip", { clip });
    return touchedName(at, names);
  }
  const known =
    first === "settings" ||
    (second !== undefined &&
      ((first === "tracks" && knownTrack(names, second)) ||
        (first === "markers" && knownMarker(names, second)) ||
        (first === "assets" && knownAsset(names, second)) ||
        (first === "prefs" && names.settingTitle?.(second))));
  return known ? touchedName(at, names) : undefined;
}

function editedWords(at: HeldBack["at"], names: NameSource): UiText<"tooltip"> {
  if (at && "clip" in at && at.clip !== undefined && at.path.length === 0) {
    const clip = knownClip(names, at.clip);
    // one that is there may have been taken out and brought back
    if (clip !== undefined && knownClip({ doc: names.doc }, at.clip) === undefined)
      return t("drafts.why.removed", { clip });
  }
  const value = valueWords(at, names);
  return value === undefined ? t("drafts.why.project") : t("drafts.why.changed", { value });
}

/** Why change `index` can't go in, as one sentence without its period. `nameOf`: a row's name. */
export function reasonFor(
  review: DraftReview,
  index: number,
  names: NameSource,
  nameOf: (index: number) => string,
): UiText {
  const causes = causesOf(review, index);
  if (!causes) return t("drafts.why.other");
  const { out, edited, held, reason } = causes;
  const [first] = out;
  if (edited) {
    const changed = editedWords(held?.at, names);
    if (first === undefined) return changed;
    return out.length === 1
      ? t("drafts.why.both", { changed, name: nameOf(first) })
      : t("drafts.why.bothMany", { changed, count: out.length });
  }
  if (out.length > 1) return t("drafts.why.needsMany", { count: out.length });
  if (first !== undefined) {
    const name = nameOf(first);
    const kind = rowsOf(review)[first]?.kind;
    if (kind === "both") return t("drafts.why.needsProposed", { name });
    return kind === "blocked"
      ? t("drafts.why.needsBlocked", { name })
      : t("drafts.why.needsOff", { name });
  }
  const call = review.steps[index]?.call;
  if (
    !held &&
    call?.type === "setTrackMeta" &&
    isObj(call.payload) &&
    call.payload.locked === false
  )
    return t("drafts.why.lock");
  // the operation's own words, in English
  if (!held || held.why === "refused") return userText(reason.replace(/\.$/, ""));
  return t("drafts.why.other");
}

/** The changes to turn on so that the blocked change `index` can go in, also those that another
    blocked one needs. None when an edit or anything else holds it back too. */
export function missingFor(review: DraftReview, index: number): number[] {
  const rows = rowsOf(review);
  const missing = new Set<number>();
  // grows as it is walked
  const held = new Set([index]);
  for (const i of held) {
    const causes = causesOf(review, i);
    if (!causes || causes.edited || causes.out.length === 0) return [];
    for (const j of causes.out) (rows[j]?.kind === "blocked" ? held : missing).add(j);
  }
  return [...missing].sort((a, b) => a - b);
}
