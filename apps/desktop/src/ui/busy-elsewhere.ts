/**
 * Whether new clips may take the selection and the keyboard: only when the user is still where they
 * were as the import, or the read of an asset's file, began.
 */
import { type ProjectSelection, sameSelection } from "../shared/selection.js";
import { isTextEntry } from "./commands/registry.js";
import { modalOpen } from "./look/kit/close-guard.js";
import { isParkedFocus } from "./look/kit/focus-modality.js";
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

/** Whether the user is in the middle of something the new clips' selection would take away: a
    dialog, typing, or a control they went to or something they selected since it began (a click on
    a clip moves no focus). */
export function busyElsewhere({ focus, selection }: Whereabouts): boolean {
  const { activeElement: now, body } = mainDocument();
  const nowhere = now === null || now === body || isParkedFocus(now);
  return (
    modalOpen() ||
    isTextEntry(now) ||
    !(nowhere || now === focus) ||
    !sameSelection(getProjectSelection(), selection)
  );
}
