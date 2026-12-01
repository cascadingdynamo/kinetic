/**
 * The drag overlay (ported from the docking spike): a scrim over the dock, outlines of the layout
 * keyed by group (so they slide between views), the dashed home spot, the hovered panel's
 * compass and the ghost that follows the pointer. It only draws what drag.ts decides. It lives in
 * its own React root on top of the dock and below menus, so a menu's hover preview shows too.
 */
import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { motionMs, reducedMotion } from "../look/motion.js";
import type { OverlayView } from "./drag.js";
import type { ChoiceKey } from "./regions.js";

/** Extra wait after the snap-back transition before the ghost is removed. */
const SNAP_GRACE_MS = 10;

interface OverlayState {
  view: OverlayView | null;
  /** the ghost is flying back to its tab */
  returning: boolean;
}

function CompassIcon({ k }: { k: ChoiceKey }) {
  const side = k.replace("-span", "");
  const span = k.endsWith("-span");
  // drawn pointing left; turned toward its side
  const turn = { left: 0, top: 90, right: 180, bottom: 270 }[side] ?? 0;
  return (
    <svg
      className="k-icon"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {k === "stack" ? (
        <>
          <rect x="2.75" y="4.75" width="8.5" height="8.5" rx="1.5" />
          <path d="M5.25 2.75h6.5a1.5 1.5 0 0 1 1.5 1.5v6.5" />
        </>
      ) : (
        <g transform={`rotate(${turn} 8 8)`}>
          {span ? (
            <path d="M2.75 3v10M14 8H6M9.5 4.5 6 8l3.5 3.5" />
          ) : (
            <path d="M13 8H3.5M7 4.5 3.5 8 7 11.5" />
          )}
        </g>
      )}
    </svg>
  );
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
              <CompassIcon k={b.k} />
            </div>
          ))}
        </div>
      )}
      {ghost && (
        <div
          className={`k-drag-ghost${returning ? " is-returning" : ""}`}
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
      set({
        view: { scrim: null, boxes: [], compass: null, ghost: { ...ghost, ...to, hint: "" } },
        returning: true,
      });
      timer = setTimeout(
        () => set({ view: null, returning: false }),
        motionMs("--k-dur-snap") + SNAP_GRACE_MS,
      );
    },
    dispose() {
      clearTimeout(timer);
      root.unmount();
      host.remove();
    },
  };
}
