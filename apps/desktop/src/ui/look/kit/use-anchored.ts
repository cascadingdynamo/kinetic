/**
 * Where a floating bubble (a tooltip, a field's error tip) goes beside its anchor, kept there
 * while it shows. The bubble is a portal placed in window coordinates, so it is placed again
 * whenever its anchor can have moved without a render: a scroll in any scroll container (one
 * capturing listener on the window sees them all), a window resize, and a size change of the
 * anchor or the bubble. At most once a frame. The kit's floating bubbles all use it (Tooltip,
 * `errorTip`), so none is left behind where its anchor was.
 */
import { type RefObject, useLayoutEffect, useState } from "react";

export type Placement = "below" | "side";
export type At = { left: number; top: number };

const GAP = 6;

/** Where a floating tip goes: below `a`, or above when there is no room, inside the window.
    `side`: beside `a`, to the right, or to the left when there is no room. */
export function placeTip(
  a: DOMRect,
  t: DOMRect,
  placement: Placement = "below",
): { left: number; top: number } {
  if (placement === "side") {
    const right = a.right + GAP + t.width <= window.innerWidth - GAP;
    return {
      left: right ? a.right + GAP : Math.max(GAP, a.left - GAP - t.width),
      top: Math.max(GAP, Math.min(a.top, window.innerHeight - t.height - GAP)),
    };
  }
  const below = a.bottom + GAP + t.height <= window.innerHeight;
  const top = below ? a.bottom + GAP : a.top - GAP - t.height;
  const left = Math.min(
    Math.max(GAP, a.left + a.width / 2 - t.width / 2),
    window.innerWidth - t.width - GAP,
  );
  return { left, top };
}

/** The bubble's place while `active`, null before it is measured or while not active. */
export function useAnchored(
  anchor: RefObject<Element | null>,
  bubble: RefObject<Element | null>,
  active: boolean,
  placement: Placement = "below",
): At | null {
  const [at, setAt] = useState<At | null>(null);
  useLayoutEffect(() => {
    if (!active) {
      setAt(null);
      return;
    }
    const place = () => {
      const a = anchor.current;
      const b = bubble.current;
      if (!a || !b) return;
      const next = placeTip(a.getBoundingClientRect(), b.getBoundingClientRect(), placement);
      setAt((was) => (was && was.left === next.left && was.top === next.top ? was : next));
    };
    place();
    let frame = 0;
    const soon = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        place();
      });
    };
    window.addEventListener("scroll", soon, { capture: true, passive: true });
    window.addEventListener("resize", soon);
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(soon);
    if (anchor.current) observer?.observe(anchor.current);
    if (bubble.current) observer?.observe(bubble.current);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", soon, { capture: true });
      window.removeEventListener("resize", soon);
      observer?.disconnect();
    };
  }, [active, placement, anchor, bubble]);
  return active ? at : null;
}
