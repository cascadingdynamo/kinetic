/**
 * Notice: a visible one-line status in a tone ("Couldn't draw this frame", "Dropping frames").
 * It is a live region: `role="status"`, or `role="alert"` when `urgent`. `live={false}` drops the
 * role for text that is announced elsewhere (one voice per fact). It is the only place besides
 * `Badge` that colours text with a status tone. `truncate` keeps it to one line with an ellipsis
 * (the words stay in `title`). `className` is for placement only. Extra `data-*` attributes
 * (for tests) pass through.
 */
import type { ReactNode } from "react";
import { IconSizeProvider } from "../icons.js";

export type NoticeTone = "info" | "warn" | "bad";

export type NoticeProps = {
  tone: NoticeTone;
  children: ReactNode;
  icon?: ReactNode;
  urgent?: boolean;
  live?: boolean;
  title?: string;
  truncate?: boolean;
  className?: string;
  as?: "p" | "span" | "div";
} & { [K in `data-${string}`]?: string | true };

export function Notice({
  tone,
  children,
  icon,
  urgent = false,
  live = true,
  title,
  truncate = false,
  className,
  as: Tag = "p",
  ...data
}: NoticeProps) {
  const role = live ? (urgent ? "alert" : "status") : undefined;
  const cls = ["k-notice", `k-notice--${tone}`, truncate && "k-notice--truncate", className]
    .filter(Boolean)
    .join(" ");
  return (
    <Tag className={cls} role={role} title={title} {...data}>
      {icon && (
        <span className="k-notice-icon" aria-hidden="true">
          <IconSizeProvider size="sm">{icon}</IconSizeProvider>
        </span>
      )}
      <span className="k-notice-text">{children}</span>
    </Tag>
  );
}
