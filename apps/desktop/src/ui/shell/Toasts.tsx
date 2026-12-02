/**
 * The toast stack, bottom right above the status bar. Each toast leaves by itself after a few
 * seconds (the timer pauses while the pointer is over the stack) or with its dismiss button.
 * Announced politely to screen readers (`ToastStack`).
 *
 * While a panel is dragged (`body[data-dragging]`) the stack is hidden (kit.css), so nothing
 * can expire unseen: the timers pause and start again after the drop, and a toast raised during
 * the drag joins the stack only after it, so its announcement is heard (a hidden live region is
 * silent).
 */
import { useEffect, useRef, useState } from "react";
import { Toast, type ToastAction, ToastStack, type ToastTone } from "../look/kit/Toast.js";

export interface ToastEntry {
  id: number;
  text: string;
  tone?: ToastTone;
  /** A toast with actions waits for an answer: it does not time out. */
  actions?: ToastAction[];
}

export const TOAST_MS = 5000;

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

export function Toasts({ toasts, onDismiss }: ToastsProps) {
  const [hovered, setHovered] = useState(false);
  const dragging = useDragging();
  const held = useRef<Set<number> | null>(null);
  if (dragging && !held.current) held.current = new Set(toasts.map((t) => t.id));
  if (!dragging) held.current = null;
  const paused = hovered || dragging;
  return (
    <ToastStack onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}>
      {shownToasts(toasts, held.current).map((t) => (
        <TimedToast key={t.id} entry={t} paused={paused} onDismiss={onDismiss} />
      ))}
    </ToastStack>
  );
}

function TimedToast({
  entry,
  paused,
  onDismiss,
}: {
  entry: ToastEntry;
  paused: boolean;
  onDismiss: (id: number) => void;
}) {
  useEffect(() => {
    if (paused || entry.actions?.length) return;
    const t = setTimeout(() => onDismiss(entry.id), TOAST_MS);
    return () => clearTimeout(t);
  }, [paused, entry.id, entry.actions, onDismiss]);
  return (
    <Toast
      text={entry.text}
      tone={entry.tone}
      actions={entry.actions}
      onDismiss={() => onDismiss(entry.id)}
    />
  );
}
