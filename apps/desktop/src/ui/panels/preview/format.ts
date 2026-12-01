/**
 * The open project's video size, and what it means for the preview: the label under the picture and
 * whether the vertical-video safe areas (TikTok, Shorts, Reels) make sense.
 */
import { aspectLabel } from "@kinetic/project";
import { useStore } from "../../store.js";

export interface VideoSize {
  width: number;
  height: number;
}

/** Width and height from a loaded project's settings (1080 x 1920 when they are missing). */
export function videoSizeOf(project: unknown): VideoSize {
  const settings = (project as { settings?: { width?: unknown; height?: unknown } } | null)
    ?.settings;
  return {
    width: typeof settings?.width === "number" ? settings.width : 1080,
    height: typeof settings?.height === "number" ? settings.height : 1920,
  };
}

export function useVideoSize(): VideoSize {
  const project = useStore((s) => s.project);
  return videoSizeOf(project?.load.project);
}

/** The safe-area overlays describe 9:16 apps, so they only apply to 9:16 videos. */
export function safeAreasApply(width: number, height: number): boolean {
  return aspectLabel(width, height) === "9:16";
}

/** Why the safe areas are off, shown next to them. */
export const SAFE_AREA_REASON = "9:16 videos only";
