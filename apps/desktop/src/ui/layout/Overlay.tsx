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
import type { Box } from "./dockview-adapter.js";
import type { Button, ChoiceKey, Rect } from "./regions.js";
import type { Side } from "./tree.js";

/* Interim (Task 8 → Task 9): the drag machine draws the track grammar now (drag.ts, its
   `OverlayView`), and Task 9 rewrites this overlay to draw it. Until then this overlay keeps
   drawing the compass-era view, which the tab menu's hover preview still uses, and a drag shows
   its ghost and planned slot in it (api.ts maps the new view). */
export type OverlayBoxKind = "plain" | "hover" | "home" | "moved";
export interface OverlayBox extends Rect {
  /** stable per group (the moved panel's box: "moved"), so outlines animate between views */
  key: string;
  label: string;
  kind: OverlayBoxKind;
}
export interface CompassView {
  scrim: Rect | null;
  boxes: OverlayBox[];
  /** the hovered panel's compass; `box` is the region it divides */
  compass: { group: string; box: Rect; buttons: Button[]; hot: ChoiceKey | null } | null;
  ghost: { title: string; hint: string; x: number; y: number } | null;
}
type OverlayView = CompassView;

/** The overlay for a planned result: every group's future outline, the moved one labelled. */
export function planView(
  title: (panelId: string) => string,
  panelId: string,
  plan: { boxes: Box[] },
  label: string,
  dock: Rect | null,
): CompassView {
  const titles = (b: Box) => b.panels.map((p) => title(p)).join(" · ");
  return {
    scrim: dock,
    boxes: plan.boxes.map((b) => ({
      key: b.moved ? "moved" : b.group,
      x: b.x,
      y: b.y,
      w: b.w,
      h: b.h,
      kind: b.moved ? "moved" : "plain",
      label: b.moved ? `${title(panelId)} · ${label}` : titles(b),
    })),
    compass: null,
    ghost: null,
  };
}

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
