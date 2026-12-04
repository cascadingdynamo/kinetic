/**
 * The kit Viewport: pan and zoom over content bigger or smaller than its box, shared by the
 * Preview (axis "xy") and, later, the Timeline (axis "x"). `useViewport` holds the view and the
 * gestures; `<Viewport>` is the surface that takes them and places its children at the view's
 * offset (the children size themselves at the view's scale).
 *
 * Gestures: Ctrl+wheel and a trackpad pinch (Chromium sends it as a Ctrl+wheel) zoom around the
 * pointer; a two-finger scroll or a plain wheel pans (Shift+wheel sideways); dragging pans when
 * the content is bigger than the box; two touch fingers pinch and pan at once. A drag is one
 * gesture through `wireScrub`: Esc, a lost pointer or unmounting put the view back where the
 * drag started. No keys: zoom keys are commands (the command registry) that set the scale, and
 * Space is never taken (the owner's Space rule: no Space-drag pan).
 *
 * The scale is the viewport's own, or the caller's (`scale` + `onScale`, a store value such as
 * the Preview's zoom); `"fit"` follows the box. Fit leaves `--k-viewport-pad` around the content.
 */
import {
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import { wireScrub } from "./number-scrub.js";
import {
  type Axis,
  anchored,
  canPan,
  clampView,
  fitScale as fitScaleOf,
  type PinchStart,
  type Point,
  panView,
  pinchView,
  type Size,
  type View,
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
  /** The caller's scale ("fit": follow the box); left out, the viewport keeps its own. */
  scale?: number | "fit";
  /** A gesture changed the scale (the caller keeps it when it passes `scale`). */
  onScale?: (scale: number) => void;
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
  /** Screen pixels per content unit, as shown now. */
  scale: number;
  /** Where the content's top-left corner is in the box (pixels). */
  offset: Point;
  /** The box's size (pixels; 0 until measured). */
  size: Size;
  /** The scale at which the content fits the box. */
  fitScale: number;
  /** Is the content bigger than the box (something to drag to)? */
  pannable: boolean;
  /** A drag is panning now. */
  panning: boolean;
  /** Zoom by `factor` around `point` (box pixels): the content under it stays put. */
  zoomAt(point: Point, factor: number): void;
  /** Move the content by (dx, dy) pixels, inside the pan limits. */
  panBy(dx: number, dy: number): void;
  /** Fit `content` (default: the options' content) in the box, centred. */
  fit(content?: Size): void;
  /** Set the scale, keeping the box's centre in place. */
  setScale(scale: number): void;
  /** For `<Viewport view>`: the surface's ref and pointer handlers. */
  bind: ViewportBind;
}

/** Equal but for float noise (a scale through a store and back). */
const near = (a: number, b: number) => Math.abs(a - b) <= Math.abs(b) * 1e-9;

const centre = (s: Size): Point => ({ x: s.w / 2, y: s.h / 2 });

export function useViewport(o: ViewportOptions): ViewportApi {
  const [own, setOwn] = useState(1);
  const [box, setBox] = useState({ w: 0, h: 0, pad: 0 });
  const [panning, setPanning] = useState(false);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const size: Size = { w: box.w, h: box.h };
  const fitScale = fitScaleOf(size, o.content, box.pad, o.axis);
  const wanted = o.scale === undefined ? own : o.scale === "fit" ? fitScale : o.scale;

  // The view as the gestures last left it. A scale that changed from outside (a command, the
  // box resizing at Fit) keeps the box's centre in place; then the pan limits apply.
  const model = useRef<View>({ scale: wanted, offset: { x: 0, y: 0 } });
  let v = model.current;
  if (!near(v.scale, wanted))
    v = { scale: wanted, offset: anchored(v, centre(size), wanted, o.axis) };
  v = clampView(v, size, o.content, o.axis);
  model.current = v;

  const latest = useRef({ o, size, fitScale, pad: box.pad });
  latest.current = { o, size, fitScale, pad: box.pad };

  const commit = useCallback((next: View) => {
    const { o: opts, size: s } = latest.current;
    const before = model.current.scale;
    model.current = clampView(next, s, opts.content, opts.axis);
    if (!near(before, next.scale)) {
      if (opts.scale === undefined) setOwn(next.scale);
      opts.onScale?.(next.scale);
    }
    rerender();
  }, []);

  const zoomAt = useCallback(
    (p: Point, factor: number) => {
      const { o: opts } = latest.current;
      commit(zoomView(model.current, p, factor, opts));
    },
    [commit],
  );
  const panBy = useCallback(
    (dx: number, dy: number) => commit(panView(model.current, dx, dy, latest.current.o.axis)),
    [commit],
  );
  const setScale = useCallback(
    (scale: number) => {
      const { o: opts, size: s } = latest.current;
      commit({ scale, offset: anchored(model.current, centre(s), scale, opts.axis) });
    },
    [commit],
  );
  const fit = useCallback(
    (content?: Size) => {
      const { o: opts, size: s, pad } = latest.current;
      const scale = fitScaleOf(s, content ?? opts.content, pad, opts.axis);
      commit({ scale, offset: { x: opts.axis === "x" ? pad : 0, y: 0 } });
    },
    [commit],
  );

  // The surface: measured (with its fit padding), and the wheel, which must not be passive.
  const el = useRef<HTMLDivElement | null>(null);
  const detach = useRef<(() => void) | null>(null);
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
          pad: Number.parseFloat(getComputedStyle(node).getPropertyValue("--k-viewport-pad")) || 0,
        });
      measure();
      const ro = new ResizeObserver(measure);
      ro.observe(node);
      const onWheel = (e: WheelEvent) => {
        const { o: opts, size: s } = latest.current;
        const intent = wheelIntent(e, opts.axis, s);
        if (!intent) return;
        e.preventDefault();
        if ("zoom" in intent) {
          const r = node.getBoundingClientRect();
          zoomAt({ x: e.clientX - r.left, y: e.clientY - r.top }, intent.zoom);
        } else panBy(intent.pan.x, intent.pan.y);
      };
      node.addEventListener("wheel", onWheel, { passive: false });
      detach.current = () => {
        ro.disconnect();
        node.removeEventListener("wheel", onWheel);
      };
    },
    [zoomAt, panBy],
  );

  // A drag pans (one gesture, wireScrub); two touch fingers pinch.
  const abort = useRef<(() => void) | null>(null);
  const touches = useRef(new Map<number, Point>());
  const pinch = useRef<PinchStart | null>(null);
  useEffect(
    () => () => {
      abort.current?.();
      detach.current?.();
    },
    [],
  );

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
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (e.pointerType === "touch") {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.current.size === 2) {
        abort.current?.(); // the one-finger pan becomes a pinch
        const f = twoFingers();
        if (f) pinch.current = { view: model.current, ...f };
        // both fingers, the first's capture having gone with its pan
        for (const id of touches.current.keys()) e.currentTarget.setPointerCapture?.(id);
        return;
      }
      if (touches.current.size > 2) return;
    }
    const { o: opts, size: s } = latest.current;
    if (abort.current || !canPan(model.current, s, opts.content, opts.axis)) return;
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
      keys: window,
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
          commit(start);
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

  return {
    axis: o.axis,
    scale: v.scale,
    offset: v.offset,
    size,
    fitScale,
    pannable: canPan(v, size, o.content, o.axis),
    panning,
    zoomAt,
    panBy,
    fit,
    setScale,
    bind: { ref, onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp },
  };
}

/**
 * The surface of a `useViewport`: it takes the pointer and the wheel and places `children` at the
 * view's offset, snapped to device pixels so a picture stays sharp. `className` is placement only.
 */
export function Viewport({
  view,
  className,
  onDoubleClick,
  children,
}: {
  view: ViewportApi;
  className?: string;
  /** A double-click on the surface (the Preview's: back to Fit). */
  onDoubleClick?: () => void;
  children: ReactNode;
}) {
  const dpr = window.devicePixelRatio || 1;
  const snap = (n: number) => Math.round(n * dpr) / dpr;
  const cls = [
    "k-viewport",
    `k-viewport--${view.axis}`,
    view.pannable && "k-viewport--pannable",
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
      onPointerDown={view.bind.onPointerDown}
      onPointerMove={view.bind.onPointerMove}
      onPointerUp={view.bind.onPointerUp}
      onPointerCancel={view.bind.onPointerCancel}
      onDoubleClick={onDoubleClick}
    >
      <div
        className="k-viewport-content"
        style={{ transform: `translate(${snap(view.offset.x)}px, ${snap(view.offset.y)}px)` }}
      >
        {children}
      </div>
    </div>
  );
}
