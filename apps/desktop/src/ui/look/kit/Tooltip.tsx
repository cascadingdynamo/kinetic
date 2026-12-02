/**
 * Tooltip: a short label for a control, shown on hover (after a short delay) and at once on
 * keyboard focus. With a shortcut it reads "Title (Shortcut)", e.g. "Play (Space)". Escape hides
 * it. Placed below the control, or above when there is no room, and kept inside the window.
 */
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";

const HOVER_DELAY_MS = 450;
const GAP = 6;

/** The tooltip's text: "Title (Shortcut)", or just the title. */
export function tooltipText(title: string, shortcut?: string): string {
  return shortcut ? `${title} (${shortcut})` : title;
}

export interface TooltipProps {
  title: string;
  shortcut?: string | undefined;
  /** The anchor stretches to its parent's height (a control in the status bar). */
  stretch?: boolean;
  children: ReactNode;
}

export function Tooltip({ title, shortcut, stretch = false, children }: TooltipProps) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const show = (delay: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(true), delay);
  };
  const hide = () => {
    clearTimeout(timer.current);
    setOpen(false);
    setPos(null);
  };

  useLayoutEffect(() => {
    if (!open || !anchor.current || !tip.current) return;
    const a = anchor.current.getBoundingClientRect();
    const t = tip.current.getBoundingClientRect();
    const below = a.bottom + GAP + t.height <= window.innerHeight;
    const top = below ? a.bottom + GAP : a.top - GAP - t.height;
    const left = Math.min(
      Math.max(GAP, a.left + a.width / 2 - t.width / 2),
      window.innerWidth - t.width - GAP,
    );
    setPos({ left, top });
  }, [open]);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it listens to events bubbling up from the control it wraps
    <span
      ref={anchor}
      className={stretch ? "k-tip-anchor k-tip-anchor--stretch" : "k-tip-anchor"}
      aria-describedby={open ? id : undefined}
      onPointerEnter={() => show(HOVER_DELAY_MS)}
      onPointerLeave={hide}
      onPointerDown={hide}
      onFocus={(e) => {
        if ((e.target as Element).matches(":focus-visible")) show(0);
      }}
      onBlur={hide}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) hide();
      }}
    >
      {children}
      {open && (
        <div
          ref={tip}
          id={id}
          role="tooltip"
          className="k-tip"
          style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: "hidden" }}
        >
          {tooltipText(title, shortcut)}
        </div>
      )}
    </span>
  );
}
