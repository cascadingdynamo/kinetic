/**
 * Whether the element in `ref` is cut (its content wider than its box: a one-line text that ends
 * in an ellipsis). Measured after a render when `deps` change or the element is a new one, when
 * the element's size changes (a resized window, a narrower column, a dialog that was hidden and
 * now shows) and when the fonts finish loading (a late web font changes the text's width). The
 * kit's cut titles and labels all use it: SegmentedControl, Notice `cutTip`, a settings row label.
 */
import { type RefObject, useLayoutEffect, useRef, useState } from "react";

export function useIsCut(
  ref: RefObject<HTMLElement | null>,
  deps: readonly unknown[] = [],
): boolean {
  const [cut, setCut] = useState(false);
  const measure = useRef(() => {});
  measure.current = () => {
    const el = ref.current;
    const now = !!el && el.scrollWidth > el.clientWidth;
    setCut((was) => (was === now ? was : now));
  };
  // the element observed now, and its observer
  const seen = useRef<{ el: HTMLElement | null; observer?: ResizeObserver }>({ el: null });
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured when the caller's deps change
  useLayoutEffect(() => measure.current(), deps);
  // every render: a new element (a wrapper added or taken away) is measured and observed
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === seen.current.el) return;
    seen.current.observer?.disconnect();
    seen.current = { el };
    measure.current();
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measure.current());
    observer.observe(el);
    seen.current.observer = observer;
  });
  useLayoutEffect(() => {
    const fonts = typeof document === "undefined" ? undefined : document.fonts;
    const again = () => measure.current();
    fonts?.addEventListener("loadingdone", again);
    return () => {
      fonts?.removeEventListener("loadingdone", again);
      seen.current.observer?.disconnect();
      seen.current = { el: null };
    };
  }, []);
  return cut;
}
