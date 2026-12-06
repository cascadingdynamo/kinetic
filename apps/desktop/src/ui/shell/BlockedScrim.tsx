/**
 * A window blocked by a question in another window (ADR 0016, plan Task 5). A question is
 * app-modal: it shows in the window that asked (`confirm`), whose own modal dialog blocks that
 * window, and every other app window is blocked here: its content goes inert (`useBlocked`) and a
 * plain dim layer covers it (look question 3, option A until the owner picks). A press on the
 * layer brings the question's window forward with the focus in the question.
 *
 * Every window draws one: the main window's shell and each extra window's frame.
 */
import { useSyncExternalStore } from "react";
import { closeHeld, heldIn, subscribeHolds } from "../look/kit/close-guard.js";
import { focusAppWindow } from "../window-scope.js";
import "./shell.css";

/** True while a question holds from another window than `windowKey`: its content is inert. */
export function useBlocked(windowKey: string): boolean {
  const get = () => {
    const at = heldIn();
    return at !== undefined && at !== windowKey;
  };
  return useSyncExternalStore(subscribeHolds, get, get);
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
        const at = heldIn();
        if (at !== undefined) focusAppWindow(at);
        closeHeld();
      }}
    />
  );
}
