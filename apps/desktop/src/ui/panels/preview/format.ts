/** Preview-side helpers for the video size. The pure parts live in ../../video-size.ts. */
import type { MenuEntry } from "../../look/kit/Menu.js";
import { type SafeArea, useStore } from "../../store.js";
import { safeAreasApply, type VideoSize, videoSizeOf } from "../../video-size.js";

export { safeAreasApply, videoSizeOf } from "../../video-size.js";

import { SAFE_AREAS } from "./SafeArea.js";

export function useVideoSize(): VideoSize {
  const project = useStore((s) => s.project);
  return videoSizeOf(project?.load.project);
}

/** Why the safe areas are off, shown next to them. */
export const SAFE_AREA_REASON = "9:16 videos only";

/** The Safe area menu: None, then each app; the apps are off (with the reason) unless the video is 9:16. */
export function safeAreaMenu(
  current: SafeArea,
  size: VideoSize,
  choose: (a: SafeArea) => void,
): MenuEntry[] {
  const off = !safeAreasApply(size.width, size.height);
  return [
    { label: current === "none" ? "✓ None" : "None", onSelect: () => choose("none") },
    ...SAFE_AREAS.map((a) => ({
      label: off ? `${a.name} (${SAFE_AREA_REASON})` : `${current === a.id ? "✓ " : ""}${a.name}`,
      disabled: off,
      onSelect: () => choose(a.id),
    })),
  ];
}
