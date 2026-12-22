/**
 * The lanes' pointer (plan Task 28): a press selects what it hits (`hitTest`, then
 * `selectionAfterClick`), and a press that then moves by DRAG_START_PX drags. A clip moves (the
 * other selected clips with it), an edge trims and a key takes its selected peers. Each step is previewed in the store through a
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
 * group; the clip alone when its group was the whole selection, `selectionAfterClick`). The viewport
 * takes focus so Space plays and a nudge acts on the Timeline after leaving Preview.
 */
import { sameDocument } from "@kinetic/project";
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
  documentUnderGesture,
  type GestureId,
  previewGesture,
} from "../../history.js";
import { hostWindow } from "../../look/kit/host-window.js";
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
export const KEY_PX = 12;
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

interface LanesInput {
  doc: unknown;
  model: TimelineModel;
  layout: LaneLayout;
  view: View;
  frames: number;
  fps: number;
}

export function useLanesPointer(o: LanesInput): {
  onPress: (e: ReactPointerEvent<HTMLDivElement>) => void;
  show: LanesShow;
} {
  const [show, setShow] = useState<LanesShow>(NOTHING);
  const latest = useRef(o);
  latest.current = o;
  /** Ends the drag in progress with nothing written (wireScrub's abort). */
  const abort = useRef<(() => void) | null>(null);
  useEffect(() => () => abort.current?.(), []);

  const onPress = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || abort.current) return;
    e.preventDefault();
    const box = e.currentTarget.getBoundingClientRect();
    abort.current = wireLanePress({
      target: e.currentTarget,
      keyboard: hostWindow(e.currentTarget),
      pointerId: e.pointerId,
      origin: { x: e.clientX - box.left, y: e.clientY - box.top },
      client: { x: e.clientX, y: e.clientY },
      keys: { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey },
      latest: () => latest.current,
      show: setShow,
      done: () => {
        abort.current = null;
      },
    });
  }, []);
  return { onPress, show };
}

/** Wire one press through the real scrub, selection and history. The geometry is
    relative to the lanes, while pointer capture reports window coordinates. */
export function wireLanePress(o: {
  target: EventTarget;
  keyboard: EventTarget;
  pointerId: number;
  origin: { x: number; y: number };
  client?: { x: number; y: number };
  keys: { shift: boolean; ctrl: boolean };
  latest: () => LanesInput;
  show: (value: LanesShow) => void;
  done: () => void;
}): (() => void) | null {
  const { model, layout, view, doc } = o.latest();
  const { keys, origin: p0 } = o;
  const { x: x0, y: y0 } = o.client ?? p0;
  const at = (x: number, y: number) => ({ x: p0.x + x - x0, y: p0.y + y - y0 });
  const widen = (clip: string) => groupOf(model, clip);
  const before = getProjectSelection();
  const hit = hitTest(model, layout, TIMELINE_DIMS, view, p0, {
    edgePx: EDGE_PX,
    keyPx: KEY_PX,
    selectedKeys: new Set(before.keyframes),
  });
  if (hit.kind === "keyframe" && doc !== useStore.getState().project?.load.project) return null;
  const onSelected =
    hit.kind === "keyframe"
      ? before.keyframes.includes(hit.key)
      : (hit.kind === "clip" || hit.kind === "edge") && before.clips.includes(hit.clip);
  const plainOnSelected = onSelected && !keys.shift && !keys.ctrl;
  if (!plainOnSelected) setProjectSelection(selectionAfterClick(before, hit, keys, widen));
  if (keys.ctrl) return null;
  const selection = getProjectSelection();
  const drag: Drag | null = startDrag(
    model,
    layout,
    hit,
    selection.clips,
    rawFrameAtX(view, p0.x),
    { doc, keyframes: selection.keyframes },
  );
  if (!drag) return null;
  let id: GestureId | null = null;
  let cued = false;
  let previewing = false;
  let unsubscribe: (() => void) | undefined;
  const done = () => {
    unsubscribe?.();
    o.done();
    o.show(NOTHING);
  };
  const move = (x: number, y: number) => {
    if (id === null) {
      if (Math.hypot(x - x0, y - y0) < DRAG_START_PX) return;
      id = beginGesture({ onCancel: () => abort() });
    }
    const { view: v, frames, fps } = o.latest();
    const s = dragStep(drag, at(x, y), v, {
      magnet: magnetOn(),
      thresholdPx: SNAP_PX,
      scale: v.scale,
      playhead: useStore.getState().playback.frame,
      grid: rulerGrid(v.scale, fps, Math.max(0, frames - 1)),
    });
    let locked: string | undefined;
    previewing = true;
    try {
      locked = previewGesture(id, s.calls);
    } finally {
      previewing = false;
    }
    if (locked !== undefined) {
      if (!cued) cueLock(locked);
      cued = true;
      o.show({ ghost: s.asked, snapX: null, refused: locked });
      return;
    }
    o.show({ ghost: s.ghost, snapX: s.snapX, refused: s.refused?.track ?? null });
  };
  const abort = wireScrub({
    target: o.target,
    keys: o.keyboard,
    pointerId: o.pointerId,
    // Only a click narrows the selection or steps into a selected group.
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
  // Even before the threshold there is a snapshot containing the original
  // key values. A late payload can replace them without an outside write event; one
  // that changes nothing (the reload after a save just before the press) doesn't.
  if (drag.keys)
    unsubscribe = useStore.subscribe((state, before) => {
      if (previewing || state.project?.load.project === before.project?.load.project) return;
      if (state.opens !== before.opens || !sameDocument(documentUnderGesture(), doc)) abort();
    });
  return abort;
}
