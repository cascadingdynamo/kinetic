/**
 * Whether new clips may take the selection and the keyboard: only when the user is still where they
 * were as the import, or the read of an asset's file, began.
 */
import { type ProjectSelection, sameSelection } from "../shared/selection.js";
import { isTextEntry } from "./commands/registry.js";
import { modalOpen } from "./look/kit/close-guard.js";
import { isParkedFocus, whenFocusMovesOn } from "./look/kit/focus-modality.js";
import { mainDocument } from "./look/kit/host-window.js";
import { getProjectSelection } from "./selection.js";

/** What had the focus, and what was selected, as it began. */
export interface Whereabouts {
  focus: Element | null;
  selection: ProjectSelection;
}

export const whereabouts = (): Whereabouts => ({
  focus: mainDocument().activeElement,
  selection: getProjectSelection(),
});

/** What took over from an element that left the page with the focus, until the user acts there. */
const heirs = new WeakMap<Element, Element>();

/** Puts the keyboard on `to`, as `from`, which had it, left the page: the user hasn't moved, so
    `busyElsewhere` takes the one for the other, until their first key or press there or the focus
    moves on. */
export function handOnFocus(from: Element, to: HTMLElement): void {
  to.focus({ preventScroll: true });
  heirs.set(from, to);
  const over = new AbortController();
  const forget = () => {
    heirs.delete(from);
    stop();
    over.abort();
  };
  const stop = whenFocusMovesOn(to, forget);
  // a held Enter's repeats are still the press that added the clip
  to.addEventListener("keydown", (e) => e.repeat || forget(), { signal: over.signal });
  to.addEventListener("pointerdown", forget, { signal: over.signal });
}

/** Whether the user is in the middle of something the new clips' selection would take away: a
    dialog, typing, or a control they went to or something they selected since it began (a click on
    a clip moves no focus). */
export function busyElsewhere({ focus, selection }: Whereabouts): boolean {
  const { activeElement: now, body } = mainDocument();
  const nowhere = now === null || now === body || isParkedFocus(now);
  return (
    modalOpen() ||
    isTextEntry(now) ||
    !(nowhere || now === focus || now === (focus && heirs.get(focus))) ||
    !sameSelection(getProjectSelection(), selection)
  );
}
