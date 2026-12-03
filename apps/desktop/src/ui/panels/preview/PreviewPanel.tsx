/**
 * The Preview panel: the video on a dark stage, the transport under it. The picture is a
 * `bitmaprenderer` canvas lent to the preview engine (playback.ts), which draws every frame;
 * this component keeps no state that matters, so a layout change can remount it freely.
 *
 * Zoom: Fit (the default) or a scale where 100% is one video pixel per screen pixel. The wheel
 * and a trackpad or touch pinch zoom around the pointer; when the picture is bigger than the
 * panel, drag it (or scroll with Shift/the scrollbars) to look around. F shows the panel alone,
 * full screen; Esc puts it back.
 */
import "./preview.css";
import {
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { t, userText } from "../../../shared/strings/index.js";
import { runCommand } from "../../commands/registry.js";
import { ErrorIcon, FolderIcon } from "../../look/icons.js";
import { Button } from "../../look/kit/Button.js";
import { EmptyState } from "../../look/kit/EmptyState.js";
import { Notice } from "../../look/kit/Notice.js";
import { Announce } from "../../look/kit/VisuallyHidden.js";
import { useStore } from "../../store.js";
import { useVideoSize } from "./format.js";
import { attachCanvas, usePreviewUi } from "./playback.js";
import { SafeZonesOverlay } from "./SafeZones.js";
import { Transport } from "./Transport.js";

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

export function PreviewPanel() {
  const project = useStore((s) => s.project);
  const { full } = usePreviewUi();
  if (!project) return <NoProject />;
  const body = <PreviewBody full={full} />;
  // Full screen: the same panel, lifted out of the dock to cover the window.
  return full ? (
    <>
      <div className="k-panel k-preview-away" data-panel-away="preview" />
      {createPortal(body, document.body)}
    </>
  ) : (
    body
  );
}

function PreviewBody({ full }: { full: boolean }) {
  const { width, height } = useVideoSize();
  const zoom = useStore((s) => s.view.zoom);
  const { error } = usePreviewUi();
  const viewport = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0, pad: 0 });
  /** Where the zoom should stay put: a point in the viewport and its spot on the picture. */
  const anchor = useRef<{ vx: number; vy: number; fx: number; fy: number } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; zoom: number } | null>(null);
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  useEffect(() => {
    const c = canvas.current;
    return c ? attachCanvas(c) : undefined;
  }, []);

  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    // The space around the picture at Fit comes from the --k-preview-pad token.
    const measure = () =>
      setBox({
        w: el.clientWidth,
        h: el.clientHeight,
        pad: Number.parseFloat(getComputedStyle(el).getPropertyValue("--k-preview-pad")) || 0,
      });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const dpr = window.devicePixelRatio || 1;
  const pad = box.pad;
  const fitScale = Math.max(
    0.01,
    Math.min((box.w - pad * 2) / width, (box.h - pad * 2) / height) || 0.01,
  );
  const scale = zoom === "fit" ? fitScale : zoom / dpr;
  const stageW = Math.round(width * scale);
  const stageH = Math.round(height * scale);

  // After a zoom, scroll so the anchored spot of the picture is back under the pointer.
  useLayoutEffect(() => {
    void stageW;
    const el = viewport.current;
    const a = anchor.current;
    anchor.current = null;
    if (!el || !a) return;
    el.scrollLeft = a.fx * el.scrollWidth - a.vx;
    el.scrollTop = a.fy * el.scrollHeight - a.vy;
  }, [stageW]);

  const zoomAround = (next: number, clientX: number, clientY: number) => {
    const el = viewport.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vx = clientX - r.left;
    const vy = clientY - r.top;
    anchor.current = {
      vx,
      vy,
      fx: (el.scrollLeft + vx) / Math.max(1, el.scrollWidth),
      fy: (el.scrollTop + vy) / Math.max(1, el.scrollHeight),
    };
    useStore.getState().setZoom(clampZoom(next));
  };
  const current = () => {
    const z = useStore.getState().view.zoom;
    return z === "fit" ? fitScale * dpr : z;
  };

  // Wheel and trackpad pinch (a wheel event with ctrlKey) zoom; Shift+wheel scrolls sideways.
  const zoomRef = useRef({ zoomAround, current });
  zoomRef.current = { zoomAround, current };
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      // Shift+wheel and sideways swipes scroll; only vertical wheel movement zooms.
      if (e.shiftKey || e.deltaY === 0) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 33 : 1;
      const factor = Math.exp(-(e.deltaY * unit) * (e.ctrlKey ? 0.01 : 0.0015));
      const { zoomAround: za, current: cur } = zoomRef.current;
      za(cur() * factor, e.clientX, e.clientY);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // Touch pinch (two fingers) zooms; one pointer drags the picture when it is bigger than the panel.
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = viewport.current;
    if (!el) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    el.setPointerCapture(e.pointerId);
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      if (a && b) pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: current() };
      pan.current = null;
    } else if (el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight) {
      pan.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
    }
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const el = viewport.current;
    if (!el) return;
    const p = pinch.current;
    if (p && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      if (!a || !b || p.dist <= 0) return;
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      zoomAround(p.zoom * (dist / p.dist), (a.x + b.x) / 2, (a.y + b.y) / 2);
    } else if (pan.current) {
      el.scrollLeft = pan.current.left - (e.clientX - pan.current.x);
      el.scrollTop = pan.current.top - (e.clientY - pan.current.y);
    }
  };
  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (pointers.current.size === 0) pan.current = null;
  };

  const big = stageW > box.w || stageH > box.h;
  return (
    <div
      className={full ? "k-panel k-preview k-preview--full" : "k-panel k-preview"}
      data-panel-body="preview"
      {...(full ? { "data-preview-full": "" } : {})}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: pointer zoom and pan; the keyboard has the View commands */}
      <div
        ref={viewport}
        className={big ? "k-preview-viewport k-preview-viewport--big" : "k-preview-viewport"}
        data-preview-viewport
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onDoubleClick={() => useStore.getState().setZoom("fit")}
      >
        <div className="k-preview-stagewrap">
          <div className="k-preview-stage" style={{ width: stageW, height: stageH }}>
            <canvas
              ref={canvas}
              className="k-preview-canvas"
              data-preview-canvas
              width={width}
              height={height}
              aria-label={t("preview.canvas")}
            />
            <SafeZonesOverlay width={width} height={height} />
          </div>
        </div>
        {error && (
          <div className="k-preview-error">
            <Notice
              tone="bad"
              icon={<ErrorIcon />}
              live={false}
              text={{ what: t("preview.drawFailed"), fix: userText(error) }}
            />
          </div>
        )}
        {/* The one voice for the error: always on the page, so a new text is noticed. */}
        <Announce>
          {error
            ? t("app.error.toast", { what: t("preview.drawFailed"), fix: userText(error) })
            : ""}
        </Announce>
      </div>
      <Transport fitScale={fitScale} />
    </div>
  );
}

function NoProject() {
  return (
    <div className="k-panel" data-panel-body="preview">
      <EmptyState
        icon={<FolderIcon />}
        title={t("preview.empty.title")}
        hint={t("preview.empty.hint")}
        actions={
          <Button
            variant="primary"
            tooltip={t("command.file.open")}
            shortcut="Ctrl+O"
            onClick={() => void runCommand("file.open")}
          >
            {t("start.open")}
          </Button>
        }
      />
    </div>
  );
}
