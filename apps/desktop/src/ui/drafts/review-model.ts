/** What the draft review dialog shows and sends (#401), apart from React so it can be tested. */
import type { DraftChoice, DraftReview } from "../../shared/bridge.js";

export type RowKind = "take" | "both" | "blocked" | "unchanged";
export interface Row {
  index: number;
  kind: RowKind;
  /** "take": goes in; "both": the agent's value is taken (else yours stays). */
  on: boolean;
  reason?: string;
  current?: unknown;
  proposed?: unknown;
}

/** One row per proposed call, in order. */
export function rowsOf(review: DraftReview): Row[] {
  return review.steps.map(({ change }, index) => {
    if (change.status === "conflict")
      return {
        index,
        kind: "both",
        on: false,
        current: change.field.current,
        proposed: change.field.proposed,
      };
    if (change.status === "selected" && change.field)
      return {
        index,
        kind: "both",
        on: true,
        current: change.field.current,
        proposed: change.field.proposed,
      };
    if (change.status === "selected") return { index, kind: "take", on: true };
    if (change.status === "skipped") return { index, kind: "take", on: false };
    if (change.status === "blocked")
      return { index, kind: "blocked", on: false, reason: change.reason };
    return { index, kind: "unchanged", on: false };
  });
}

/** The choices after the creator turned row `index` on or off. */
export function choose(
  review: DraftReview,
  choices: readonly DraftChoice[],
  index: number,
  on: boolean,
) {
  const next = review.steps.map((_, i) => choices[i] ?? null);
  const change = review.steps[index]?.change;
  if (!change) return next;
  if (change.status === "conflict" || (change.status === "selected" && change.field))
    next[index] = on ? (change.field ?? null) : null;
  else next[index] = on ? null : "skip";
  return next;
}

/** Accept writes `review` only while it is the review of the `choices` on screen (a choice made
    since is still being reviewed) and it has something to write. */
export function acceptable(
  review: DraftReview | null,
  reviewedFor: readonly DraftChoice[] | null,
  choices: readonly DraftChoice[],
): review is DraftReview {
  return !!review && reviewedFor === choices && review.calls.length > 0;
}

/** After a review was refused or failed: list the drafts again when the draft changed or went,
    else go back to the choices of the last review shown (none if there was none), so Accept is
    never left waiting for a review that won't come. */
export function failedReview(
  code: string,
  reviewedFor: DraftChoice[] | null,
): "relist" | DraftChoice[] {
  if (code === "draft.changed" || code === "draft.missing") return "relist";
  return reviewedFor ?? [];
}

/** How many changes go in, how many are dropped, and how many meet the creator's own edits. */
export function countsOf(rows: readonly Row[]) {
  const kept = rows.filter((r) => (r.kind === "take" || r.kind === "both") && r.on).length;
  const offered = rows.filter((r) => r.kind !== "unchanged").length;
  const both = rows.filter((r) => r.kind === "both").length;
  return { kept, dropped: offered - kept, both };
}
