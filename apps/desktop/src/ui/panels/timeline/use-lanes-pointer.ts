/**
 * The lanes' pointer (plan Task 28): a press selects what it hits (`hitTest`, then
 * `selectionAfterClick`), and a press that then moves by DRAG_START_PX drags. A clip moves (the
 * other selected clips with it) and an edge trims. Each step is previewed in the store through a
 * history gesture and the last one written once at release: one entry per drag, none when it
 * changed nothing. The pointer is wired by the kit's `wireScrub`, as every drag in the app: Esc, a
 * lost pointer, a move with no button held and the panel unmounting cancel it with nothing
 * written, and it ends once. Any other change while it lasts (a key's edit, an undo) ends the
 * history's gesture first, which ends the drag the same way (`beginGesture`'s `onCancel`).
 *
 * A press on a grouped clip selects its whole group (`groupOf`, #11), so the drag moves it as one.
 *
 * A step the operations refuse for a lock (a clip on a locked track, #55) shows nothing moved:
 * the outline stays under the pointer, the locked track's lane is tinted and its Lock Track
 * toggle flashes once a drag (`cueLock`); the release writes the call, and the refusal's toast
 * names the track and the lock. The lock is the operations' rule, never this file's.
 *
 * A plain press on a clip that is already selected keeps the selection until release, so a drag
 * takes the whole selection along; a release with no drag then selects only that clip (its
 * group; the clip alone when its group was the whole selection, `selectionAfterClick`). A press
 * takes no focus (Space after a click still plays), and lets go of a focus inside the lanes (a
 * clip the keyboard focused earlier would otherwise get the next Space).
 */
import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  beginGesture,
  cancelGesture,
  commitGesture,
  type GestureId,
  previewGesture,
} from "../../history.js";
import { hostWindow, isHTMLElement } from "../../look/kit/host-window.js";
import { wireScrub } from "../../look/kit/number-scrub.js";
import type { View } from "../../look/kit/viewport-math.js";
import { getProjectSelection, setProjectSelection } from "../../selection.js";
import { useStore } from "../../store.js";
import { type Drag, type DragStep, dragStep, startDrag } from "./drag.js";
import { cueLock } from "./lock-cue.js";
import { magnetOn } from "./magnet.js";
import { rawFrameAtX } from "./model/frames.js";
import { hitTest } from "./model/hit-test.js";
import type { LaneLayout } from "./model/lanes.js";
import { groupOf, type TimelineModel } from "./model/model.js";
import { selectionAfterClick } from "./model/select.js";
import { rulerGrid } from "./model/snap.js";
import { TIMELINE_DIMS } from "./scene.js";

/** A clip edge's grab zone (at most a third of the clip; `hitTest`), and how far from a diamond's
    centre still hits it (pixels). The edge's cursor zone is the same (`--k-tlclip-edge`). */
export const EDGE_PX = 6;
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
  /** Ends the drag in progress with nothing written (wireScrub's abort). */
  const abort = useRef<(() => void) | null>(null);
  useEffect(() => () => abort.current?.(), []);

  const onPress = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || abort.current) return;
    e.preventDefault();
    const had = e.currentTarget.ownerDocument.activeElement;
    if (isHTMLElement(had) && e.currentTarget.contains(had)) had.blur();
    const { model, layout, view } = latest.current;
    const box = e.currentTarget.getBoundingClientRect();
    const at = (x: number, y: number) => ({ x: x - box.left, y: y - box.top });
    const p0 = at(e.clientX, e.clientY);
    const hit = hitTest(model, layout, TIMELINE_DIMS, view, p0, {
      edgePx: EDGE_PX,
      keyPx: KEY_PX,
    });
    const keys = { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey };
    // a grouped clip selects (and so drags) with its group
    const widen = (id: string) => groupOf(model, id);
    const before = getProjectSelection();
    const onSelected =
      (hit.kind === "clip" || hit.kind === "edge") && before.clips.includes(hit.clip);
    const plainOnSelected = onSelected && !keys.shift && !keys.ctrl;
    if (!plainOnSelected) setProjectSelection(selectionAfterClick(before, hit, keys, widen));
    // Ctrl toggles; a key is selected, not dragged (key drags are Task 34's)
    if (keys.ctrl || (hit.kind !== "clip" && hit.kind !== "edge")) return;
    const drag: Drag | null = startDrag(
      model,
      layout,
      hit,
      getProjectSelection().clips,
      rawFrameAtX(view, p0.x),
    );
    if (!drag) return;

    const x0 = e.clientX;
    const y0 = e.clientY;
    let id: GestureId | null = null;
    let cued = false;
    const done = () => {
      abort.current = null;
      setShow(NOTHING);
    };
    const move = (x: number, y: number) => {
      if (id === null) {
        if (Math.hypot(x - x0, y - y0) < DRAG_START_PX) return;
        id = beginGesture({ onCancel: () => abort.current?.() });
      }
      const { view: v, frames, fps } = latest.current;
      const s = dragStep(drag, at(x, y), v, {
        magnet: magnetOn(),
        thresholdPx: SNAP_PX,
        scale: v.scale,
        playhead: useStore.getState().playback.frame,
        grid: rulerGrid(v.scale, fps, Math.max(0, frames - 1)),
      });
      const locked = previewGesture(id, s.call ? [s.call] : []);
      if (locked !== undefined) {
        if (!cued) cueLock(locked);
        cued = true;
        setShow({ ghost: s.asked, snapX: null, refused: locked });
        return;
      }
      setShow({ ghost: s.ghost, snapX: s.snapX, refused: s.refused?.track ?? null });
    };
    abort.current = wireScrub({
      target: e.currentTarget,
      keys: hostWindow(e.currentTarget),
      pointerId: e.pointerId,
      // a click with no drag on a clip of the selection: only that clip
      onClick: plainOnSelected
        ? () => setProjectSelection(selectionAfterClick(getProjectSelection(), hit, keys, widen))
        : undefined,
      scrub: {
        get started() {
          return id !== null;
        },
        move: (x, _keys, y) => move(x, y ?? y0),
        end: () => {
          done();
          if (id !== null) void commitGesture(id, { by: "you" });
        },
        cancel: () => {
          done();
          if (id !== null) cancelGesture(id);
        },
      },
    });
  }, []);

  return { onPress, show };
}
