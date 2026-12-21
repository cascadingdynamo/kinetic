/**
 * What the draft review dialog asks main for, and when (#401), apart from React so it can be
 * tested. Two rules:
 * - The creator never accepts anything other than what they reviewed and chose. Their choices are
 *   kept per draft (`Kept`) and are the only source of what a review is asked for; only their own
 *   act turns a change on or picks a draft. What the project or the draft changed in that is said.
 * - Only an event asks (opening, picking a draft, a choice, a changed project, the end of Accept or
 *   Discard), and each drops the answers still on their way. An answer never asks again, but for a
 *   draft that changed or went (listed anew, `RELISTS` times at most) and for choices that no
 *   longer fit what came back (`carried`).
 */
import { sameDocument } from "@kinetic/project";
import type { DraftChoice, DraftReview, DraftSummary, KineticBridge } from "../../shared/bridge.js";
import { carried, choose, rowsOf, type Seen } from "./review-model.js";

const RELISTS = 3;
/** Something else than the creator changed what they were looking at. */
const CHANGED = "draft.reviewChanged";

export const rowOf = (d: DraftSummary) =>
  "revision" in d ? `${d.agent}/${d.id}` : `problem/${d.file}`;

/** By draft (`rowOf`): what the creator last saw of it and wants. It outlives the dialog, so
    a look at the project between two looks at a draft loses nothing. */
export type Kept = Map<string, Seen>;

export interface ReviewState {
  /** Null until the first list is here. */
  drafts: DraftSummary[] | null;
  /** The row (`rowOf`) on screen: the first draft of the first list, then only what the creator
      picks. Empty: none, as the one on screen is gone. */
  picked: string;
  choices: DraftChoice[];
  review: DraftReview | null;
  /** The choices `review` was made for: a later choice waits for its own before Accept. */
  reviewedFor: DraftChoice[] | null;
  /** Why the creator's last act was refused, or that what they saw changed (a code): stays until
      they act again. */
  refused: string;
  /** Why the last review failed (a code): stays until the next one succeeds or they act again. */
  failed: string;
  /** Accept or Discard is running. */
  busy: boolean;
}

export const chosenOf = ({ drafts, picked }: ReviewState): DraftSummary | undefined =>
  drafts?.find((d) => rowOf(d) === picked);

const onOf = (review: DraftReview) => rowsOf(review).map((r) => r.on);

export function draftSession(
  api: Pick<KineticBridge["project"], "drafts" | "reviewDraft">,
  kept: Kept = new Map(),
) {
  const listeners = new Set<() => void>();
  let state: ReviewState = {
    drafts: null,
    picked: "",
    choices: [],
    review: null,
    reviewedFor: null,
    refused: "",
    failed: "",
    busy: false,
  };
  // the newest event: an answer to an earlier one is dropped
  let turn = 0;
  let listing = false;
  function set(part: Partial<ReviewState>) {
    state = { ...state, ...part };
    for (const listener of listeners) listener();
  }

  async function list(relists = RELISTS) {
    const mine = ++turn;
    listing = true;
    set({ choices: [], review: null, reviewedFor: null, failed: "" });
    const drafts = await api.drafts().catch(() => state.drafts ?? []);
    if (mine !== turn) return;
    listing = false;
    const picked = state.drafts ? state.picked : drafts[0] ? rowOf(drafts[0]) : "";
    set({ drafts, picked });
    if (picked && !chosenOf(state)) set({ picked: "", refused: CHANGED });
    await review(relists);
  }

  async function review(relists = RELISTS) {
    const mine = ++turn;
    const { picked } = state;
    const draft = chosenOf(state);
    let choices = kept.get(picked)?.choices ?? [];
    set({ choices });
    if (!draft || !("revision" in draft)) return;
    // ends: with the draft at one revision, a pass only drops a choice or turns a change off
    for (;;) {
      const r = await api
        .reviewDraft(draft.agent, draft.id, draft.revision, choices)
        .catch(() => ({ refusal: { code: "tool.failed" } }));
      if (mine !== turn) return;
      if ("refusal" in r) return failed(r.refusal.code, relists);
      const seen = kept.get(picked);
      const next = seen ? carried(seen, r, choices) : choices;
      if (next !== choices) {
        choices = next;
        set({ choices });
        continue;
      }
      const on = onOf(r);
      const changed =
        seen &&
        (seen.review.project !== r.project || seen.review.revision !== r.revision) &&
        !sameDocument([seen.review.calls, seen.on], [r.calls, on]);
      kept.set(picked, { review: r, choices, on });
      set({
        review: r,
        reviewedFor: choices,
        failed: "",
        ...(changed ? { refused: CHANGED } : {}),
      });
      return;
    }
  }

  function failed(code: string, relists: number) {
    if ((code === "draft.changed" || code === "draft.missing") && relists > 0)
      return list(relists - 1);
    // back to the choices of the review on screen, so Accept never waits for one that won't come
    const { review, reviewedFor } = state;
    if (review && reviewedFor)
      kept.set(state.picked, { review, choices: reviewedFor, on: onOf(review) });
    set({ failed: code, choices: reviewedFor ?? [] });
  }

  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    open: () => list(),
    /** Drops every answer still on its way. */
    close() {
      turn++;
    },
    async pick(picked: string) {
      if (state.busy) return;
      set({ picked, refused: "", failed: "" });
      await list();
    },
    /** Turns the change at `index` of the review on screen on or off. */
    async toggle(index: number, on: boolean) {
      const seen = kept.get(state.picked);
      if (!state.review || !seen || state.busy) return;
      kept.set(state.picked, {
        review: seen.review,
        choices: choose(state.review, state.choices, index, on),
        on: seen.on.map((was, i) => (i === index ? on : was)),
      });
      set({ refused: "", failed: "" });
      await review();
    },
    /** The project is another document now. A list on its way, or the end of Accept or Discard,
        asks for a review of it anyway. */
    async projectChanged() {
      if (!listing && !state.busy) await review();
    },
    /** Accept or Discard starts, and ends: with the code it was refused with, if it was. Once done
        the draft is over, and no other one takes its place under the creator's pointer. */
    begin() {
      turn++;
      set({ busy: true, refused: "", failed: "" });
    },
    end(refused = "") {
      if (!refused) kept.delete(state.picked);
      set({ busy: false, refused, ...(refused ? {} : { picked: "" }) });
      return list();
    },
  };
}
