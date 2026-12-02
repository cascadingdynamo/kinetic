/**
 * Tooltip: a short label for a control, shown on hover (after a short delay) and at once on
 * keyboard focus. With a shortcut it reads "Title (Shortcut)", e.g. "Play (Space)". Escape hides
 * it. Placed below the control, or above when there is no room, and kept inside the window.
 * The control inside is described by the same words (`aria-describedby` on the control, to a
 * hidden copy that is always there). `showOnClick` shows it at once on a click instead of hiding it (a control whose single click
 * does nothing else, such as InlineNumber's readout); `disabled` hides it and keeps it shut.
 */
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

const HOVER_DELAY_MS = 450;
const GAP = 6;
/** What in the wrapped content gets the description: the control, not a decoration around it. */
const FOCUSABLE = "button, [href], input, select, textarea, [tabindex]";

/** The tooltip's text: "Title (Shortcut)", or just the title. */
export function tooltipText(title: string, shortcut?: string): string {
  return shortcut ? `${title} (${shortcut})` : title;
}

export interface TooltipProps {
  title: string;
  shortcut?: string | undefined;
  children: ReactNode;
  showOnClick?: boolean;
  disabled?: boolean;
}

/** Where a floating tip goes: below `a`, or above when there is no room, inside the window. */
export function placeTip(a: DOMRect, t: DOMRect): { left: number; top: number } {
  const below = a.bottom + GAP + t.height <= window.innerHeight;
  const top = below ? a.bottom + GAP : a.top - GAP - t.height;
  const left = Math.min(
    Math.max(GAP, a.left + a.width / 2 - t.width / 2),
    window.innerWidth - t.width - GAP,
  );
  return { left, top };
}

export function Tooltip({ title, shortcut, children, showOnClick, disabled }: TooltipProps) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const off = useRef(disabled === true);
  off.current = disabled === true;

  const show = (delay: number) => {
    clearTimeout(timer.current);
    if (off.current) return;
    timer.current = setTimeout(() => {
      if (!off.current) setOpen(true);
    }, delay);
  };
  const hide = () => {
    clearTimeout(timer.current);
    setOpen(false);
    setPos(null);
  };

  useEffect(() => {
    if (!disabled) return;
    clearTimeout(timer.current);
    setOpen(false);
    setPos(null);
  }, [disabled]);
  useEffect(() => () => clearTimeout(timer.current), []);

  // The control itself is described by the tip's words, always (not only while the tip shows,
  // and not its wrapper), so a screen reader reads them when the control gets focus.
  const descId = `${id}-desc`;
  useLayoutEffect(() => {
    const el = anchor.current?.querySelector(FOCUSABLE) ?? anchor.current?.firstElementChild;
    if (!el) return;
    const now = el.getAttribute("aria-describedby") ?? "";
    if (!now.split(/\s+/).includes(descId))
      el.setAttribute("aria-describedby", `${now} ${descId}`.trim());
  });

  useLayoutEffect(() => {
    if (!open || !anchor.current || !tip.current) return;
    setPos(placeTip(anchor.current.getBoundingClientRect(), tip.current.getBoundingClientRect()));
  }, [open]);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it listens to events bubbling up from the control it wraps
    <span
      ref={anchor}
      className="k-tip-anchor"
      onPointerEnter={() => show(HOVER_DELAY_MS)}
      onPointerLeave={hide}
      onPointerDown={showOnClick ? undefined : hide}
      onClick={showOnClick ? () => show(0) : undefined}
      onFocus={(e) => {
        if ((e.target as Element).matches(":focus-visible")) show(0);
      }}
      onBlur={hide}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) hide();
      }}
    >
      {children}
      <span id={descId} className="k-visually-hidden">
        {tooltipText(title, shortcut)}
      </span>
      {open && (
        <div
          ref={tip}
          id={id}
          role="tooltip"
          aria-hidden="true"
          className="k-tip"
          style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: "hidden" }}
        >
          {tooltipText(title, shortcut)}
        </div>
      )}
    </span>
  );
}
