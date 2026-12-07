/**
 * Keeps every scroller inside a panel where the reader left it when its tab is hidden and shown
 * again. The dock detaches a hidden tab's content from the page, and a detached element forgets
 * its scroll position (it reads 0, and a scroll event that arrives late reads 0 everywhere). So
 * the panel host remembers each scroller's place:
 * - from its scroll events, but only while it is attached and laid out;
 * - and once more just before the dock detaches the host (`beforeDetach`), so a scroll in the
 *   same frame as the tab switch is not lost;
 * then puts every place back when the host is attached again (`restore`).
 *
 * This works for every panel, built-in or from an extension, with no code in the panel. A
 * console-like scroller that should keep following new content marks itself
 * `data-keep-scroll="end"`: if it was at the end when hidden, it goes back to the (new) end.
 */
import { hostWindow, isElement, isHTMLElement } from "../look/kit/host-window.js";

/** Within this many pixels of the end counts as "at the end". */
const AT_END = 8;

interface Place {
  top: number;
  left: number;
  atEnd: boolean;
}

const laidOut = (el: Element): boolean => el.isConnected && el.clientHeight > 0;

const placeOf = (el: Element): Place => ({
  top: el.scrollTop,
  left: el.scrollLeft,
  atEnd: el.scrollHeight - el.scrollTop - el.clientHeight <= AT_END,
});

export interface ScrollKeeper {
  /** Call just before the host leaves the page. */
  beforeDetach(): void;
  /** Call just after the host is back in the page. */
  restore(): void;
  dispose(): void;
}

export function keepScroll(host: HTMLElement): ScrollKeeper {
  const places = new Map<Element, Place>();
  let frame = 0;
  /** The window `frame` was asked of (a frame is cancelled where it was asked). */
  let frameWin: Window | null = null;
  const cancelFrame = () => {
    frameWin?.cancelAnimationFrame(frame);
    frame = 0;
  };

  const remember = (el: Element) => {
    if (!laidOut(el) || !host.contains(el)) return;
    if (el.scrollTop === 0 && el.scrollLeft === 0) places.delete(el);
    else places.set(el, placeOf(el));
  };
  const onScroll = (e: Event) => {
    if (isElement(e.target)) remember(e.target);
  };
  host.addEventListener("scroll", onScroll, { capture: true, passive: true });

  /** Puts each place back; true when every one took (the host may not be laid out yet). */
  const apply = (): boolean => {
    let done = true;
    for (const [el, p] of places) {
      if (!host.contains(el)) {
        places.delete(el);
        continue;
      }
      if (!laidOut(el)) {
        done = false;
        continue;
      }
      const end = p.atEnd && isHTMLElement(el) && el.dataset.keepScroll === "end";
      const top = end ? el.scrollHeight : p.top;
      if (el.scrollTop !== top) el.scrollTop = top;
      if (el.scrollLeft !== p.left) el.scrollLeft = p.left;
      // Clamped: the content is shorter than the place (not laid out yet, or it shrank).
      if (!end && el.scrollTop !== p.top) done = false;
    }
    return done;
  };

  return {
    beforeDetach() {
      if (!host.isConnected) return;
      for (const el of host.querySelectorAll("*")) {
        if (el.scrollTop !== 0 || el.scrollLeft !== 0) places.set(el, placeOf(el));
        else if (laidOut(el)) places.delete(el);
      }
    },
    restore() {
      // the frames of the window the host is in now (it moves with its panel: ADR 0016)
      cancelFrame();
      const win = hostWindow(host);
      frameWin = win;
      if (apply()) return;
      // Not laid out yet: try again on the next few frames, unless the reader scrolls first.
      let tries = 3;
      const again = () => {
        if (apply() || --tries === 0) return;
        frame = win.requestAnimationFrame(again);
      };
      frame = win.requestAnimationFrame(again);
    },
    dispose() {
      cancelFrame();
      host.removeEventListener("scroll", onScroll, { capture: true });
      places.clear();
    },
  };
}
