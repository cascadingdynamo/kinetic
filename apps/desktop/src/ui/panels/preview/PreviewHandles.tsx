import type { Bounds } from "@kinetic/engine";
import { type PointerEvent, type RefObject, useEffect, useRef, useState } from "react";
import {
  beginGesture,
  cancelGesture,
  commitGesture,
  gestureInProgress,
  previewGesture,
} from "../../history.js";
import { wireScrub } from "../../look/kit/number-scrub.js";
import { useStore } from "../../store.js";
import { handleCalls, previewTarget } from "./handle-edit.js";
import {
  dragHandle,
  type HandleGeometry,
  handleGeometry,
  hitHandle,
  type Point,
} from "./handle-geometry.js";
import { usePreviewGeometry } from "./playback.js";
import { samePicture } from "./same-picture.js";

/** A separate layer over the picture. All hit testing stays on the Viewport, including grips
    outside the picture. The Inspector provides the editable keyboard equivalent. */
function Handles({ geometry: g }: { geometry: HandleGeometry }) {
  const { rotate, anchor, stem, corners, scales } = g;
  const scale = scales[0];
  return (
    <svg className="k-preview-handles" data-preview-handles="" aria-hidden="true">
      {corners.length > 0 && (
        <polygon data-handle="box" points={corners.flatMap(({ x, y }) => [x, y]).toString()} />
      )}
      <line x1={stem.x} y1={stem.y} x2={rotate.x} y2={rotate.y} />
      {stem === anchor && scale && <line x1={anchor.x} y1={anchor.y} x2={scale.x} y2={scale.y} />}
      <g className="k-preview-grips">
        {scales.map((p) => (
          <rect
            key={`${p.x},${p.y}`}
            data-handle="scale"
            x={p.x - 4}
            y={p.y - 4}
            width={8}
            height={8}
            rx={1}
          />
        ))}
        <circle data-handle="rotate" cx={rotate.x} cy={rotate.y} r={5} />
        <circle data-handle="anchor" cx={anchor.x} cy={anchor.y} r={6} />
      </g>
      <line x1={anchor.x - 9} y1={anchor.y} x2={anchor.x + 9} y2={anchor.y} />
      <line x1={anchor.x} y1={anchor.y - 9} x2={anchor.x} y2={anchor.y + 9} />
    </svg>
  );
}

export function usePreviewHandles(
  canvas: RefObject<HTMLCanvasElement | null>,
  scale: Point,
  visible: Bounds,
) {
  const abort = useRef<(() => void) | null>(null);
  const [live, setLive] = useState<HandleGeometry | null>(null);
  const single = useStore((s) => s.selection.clips.length === 1);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a changed viewport invalidates the captured pointer coordinates.
  useEffect(
    () => () => abort.current?.(),
    [scale.x, scale.y, visible.x, visible.y, visible.width, visible.height],
  );
  function press(e: PointerEvent<HTMLDivElement>) {
    // Touch belongs to the viewport so a second finger can always start a pinch.
    if (
      e.pointerType === "touch" ||
      e.defaultPrevented ||
      e.button !== 0 ||
      abort.current ||
      gestureInProgress()
    )
      return;
    const rect = canvas.current?.getBoundingClientRect();
    const target = previewTarget();
    if (!rect || !target) return;
    const g = handleGeometry(target.transform, target.bounds, scale, visible);
    const local = (x: number, y: number) => ({ x: x - rect.left, y: y - rect.top });
    const start = local(e.clientX, e.clientY);
    const kind = hitHandle(g, start, e.altKey);
    if (!kind) return;
    e.preventDefault();
    let id: ReturnType<typeof beginGesture> | undefined;
    let previousRotation = g.transform.rotation;
    let updating = false;
    const finish = () => {
      unsubscribe();
      abort.current = null;
      setLive(null);
    };
    const unsubscribe = useStore.subscribe((state, before) => {
      if (updating) return;
      if (
        state.playback.frame !== target.frame ||
        state.playback.playing ||
        state.selection.clips.length !== 1 ||
        state.selection.clips[0] !== target.clipId ||
        !samePicture(before.project, state.project)
      )
        abort.current?.();
    });
    abort.current = wireScrub({
      target: e.currentTarget,
      pointerId: e.pointerId,
      scrub: {
        get started() {
          return id !== undefined;
        },
        move(x, keys, y) {
          if (y === undefined) return;
          const p = local(x, y);
          if (id === undefined) {
            if (Math.hypot(p.x - start.x, p.y - start.y) < 3) return;
            id = beginGesture({ onCancel: () => abort.current?.() });
          }
          const change = dragHandle(g, kind, start, p, keys.shiftKey, previousRotation);
          previousRotation = change.rotation ?? g.transform.rotation;
          updating = true;
          try {
            previewGesture(id, handleCalls(target, change));
            setLive(
              handleGeometry({ ...target.transform, ...change }, target.bounds, scale, visible),
            );
          } finally {
            updating = false;
          }
        },
        end() {
          finish();
          if (id !== undefined) void commitGesture(id, { by: "you" });
        },
        cancel() {
          finish();
          if (id !== undefined) cancelGesture(id);
        },
      },
    });
  }
  return {
    press,
    overlay: live ? (
      <Handles geometry={live} />
    ) : single ? (
      <ShownHandles scale={scale} visible={visible} />
    ) : null,
  };
}

/** Subscribe here so a new bitmap does not re-render the transport or viewport. */
function ShownHandles({ scale, visible }: { scale: Point; visible: Bounds }) {
  usePreviewGeometry();
  useStore((s) => s.selection.clips);
  useStore((s) => s.playback.playing);
  useStore((s) => s.playback.frame);
  const target = previewTarget();
  return target ? (
    <Handles geometry={handleGeometry(target.transform, target.bounds, scale, visible)} />
  ) : null;
}
