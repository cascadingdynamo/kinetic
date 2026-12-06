/**
 * A window blocked by a question in another window (ADR 0016, plan Task 5). A question is
 * app-modal: it shows in the window that asked (`confirm`), whose own modal dialog blocks that
 * window, and every other app window is blocked here: its content goes inert (`useBlocked`) and a
 * plain dim layer covers it (look question 3, option A until the owner picks). A press on the
 * layer brings the question's window forward with the focus in the question, and so does the
 * blocked window gaining the focus (Alt+Tab, the taskbar): it is never a dead end for the keyboard
 * or a screen reader, and needs no words (review F2). When the question ends, the window's focus
 * goes back where it was, reached as it was before (`trackBlockedFocus`).
 *
 * Every window draws one: the main window's shell and each extra window's frame.
 */
import { type RefObject, useEffect, useSyncExternalStore } from "react";
import { closeHeld, heldIn, subscribeHolds } from "../look/kit/close-guard.js";
import {
  focusModality,
  giveFocusBack,
  type Modality,
  restoreFocus,
} from "../look/kit/focus-modality.js";
import { focusAppWindow } from "../window-scope.js";
import "./shell.css";

/** True while a question holds from another window than `windowKey` (its content is inert:
    `useBlockedContent`). */
export function useBlocked(windowKey: string): boolean {
  const get = () => {
    const at = heldIn();
    return at !== undefined && at !== windowKey;
  };
  return useSyncExternalStore(subscribeHolds, get, get);
}

/** Brings the question forward: its window, then the focus in it. */
function toQuestion(): void {
  const at = heldIn();
  if (at !== undefined) focusAppWindow(at);
  closeHeld();
}

/**
 * Makes the window `windowKey`'s content (`content`) inert while a question in another window
 * holds, and keeps its focus: when blocking starts it notes the focused element and how it was
 * reached, before the content goes inert (which moves the focus to the body), and sends the
 * window's focus on to the question whenever the window gains it; when blocking ends the content
 * is live again first, then the focus goes back (`restoreFocus`, without raising the window; else
 * the window's fallback, `giveFocusBack`). Returns the stop.
 */
export function trackBlockedFocus(windowKey: string, content: HTMLElement): () => void {
  const doc = content.ownerDocument;
  const win = doc.defaultView;
  let blocked = false;
  let was: { el: Element | null; how: Modality | undefined } | null = null;
  const onFocus = () => {
    if (blocked) toQuestion();
  };
  const follow = () => {
    const at = heldIn();
    const now = at !== undefined && at !== windowKey;
    if (now === blocked) return;
    blocked = now;
    if (now) {
      const el = doc.activeElement;
      was = { el, how: focusModality(el) };
      content.toggleAttribute("inert", true);
      return;
    }
    content.toggleAttribute("inert", false);
    const back = was;
    was = null;
    if (back?.el && !restoreFocus(back.el, back.how)) giveFocusBack(back.el, back.how);
  };
  follow();
  win?.addEventListener("focus", onFocus);
  const off = subscribeHolds(follow);
  return () => {
    off();
    win?.removeEventListener("focus", onFocus);
    content.toggleAttribute("inert", false);
  };
}

/** `trackBlockedFocus` on the element `ref` holds (the window's content) while it is mounted. */
export function useBlockedContent(windowKey: string, ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = ref.current;
    return el ? trackBlockedFocus(windowKey, el) : undefined;
  }, [windowKey, ref]);
}

export function BlockedScrim({ windowKey }: { windowKey: string }) {
  const blocked = useBlocked(windowKey);
  if (!blocked) return null;
  return (
    // a pointer target only: the window's content is inert behind it, so the keyboard can't
    // reach it, and it says nothing a screen reader needs (the question has the focus)
    <div
      className="k-blocked"
      data-blocked=""
      aria-hidden="true"
      onPointerDown={(e) => {
        e.preventDefault();
        toQuestion();
      }}
    />
  );
}
