/**
 * What the draft review dialog asks main for, and when (#401), apart from React so it can be
 * tested. One rule: only an event asks (opening, picking a draft, a choice, a changed project, the
 * end of Accept or Discard), and each drops the answers still on their way. An answer never asks
 * again, but for one: a draft that changed or went lists the drafts anew, `RELISTS` times at most.
 */
import type { DraftChoice, DraftReview, DraftSummary, KineticBridge } from "../../shared/bridge.js";
import { choose } from "./review-model.js";

const RELISTS = 3;

export const rowOf = (d: DraftSummary) =>
  "revision" in d ? `${d.agent}/${d.id}` : `problem/${d.file}`;

export interface ReviewState {
  /** Null until the first list is here. */
  drafts: DraftSummary[] | null;
  /** The row (`rowOf`) the creator picked; the first draft while it isn't in the list. */
  picked: string;
  choices: DraftChoice[];
  review: DraftReview | null;
  /** The choices `review` was made for: a later choice waits for its own before Accept. */
  reviewedFor: DraftChoice[] | null;
  /** Why the creator's last act was refused (a code): stays until they act again. */
  refused: string;
  /** Why the last review failed (a code): stays until the next one succeeds or they act again. */
  failed: string;
  /** Accept or Discard is running. */
  busy: boolean;
}

export const chosenOf = ({ drafts, picked }: ReviewState): DraftSummary | undefined =>
  drafts?.find((d) => rowOf(d) === picked) ?? drafts?.[0];

export function draftSession(api: Pick<KineticBridge["project"], "drafts" | "reviewDraft">) {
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
    const drafts = await api.drafts().catch(() => []);
    if (mine !== turn) return;
    listing = false;
    set({ drafts });
    await review([], relists);
  }

  async function review(choices: DraftChoice[], relists = RELISTS) {
    const mine = ++turn;
    set({ choices });
    const draft = chosenOf(state);
    if (!draft || !("revision" in draft)) return;
    const r = await api
      .reviewDraft(draft.agent, draft.id, draft.revision, choices)
      .catch(() => ({ refusal: { code: "tool.failed" } }));
    if (mine !== turn) return;
    if (!("refusal" in r)) return set({ review: r, reviewedFor: choices, failed: "" });
    const { code } = r.refusal;
    if ((code === "draft.changed" || code === "draft.missing") && relists > 0) {
      // their choices were for the draft as it was: say that they are gone
      if (choices.some((c) => c !== null)) set({ refused: state.refused || code });
      return list(relists - 1);
    }
    // back to the choices of the review on screen, so Accept never waits for one that won't come
    set({ failed: code, choices: state.reviewedFor ?? [] });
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
    pick(picked: string) {
      set({ picked, refused: "", failed: "" });
      return list();
    },
    /** Turns the change at `index` of the review on screen on or off. */
    async toggle(index: number, on: boolean) {
      if (!state.review) return;
      set({ refused: "", failed: "" });
      await review(choose(state.review, state.choices, index, on));
    },
    /** The project is another document now. A list on its way, or the end of Accept or Discard,
        asks for a review of it anyway. */
    async projectChanged() {
      if (!listing && !state.busy) await review(state.choices);
    },
    /** Accept or Discard starts, and ends: with the code it was refused with, if it was. */
    begin() {
      turn++;
      set({ busy: true, refused: "", failed: "" });
    },
    end(refused = "") {
      set({ busy: false, refused });
      return list();
    },
  };
}
