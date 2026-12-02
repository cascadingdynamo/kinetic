/** EmptyState: what an empty area is for and the action that fills it. */
import type { ReactNode } from "react";
import { IconSizeProvider } from "../icons.js";

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  body?: ReactNode;
  /** Buttons; the main one first. */
  actions?: ReactNode;
  /** "bad": the icon in the error tone (a crashed panel). */
  tone?: "default" | "bad";
  /** Fill the area it is in (at least its height), wrapping long words: a crashed panel. */
  fill?: boolean;
}

export function EmptyState({
  icon,
  title,
  body,
  actions,
  tone = "default",
  fill = false,
}: EmptyStateProps) {
  const cls = ["k-empty", tone === "bad" && "k-empty--bad", fill && "k-empty--fill"]
    .filter(Boolean)
    .join(" ");
  return (
    <div className={cls}>
      {icon && (
        <div className="k-empty-icon" aria-hidden="true">
          <IconSizeProvider size="lg">{icon}</IconSizeProvider>
        </div>
      )}
      <h2 className="k-empty-title">{title}</h2>
      {body && <p className="k-empty-body">{body}</p>}
      {actions && <div className="k-empty-actions">{actions}</div>}
    </div>
  );
}
