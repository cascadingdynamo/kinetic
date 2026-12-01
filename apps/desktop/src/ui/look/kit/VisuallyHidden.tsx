/**
 * VisuallyHidden: words for assistive technology that take no room on screen. `Announce` is a
 * live region made of them: it is always on the page, so a screen reader notices when its text
 * changes (a region added together with its text is often missed).
 */
import type { ReactNode } from "react";

export function VisuallyHidden({ children }: { children: ReactNode }) {
  return <span className="k-visually-hidden">{children}</span>;
}

/** A polite live region (`role="status"`), or an assertive one (`role="alert"`) when `urgent`. */
export function Announce({ children, urgent = false }: { children: ReactNode; urgent?: boolean }) {
  return (
    <span className="k-visually-hidden" role={urgent ? "alert" : "status"}>
      {children}
    </span>
  );
}
