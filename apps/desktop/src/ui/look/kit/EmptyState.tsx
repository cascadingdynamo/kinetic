/**
 * EmptyState: what an empty area is for and the action that fills it. `title` (2 to 4 words) and
 * `hint` (one sentence) are text of their slots; `children` go under the title in the hint's place
 * for more than words (a crashed panel's error, as a `Notice`).
 */
import type { ReactNode } from "react";
import { CheckIcon, IconSizeProvider } from "../icons.js";
import type { Text } from "./text.js";

export interface EmptyStateProps {
  icon?: ReactNode;
  title: Text<"emptyTitle">;
  hint?: Text<"emptyHint">;
  /** Shown where the hint goes, for more than words (a crashed panel's error notice). */
  children?: ReactNode;
  /** Buttons; the main one first. */
  actions?: ReactNode;
  /** "bad": the icon in the error tone (a crashed panel). "ok": the icon in the ok tone, a check mark unless `icon` says otherwise (nothing is wrong). */
  tone?: "default" | "bad" | "ok";
  /** Fill the area it is in (at least its height), wrapping long words: a crashed panel. */
  fill?: boolean;
}

export function EmptyState({
  icon,
  title,
  hint,
  children,
  actions,
  tone = "default",
  fill = false,
}: EmptyStateProps) {
  const cls = [
    "k-empty",
    tone === "bad" && "k-empty--bad",
    tone === "ok" && "k-empty--ok",
    fill && "k-empty--fill",
  ]
    .filter(Boolean)
    .join(" ");
  const shown = icon ?? (tone === "ok" ? <CheckIcon /> : undefined);
  return (
    <div className={cls}>
      {shown && (
        <div className="k-empty-icon" aria-hidden="true">
          <IconSizeProvider size="lg">{shown}</IconSizeProvider>
        </div>
      )}
      <h2 className="k-empty-title">{title}</h2>
      {hint && <p className="k-empty-body">{hint}</p>}
      {children && <div className="k-empty-body">{children}</div>}
      {actions && <div className="k-empty-actions">{actions}</div>}
    </div>
  );
}
