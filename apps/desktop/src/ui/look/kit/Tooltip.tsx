/**
 * Tooltip: a short label for a control, shown on hover (after a short delay) and at once on
 * keyboard focus. With a shortcut it reads "Title (Shortcut)", e.g. "Play (Space)". Escape hides
 * it. Placed below the control, or above when there is no room, and kept inside the window.
 * `placement="side"` (a menu item's hint) puts it beside the control instead, to the right, or to
 * the left when there is no room, so it covers none of the items around it; its anchor is a block
 * then, and the text may hold line breaks ("\n").
 * The bubble is rendered into `document.body` (a portal), so a transformed or clipping ancestor of
 * the control (Dockview's tab strip, a sliding group) can neither clip it nor move it. Inside an
 * open modal dialog it goes into the dialog instead: the dialog is in the browser's top layer,
 * above everything in `body`.
 */
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const HOVER_DELAY_MS = 450;
const GAP = 6;

/** The tooltip's text: "Title (Shortcut)", or just the title. */
export function tooltipText(title: string, shortcut?: string): string {
  return shortcut ? `${title} (${shortcut})` : title;
}

export interface TooltipProps {
  title: string;
  shortcut?: string | undefined;
  placement?: "below" | "side";
  children: ReactNode;
}

export function Tooltip({ title, shortcut, placement = "below", children }: TooltipProps) {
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
    if (placement === "side") {
      const right = a.right + GAP + t.width <= window.innerWidth - GAP;
      setPos({
        left: right ? a.right + GAP : Math.max(GAP, a.left - GAP - t.width),
        top: Math.max(GAP, Math.min(a.top, window.innerHeight - t.height - GAP)),
      });
      return;
    }
    const below = a.bottom + GAP + t.height <= window.innerHeight;
    const top = below ? a.bottom + GAP : a.top - GAP - t.height;
    const left = Math.min(
      Math.max(GAP, a.left + a.width / 2 - t.width / 2),
      window.innerWidth - t.width - GAP,
    );
    setPos({ left, top });
  }, [open, placement]);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it listens to events bubbling up from the control it wraps
    <span
      ref={anchor}
      className={placement === "side" ? "k-tip-anchor k-tip-anchor--side" : "k-tip-anchor"}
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
      {open &&
        createPortal(
          <div
            ref={tip}
            id={id}
            role="tooltip"
            className={placement === "side" ? "k-tip k-tip--side" : "k-tip"}
            style={
              pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: "hidden" }
            }
          >
            {tooltipText(title, shortcut)}
          </div>,
          anchor.current?.closest("dialog[open]") ?? document.body,
        )}
    </span>
  );
}
