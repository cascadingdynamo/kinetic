/**
 * Toast: one short message about something that just happened ("project.json reloaded").
 * The tone is a quiet icon badge before the text: "info" (default), "ok", "warn", "bad". Toasts.tsx
 * stacks them.
 * A toast may offer a choice (`actions`, e.g. "Use Compact" / "Don't ask again"), stacked beside
 * the text with the suggested one on top: picking one runs it and dismisses the toast. Such a toast stays until answered or dismissed.
 */
import type { ReactNode } from "react";
import { t } from "../../../shared/strings/index.js";
import { AlertIcon, CheckIcon, CloseIcon, ErrorIcon, InfoIcon } from "../icons.js";
import { Badge, type BadgeTone } from "./Badge.js";
import { Button } from "./Button.js";
import { IconButton } from "./IconButton.js";
import type { Text } from "./text.js";

export type ToastTone = "info" | "ok" | "warn" | "bad";

export interface ToastAction {
  label: Text<"button">;
  run: () => void;
}

export interface ToastProps {
  text: Text<"toast">;
  tone?: ToastTone | undefined;
  /** The first action is the suggested one. */
  actions?: ToastAction[] | undefined;
  onDismiss: () => void;
}

const TONE: Record<ToastTone, { badge: BadgeTone; icon: ReactNode }> = {
  info: { badge: "dim", icon: <InfoIcon /> },
  ok: { badge: "ok", icon: <CheckIcon /> },
  warn: { badge: "warn", icon: <AlertIcon /> },
  bad: { badge: "bad", icon: <ErrorIcon /> },
};

export function Toast({ text, tone = "info", actions, onDismiss }: ToastProps) {
  return (
    <div className={`k-toast k-toast--${tone}`}>
      <span className="k-toast-icon">
        <Badge name={`toast-${tone}`} tone={TONE[tone].badge} icon={TONE[tone].icon} />
      </span>
      <span className="k-toast-text">{text}</span>
      {actions && actions.length > 0 && (
        <span className="k-toast-actions">
          {actions.map((a, i) => (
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
        </span>
      )}
      <IconButton
        icon={<CloseIcon />}
        label={t("kit.toast.dismiss")}
        size="sm"
        tooltip={false}
        onClick={onDismiss}
      />
    </div>
  );
}

/**
 * The polite live region that holds the toasts, bottom right above the status bar. `inline` lays
 * the stack out where it is written and drops the live region (the showcase's samples); `label`
 * names it then (default: "Notifications").
 */
export function ToastStack({
  children,
  label,
  inline = false,
  onPointerEnter,
  onPointerLeave,
}: {
  children: ReactNode;
  label?: Text<"aria">;
  inline?: boolean;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
}) {
  return (
    <section
      className={inline ? "k-toasts k-toasts--inline" : "k-toasts"}
      aria-label={label ?? t("kit.toasts.label")}
      aria-live={inline ? "off" : "polite"}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      {children}
    </section>
  );
}
