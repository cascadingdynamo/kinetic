/**
 * The drag overlay (ported from the docking spike): a scrim over the dock, outlines of the layout
 * keyed by group (so they slide between views), the dashed home spot, the hovered panel's
 * compass and the ghost that follows the pointer. It only draws what drag.ts decides. It lives in
 * its own React root on top of the dock and below menus, so a menu's hover preview shows too.
 */
import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { DockSideIcon, DockStackIcon } from "../look/icons.js";
import { motionMs, reducedMotion } from "../look/motion.js";
import type { OverlayView } from "./drag.js";
import type { ChoiceKey } from "./regions.js";
import type { Side } from "./tree.js";

/** Extra wait after the snap-back transition before the ghost is removed. */
const SNAP_GRACE_MS = 10;

interface OverlayState {
  view: OverlayView | null;
  /** the ghost is flying back to its tab */
  returning: boolean;
}

/** The compass shape for one choice: `stack`, a side, or a side that spans the whole edge. */
function CompassIcon({ k, size }: { k: ChoiceKey; size: "md" | "lg" }) {
  if (k === "stack") return <DockStackIcon size={size} />;
  const span = k.endsWith("-span");
  return <DockSideIcon side={k.replace("-span", "") as Side} span={span} size={size} />;
}

function DragOverlay({ get, subscribe }: { get: () => OverlayState; subscribe: Sub }) {
  const { view, returning } = useSyncExternalStore(subscribe, get);
  if (!view) return null;
  const { scrim, boxes, compass, ghost } = view;
  return (
    <div className="k-drag-overlay" aria-hidden="true">
      {scrim && (
        <div
          className="k-drag-scrim"
          style={{ left: scrim.x, top: scrim.y, width: scrim.w, height: scrim.h }}
        />
      )}
      {boxes.map((b) => (
        <div
          key={b.key}
          className="k-drag-box"
          data-k={b.key}
          data-kind={b.kind}
          data-rect={`${b.x},${b.y},${b.w},${b.h}`}
          style={{ left: b.x, top: b.y, width: b.w, height: b.h }}
        >
          <div className="k-drag-outline">
            <span className="k-drag-label">{b.label}</span>
          </div>
        </div>
      ))}
      {compass && (
        <div
          key={compass.group}
          className={`k-compass${compass.hot ? " has-hot" : ""}`}
          data-group={compass.group}
          data-box={`${compass.box.x},${compass.box.y},${compass.box.w},${compass.box.h}`}
        >
          {compass.buttons.map((b) => (
            <div
              key={b.k}
              className={`k-compass-btn${b.outer ? " is-outer" : ""}${compass.hot === b.k ? " is-hot" : ""}`}
              data-k={b.k}
              style={{ left: b.x, top: b.y }}
            >
              <CompassIcon k={b.k} size={b.outer ? "md" : "lg"} />
            </div>
          ))}
        </div>
      )}
      {ghost && (
        <div
          className={`k-drag-ghost${returning ? " is-returning" : ""}`}
          data-at={`${ghost.x},${ghost.y}`}
          style={{ transform: `translate(${ghost.x}px, ${ghost.y}px)` }}
        >
          <span className="k-drag-ghost-title">{ghost.title}</span>
          {ghost.hint && <small className="k-drag-ghost-hint">{ghost.hint}</small>}
        </div>
      )}
    </div>
  );
}

type Sub = (cb: () => void) => () => void;

export interface Overlay {
  render(view: OverlayView | null): void;
  /** Flies the ghost back to `to` (its tab) and hides everything (the drag was cancelled). */
  snapBack(to: { x: number; y: number } | null): void;
  dispose(): void;
}

export function createOverlay(): Overlay {
  const host = document.createElement("div");
  host.className = "k-drag-layer";
  document.body.append(host);
  const root = createRoot(host);
  let state: OverlayState = { view: null, returning: false };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  const set = (s: OverlayState) => {
    state = s;
    for (const cb of listeners) cb();
  };
  const subscribe: Sub = (cb) => {
    listeners.add(cb);
    return () => listeners.delete(cb);
  };
  root.render(<DragOverlay get={() => state} subscribe={subscribe} />);
  return {
    render(view) {
      clearTimeout(timer);
      set({ view, returning: false });
    },
    snapBack(to) {
      clearTimeout(timer);
      const ghost = state.view?.ghost;
      if (!ghost || !to || reducedMotion()) return set({ view: null, returning: false });
      // Read the duration first: a missing token throws here, before the ghost is marked as
      // returning, so it can never be left stuck on screen.
      const wait = motionMs("--k-dur-snap") + SNAP_GRACE_MS;
      set({
        view: { scrim: null, boxes: [], compass: null, ghost: { ...ghost, ...to, hint: "" } },
        returning: true,
      });
      timer = setTimeout(() => set({ view: null, returning: false }), wait);
    },
    dispose() {
      clearTimeout(timer);
      root.unmount();
      host.remove();
    },
  };
}
