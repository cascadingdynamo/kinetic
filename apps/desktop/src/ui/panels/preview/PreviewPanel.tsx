/**
 * The Preview panel: the video on a dark stage, the transport under it. The picture is a
 * `bitmaprenderer` canvas lent to the preview engine (playback.ts), which draws every frame;
 * this component keeps no state that matters, so a layout change can remount it freely.
 *
 * Zoom: Fit (the default) or a scale where 100% is one video pixel per screen pixel, on the kit
 * Viewport: Ctrl+wheel and a trackpad or touch pinch zoom around the pointer; a two-finger scroll
 * or the wheel pans, and so does dragging (left or middle button) when the picture is bigger than
 * the panel. Double-click goes back to Fit. The keyboard has the View commands (Zoom In and Out,
 * Pan). F shows the panel alone, full screen; Esc puts it back.
 *
 * A project from a newer Kinetic is read-only: a notice over the picture says so for as long as it
 * is open (an overlay, so nothing moves), in the same words as the toast of a refused change.
 */
import "../panel.css";
import "./preview.css";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { projectWriteText } from "../../../shared/project-write.js";
import { t, userText } from "../../../shared/strings/index.js";
import { runCommand } from "../../commands/registry.js";
import { layout } from "../../layout/index.js";
import { ErrorIcon, FolderIcon, LockIcon } from "../../look/icons.js";
import { Button } from "../../look/kit/Button.js";
import { EmptyState } from "../../look/kit/EmptyState.js";
import { Notice } from "../../look/kit/Notice.js";
import { useViewport, Viewport } from "../../look/kit/Viewport.js";
import { Announce } from "../../look/kit/VisuallyHidden.js";
import { useStore } from "../../store.js";
import { retryDisabled } from "./commands.js";
import { MAX_ZOOM, MIN_ZOOM, useVideoSize } from "./format.js";
import { onGpuBack } from "./gpu-back.js";
import { usePreviewHandles } from "./PreviewHandles.js";
import { attachCanvas, redrawPreview, usePreviewUi } from "./playback.js";
import { SafeZonesOverlay } from "./SafeZones.js";
import { Transport } from "./Transport.js";
import { setPreviewViewport } from "./viewport-handle.js";

/** Why a project from a newer Kinetic can't be changed: the words of a refused change too. */
const READ_ONLY = { key: "project.readOnly.newer" } as const;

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
  const { error, errorFrame, retrying } = usePreviewUi();
  const paused = useStore((s) =>
    s.project?.load.recovery?.unknown === 2 ? s.project.name : undefined,
  );
  const stopped =
    paused === undefined ? undefined : t("preview.crashPaused", { project: userText(paused) });
  const failed =
    errorFrame === null ? t("preview.loadFailed") : t("preview.drawFailed", { frame: errorFrame });
  const readOnly = useStore((s) => s.project?.load.readOnly);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const detach = attachCanvas(c);
    const off = onGpuBack(c.ownerDocument, redrawPreview);
    return () => {
      off();
      detach();
    };
  }, []);

  // The zoom and the pan are the store's (100% is one video pixel per device pixel); the kit
  // Viewport works in CSS pixels, so it takes and gives the zoom divided by the device pixel ratio.
  const center = useStore((s) => s.view.center);
  const dpr = window.devicePixelRatio || 1;
  const view = useViewport({
    axis: "xy",
    min: MIN_ZOOM / dpr,
    max: MAX_ZOOM / dpr,
    content: { w: width, h: height },
    scale: zoom === "fit" ? "fit" : zoom / dpr,
    onScale: (s) => useStore.getState().setZoom(s === "fit" ? "fit" : s * dpr),
    center,
    onCenter: (c) => useStore.getState().setCenter(c),
    leftDrag: true,
  });
  // The View commands' zoom and keyboard pan reach this viewport while it is on screen.
  const { zoomBy, stepBy } = view;
  useEffect(() => setPreviewViewport({ zoomBy, stepBy }), [zoomBy, stepBy]);
  const stageW = Math.round(width * view.scale);
  const stageH = Math.round(height * view.scale);
  const handles = usePreviewHandles(
    canvas,
    { x: stageW / width, y: stageH / height },
    { x: -view.offset.x, y: -view.offset.y, width: view.size.w, height: view.size.h },
  );

  return (
    <div
      ref={full ? layout.mountCoveringBody : undefined}
      className={full ? "k-panel k-preview k-preview--full" : "k-panel k-preview"}
      data-panel-body="preview"
      {...(full ? { "data-preview-full": "" } : {})}
    >
      <div className="k-preview-area">
        <Viewport
          view={view}
          className="k-preview-viewport"
          onDoubleClick={view.fit}
          onPress={handles.press}
          focusable
          label={t("preview.canvas")}
        >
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
            {handles.overlay}
          </div>
        </Viewport>
        {readOnly === "newer-version" && (
          <div className="k-preview-float k-preview-readonly" data-preview-readonly>
            <Notice
              tone="warn"
              icon={<LockIcon />}
              live={false}
              text={projectWriteText(READ_ONLY)}
            />
          </div>
        )}
        {stopped && (
          <div className="k-preview-float k-preview-error">
            <Notice
              tone="bad"
              icon={<ErrorIcon />}
              live={false}
              text={{ what: stopped }}
              truncate
              cutTip
            />
            <Button
              size="row"
              disabled={!!retrying}
              data-resume-preview
              onClick={() => {
                if (retryDisabled(null))
                  canvas.current?.closest<HTMLElement>("[data-viewport]")?.focus();
              }}
            >
              {t("preview.resume")}
            </Button>
          </div>
        )}
        {error && (
          <div className="k-preview-float k-preview-error">
            <Notice
              tone="bad"
              icon={<ErrorIcon />}
              live={false}
              text={{ what: failed, fix: userText(error) }}
            />
          </div>
        )}
        {/* The one voice for the error and the read-only notice: always on the page, so a new
            text is noticed. */}
        <Announce>
          {stopped ??
            (error
              ? t("app.error.toast", { what: failed, fix: userText(error) })
              : readOnly === "newer-version"
                ? projectWriteText(READ_ONLY)
                : "")}
        </Announce>
      </div>
      <Transport fitScale={view.fitScale} />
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
