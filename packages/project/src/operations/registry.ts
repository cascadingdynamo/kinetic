import { quoted } from "@kinetic/engine";
import { aboutProblems } from "./about.js";
import { addAsset } from "./add-asset.js";
import { addClip } from "./add-clip.js";
import { addMarker } from "./add-marker.js";
import { addModifier } from "./add-modifier.js";
import { addTrack } from "./add-track.js";
import { moveClip } from "./move-clip.js";
import { moveClips } from "./move-clips.js";
import { moveMarker } from "./move-marker.js";
import { moveModifier } from "./move-modifier.js";
import { muteCheck } from "./mute-check.js";
import { removeAsset } from "./remove-asset.js";
import { removeClip } from "./remove-clip.js";
import { removeKeyframe } from "./remove-keyframe.js";
import { removeMarker } from "./remove-marker.js";
import { removeModifier } from "./remove-modifier.js";
import { removeTrack } from "./remove-track.js";
import { reorderTracks } from "./reorder-tracks.js";
import { replaceClips } from "./replace-clips.js";
import { replaceDocument } from "./replace-document.js";
import { restoreAsset } from "./restore-asset.js";
import { restoreMembers } from "./restore-members.js";
import { restorePref } from "./restore-pref.js";
import { restoreRemoved } from "./restore-removed.js";
import { restoreTiming } from "./restore-timing.js";
import { restoreValue } from "./restore-value.js";
import { restoreValues } from "./restore-values.js";
import { setAnimated } from "./set-animated.js";
import { setAssetPath } from "./set-asset-path.js";
import { setAudioClip } from "./set-audio-clip.js";
import { setClipGroup } from "./set-clip-group.js";
import { setClipMeta } from "./set-clip-meta.js";
import { setKeyframe } from "./set-keyframe.js";
import { setMarkerName } from "./set-marker-name.js";
import { setModifierEnabled } from "./set-modifier-enabled.js";
import { setProjectPref } from "./set-project-pref.js";
import { setProp } from "./set-prop.js";
import { setTrackMeta } from "./set-track-meta.js";
import { splitClip } from "./split-clip.js";
import { trimClip } from "./trim-clip.js";
import type { Operation } from "./types.js";
import { unmuteCheck } from "./unmute-check.js";
import { updateSettings } from "./update-settings.js";

/** Every kind of edit, by type. The built-in ones are here from the start. */
const operations = new Map<string, Operation<unknown>>(
  [
    setProjectPref,
    restorePref,
    addClip,
    removeClip,
    moveClip,
    moveClips,
    trimClip,
    splitClip,
    replaceClips,
    restoreRemoved,
    setProp,
    setKeyframe,
    removeKeyframe,
    setAnimated,
    restoreValue,
    setClipMeta,
    setAudioClip,
    setClipGroup,
    addTrack,
    removeTrack,
    reorderTracks,
    setTrackMeta,
    addModifier,
    removeModifier,
    moveModifier,
    setModifierEnabled,
    restoreMembers,
    addAsset,
    removeAsset,
    setAssetPath,
    restoreAsset,
    addMarker,
    setMarkerName,
    moveMarker,
    removeMarker,
    updateSettings,
    restoreTiming,
    restoreValues,
    muteCheck,
    unmuteCheck,
    replaceDocument,
  ].map((op) => [op.type, op as Operation<unknown>]),
);

/**
 * Adds a kind of edit. Throws if its type is taken, or if it is public and not fully described
 * (`aboutProblems`: agents learn it from its `about`, issue #210).
 */
export function registerOperation<P>(op: Operation<P>): void {
  if (operations.has(op.type))
    throw new Error(`An operation ${quoted(op.type)} is already registered`);
  if (op.putsBackAssets && op.internal !== true)
    throw new Error(
      `Operation ${quoted(op.type)} sets putsBackAssets: only an internal operation (an undo) may put back asset paths the shared rule refuses`,
    );
  const gaps = aboutProblems(op as Operation<unknown>);
  if (gaps.length > 0) throw new Error(gaps.join("; "));
  operations.set(op.type, op as Operation<unknown>);
}

export function getOperation(type: string): Operation<unknown> | undefined {
  return operations.get(type);
}

/** Every registered type, internal ones included. */
export function operationTypes(): string[] {
  return [...operations.keys()];
}

/**
 * The types agents and extensions may run: every registered type that isn't `internal` (undo
 * steps, outside edits), read from the flag, never a hand list.
 */
export function publicOperationTypes(): string[] {
  return [...operations.values()].filter((op) => op.internal !== true).map((op) => op.type);
}
