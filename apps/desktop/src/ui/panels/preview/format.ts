/** Preview-side helpers for the video size. The pure parts live in ../../video-size.ts. */
import { useStore } from "../../store.js";
import { type VideoSize, videoSizeOf } from "../../video-size.js";

export { safeAreasApply, videoSizeOf } from "../../video-size.js";

/** The zoom gestures' limits, as the store writes a zoom (1 = 100%). */
export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;

export function useVideoSize(): VideoSize {
  const project = useStore((s) => s.project);
  return videoSizeOf(project?.load.project);
}
