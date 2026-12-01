/**
 * The toast stack, bottom right above the status bar. Each toast leaves by itself after a few
 * seconds (the timer pauses while the pointer is over the stack) or with its dismiss button.
 * Announced politely to screen readers.
 */
import { useEffect, useState } from "react";
import { Toast, type ToastTone } from "../look/kit/Toast.js";

export interface ToastEntry {
  id: number;
  text: string;
  tone?: ToastTone;
}

export const TOAST_MS = 5000;

export interface ToastsProps {
  toasts: ToastEntry[];
  onDismiss: (id: number) => void;
}

export function Toasts({ toasts, onDismiss }: ToastsProps) {
  const [paused, setPaused] = useState(false);
  return (
    <section
      className="k-toasts"
      aria-label="Notifications"
      aria-live="polite"
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
    >
      {toasts.map((t) => (
        <TimedToast key={t.id} entry={t} paused={paused} onDismiss={onDismiss} />
      ))}
    </section>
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
    if (paused) return;
    const t = setTimeout(() => onDismiss(entry.id), TOAST_MS);
    return () => clearTimeout(t);
  }, [paused, entry.id, onDismiss]);
  return <Toast text={entry.text} tone={entry.tone} onDismiss={() => onDismiss(entry.id)} />;
}
