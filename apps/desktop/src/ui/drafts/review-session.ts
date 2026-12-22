/**
 * What the draft review dialog asks main for, and when (#401), apart from React so it can be
 * tested. It lives as long as the open dialog. Two rules:
 * - Accept writes what is on screen, nothing else (main checks that again under the write lock).
 *   When a draft shows something else than the creator last saw there, and not by their own choice
 *   alone, Accept stays off until they say that they looked (`looked`). Once the
 *   draft, the project or the components aren't those of their last look, a choice may move no
 *   other row either: it could bring on what changed unseen.
 * - Only an event asks (opening, picking a draft, a choice, a changed project, the end of Accept or
 *   Discard), and each drops the answers still on their way. An answer never asks again, but for a
 *   draft that changed or went (listed anew, `RELISTS` times at most) and for choices that no
 *   longer fit what came back (`carried`).
 * It also owns which version the picture shows, and why the draft can't be drawn: only the creator
 * goes to Draft, anything that changed or failed goes back to Current.
 */
import type {
  DraftReview,
  DraftSummary,
  DraftVersion,
  KineticBridge,
} from "../../shared/bridge.js";
import { carried, choose, type Look, madeOf, onlyTurned, othersMoved } from "./review-model.js";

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
  /** With `failed` "project.asar": the file or folder to rename. */
  item: string;
  /** Accept or Discard is running. */
  busy: boolean;
  /** What the picture shows. */
  version: DraftVersion;
  /** How many other rows went on and off by the creator's last turn; none after anything else. */
  moved: { on: number; off: number } | undefined;
  /** Why drawing the draft on screen failed (`undrawable`): until its next review. */
  undrawn: Undrawn | undefined;
}
/** A code, and the words that came with it, if any. */
export interface Undrawn {
  code: string;
  detail: string;
}

/** Why Draft is off in the picture's switch; undefined while it can be shown. */
export const undrawnOf = ({ undrawn, failed, item }: ReviewState): Undrawn | undefined =>
  failed ? { code: failed, detail: item } : undrawn;

export const chosenOf = ({ drafts, picked }: ReviewState): DraftSummary | undefined =>
  drafts?.find((d) => rowOf(d) === picked);

/** Whether Accept may write `look`: all of it is on screen, seen, and has something to write. */
export const acceptable = ({ look, asking, busy }: ReviewState) =>
  !!look && !asking && !busy && !look.changed && look.review.calls.length > 0;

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
    item: "",
    busy: false,
    version: "draft",
    moved: undefined,
    undrawn: undefined,
  };
  // the newest event: an answer to an earlier one is dropped
  let turn = 0;
  // the turn of the list on its way
  let listing = 0;
  function set(part: Partial<Omit<ReviewState, "look">>) {
    state = { ...state, moved: undefined, ...part };
    state.look = looks.get(state.picked);
    for (const listener of listeners) listener();
  }

  async function list(relists = RELISTS) {
    const mine = ++turn;
    listing = mine;
    set({ asking: true, failed: "" });
    const drafts = await api.drafts().catch(() => null);
    if (mine !== turn) return;
    listing = 0;
    if (!drafts) return set({ asking: false, failed: "drafts.unloaded", version: "current" });
    const picked = state.drafts ? state.picked : drafts[0] ? rowOf(drafts[0]) : "";
    const gone = picked !== "" && !drafts.some((d) => rowOf(d) === picked);
    set({ drafts, picked: gone ? "" : picked, ...(gone ? { refused: "draft.missing" } : {}) });
    await review(relists);
  }

  /** `turned`: the rows the creator turned just now. */
  async function review(relists = RELISTS, turned: readonly number[] = []) {
    const mine = ++turn;
    const { picked } = state;
    const draft = chosenOf(state);
    if (!draft || !("revision" in draft)) return set({ asking: false, version: "current" });
    set({ asking: true });
    let wanted = looks.get(picked)?.wanted ?? [];
    let changed = false;
    // ends: with the draft at one revision, a pass only drops choices
    for (;;) {
      const r = await api
        .reviewDraft(draft.agent, draft.id, draft.revision, wanted)
        .catch(() => ({ refusal: { code: "drafts.unloaded", item: "" } }));
      if (mine !== turn) return;
      const look = looks.get(picked);
      if ("refusal" in r) {
        const { code, item = "" } = r.refusal;
        if ((code === "draft.changed" || code === "draft.missing") && relists > 0)
          return list(relists - 1);
        // the choice that wasn't reviewed is off the screen again
        if (look) looks.set(picked, { ...look, wanted: look.choices });
        return set({ asking: false, failed: code, item, version: "current" });
      }
      const made = madeOf(r);
      if (look && look.made !== made && !onlyTurned(look, r, wanted)) {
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
        made: look && !changed ? look.made : made,
      });
      const moved =
        look && (look.review.revision !== r.revision || look.review.project !== r.project);
      return set({
        asking: false,
        failed: "",
        undrawn: undefined,
        ...(moved ? { version: "current" } : {}),
        ...(look && turned.length > 0 ? { moved: othersMoved(look.review, r, turned) } : {}),
      });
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
    /** Says why an act that began before this review was open did nothing. */
    refuse(refused: string) {
      set({ refused });
    },
    /** Drops every answer still on its way. */
    close() {
      turn++;
    },
    async pick(picked: string) {
      if (state.busy) return;
      set({ picked, refused: "", version: "draft", undrawn: undefined });
      await list();
    },
    /** Turns the changes at `index` on screen on or off, in one step. */
    async toggle(index: number | readonly number[], on: boolean) {
      const { look, picked, busy } = state;
      if (!look || busy) return;
      const turned = [index].flat();
      const wanted = turned.reduce((w, i) => choose(look.review, w, i, on), look.wanted);
      looks.set(picked, { ...look, wanted });
      set({ refused: "", failed: "" });
      await review(RELISTS, turned);
    },
    /** The creator picks what the picture shows; Draft only while it can be drawn. */
    show(version: DraftVersion) {
      if (version === "current" || (state.look && !undrawnOf(state))) set({ version });
    },
    /** The draft as `review` shows it can't be drawn. An earlier review's failure says nothing. */
    undrawable(review: DraftReview, code: string, detail = "") {
      if (state.look?.review === review) set({ version: "current", undrawn: { code, detail } });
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
        for a review of it anyway. A later list on its way is asked for again, not dropped. */
    async projectChanged() {
      if (state.drafts && !state.busy) await (listing === turn ? list() : review());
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
        set({
          busy: false,
          asking: true,
          refused,
          // off the list at once: a pick while the new one loads would find it gone
          ...(refused
            ? {}
            : {
                picked: "",
                version: "current",
                drafts: state.drafts?.filter((d) => rowOf(d) !== state.picked) ?? null,
              }),
        });
        await list();
      }
    },
  };
}
