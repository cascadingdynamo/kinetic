/** Kbd: a keyboard shortcut as it is shown beside a command ("Ctrl+K"). The text is already formatted. */
import type { ReactNode } from "react";

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return <kbd className={["k-kbd", className].filter(Boolean).join(" ")}>{children}</kbd>;
}
