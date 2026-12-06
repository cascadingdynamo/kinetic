/**
 * The lanes' pointer (plan Task 28): a press selects what it hits (`hitTest`, then
 * `selectionAfterClick`), and a press that then moves by DRAG_START_PX drags. A clip moves (the
 * other selected clips with it) and an edge trims. Each step is previewed in the store through a
 * history gesture and the last one written once at release: one entry per drag, none when it
 * changed nothing; a lost pointer writes nothing.
 *
 * A plain press on a clip that is already selected keeps the selection until release, so a drag
 * takes the whole selection along; a release with no drag then selects only that clip. A press
 * takes no focus (Space after a click still plays), and lets go of a focus inside the lanes (a
 * clip the keyboard focused earlier would otherwise get the next Space).
 */
import { type PointerEvent as ReactPointerEvent, useCallback, useRef, useState } from "react";
import {
  beginGesture,
  cancelGesture,
  commitGesture,
  type GestureId,
  previewGesture,
} from "../../history.js";
import type { View } from "../../look/kit/viewport-math.js";
import { getProjectSelection, setProjectSelection } from "../../selection.js";
import { useStore } from "../../store.js";
import { type Drag, type DragStep, dragStep, startDrag } from "./drag.js";
import { magnetOn } from "./magnet.js";
import { hitTest } from "./model/hit-test.js";
import type { LaneLayout } from "./model/lanes.js";
import type { TimelineModel } from "./model/model.js";
import { selectionAfterClick } from "./model/select.js";
import { rulerGrid } from "./model/snap.js";
import { TIMELINE_DIMS } from "./scene.js";

/** A clip edge's grab zone, and how far from a diamond's centre still hits it (pixels). */
const EDGE_PX = 6;
const KEY_PX = 6;
/** How far a press moves before it drags (a click wobbles a little). */
const DRAG_START_PX = 3;
/** How near a snap target must be, on screen. */
const SNAP_PX = 8;

export interface LanesShow {
  ghost: DragStep["ghost"];
  snapX: number | null;
  refused: string | null;
}

const NOTHING: LanesShow = { ghost: null, snapX: null, refused: null };

export function useLanesPointer(o: {
  model: TimelineModel;
  layout: LaneLayout;
  view: View;
  frames: number;
  fps: number;
}): { onPress: (e: ReactPointerEvent<HTMLDivElement>) => void; show: LanesShow } {
  const [show, setShow] = useState<LanesShow>(NOTHING);
  const latest = useRef(o);
  latest.current = o;

  const onPress = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const had = document.activeElement;
    if (had instanceof HTMLElement && e.currentTarget.contains(had)) had.blur();
    const { model, layout, view } = latest.current;
    const box = e.currentTarget.getBoundingClientRect();
    const at = (x: number, y: number) => ({ x: x - box.left, y: y - box.top });
    const hit = hitTest(model, layout, TIMELINE_DIMS, view, at(e.clientX, e.clientY), {
      edgePx: EDGE_PX,
      keyPx: KEY_PX,
    });
    const keys = { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey };
    const before = getProjectSelection();
    const onSelected =
      (hit.kind === "clip" || hit.kind === "edge") && before.clips.includes(hit.clip);
    const plainOnSelected = onSelected && !keys.shift && !keys.ctrl;
    if (!plainOnSelected) setProjectSelection(selectionAfterClick(before, hit, keys));
    // Ctrl toggles; a key is selected, not dragged (key drags are Task 29's)
    if (keys.ctrl || (hit.kind !== "clip" && hit.kind !== "edge")) return;
    const drag: Drag | null = startDrag(model, layout, hit, getProjectSelection().clips);
    if (!drag) return;

    const x0 = e.clientX;
    const y0 = e.clientY;
    let id: GestureId | null = null;
    const move = (ev: PointerEvent) => {
      if (id === null) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < DRAG_START_PX) return;
        id = beginGesture();
      }
      const { view: v, frames, fps } = latest.current;
      const s = dragStep(drag, at(ev.clientX, ev.clientY), v, {
        magnet: magnetOn(),
        thresholdPx: SNAP_PX,
        scale: v.scale,
        playhead: useStore.getState().playback.frame,
        grid: rulerGrid(v.scale, fps, Math.max(0, frames - 1)),
      });
      previewGesture(id, s.call ? [s.call] : []);
      setShow({ ghost: s.ghost, snapX: s.snapX, refused: s.refused?.track ?? null });
    };
    const end = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      setShow(NOTHING);
      if (id === null) {
        // a click with no drag on a clip of the selection: only that clip
        if (plainOnSelected && ev.type === "pointerup")
          setProjectSelection(selectionAfterClick(getProjectSelection(), hit, keys));
        return;
      }
      if (ev.type === "pointerup") void commitGesture(id, { by: "you" });
      else cancelGesture(id);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }, []);

  return { onPress, show };
}
