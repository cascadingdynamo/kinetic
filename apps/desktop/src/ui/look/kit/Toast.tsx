/**
 * Toast: one short message about something that just happened ("project.json reloaded").
 * The tone colours its edge mark: "info" (default), "ok", "warn", "bad". Toasts.tsx stacks them.
 */
import { CloseIcon } from "../icons.js";
import { IconButton } from "./IconButton.js";

export type ToastTone = "info" | "ok" | "warn" | "bad";

export interface ToastProps {
  text: string;
  tone?: ToastTone | undefined;
  onDismiss: () => void;
}

export function Toast({ text, tone = "info", onDismiss }: ToastProps) {
  return (
    <div className={`k-toast k-toast--${tone}`}>
      <span className="k-toast-mark" aria-hidden="true" />
      <span className="k-toast-text">{text}</span>
      <IconButton icon={<CloseIcon />} label="Dismiss" size="sm" onClick={onDismiss} />
    </div>
  );
}
