import { TRANSFORM_KEYS, type Transform } from "@kinetic/engine";
import type { OperationCall } from "@kinetic/project";
import { type EditedClip, editValue } from "../../editing/edit-value.js";
import { selectedClips } from "../../editing/selected-clips.js";
import { useStore } from "../../store.js";
import { type ClipGeometry, getPreviewGeometry, type PreviewGeometry } from "./playback.js";

export interface PreviewTarget extends ClipGeometry {
  clip: EditedClip;
  frame: number;
}

/** A stale bitmap must never direct an edit to another frame or an invisible clip. */
export function resolveTarget(
  doc: unknown,
  ids: readonly string[],
  frame: number,
  shown: PreviewGeometry | null,
): PreviewTarget | null {
  if (!shown || shown.frame !== frame || ids.length !== 1) return null;
  const item = shown.clips.find((c) => c.clipId === ids[0]);
  if (!item) return null;
  const [selected] = selectedClips(doc, ids);
  if (!selected?.visual || selected.locked || selected.clip.enabled === false) return null;
  return { ...item, clip: selected.clip, frame };
}

export function previewTarget(): PreviewTarget | null {
  const { project, playback, selection } = useStore.getState();
  if (!project || project.load.readOnly || playback.playing) return null;
  return resolveTarget(project.load.project, selection.clips, playback.frame, getPreviewGeometry());
}

/** Always compare with the press snapshot, including when a drag returns to its origin. */
export function handleCalls(target: PreviewTarget, change: Partial<Transform>): OperationCall[] {
  const calls: OperationCall[] = [];
  for (const key of TRANSFORM_KEYS) {
    const value = change[key];
    if (value === undefined || value === target.transform[key]) continue;
    if (!Number.isFinite(value)) return [];
    calls.push(
      ...editValue({ clip: target.clip, frame: target.frame, path: ["transform", key], value }),
    );
  }
  return calls;
}
