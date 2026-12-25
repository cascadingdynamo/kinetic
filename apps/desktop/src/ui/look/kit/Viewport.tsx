/**
 * The kit Viewport: pan and zoom over content bigger or smaller than its box, shared by the
 * Preview (axis "xy") and, later, the Timeline (axis "x"). `useViewport` turns the caller's view
 * (a scale and a pan) and the gestures into an offset; `<Viewport>` is the surface that takes the
 * gestures and places its children at that offset (the children size themselves at the scale).
 *
 * The view is the caller's, always (controlled): `scale` (a number, or "fit": follow the box) with
 * `onScale`, and `center`, the content point at the box's centre (null: the content's centre, so
 * a pan survives a resize) with `onCenter`. The Preview keeps both in the store.
 *
 * Gestures (the owner's wheel rule, 2026-12-03): Ctrl+wheel and a trackpad pinch (Chromium sends
 * it as a Ctrl+wheel) zoom around the pointer; a plain wheel or two-finger scroll pans (Shift+wheel
 * sideways); the middle button drags to pan, and so does the left one (touch, pen) where the caller
 * turns `leftDrag` on; two touch fingers pinch and pan at once. A drag is one gesture through
 * `wireScrub`: Esc, a lost pointer or unmounting put the view back where the drag started; a new
 * `unit` ends it (and a pinch) where the view is. An inner part keeps a press (and a double-click)
 * for itself by handling it first (preventDefault) or by sitting inside `[data-viewport-nodrag]`.
 *
 * No keys: the caller's commands call `zoomBy` and `stepBy` (the command registry holds the keys),
 * and Space is never taken (the owner's Space rule: no Space-drag pan). Fit leaves
 * `--k-viewport-pad` around the content, read with the box's size (on mount and on resize); on
 * axis x it fits edge to edge, where the pan limits hold a bigger content, so leaving Fit moves
 * nothing.
 */

