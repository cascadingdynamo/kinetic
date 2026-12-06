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
 * Each app window shows its own toasts: a toast stays in the window it was raised in (`in`, the
 * store) and goes with it (ADR 0016).
 */
import { useEffect, useRef, useState } from "react";
import { hostWindow, useHostDocument } from "../look/kit/host-window.js";
import { Toast, type ToastAction, ToastStack, type ToastTone } from "../look/kit/Toast.js";
import type { Text } from "../look/kit/text.js";
import { MAIN_WINDOW, runInWindow } from "../window-scope.js";
import { createToastTimers } from "./toast-timers.js";

export interface ToastEntry {
  id: number;
  /** The app window it shows in. */
  in: string;
  text: Text<"toast">;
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
  /** Every window's toasts; this window's are shown. */
  toasts: ToastEntry[];
  onDismiss: (id: number) => void;
  /** The window it is drawn in. */
  windowKey: string;
}

/** The toasts of the window `windowKey`. */
export function toastsIn<T extends { in: string }>(toasts: readonly T[], windowKey: string): T[] {
  return toasts.filter((t) => t.in === windowKey);
}

/** The toasts to show: during a drag only those already shown when it began (`held`). */
export function shownToasts<T extends { id: number }>(
  toasts: T[],
  held: ReadonlySet<number> | null,
): T[] {
  return held ? toasts.filter((t) => held.has(t.id)) : toasts;
}

/** True while a panel is dragged in this window: the page marks its body `data-dragging`
    (layout/api.ts; only the main window has the dock). */
function useDragging(): boolean {
  const doc = useHostDocument();
  const [on, setOn] = useState(() => doc.body.hasAttribute("data-dragging"));
  useEffect(() => {
    const read = () => setOn(doc.body.hasAttribute("data-dragging"));
    const watch = new (hostWindow(doc).MutationObserver)(read);
    watch.observe(doc.body, { attributes: true, attributeFilter: ["data-dragging"] });
    read();
    return () => watch.disconnect();
  }, [doc]);
  return on;
}

export function Toasts({ toasts: all, onDismiss, windowKey }: ToastsProps) {
  const toasts = toastsIn(all, windowKey);
  const [hovered, setHovered] = useState(false);
  const dragging = useDragging();
  const held = useRef<Set<number> | null>(null);
  if (dragging && !held.current) held.current = new Set(toasts.map((t) => t.id));
  if (!dragging) held.current = null;
  // one window's pointer or drag pauses every toast's timer (one clock, generous); each window
  // pauses under its own name (the main window's are plain "hover" and "drag")
  const tag = windowKey === MAIN_WINDOW ? "" : `:${windowKey}`;
  usePause(`hover${tag}`, hovered);
  usePause(`drag${tag}`, dragging);
  return (
    <ToastStack onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}>
      {shownToasts(toasts, held.current).map((t) => (
        <TimedToast key={t.id} entry={t} onDismiss={onDismiss} />
      ))}
    </ToastStack>
  );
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
      // a toast's action (an import's Undo) runs in the toast's window: what it says shows there
      actions={entry.actions?.map((a) => ({ ...a, run: () => runInWindow(entry.in, a.run) }))}
      onDismiss={() => onDismiss(entry.id)}
    />
  );
}
