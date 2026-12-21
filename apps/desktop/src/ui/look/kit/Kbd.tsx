/**
 * Kbd: a keyboard shortcut as it is shown beside a command ("Ctrl+K"). The text is already
 * formatted. `cap` draws one key as a bordered key cap (KeyCaps, a Menu row's keys).
 */
import type { ReactNode } from "react";

export function Kbd({
  children,
  className,
  cap,
  inControl,
}: {
  children: ReactNode;
  className?: string;
  cap?: boolean;
  /** The control already exposes this key through aria-keyshortcuts. */
  inControl?: boolean;
}) {
  return (
    <kbd
      className={["k-kbd", cap && "k-kbd--cap", className].filter(Boolean).join(" ")}
      aria-hidden={inControl}
    >
      {children}
    </kbd>
  );
}
