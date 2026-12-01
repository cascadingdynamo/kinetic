/** EmptyState: what an empty area is for and the action that fills it. */
import type { ReactNode } from "react";

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  body?: ReactNode;
  /** Buttons; the main one first. */
  actions?: ReactNode;
}

export function EmptyState({ icon, title, body, actions }: EmptyStateProps) {
  return (
    <div className="k-empty">
      {icon && (
        <div className="k-empty-icon" aria-hidden="true">
          {icon}
        </div>
      )}
      <h2 className="k-empty-title">{title}</h2>
      {body && <p className="k-empty-body">{body}</p>}
      {actions && <div className="k-empty-actions">{actions}</div>}
    </div>
  );
}
