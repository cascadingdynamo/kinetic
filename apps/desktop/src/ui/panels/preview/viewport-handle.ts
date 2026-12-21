/**
 * The View commands' way to the Preview's viewport (zoom in and out, keyboard pan): the Preview
 * registers its viewport here while it is on screen. With no Preview on screen the commands are
 * unavailable and nothing opens it (closed panels stay closed).
 */
import { NOTCH_ZOOM } from "../../look/kit/viewport-math.js";

export interface PreviewViewport {
  /** Zoom by `factor` around the centre of the picture's box. */
  zoomBy(factor: number): void;
  /** Move the view by parts of the box, as a scroll: +x shows what is to the right. */
  stepBy(fx: number, fy: number): void;
}

const pan = (fx: number, fy: number) => (v: PreviewViewport) => v.stepBy(fx, fy);
/** What each of those commands does to a viewport: the Preview's, or the picture's in a draft's
    review. */
export const VIEWPORT_MOVES = {
  "view.zoomIn": (v: PreviewViewport) => v.zoomBy(NOTCH_ZOOM),
  "view.zoomOut": (v: PreviewViewport) => v.zoomBy(1 / NOTCH_ZOOM),
  "view.panLeft": pan(-0.25, 0),
  "view.panRight": pan(0.25, 0),
  "view.panUp": pan(0, -0.25),
  "view.panDown": pan(0, 0.25),
  "view.panLeftPage": pan(-1, 0),
  "view.panRightPage": pan(1, 0),
  "view.panUpPage": pan(0, -1),
  "view.panDownPage": pan(0, 1),
};

let current: PreviewViewport | null = null;

/** The Preview sets its viewport while mounted; the returned function takes it away again
    (only if it is still the one set, so a remount's new one stays). */
export function setPreviewViewport(v: PreviewViewport | null): () => void {
  current = v;
  return () => {
    if (current === v) current = null;
  };
}

/** The Preview's viewport, or null with no Preview on screen. */
export function previewViewport(): PreviewViewport | null {
  return current;
}
