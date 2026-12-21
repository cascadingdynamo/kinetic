/**
 * What the draft review dialog asks main for, and when (#401), apart from React so it can be
 * tested. It lives as long as the open dialog. Two rules:
 * - Accept writes what is on screen, nothing else (main checks that again under the write lock).
 *   When a draft shows something else than the creator last saw there, and not by their own choice
 *   alone, Accept stays off until they say that they looked (`looked`). A review also depends on
 *   the components, which it doesn't name: so with a new choice, their choices from before are
 *   reviewed as well, and only that answer tells whether something else changed.
 * - Only an event asks (opening, picking a draft, a choice, a changed project, the end of Accept or
 *   Discard), and each drops the answers still on their way. An answer never asks again, but for a
 *   draft that changed or went (listed anew, `RELISTS` times at most) and for choices that no
 *   longer fit what came back (`carried`).
 */
import { sameDocument } from "@kinetic/project";
import type { DraftChoice, DraftReview, DraftSummary, KineticBridge } from "../../shared/bridge.js";
import { carried, choose, type Look } from "./review-model.js";

const RELISTS = 3;

export const rowOf = (d: DraftSummary) =>
  "revision" in d ? `${d.agent}/${d.id}` : `problem/${d.file}`;

export interface ReviewState {
  /** Null until a first list is here. */
  drafts: DraftSummary[] | null;
  /** The row (`rowOf`) on screen: the first draft of the first list, then only what the creator
      picks. Empty: none, as the one on screen is gone. */
  picked: string;
  /** What is on screen of it; none until its first review. */
  look: Look | undefined;
  /** A list or a review is on its way: what is on screen may be old. */
  asking: boolean;
  /** Why the creator's last act was refused (a code): stays until they act again. */
  refused: string;
  /** Why the last list or review failed (a code): stays until the next one succeeds. */
  failed: string;
  /** Accept or Discard is running. */
  busy: boolean;
}

export const chosenOf = ({ drafts, picked }: ReviewState): DraftSummary | undefined =>
  drafts?.find((d) => rowOf(d) === picked);

/** Whether Accept may write `look`: all of it is on screen, seen, and has something to write. */
export const acceptable = ({ look, asking, busy }: ReviewState) =>
  !!look && !asking && !busy && !look.changed && look.review.calls.length > 0;

/** All a review shows and writes: not which versions it was made of, nor `needs`, which main looks
    for only as long as it has time. */
const shownOf = ({ revision: _, project: __, steps, ...rest }: DraftReview) => ({
  ...rest,
  steps: steps.map(({ call, change }) => ({ call, change: { ...change, needs: null } })),
});

export function draftSession(api: Pick<KineticBridge["project"], "drafts" | "reviewDraft">) {
  const listeners = new Set<() => void>();
  /** By draft (`rowOf`): what the creator saw of it and chose. */
  const looks = new Map<string, Look>();
  let state: ReviewState = {
    drafts: null,
    picked: "",
    look: undefined,
    asking: true,
    refused: "",
    failed: "",
    busy: false,
  };
  // the newest event: an answer to an earlier one is dropped
  let turn = 0;
  function set(part: Partial<Omit<ReviewState, "look">>) {
    state = { ...state, ...part };
    state.look = looks.get(state.picked);
    for (const listener of listeners) listener();
  }

  async function list(relists = RELISTS) {
    const mine = ++turn;
    set({ asking: true, failed: "" });
    const drafts = await api.drafts().catch(() => null);
    if (mine !== turn) return;
    if (!drafts) return set({ asking: false, failed: "drafts.unloaded" });
    const picked = state.drafts ? state.picked : drafts[0] ? rowOf(drafts[0]) : "";
    const gone = picked !== "" && !drafts.some((d) => rowOf(d) === picked);
    set({ drafts, picked: gone ? "" : picked, ...(gone ? { refused: "draft.missing" } : {}) });
    await review(relists);
  }

  async function review(relists = RELISTS) {
    const mine = ++turn;
    const { picked } = state;
    const draft = chosenOf(state);
    if (!draft || !("revision" in draft)) return set({ asking: false });
    set({ asking: true });
    const before = looks.get(picked);
    const ask = (choices: DraftChoice[]) =>
      api
        .reviewDraft(draft.agent, draft.id, draft.revision, choices)
        .catch(() => ({ refusal: { code: "drafts.unloaded" } }));
    const refused = (code: string) => {
      if ((code === "draft.changed" || code === "draft.missing") && relists > 0)
        return list(relists - 1);
      // the choice that wasn't reviewed is off the screen again
      const look = looks.get(picked);
      if (look) looks.set(picked, { ...look, wanted: look.choices });
      return set({ asking: false, failed: code });
    };
    let wanted = before?.wanted ?? [];
    let changed = false;
    // ends: with the draft at one revision, a pass only drops choices
    for (;;) {
      const r = await ask(wanted);
      if (mine !== turn) return;
      if ("refusal" in r) return refused(r.refusal.code);
      // asked last, so that it also tells what changed while `r` was made
      const same = before && wanted !== before.choices ? await ask(before.choices) : r;
      if (mine !== turn) return;
      if ("refusal" in same) return refused(same.refusal.code);
      // read now: `looked` may have changed it meanwhile
      const look = looks.get(picked);
      if (look && !sameDocument(shownOf(look.review), shownOf(same))) {
        changed = true;
        const next = carried(look.review, r, wanted);
        if (next !== wanted) {
          wanted = next;
          continue;
        }
      }
      looks.set(picked, {
        review: r,
        choices: wanted,
        wanted,
        changed: (look?.changed ?? 0) + (changed ? 1 : 0),
      });
      return set({ asking: false, failed: "" });
    }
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
      set({ picked, refused: "" });
      await list();
    },
    /** Turns the change at `index` on screen on or off. */
    async toggle(index: number, on: boolean) {
      const { look, picked, busy } = state;
      if (!look || busy) return;
      looks.set(picked, { ...look, wanted: choose(look.review, look.wanted, index, on) });
      set({ refused: "", failed: "" });
      await review();
    },
    /** The creator says that they looked at what changed on screen: `changed` as it was when their
        press began, so that a newer change still waits for a look. */
    looked(changed: number) {
      const { look, picked } = state;
      if (look?.changed !== changed) return;
      looks.set(picked, { ...look, changed: 0 });
      set({ refused: "" });
    },
    /** The project is another document now. The first list, or the end of Accept or Discard, asks
        for a review of it anyway. */
    async projectChanged() {
      if (state.drafts && !state.busy) await review();
    },
    /** Runs Accept or Discard, which answers the code it was refused with, or "" once done. Then the
        draft is over, and no other one takes its place under the creator's pointer. */
    async run(act: () => Promise<string>) {
      if (state.busy) return;
      turn++;
      set({ busy: true, refused: "", failed: "" });
      let refused = "tool.failed";
      try {
        refused = await act();
      } finally {
        if (!refused) looks.delete(state.picked);
        set({ busy: false, asking: true, refused, ...(refused ? {} : { picked: "" }) });
        await list();
      }
    },
  };
}
