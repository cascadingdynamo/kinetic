/** Preview-side helpers for the video size. The pure parts live in ../../video-size.ts. */
import { useStore } from "../../store.js";
import { type VideoSize, videoSizeOf } from "../../video-size.js";

export { safeAreasApply, videoSizeOf } from "../../video-size.js";

export function useVideoSize(): VideoSize {
  const project = useStore((s) => s.project);
  return videoSizeOf(project?.load.project);
}
