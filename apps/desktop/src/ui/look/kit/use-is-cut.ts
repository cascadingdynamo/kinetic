/**
 * Whether the element in `ref` is cut (its content wider than its box: a one-line text that ends
 * in an ellipsis or a fade). Measured after a render when `deps` change or the element is a new
 * one, when the element's size changes (a resized window, a narrower column, a dialog that was
 * hidden and now shows) and when the fonts finish loading (a late web font changes the text's
 * width). The kit's cut titles and labels all use it: SegmentedControl, Notice `cutTip`, a
 * settings row label, MenuRow's name, the palette's action line.
 *
 * Cut text that fades its end instead of an ellipsis says so with `cutFade(cut)`: kit.css fades
 * `[data-cut-fade="cut"]` only (`--k-fade-end`, a mask, so no box changes size), the one rule
 * that uses that mask (a unit test checks), so text that fits is never faded.
 */

import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { hostWindow, isNode } from "./host-window.js";

/** The two widths the measure reads (an element's). */
export interface CutBox {
  scrollWidth: number;
  clientWidth: number;
}

/** Makes the resize observer for `el` (its own window's `ResizeObserver`, so that window's frames
    service it; a test passes its own). */
type Observe = (
  changed: () => void,
  el: CutBox,
) => { observe(el: CutBox): void; disconnect(): void } | undefined;

const resizeObserver: Observe = (changed, el) => {
  const Observer = isNode(el) ? hostWindow(el).ResizeObserver : undefined;
  return Observer ? new Observer(changed) : undefined;
};

/**
 * The one cut measure, free of React: watches one element at a time (measured as it comes and
 * whenever its size changes) and tells `changed` when it turns cut or whole. `measure()` measures
 * again (after a render that changed the text, when the fonts load).
 */
class CutMeasure {
  cut = false;
  private el: CutBox | null = null;
  private observer: ReturnType<Observe>;

  constructor(
    private readonly changed: (cut: boolean) => void,
    private readonly observe: Observe = resizeObserver,
  ) {}

  /** Watches `el` (nothing when it is the one watched already). */
  watch(el: CutBox | null): void {
    if (el === this.el) return;
    this.observer?.disconnect();
    this.observer = undefined;
    this.el = el;
    this.measure();
    if (!el) return;
    this.observer = this.observe(() => this.measure(), el);
    this.observer?.observe(el);
  }

  measure(): void {
    const el = this.el;
    const now = !!el && el.scrollWidth > el.clientWidth;
    if (now === this.cut) return;
    this.cut = now;
    this.changed(now);
  }

  /** Lets go of the element. */
  stop(): void {
    this.observer?.disconnect();
    this.observer = undefined;
    this.el = null;
  }
}

/** A cut measure telling `changed` when the element it watches turns cut or whole (`useIsCut`'s;
    exported for its unit test, which passes its own `observe`). */
export function cutMeasure(changed: (cut: boolean) => void, observe?: Observe): CutMeasure {
  return new CutMeasure(changed, observe);
}

/** The attribute that fades a cut text's end (kit.css `[data-cut-fade="cut"]`): spread it on the
    element `useIsCut` measures. */
export function cutFade(cut: boolean): { "data-cut-fade": "cut" | "whole" } {
  return { "data-cut-fade": cut ? "cut" : "whole" };
}

export function useIsCut(
  ref: RefObject<HTMLElement | null>,
  deps: readonly unknown[] = [],
): boolean {
  const [cut, setCut] = useState(false);
  const measure = useRef<CutMeasure | null>(null);
  measure.current ??= cutMeasure(setCut);
  const m = measure.current;
  // every render: a new element (a wrapper added or taken away) is measured and observed
  useLayoutEffect(() => m.watch(ref.current));
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured when the caller's deps change
  useLayoutEffect(() => m.measure(), deps);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the document is read when the hook mounts; a ref is not a dependency
  useLayoutEffect(() => {
    // the fonts of the document it is drawn in (ADR 0016)
    const fonts = ref.current?.ownerDocument.fonts;
    const again = () => m.measure();
    fonts?.addEventListener("loadingdone", again);
    return () => {
      fonts?.removeEventListener("loadingdone", again);
      m.stop();
    };
  }, [m]);
  return cut;
}
