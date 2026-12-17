/**
 * Scrubber: a time ruler with a playhead (look page option D): the Preview's scrub bar, and the
 * Timeline's ruler. Ticks along the bottom (whole seconds taller), labels on whole seconds in
 * the user's time format (`format`, the `kinetic.editing.timeFormat` setting, given by the
 * caller), the playhead an accent line under a triangle. With `inPoint`, `outPoint` and
 * `onRangeChange`, the range has a bracket at each end and what lies outside it is dimmed.
 *
 * Pointer: a press anywhere on the ruler moves the playhead there and dragging follows the
 * pointer, whole frames only; dragging a bracket moves that end (the in point stays before the
 * out point). Each drag is one gesture: `onGestureStart`, live `onChange` (or `onRangeChange`),
 * then `onGestureEnd(true)` on release. Esc, a lost pointer or the Scrubber going away cancel
 * it: the start value is given back through `onChange` (or `onRangeChange`) and it ends with
 * `onGestureEnd(false)`. A press never takes the focus, so Space after a drag still plays.
 *
 * Keyboard: the ruler and each bracket are sliders in the Tab order (playhead, in, out). Left
 * and Right move a frame; Shift+Left/Right, PageUp and PageDown a second (as the app's
 * Shift+Right; a plain number's Shift is ten); Home and End go to the ends. A key's move is an
 * `onChange` with no gesture around it. Space is not theirs: it plays.
 * Nothing moves as the value, the range or the format changes: the ruler's box is fixed and the
 * ticks don't depend on the labels. With `window` the ruler shows part of the frames at a zoom
 * (the Timeline's ruler, following its Viewport): ticks and labels only where it shows, the
 * playhead and brackets where their frames fall, cut a little past the box's ends (`kit.css`). Not
 * for picking a plain number in a range: that is Slider.
 */

import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { t } from "../../../shared/strings/index.js";
import { formatTime, framesPerSecond, type TimeFormat } from "../../../shared/time-format.js";
import { hostWindow } from "./host-window.js";
import type { Scrub } from "./number-scrub.js";
import { wireScrub } from "./number-scrub.js";
import {
  clampRange,
  frameAtIn,
  labelsClear,
  nearerBracket,
  type RulerWindow,
  rulerMarks,
  scrubberKey,
} from "./scrubber-math.js";
import type { Text } from "./text.js";

export interface ScrubberProps {
  /** How many frames there are: the playhead goes from 0 to frames - 1. */
  frames: number;
  /** The playhead's frame. */
  value: number;
  onChange: (frame: number) => void;
  /** A drag (of the playhead or a bracket) started: one gesture until onGestureEnd. */
  onGestureStart?: () => void;
  /** The drag ended: kept on release (true), or cancelled (false) with the start value back. */
  onGestureEnd?: (committed: boolean) => void;
  inPoint?: number;
  outPoint?: number;
  /** Shows the range's brackets (with inPoint and outPoint); called as an end moves. */
  onRangeChange?: (inPoint: number, outPoint: number) => void;
  /** Where ticks and labels go: "auto" (the default) fits them to the width, the only kind today. */
  ticks?: "auto";
  /** The playhead slider's accessible name. */
  label: Text<"aria">;
  /** Frames per second, for the labels and the whole-second ticks. */
  fps: number;
  /** How the labels write time: the user's setting. */
  format: TimeFormat;
  /** What a screen reader says for a frame (the playhead's and the brackets' values). */
  valueText?: (frame: number) => Text<"aria">;
  /** Part of the frames at a zoom: pixels a frame and frame 0's x in the ruler (the Timeline's
      view). Without it the ruler shows all of them across its width. */
  window?: RulerWindow;
  /** Placement only. */
  className?: string;
}

type Part = "head" | "in" | "out";

