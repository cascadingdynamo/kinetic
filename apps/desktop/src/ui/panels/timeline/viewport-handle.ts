/**
 * The Timeline commands' way to its viewport (zoom in, out and to fit, keyboard pan): the panel
 * registers its viewport here while it is mounted, as the Preview does
 * (`panels/preview/viewport-handle.ts`). With no Timeline on screen the commands can't run and
 * nothing opens it (closed panels stay closed).
 */
import type { Dragged } from "./model/import-clips.js";
import type { PointerPlace } from "./model/landing.js";

export interface TimelineViewport {
  /** Zoom by `factor` around the middle of the time area. */
  zoomBy(factor: number): void;
  /** Move the view by parts of the time area's width: +x shows what is later. */
  stepBy(fx: number, fy: number): void;
  /** Back to the whole length in view. */
  fit(): void;
  /** Show the selected key’s frame and outgoing easing. */
  keyMenu?(): void;
  /** Opens the Add menu under the +. */
  addMenu?(): void;
  /** Brings a track into view once it is drawn, and `clip` when given, at the zoom there is; what
      shows already stays where it is. The clip gets the keyboard, unless `focus` is false. */
  reveal?(track: string, clip?: string, focus?: boolean): void;
  /** Where files dragged over the panel would go, shown there while they are: a place on the lanes,
      "refused" on a lane that can't take any of them, null when they aren't over the lanes. A null
      `at` ends the drag. */
  dragFiles?(at: { x: number; y: number } | null, what: Dragged): PointerPlace | "refused" | null;
  /** Puts the keyboard on a clip; false when it isn't drawn (scrolled out of view). */
  focusClip?(id: string): boolean;
}

let current: TimelineViewport | null = null;

/** The panel sets its viewport while mounted; the returned function takes it away again (only
    if it is still the one set, so a remount's new one stays). */
export function setTimelineViewport(v: TimelineViewport | null): () => void {
  current = v;
  return () => {
    if (current === v) current = null;
  };
}

/** The Timeline's viewport, or null with no Timeline mounted. */
export function timelineViewport(): TimelineViewport | null {
  return current;
}
