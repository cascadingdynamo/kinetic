import { useLayoutEffect, useRef, useState } from "react";

import { hostWindow } from "../../look/kit/host-window.js";

const wide = { detail: true, tools: true, readout: true, time: true, ends: true, steps: true };
const lean = { ...wide, detail: false };
const noEnds = { ...lean, ends: false };
const playOnly = { ...noEnds, steps: false };
const folded = { ...wide, tools: false };
const compact = { ...folded, detail: false, readout: false };
const short = { ...compact, ends: false };
const steps = { ...short, time: false };
const tiny = { ...steps, steps: false };

/** Whole groups only. Keep the time and steps longer than the jumps to either end. */
function fitTransport(
  room: number,
  play: number,
  pair: number,
  time: number,
  frame: number,
  readout: number,
  tools: number,
  more: number,
  toolsGap: number,
) {
  const controls = play + 2 * pair;
  if (room >= controls + readout + tools) return wide;
  if (room >= controls + frame + tools) return lean;
  // Keep the choosers and toggles directly accessible in the default dock.
  // With one more cut, all four move together and the step buttons fit again.
  const side = frame + tools + toolsGap + more;
  if (room >= play + pair + side) return noEnds;
  if (room >= play + side) return playOnly;
  if (room >= controls + readout + more) return folded;
  if (room >= controls + time + more) return compact;
  if (room >= play + pair + time + more) return short;
  if (room >= play + pair + more) return steps;
  return tiny;
}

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

      const next = fitTransport(
        width(el),
        measure("[data-transport=toggle]"),
        2 * (measure("[data-transport=start]") + gap(controls)),
        margin + clock,
        frame,
        frame + measure(".k-timecode-total") + measure(".k-transport-speed") + gap(left),
        measure(".k-transport-options"),
        measure(".k-transport-more"),
        gap(part(".k-transport-tools")),
      );
      if (next === fit) return;
      follow.current = el.contains(el.ownerDocument.activeElement);
      setFit(next);
    };
    const observer = new win.ResizeObserver(update);
    for (const node of el.querySelectorAll(
      ".k-timecode-room, .k-timecode-num, .k-timecode-total, .k-transport-speed, .k-transport-options, .k-transport-more, [data-transport]",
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
    el.querySelector<HTMLElement>(
      fit.tools && fit.ends ? "[data-transport=toggle]" : ".k-transport-more button",
    )?.focus();
  }, [fit]);
  return { row, fit };
}
