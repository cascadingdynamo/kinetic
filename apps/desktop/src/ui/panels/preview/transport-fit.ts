import { useLayoutEffect, useRef, useState } from "react";

import { hostWindow } from "../../look/kit/host-window.js";

/** The groups shown in the row; `export`: with its word, as its icon, or in the More menu. */
interface TransportFit {
  mute: boolean;
  detail: boolean;
  tools: boolean;
  readout: boolean;
  time: boolean;
  ends: boolean;
  steps: boolean;
  export: "word" | "icon" | "menu";
}
const wide: TransportFit = {
  mute: true,
  detail: true,
  tools: true,
  readout: true,
  time: true,
  ends: true,
  steps: true,
  export: "word",
};
const lean: TransportFit = { ...wide, detail: false };
const noWord: TransportFit = { ...lean, export: "icon" };
const noEnds: TransportFit = { ...noWord, ends: false };
const noExport: TransportFit = { ...noEnds, export: "menu" };
const toolsOnly: TransportFit = { ...noExport, steps: false };
const folded: TransportFit = { ...wide, tools: false, export: "icon" };
const compact: TransportFit = { ...folded, detail: false, readout: false };
const short: TransportFit = { ...compact, ends: false, export: "menu" };
const steps: TransportFit = { ...short, time: false };
const tiny: TransportFit = { ...steps, steps: false };

/** What the parts of the row need, their gaps included. */
export interface TransportNeeds {
  play: number;
  /** Two buttons: the steps, or the jumps to either end. */
  pair: number;
  time: number;
  frame: number;
  readout: number;
  mute: number;
  tools: number;
  more: number;
  /** Export with its word, and as its icon. */
  word: number;
  icon: number;
}

/** Whole groups only. Keep the time and steps longer than the jumps to either end, and Export in
    the row for as long as the time beside it fits: a newcomer looks for it here. Only from where the
    step buttons no longer fit beside it until the four tools (#378) go does it give way. Mute takes
    the room that is left: nothing gives way to it where More is there to hold it. */
export function fitTransport(room: number, n: TransportNeeds): TransportFit {
  const controls = n.play + 2 * n.pair;
  if (room >= controls + n.readout + n.tools + n.word + n.mute) return wide;
  if (room >= controls + n.frame + n.tools + n.word + n.mute) return lean;
  if (room >= controls + n.frame + n.tools + n.icon + n.mute) return noWord;
  // Keep the choosers and toggles directly accessible in the default dock.
  // With one more cut, all four move together and the step buttons fit again.
  const side = n.frame + n.tools + n.icon + n.more;
  const folds: [need: number, fit: TransportFit][] = [
    [n.play + n.pair + side, noEnds],
    [n.play + n.pair + side - n.icon, noExport],
    [n.play + side - n.icon, toolsOnly],
    [controls + n.readout + n.icon + n.more, folded],
    [controls + n.time + n.icon + n.more, compact],
    [n.play + n.pair + n.time + n.more, short],
    [n.play + n.pair + n.more, steps],
    [n.play + n.more, tiny],
  ];
  const [need, fit] = folds.find(([least]) => room >= least) ?? [n.play + n.more, tiny];
  // the steps' room holds Mute but not the steps: left empty, so Mute doesn't come and go there
  return { ...fit, mute: fit !== toolsOnly && room >= need + n.mute };
}

const same = (a: TransportFit, b: TransportFit) =>
  (Object.keys(a) as (keyof TransportFit)[]).every((k) => a[k] === b[k]);

export function useTransportFit() {
  const row = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(wide);
  const follow = useRef(false);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const win = hostWindow(el);
    const part = (selector: string) => {
      const node = el.querySelector(selector);
      if (!node) throw new Error(`Missing transport element ${selector}`);
      return node;
    };
    const controls = part(".k-transport-controls");

    const width = (part: Element) => part.getBoundingClientRect().width;
    const measure = (selector: string) => width(part(selector));
    const gap = (part: Element) => parseFloat(win.getComputedStyle(part).columnGap);
    const update = () => {
      const margin = 4 * parseFloat(win.getComputedStyle(el).rowGap);
      const clock = measure(".k-timecode-room");
      const left = part(".k-transport-time");
      const frame = margin + clock + gap(left) + measure(".k-timecode-num");

      const between = gap(part(".k-transport-tools"));
      const next = fitTransport(width(el), {
        play: measure("[data-transport=toggle]"),
        pair: 2 * (measure("[data-transport=start]") + gap(controls)),
        time: margin + clock,
        frame,
        readout: frame + measure(".k-timecode-total") + measure(".k-transport-speed") + gap(left),
        mute: between + measure("[data-transport=mute]"),
        tools: measure(".k-transport-options"),
        more: between + measure(".k-transport-more"),
        word: between + measure("[data-export=word]"),
        icon: between + measure("[data-export=icon]"),
      });
      if (same(next, fit)) return;
      follow.current = el.contains(el.ownerDocument.activeElement);
      setFit(next);
    };
    const observer = new win.ResizeObserver(update);
    for (const node of el.querySelectorAll(
      ".k-timecode-room, .k-timecode-num, .k-timecode-total, .k-transport-speed, .k-transport-options, .k-transport-more, [data-transport], [data-export]",
    ))
      observer.observe(node);
    observer.observe(el);
    update();
    return () => observer.disconnect();
  }, [fit]);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el || !follow.current) return;
    follow.current = false;
    const current = el.ownerDocument.activeElement;
    if (
      current &&
      current !== el.ownerDocument.body &&
      current.checkVisibility({ visibilityProperty: true })
    )
      return;
    // Export goes on to its other form, where that is in the row
    const twin =
      current?.closest("[data-export]") &&
      el.querySelector<HTMLElement>("[data-export]:not([data-out]) button");
    const next =
      twin ||
      el.querySelector<HTMLElement>(
        fit.tools && fit.ends ? "[data-transport=toggle]" : ".k-transport-more button",
      );
    next?.focus();
  }, [fit]);
  return { row, fit };
}
