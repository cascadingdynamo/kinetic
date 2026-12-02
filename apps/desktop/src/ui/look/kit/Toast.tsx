/**
 * Toast: one short message about something that just happened ("project.json reloaded").
 * The tone colours its edge mark: "info" (default), "ok", "warn", "bad". Toasts.tsx stacks them.
 * A toast may offer a choice (`actions`, e.g. "Use Compact" / "Don't ask again"): picking one
 * runs it and dismisses the toast. Such a toast stays until answered or dismissed.
 */
import type { ReactNode } from "react";
import { CloseIcon } from "../icons.js";
import { Button } from "./Button.js";
import { IconButton } from "./IconButton.js";

export type ToastTone = "info" | "ok" | "warn" | "bad";

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface ToastProps {
  text: string;
  tone?: ToastTone | undefined;
  /** The first action is the suggested one. */
  actions?: ToastAction[] | undefined;
  onDismiss: () => void;
}

export function Toast({ text, tone = "info", actions, onDismiss }: ToastProps) {
  return (
    <div className={`k-toast k-toast--${tone}`}>
      <span className="k-toast-mark" aria-hidden="true" />
      <span className="k-toast-text">{text}</span>
      {actions?.map((a, i) => (
        <Button
          key={a.label}
          size="sm"
          variant={i === 0 ? "primary" : "ghost"}
          onClick={() => {
            onDismiss();
            a.run();
          }}
        >
          {a.label}
        </Button>
      ))}
      <IconButton icon={<CloseIcon />} label="Dismiss" size="sm" onClick={onDismiss} />
    </div>
  );
}

/**
 * The polite live region that holds the toasts, bottom right above the status bar. `inline` lays
 * the stack out where it is written and drops the live region (the showcase's samples).
 */
export function ToastStack({
  children,
  inline = false,
  onPointerEnter,
  onPointerLeave,
}: {
  children: ReactNode;
  inline?: boolean;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
}) {
  return (
    <section
      className={inline ? "k-toasts k-toasts--inline" : "k-toasts"}
      aria-label={inline ? "Sample notifications" : "Notifications"}
      aria-live={inline ? "off" : "polite"}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      {children}
    </section>
  );
}
