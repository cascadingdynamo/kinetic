/**
 * The last place the shell's focus fallback puts the keyboard: the main region (the dock area, or
 * the start screen), never the page's body.
 */

import { whenFocusMovesOn } from "../look/kit/focus-modality.js";
import { mainDocument } from "../look/kit/host-window.js";

/**
 * Puts the keyboard on the main region of `doc`. It is focusable only while it holds the focus: a
 * lasting tabindex would let a click on its empty background take the focus too (and a focused
 * region is not where Space plays from a click). The tabindex goes once the focus moves on in the
 * page (`whenFocusMovesOn`): it stays while the window is in the background, as the focus comes
 * back to the region with the window, but not after a script's blur to the page itself.
 */
export function focusMain(doc: Document = mainDocument()): boolean {
  const main = doc.querySelector<HTMLElement>("main.k-dock");
  if (!main) return false;
  if (!main.hasAttribute("tabindex")) {
    main.tabIndex = -1;
    whenFocusMovesOn(main, () => main.removeAttribute("tabindex"));
  }
  main.focus({ preventScroll: true });
  return doc.activeElement === main;
}
