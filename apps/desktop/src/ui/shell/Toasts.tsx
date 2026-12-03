/**
 * The toast stack, bottom right above the status bar. Each toast leaves by itself after a few
 * seconds (the timer pauses while the pointer is over the stack) or with its dismiss button.
 * Announced politely to screen readers (`ToastStack`).
 *
 * While a panel is dragged (`body[data-dragging]`) the stack is hidden (kit.css), so nothing
 * can expire unseen: the timers pause and start again after the drop, and a toast raised during
 * the drag joins the stack only after it, so its announcement is heard (a hidden live region is
 * silent).
 *
 * While a modal dialog is open the page behind it is inert, so the stack moves into the dialog
 * (same place on screen): a toast raised from it (Settings' Reset, with Undo) can be clicked.
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Toast, type ToastAction, ToastStack, type ToastTone } from "../look/kit/Toast.js";
import { createToastTimers } from "./toast-timers.js";

export interface ToastEntry {
  id: number;
  text: string;
  tone?: ToastTone;
  /** A toast with actions waits for an answer: it does not time out. */
  actions?: ToastAction[];
}

export const TOAST_MS = 5000;

/** Every timed toast's timer (`toast-timers.ts`), on the window's clock. */
export const toastTimers = createToastTimers(TOAST_MS, {
  now: () => performance.now(),
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (h) => window.clearTimeout(h as number),
});

/** Holds the timers paused for `reason` while `on`. */
function usePause(reason: string, on: boolean): void {
  useEffect(() => {
    if (!on) return;
    toastTimers.pause(reason);
    return () => toastTimers.resume(reason);
  }, [reason, on]);
}

export interface ToastsProps {
  toasts: ToastEntry[];
  onDismiss: (id: number) => void;
}

/** The toasts to show: during a drag only those already shown when it began (`held`). */
export function shownToasts(toasts: ToastEntry[], held: ReadonlySet<number> | null): ToastEntry[] {
  return held ? toasts.filter((t) => held.has(t.id)) : toasts;
}

/** True while a panel is dragged: the page marks the body `data-dragging` (layout/api.ts). */
function useDragging(): boolean {
  const [on, setOn] = useState(() => document.body.hasAttribute("data-dragging"));
  useEffect(() => {
    const read = () => setOn(document.body.hasAttribute("data-dragging"));
    const watch = new MutationObserver(read);
    watch.observe(document.body, { attributes: true, attributeFilter: ["data-dragging"] });
    read();
    return () => watch.disconnect();
  }, []);
  return on;
}

/** The open modal dialog, or null: the page outside it is inert while it is open. */
function useModal(): Element | null {
  const [modal, setModal] = useState<Element | null>(null);
  useEffect(() => {
    const read = () => setModal(document.querySelector("dialog:modal"));
    const watch = new MutationObserver(read);
    watch.observe(document.body, { attributes: true, attributeFilter: ["open"], subtree: true });
    read();
    return () => watch.disconnect();
  }, []);
  return modal;
}

export function Toasts({ toasts, onDismiss }: ToastsProps) {
  const modal = useModal();
  const [hovered, setHovered] = useState(false);
  const dragging = useDragging();
  const held = useRef<Set<number> | null>(null);
  if (dragging && !held.current) held.current = new Set(toasts.map((t) => t.id));
  if (!dragging) held.current = null;
  usePause("hover", hovered);
  usePause("drag", dragging);
  const stack = (
    <ToastStack onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}>
      {shownToasts(toasts, held.current).map((t) => (
        <TimedToast key={t.id} entry={t} onDismiss={onDismiss} />
      ))}
    </ToastStack>
  );
  return modal ? createPortal(stack, modal) : stack;
}

function TimedToast({ entry, onDismiss }: { entry: ToastEntry; onDismiss: (id: number) => void }) {
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  const timed = !entry.actions?.length;
  useEffect(() => {
    if (!timed) return;
    const id = entry.id;
    toastTimers.add(id, () => dismiss.current(id));
    return () => toastTimers.remove(id);
  }, [timed, entry.id]);
  return (
    <Toast
      text={entry.text}
      tone={entry.tone}
      actions={entry.actions}
      onDismiss={() => onDismiss(entry.id)}
    />
  );
}
