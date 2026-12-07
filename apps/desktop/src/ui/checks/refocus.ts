import { hostDocument } from "../look/kit/host-window.js";

/**
 * Whether Live Checks may still move the keyboard (release prep N1): a Mute or Unmute takes its
 * row out only once the history has applied it, and by then the user may have gone elsewhere.
 * The focus is still the panel's while it is inside the panel (`root`), on an element around it
 * (the panel host the shell's focus fallback puts it on when the focused row went), or on the page
 * itself; anywhere else it was put there on purpose and stays. The page is the panel's own
 * window's (`hostDocument`): a popped-out Live Checks is in another window's document.
 */
export function focusStillHere(
  root: Element,
  active: Element | null,
  doc: Document = hostDocument(root),
): boolean {
  if (active === null || active === doc.body) return true;
  return root.contains(active) || active.contains(root);
}
