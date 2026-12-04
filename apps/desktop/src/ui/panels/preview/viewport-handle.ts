/**
 * The View commands' way to the Preview's viewport (zoom in and out, keyboard pan): the Preview
 * registers its viewport here while it is on screen. With no Preview on screen the commands are
 * unavailable and nothing opens it (closed panels stay closed).
 */
export interface PreviewViewport {
  /** Zoom by `factor` around the centre of the picture's box. */
  zoomBy(factor: number): void;
  /** Move the view by parts of the box, as a scroll: +x shows what is to the right. */
  stepBy(fx: number, fy: number): void;
}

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