export function Scrubber({
  frames,
  value,
  onChange,
  onGestureStart,
  onGestureEnd,
  inPoint,
  outPoint,
  onRangeChange,
  label,
  fps,
  format,
  valueText,
  window: view,
  className,
}: ScrubberProps) {
  const last = Math.max(0, Math.round(frames) - 1);
  const ruler = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState(0);
  const [labelPx, setLabelPx] = useState(0);
  /** A bracket's width in pixels (the token), for keeping labels clear of it. */
  const [handlePx, setHandlePx] = useState(0);
  const [dragging, setDragging] = useState<Part | null>(null);
  /** Cancels a running drag (the Scrubber unmounting mid-drag). */
  const abort = useRef<(() => void) | null>(null);
  const range =
    inPoint !== undefined && outPoint !== undefined && onRangeChange
      ? { inPoint, outPoint }
      : undefined;
  // The newest props, for a drag's handlers (they outlive the render that started them).
  const latest = useRef({ onChange, onRangeChange, onGestureEnd, range, value, last, view });
  latest.current = { onChange, onRangeChange, onGestureEnd, range, value, last, view };

  // The ruler's width: the ticks are laid out for it, before paint, again on every resize.
  useLayoutEffect(() => {
    const el = ruler.current;
    if (!el) return;
    const measure = () => {
      setWidth(el.clientWidth);
      const px = hostWindow(el).getComputedStyle(el).getPropertyValue("--k-scrubber-handle-w");
      setHandlePx(Number.parseFloat(px) || 0);
    };
    measure();
    const ro = new (hostWindow(el).ResizeObserver)(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The widest label's room (its text at the last frame, in the label's own font).
  const widest = formatTime(last, fps, format, "label");
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measured when the widest label changes
  useLayoutEffect(() => {
    const el = probe.current;
    if (!el) return;
    const measure = () => setLabelPx(el.getBoundingClientRect().width);
    measure();
    let live = true;
    void el.ownerDocument.fonts?.ready.then(() => live && measure());
    return () => {
      live = false;
    };
  }, [widest]);

  useEffect(() => () => abort.current?.(), []);

  const second = framesPerSecond(fps);
  const marks = rulerMarks({ last, fps, width, labelPx, window: view });
  /** A frame's place along the ruler, 0..1 inside it (outside it past its ends, when zoomed). */
  const along = (frame: number): number =>
    view
      ? width > 0
        ? (view.offset + frame * view.scale) / width
        : 0
      : last > 0
        ? frame / last
        : 0;
  /** As a custom property (no length in a style). */
  const at = (frame: number) => ({ "--k-at": along(frame) }) as CSSProperties;
  const majors = new Set(marks.major);
  // Labels a bracket would sit on are hidden in place (never removed: no moves). Each label's own
  // width is its characters' share of the widest label's (tabular figures); the playhead never
  // hides one.
  const charPx = widest.length > 0 ? labelPx / widest.length : 0;
  const clear = new Set(
    labelsClear({
      labels: marks.labels,
      last,
      width,
      widthOf: (f) => formatTime(f, fps, format, "label").length * charPx,
      handleW: handlePx,
      inPoint: range?.inPoint,
      outPoint: range?.outPoint,
      window: view,
    }),
  );

  const drag = (e: ReactPointerEvent<HTMLElement>, target: Part) => {
    if (e.button !== 0 || abort.current) return;
    // No focus on a press: Space after a drag still plays (the owner's Space rule).
    e.preventDefault();
    e.stopPropagation();
    const box = ruler.current?.getBoundingClientRect();
    if (!box) return;
    const start = { value: latest.current.value, range: latest.current.range };
    let value = start.value;
    let r = start.range;
    // The window the drag reads frames through: the ruler's own, or all of the frames.
    const win = (): RulerWindow =>
      latest.current.view ?? { scale: last > 0 ? box.width / last : 0, offset: 0 };
    const part = target !== "head" && r ? nearerBracket(e.clientX - box.left, r, win()) : target;
    // A bracket keeps where it was grabbed: the press is up to its grab area away from its end.
    const end = part === "in" ? r?.inPoint : part === "out" ? r?.outPoint : undefined;
    const grab = end === undefined ? 0 : e.clientX - (box.left + win().offset + end * win().scale);
    const move = (x: number) => {
      const frame = frameAtIn(x - grab, box.left, last, win());
      if (part === "head") {
        if (frame === value) return;
        value = frame;
        latest.current.onChange(frame);
      } else if (r) {
        const next = clampRange(part, frame, r, last);
        if (next.inPoint === r.inPoint && next.outPoint === r.outPoint) return;
        r = next;
        latest.current.onRangeChange?.(next.inPoint, next.outPoint);
      }
    };
    // Ends once, however it ends: a move, release or Esc after that reaches nothing.
    let done = false;
    const finish = (committed: boolean) => {
      done = true;
      abort.current = null;
      setDragging(null);
      latest.current.onGestureEnd?.(committed);
    };
    const scrub: Scrub = {
      started: true,
      move: (x) => {
        if (!done) move(x);
      },
      end: () => {
        if (!done) finish(true);
      },
      cancel: () => {
        if (done) return;
        if (part === "head" && value !== start.value) latest.current.onChange(start.value);
        if (part !== "head" && start.range && r !== start.range)
          latest.current.onRangeChange?.(start.range.inPoint, start.range.outPoint);
        finish(false);
      },
    };
    setDragging(part);
    onGestureStart?.();
    if (part === "head") move(e.clientX);
    abort.current = wireScrub({
      target: e.currentTarget,
      scrub,
      pointerId: e.pointerId,
    });
  };

  const keyOn = (part: Part) => (e: ReactKeyboardEvent<HTMLElement>) => {
    if (part === "head") {
      const n = scrubberKey(e.key, e, value, 0, last, second);
      if (n === undefined) return;
      e.preventDefault();
      if (n !== value) onChange(n);
      return;
    }
    if (!range) return;
    const from = part === "in" ? range.inPoint : range.outPoint;
    const [min, max] = part === "in" ? [0, range.outPoint - 1] : [range.inPoint + 1, last];
    const n = scrubberKey(e.key, e, from, min, max, second);
    if (n === undefined) return;
    e.preventDefault();
    if (n === from) return;
    const next = clampRange(part, n, range, last);
    onRangeChange?.(next.inPoint, next.outPoint);
  };

  const text = (frame: number) => valueText?.(frame);
  const style = {
    "--k-scrubber-value": along(value),
    ...(range
      ? {
          "--k-scrubber-in": along(range.inPoint),
          "--k-scrubber-out": along(range.outPoint),
        }
      : {}),
  } as CSSProperties;
  const cls = `k-scrubber${view ? " k-scrubber--window" : ""}${dragging ? " k-scrubber--dragging" : ""}${className ? ` ${className}` : ""}`;

  return (
    <div className={cls} style={style}>
      <div
        ref={ruler}
        className="k-scrubber-ruler"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={value}
        aria-valuetext={text(value)}
        onPointerDown={(e) => drag(e, "head")}
        onKeyDown={keyOn("head")}
      >
        <span className="k-scrubber-marks" aria-hidden="true">
          {marks.minor.map((f) => (
            <span
              key={f}
              className={
                majors.has(f) ? "k-scrubber-tick k-scrubber-tick--major" : "k-scrubber-tick"
              }
              style={at(f)}
            />
          ))}
          {marks.labels.map((f) => (
            <span
              key={`l${f}`}
              className={
                clear.has(f) ? "k-scrubber-label" : "k-scrubber-label k-scrubber-label--under"
              }
              style={at(f)}
            >
              {formatTime(f, fps, format, "label")}
            </span>
          ))}
          <span ref={probe} className="k-scrubber-label k-scrubber-probe">
            {widest}
          </span>
        </span>
        {range && (
          <>
            <span className="k-scrubber-shade k-scrubber-shade--before" aria-hidden="true" />
            <span className="k-scrubber-shade k-scrubber-shade--after" aria-hidden="true" />
          </>
        )}
        <span className="k-scrubber-head" aria-hidden="true" />
      </div>
      {range && (
        <>
          <span
            className="k-scrubber-handle k-scrubber-handle--in"
            role="slider"
            tabIndex={0}
            aria-label={t("kit.scrubber.in")}
            aria-valuemin={0}
            aria-valuemax={Math.max(0, range.outPoint - 1)}
            aria-valuenow={range.inPoint}
            aria-valuetext={text(range.inPoint)}
            onPointerDown={(e) => drag(e, "in")}
            onKeyDown={keyOn("in")}
          />
          <span
            className="k-scrubber-handle k-scrubber-handle--out"
            role="slider"
            tabIndex={0}
            aria-label={t("kit.scrubber.out")}
            aria-valuemin={Math.min(last, range.inPoint + 1)}
            aria-valuemax={last}
            aria-valuenow={range.outPoint}
            aria-valuetext={text(range.outPoint)}
            onPointerDown={(e) => drag(e, "out")}
            onKeyDown={keyOn("out")}
          />
        </>
      )}
    </div>
  );
}
