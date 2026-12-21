/** What the draft review dialog shows and sends (#401), apart from React so it can be tested. */
import { sameDocument } from "@kinetic/project";
import type { DraftChoice, DraftReview } from "../../shared/bridge.js";

export type RowKind = "take" | "both" | "blocked" | "unchanged";
export interface Row {
  index: number;
  kind: RowKind;
  /** "take": goes in; "both": the agent's value is taken (else yours stays). */
  on: boolean;
  reason?: string;
  /** Blocked: the row left out before it that alone keeps it out, when replay found one. */
  needs?: number;
  current?: unknown;
  proposed?: unknown;
}

/** One row per proposed call, in order. */
export function rowsOf(review: DraftReview): Row[] {
  return review.steps.map(({ change }, index): Row => {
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
      return {
        index,
        kind: "blocked",
        on: false,
        reason: change.reason,
        ...(change.needs === undefined ? {} : { needs: change.needs }),
      };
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

/** What the creator last saw of a draft and wants: `choices` can be newer than `review`, and `on`
    says per row whether they saw it on, or turned it on since. */
export interface Seen {
  review: DraftReview;
  choices: DraftChoice[];
  on: boolean[];
}

/**
 * `choices` as they still hold for `now`, the answer to them, once the project or the draft is
 * another than the creator saw; the same array when they all do. What they left off stays off, also
 * where the reason for it is gone. A proposed value they took over the current one counts for that
 * comparison only. A call that isn't the one they saw is a new change, without a choice.
 */
export function carried(seen: Seen, now: DraftReview, choices: DraftChoice[]): DraftChoice[] {
  const { review } = seen;
  if (review.project === now.project && review.revision === now.revision) return choices;
  const rows = rowsOf(now);
  const next = now.steps.map(({ call }, i): DraftChoice => {
    const choice = choices[i] ?? null;
    const on = !!rows[i]?.on;
    if (!sameDocument(call, review.steps[i]?.call)) return null;
    if (choice === null) return on && !seen.on[i] ? "skip" : null;
    return choice === "skip" || on ? choice : null;
  });
  return next.some((c, i) => c !== (choices[i] ?? null)) ? next : choices;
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

/** How many changes go in, how many are dropped, and how many meet the creator's own edits. */
export function countsOf(rows: readonly Row[]) {
  const kept = rows.filter((r) => (r.kind === "take" || r.kind === "both") && r.on).length;
  const offered = rows.filter((r) => r.kind !== "unchanged").length;
  const both = rows.filter((r) => r.kind === "both").length;
  return { kept, dropped: offered - kept, both };
}
