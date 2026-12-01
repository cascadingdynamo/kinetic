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
}

export function EmptyState({ icon, title, body, actions, tone = "default" }: EmptyStateProps) {
  return (
    <div className={tone === "bad" ? "k-empty k-empty--bad" : "k-empty"}>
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
