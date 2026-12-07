/**
 * Where a floating bubble (a tooltip, a field's error tip) goes beside its anchor, kept there
 * while it shows. The bubble is a portal placed in window coordinates, so it is placed again
 * whenever its anchor can have moved without a render: a scroll in any scroll container (one
 * capturing listener on the anchor's own window sees them all), that window's resize, and a size change of the
 * anchor or the bubble. At most once a frame. The kit's floating bubbles all use it (Tooltip,
 * `errorTip`), so none is left behind where its anchor was.
 *
 * A bubble whose anchor is scrolled wholly out of what its scroll containers show (a palette row
 * scrolled out of the list, a field scrolled out of a panel) is `hidden`: drawn with `visibility:
 * hidden`, so it does not float over other content and nothing moves. An anchor only partly
 * clipped keeps its bubble.
 */
import { type RefObject, useLayoutEffect, useState } from "react";
import { hostWindow } from "./host-window.js";

export type Placement = "below" | "side";
/** Where the bubble goes; `hidden` while its anchor is clipped out of view. */
export type At = { left: number; top: number; hidden: boolean };
type Box = { left: number; top: number; right: number; bottom: number };

const GAP = 6;

/** Where a floating tip goes: below `a`, or above when there is no room, inside `view` (the
    anchor's own window). `side`: beside `a`, to the right, or to the left when there is no room. */
export function placeTip(
  a: DOMRect,
  t: DOMRect,
  view: Pick<Window, "innerWidth" | "innerHeight">,
  placement: Placement = "below",
): { left: number; top: number } {
  if (placement === "side") {
    const right = a.right + GAP + t.width <= view.innerWidth - GAP;
    return {
      left: right ? a.right + GAP : Math.max(GAP, a.left - GAP - t.width),
      top: Math.max(GAP, Math.min(a.top, view.innerHeight - t.height - GAP)),
    };
  }
  const below = a.bottom + GAP + t.height <= view.innerHeight;
  const top = below ? a.bottom + GAP : a.top - GAP - t.height;
  const left = Math.min(
    Math.max(GAP, a.left + a.width / 2 - t.width / 2),
    view.innerWidth - t.width - GAP,
  );
  return { left, top };
}

/**
 * The elements that clip `el` (an `overflow` other than visible), nearest first. The walk ends at
 * an element in the top layer (a modal dialog, an open popover) or a fixed one: what holds it in
 * the page does not clip it.
 */
export function clippingAncestors(el: Element): Element[] {
  const out: Element[] = [];
  for (let p = el.parentElement; p; p = p.parentElement) {
    const s = hostWindow(p).getComputedStyle(p);
    if (s.overflowX !== "visible" || s.overflowY !== "visible") out.push(p);
    if (escapesClipping(p, s)) break;
  }
  return out;
}

/** Whether nothing above `el` clips it: it is in the top layer, or placed against the window. */
function escapesClipping(el: Element, s: CSSStyleDeclaration): boolean {
  if (s.position === "fixed") return true;
  try {
    return el.matches(":modal, :popover-open");
  } catch {
    return el.matches("dialog[open]");
  }
}

/** The area of `el` its content shows (inside its borders and scroll bars), in window coordinates. */
function shownArea(el: Element): Box {
  const r = el.getBoundingClientRect();
  const left = r.left + el.clientLeft;
  const top = r.top + el.clientTop;
  return { left, top, right: left + el.clientWidth, bottom: top + el.clientHeight };
}

/** Whether `a` lies wholly outside the area all of `areas` show (touching an edge is outside). */
export function clippedOut(a: Box, areas: readonly Box[]): boolean {
  return areas.some(
    (c) => a.bottom <= c.top || a.top >= c.bottom || a.right <= c.left || a.left >= c.right,
  );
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
    // the anchor's own window: its size, its scrolls, its frames (ADR 0016)
    const win = hostWindow(anchor.current);
    // found once: what clips the anchor does not change while the bubble shows
    const clips = anchor.current ? clippingAncestors(anchor.current) : [];
    const place = () => {
      const a = anchor.current;
      const b = bubble.current;
      if (!a || !b) return;
      const ar = a.getBoundingClientRect();
      const next = {
        ...placeTip(ar, b.getBoundingClientRect(), win, placement),
        hidden: clippedOut(ar, clips.map(shownArea)),
      };
      setAt((was) =>
        was && was.left === next.left && was.top === next.top && was.hidden === next.hidden
          ? was
          : next,
      );
    };
    place();
    let frame = 0;
    const soon = () => {
      if (frame) return;
      frame = win.requestAnimationFrame(() => {
        frame = 0;
        place();
      });
    };
    win.addEventListener("scroll", soon, { capture: true, passive: true });
    win.addEventListener("resize", soon);
    const observer =
      typeof win.ResizeObserver === "undefined" ? undefined : new win.ResizeObserver(soon);
    if (anchor.current) observer?.observe(anchor.current);
    if (bubble.current) observer?.observe(bubble.current);
    return () => {
      win.cancelAnimationFrame(frame);
      win.removeEventListener("scroll", soon, { capture: true });
      win.removeEventListener("resize", soon);
      observer?.disconnect();
    };
  }, [active, placement, anchor, bubble]);
  return active ? at : null;
}

/** A bubble's inline style from `useAnchored`: placed, or hidden (unmeasured or clipped). */
export function anchoredStyle(at: At | null): {
  left: number;
  top: number;
  visibility?: "hidden";
} {
  if (!at) return { left: 0, top: 0, visibility: "hidden" };
  return at.hidden
    ? { left: at.left, top: at.top, visibility: "hidden" }
    : { left: at.left, top: at.top };
}