import {
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { hostWindow, useHostWindow } from "./host-window.js";
import { wireScrub } from "./number-scrub.js";
import type { Text } from "./text.js";
import {
  type Axis,
  canPan,
  clampView,
  fitScale as fitScaleOf,
  fitView,
  type PinchStart,
  type Point,
  panRoom,
  panView,
  pinchView,
  pressPans,
  type Size,
  stepView,
  type View,
  viewAt,
  viewChange,
  wheelIntent,
  zoomView,
} from "./viewport-math.js";

export interface ViewportOptions {
  /** "xy" zooms and pans both ways; "x" only along x (the vertical stays the page's). */
  axis: Axis;
  /** The scale's limits for zoom gestures (screen pixels per content unit). */
  min: number;
  max: number;
  /** The content's size in its own units (video pixels, frames): fit and the pan limits use it. */
  content: Size;
  /** What a content unit stands for, where that can change (the Timeline's frame rate): when it
      does, a running pan or pinch ends where the view is, as it counts from a view in the old one. */
  unit?: number;
  /** The scale: screen pixels per content unit, or "fit" (follow the box, centred). */
  scale: number | "fit";
  /** A gesture changed the scale; `fit()` hands back "fit". */
  onScale: (scale: number | "fit") => void;
  /** The content point at the box's centre; null: the content's centre. */
  center: Point | null;
  /** A gesture moved the view. */
  onCenter: (center: Point | null) => void;
  /** The left button (and a touch or pen) drags to pan too; the middle button always does. */
  leftDrag?: boolean;
}

export interface ViewportBind {
  ref: (el: HTMLDivElement | null) => void;
  onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerCancel: (e: ReactPointerEvent<HTMLDivElement>) => void;
}

export interface ViewportApi {
  axis: Axis;
  /** Screen pixels per content unit, as shown now ("fit" resolved). */
  scale: number;
  /** Where the content's top-left corner is in the box (pixels). */
  offset: Point;
  /** The scale at which the content fits the box. */
  fitScale: number;
  /** The box's size, measured (on mount and on every resize). */
  size: Size;
  /** Is the content bigger than the box (something to drag to)? */
  pannable: boolean;
  /** A left-button drag would pan here (the grab cursor). */
  grab: boolean;
  /** A drag is panning now. */
  panning: boolean;
  /** Zoom by `factor` around `point` (box pixels): the content under it stays put. */
  zoomAt(point: Point, factor: number): void;
  /** Zoom by `factor` around the box's centre (Zoom In and Out commands). */
  zoomBy(factor: number): void;
  /** Bring content x `from` to `to` into view: `from` goes to the middle, unless enough of it shows
      already (all of it, or `enough` pixels). Asked for again before a render, it moves nothing. */
  showX(from: number, to: number, enough: number): void;
  /** Move the view by parts of the box, as a scroll (keyboard pan): +x shows what is right. */
  stepBy(fx: number, fy: number): void;
  /** Back to "fit": the caller's scale follows the box again. */
  fit(): void;
  /** The surface's wheel handler, for a part beside it that scrolls with it (the Timeline's ruler):
      add it with `passive: false`. */
  onWheel(e: WheelEvent): void;
  /** For `<Viewport view>`: the surface's ref and pointer handlers. */
  bind: ViewportBind;
}

const centreOf = (s: Size): Point => ({ x: s.w / 2, y: s.h / 2 });

/** Is the press or click inside an inner part that keeps it (`[data-viewport-nodrag]`)? */
function inNoDrag(e: { target: EventTarget; currentTarget: Element }): boolean {
  const t = e.target as Element | null;
  const nd = typeof t?.closest === "function" ? t.closest("[data-viewport-nodrag]") : null;
  return nd !== null && e.currentTarget.contains(nd);
}

export function useViewport(o: ViewportOptions): ViewportApi {
  const [box, setBox] = useState({ w: 0, h: 0, pad: 0 });
  const [panning, setPanning] = useState(false);
  const size: Size = { w: box.w, h: box.h };
  const fitScale = fitScaleOf(size, o.content, box.pad, o.axis);
  const v =
    o.scale === "fit"
      ? fitView(size, o.content, box.pad, o.axis)
      : viewAt(o.scale, o.center, size, o.content, o.axis);

  // The view the gestures start from. Written here, in render, from the caller's values (the
  // truth); a gesture writes it too, so a second wheel event before the caller's update has
  // rendered builds on the first instead of on stale props.
  const model = useRef<View>(v);
  model.current = v;
  const latest = useRef({ o, size, pad: box.pad });
  latest.current = { o, size, pad: box.pad };

  const commit = useCallback((next: View) => {
    const { o: opts, size: s } = latest.current;
    const view = clampView(next, s, opts.content, opts.axis);
    // only what moved goes back: a no-op (a pan in Fit) leaves the caller's Fit and centre alone
    const change = viewChange(model.current, view, s);
    model.current = view;
    if (change.scale !== undefined) opts.onScale(change.scale);
    if (change.center !== undefined) opts.onCenter(change.center);
  }, []);

  const zoomAt = useCallback(
    (p: Point, factor: number) => commit(zoomView(model.current, p, factor, latest.current.o)),
    [commit],
  );
  const zoomBy = useCallback(
    (factor: number) => zoomAt(centreOf(latest.current.size), factor),
    [zoomAt],
  );
  const panBy = useCallback(
    (dx: number, dy: number) => {
      const { o: opts, size: s } = latest.current;
      if (!canPan(model.current, s, opts.content, opts.axis)) return;
      commit(panView(model.current, dx, dy, opts.axis));
    },
    [commit],
  );
  const showX = useCallback(
    (from: number, to: number, enough: number) => {
      const { scale, offset } = model.current; // as it is now: a pan not rendered yet counts
      const [x, end] = [offset.x + from * scale, offset.x + to * scale];
      const { w } = latest.current.size; // 0: a hidden tab
      const seen = Math.min(end, w) - Math.max(x, 0);
      if (w > 0 && seen < Math.min(enough, end - x)) panBy(w / 2 - x, 0);
    },
    [panBy],
  );
  const stepBy = useCallback(
    (fx: number, fy: number) => {
      const { o: opts, size: s } = latest.current;
      if (!canPan(model.current, s, opts.content, opts.axis)) return;
      commit(stepView(model.current, fx, fy, s, opts.axis));
    },
    [commit],
  );
  const fit = useCallback(() => {
    const { o: opts, size: s, pad } = latest.current;
    model.current = fitView(s, opts.content, pad, opts.axis);
    opts.onScale("fit");
    opts.onCenter(null);
  }, []);

  // The surface: measured (with its fit padding), and the wheel, which must not be passive.
  const el = useRef<HTMLDivElement | null>(null);
  const detach = useRef<(() => void) | null>(null);
  const onWheel = useCallback(
    (e: WheelEvent) => {
      const { o: opts, size: s } = latest.current;
      const room = panRoom(model.current, s, opts.content, opts.axis);
      const intent = wheelIntent(e, opts.axis, s, room);
      const r = el.current?.getBoundingClientRect();
      if (!intent || !r) return;
      e.preventDefault();
      if ("zoom" in intent) zoomAt({ x: e.clientX - r.left, y: e.clientY - r.top }, intent.zoom);
      else panBy(intent.pan.x, intent.pan.y);
    },
    [zoomAt, panBy],
  );
  const ref = useCallback(
    (node: HTMLDivElement | null) => {
      detach.current?.();
      detach.current = null;
      el.current = node;
      if (!node) return;
      const measure = () =>
        setBox({
          w: node.clientWidth,
          h: node.clientHeight,
          pad:
            Number.parseFloat(
              hostWindow(node).getComputedStyle(node).getPropertyValue("--k-viewport-pad"),
            ) || 0,
        });
      measure();
      const ro = new (hostWindow(node).ResizeObserver)(measure);
      ro.observe(node);
      node.addEventListener("wheel", onWheel, { passive: false });
      detach.current = () => {
        ro.disconnect();
        node.removeEventListener("wheel", onWheel);
      };
    },
    [onWheel],
  );

  // A drag pans (one gesture, wireScrub); two touch fingers pinch.
  const abort = useRef<(() => void) | null>(null);
  /** Set before `abort` to end the drag where it is instead of putting the view back. */
  const keepOnAbort = useRef(false);
  const touches = useRef(new Map<number, Point>());
  const pinch = useRef<PinchStart | null>(null);
  useEffect(
    () => () => {
      abort.current?.();
      detach.current?.();
    },
    [],
  );
  const endPan = () => {
    keepOnAbort.current = true;
    abort.current?.();
    keepOnAbort.current = false;
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new unit is what ends them
  useLayoutEffect(() => {
    endPan();
    pinch.current = null;
  }, [o.unit]);

  const local = (x: number, y: number): Point => {
    const r = el.current?.getBoundingClientRect();
    return { x: x - (r?.left ?? 0), y: y - (r?.top ?? 0) };
  };
  const twoFingers = () => {
    const [a, b] = [...touches.current.values()];
    if (!a || !b) return null;
    return {
      mid: local((a.x + b.x) / 2, (a.y + b.y) / 2),
      dist: Math.hypot(a.x - b.x, a.y - b.y),
    };
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const claimed = e.defaultPrevented || inNoDrag(e);
    if (e.pointerType === "touch" && !claimed) {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.current.size === 2) {
        // the one-finger pan ends where it is; the pinch starts from the view as it is now
        endPan();
        const f = twoFingers();
        if (f) pinch.current = { view: model.current, ...f };
        // both fingers, the first's capture having gone with its pan
        for (const id of touches.current.keys()) e.currentTarget.setPointerCapture?.(id);
        return;
      }
      if (touches.current.size > 2) return;
    }
    const { o: opts, size: s } = latest.current;
    const pans = pressPans({
      pointerType: e.pointerType,
      button: e.button,
      defaultPrevented: e.defaultPrevented,
      noDrag: claimed,
      leftDrag: opts.leftDrag === true,
    });
    if (!pans || abort.current || !canPan(model.current, s, opts.content, opts.axis)) return;
    // the middle button: no autoscroll or paste
    if (e.button === 1) e.preventDefault();
    const start = model.current;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let done = false;
    const finish = () => {
      done = true;
      abort.current = null;
      setPanning(false);
    };
    setPanning(true);
    abort.current = wireScrub({
      target: e.currentTarget,
      pointerId: e.pointerId,
      scrub: {
        started: true,
        move: (x, _keys, y) => {
          if (!done) commit(panView(start, x - x0, (y ?? y0) - y0, latest.current.o.axis));
        },
        end: () => {
          if (!done) finish();
        },
        cancel: () => {
          if (done) return;
          if (!keepOnAbort.current) commit(start);
          finish();
        },
      },
    });
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!touches.current.has(e.pointerId)) return;
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const p = pinch.current;
    const f = p && twoFingers();
    if (p && f) commit(pinchView(p, f.mid, f.dist, latest.current.o));
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    touches.current.delete(e.pointerId);
    if (touches.current.size < 2) pinch.current = null;
  };

  const pannable = canPan(v, size, o.content, o.axis);
  return {
    axis: o.axis,
    scale: v.scale,
    offset: v.offset,
    fitScale,
    size,
    pannable,
    grab: pannable && o.leftDrag === true,
    panning,
    zoomAt,
    zoomBy,
    showX,
    stepBy,
    fit,
    onWheel,
    bind: { ref, onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp },
  };
}

/**
 * The surface of a `useViewport`: it takes the pointer and the wheel and places `children` at the
 * view's offset, snapped to device pixels so a picture stays sharp. With `placed`, the children
 * place themselves through the view (the Timeline's lanes: each clip at its frame's x) and sit in
 * the surface as they are. `className` is placement only.
 */
export function Viewport({
  view,
  className,
  onDoubleClick,
  onPress,
  focusable,
  placed,
  label,
  children,
}: {
  view: ViewportApi;
  className?: string;
  /** A double-click on the surface (the Preview's: back to Fit); not one an inner part kept. */
  onDoubleClick?: () => void;
  /** A press on the surface, before it can start a pan: calling `preventDefault` keeps it (the
      Timeline's left button selects what it hit). */
  onPress?: (e: ReactPointerEvent<HTMLDivElement>) => void;
  /** A surface with keyboard commands of its own. Transfer takes focus only
      from a viewport, leaving controls such as Loop in the keyboard order. */
  focusable?: boolean | "transfer";
  /** The children are placed through the view by the caller: no layer at the view's offset. */
  placed?: boolean;
  /** The surface's accessible name, as a group (the Timeline's "Clips"). */
  label?: Text<"aria">;
  children: ReactNode;
}) {
  // the pixels of the window it is drawn in
  const dpr = useHostWindow().devicePixelRatio || 1;
  const snap = (n: number) => Math.round(n * dpr) / dpr;
  const cls = [
    "k-viewport",
    `k-viewport--${view.axis}`,
    view.grab && "k-viewport--grab",
    view.panning && "k-viewport--panning",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a pointer zoom and pan surface; the keyboard has the caller's commands (the Preview's View > Zoom)
    <div
      ref={view.bind.ref}
      className={cls}
      data-viewport
      tabIndex={focusable === "transfer" ? -1 : focusable ? 0 : undefined}
      {...(label ? { role: "group", "aria-label": label } : {})}
      onPointerDown={(e) => {
        // Leave ordinary clicks to the browser. Focusing before mousedown
        // gives a pointer click a keyboard ring. Claimed drags cancel native
        // focus, so transfer panel shortcuts explicitly for those presses.
        const active = e.currentTarget.ownerDocument.activeElement;
        const takesFocus =
          focusable === "transfer" ? active?.closest("[data-viewport]") : focusable;
        const mayFocus = takesFocus && e.button === 0 && !e.defaultPrevented && !inNoDrag(e);
        onPress?.(e);
        if (mayFocus && e.defaultPrevented) e.currentTarget.focus({ preventScroll: true });
        view.bind.onPointerDown(e);
      }}
      onPointerMove={view.bind.onPointerMove}
      onPointerUp={view.bind.onPointerUp}
      onPointerCancel={view.bind.onPointerCancel}
      onDoubleClick={(e: ReactMouseEvent<HTMLDivElement>) => {
        if (onDoubleClick && !e.defaultPrevented && !inNoDrag(e)) onDoubleClick();
      }}
    >
      {placed ? (
        children
      ) : (
        <div
          className="k-viewport-content"
          style={{ transform: `translate(${snap(view.offset.x)}px, ${snap(view.offset.y)}px)` }}
        >
          {children}
        </div>
      )}
    </div>
  );
}
