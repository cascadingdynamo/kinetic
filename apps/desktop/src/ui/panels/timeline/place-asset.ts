/**
 * Puts an asset the project has on the Timeline, copying nothing (the Assets panel): by the rule
 * dropped files land by (`clipsOf`), at the pointer's `place` or else at the playhead. A picture's
 * size and a sound's length aren't stored in project.json, so they are read first. The clip is the
 * selection afterwards and has the keyboard, unless the user has gone on to something else.
 */
import { createOperationContext } from "@kinetic/project";
import { replaceSelection } from "../../../shared/selection.js";
import { t, userText } from "../../../shared/strings/index.js";
import { busyElsewhere, whereabouts } from "../../busy-elsewhere.js";
import { applyBatch, endGestureFirst } from "../../history.js";
import { setProjectSelection } from "../../selection.js";
import { useStore } from "../../store.js";
import { videoSizeOf } from "../../video-size.js";
import { whenQuiet } from "../../when-quiet.js";
import { newClipLength, newTrack } from "./add-clip.js";
import { sayClipAdded } from "./clip-added.js";
import { clipsOf, type PlacedAsset } from "./model/import-clips.js";
import type { PointerPlace } from "./model/landing.js";
import { currentTimelineModel } from "./use-model.js";
import { timelineViewport } from "./viewport-handle.js";

/** A picture's size as shown, a phone's rotation counted. Reads the header; decodes no pixels. */
export async function pictureSizeOf(file: Blob): Promise<{ width: number; height: number } | null> {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => resolve(null);
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** What placing needs of the picture or sound `asset`; null when its file can't be read. */
async function factsOf(asset: string): Promise<PlacedAsset | null> {
  const project = useStore.getState().project;
  if (project?.sessionId === undefined) return null;
  const source = project.waveSources?.[asset];
  if (source !== undefined) {
    const sound = await window.kinetic.project.soundPiece(source, 0, 0, project.sessionId);
    return sound && "seconds" in sound ? { kind: "audio", asset, seconds: sound.seconds } : null;
  }
  const file = project.load.assets.find((a) => a.id === asset && a.kind === "image");
  const size = file && (await pictureSizeOf(new Blob([file.bytes as Uint8Array<ArrayBuffer>])));
  return size ? { kind: "image", asset, ...size } : null;
}

/** False when nothing was added, which a toast says: a font, a file that can't be read, or a
    refused change. `name`: what History calls it. */
export async function placeAsset(
  asset: string,
  name: string,
  place?: PointerPlace,
): Promise<boolean> {
  endGestureFirst();
  const asked = useStore.getState();
  const began = whereabouts();
  const at = place ?? {
    frame: asked.playback.frame,
    fps: asked.project?.fps ?? 30,
    focused: began.selection.track,
  };
  const facts = await factsOf(asset);
  await whenQuiet();
  // the document as it is now: it may have changed, or closed, during the read
  const project = useStore.getState().project;
  if (!project || project.sessionId !== asked.project?.sessionId) return false;
  if (!facts) {
    const what = t("assets.place.what", { file: userText(name) });
    asked.toast(t("app.error.toast", { what, fix: t("assets.place.fix") }), "bad");
    return false;
  }
  const model = currentTimelineModel();
  const { calls, clips } = clipsOf([facts], {
    model,
    place: at,
    fps: project.fps,
    video: videoSizeOf(project.load.project),
    length: newClipLength(project.fps),
    newId: createOperationContext().newId,
    newTrack: (id, kind, made) => newTrack(model, id, kind, made),
  });
  const labelText = t("command.clip.addComponent", { name: userText(name) });
  if (!(await applyBatch(calls, { by: "you", labelText }))) return false;
  const after = currentTimelineModel();
  const box = clips[0] === undefined ? undefined : after.clips.get(clips[0]);
  if (!box) return false;
  const track = after.tracks[box.track];
  if (!busyElsewhere(began)) {
    setProjectSelection(replaceSelection({ clips: [box.id] }));
    if (track) timelineViewport()?.reveal?.(track.id, box.id);
  }
  sayClipAdded(box.name, track?.name ?? "");
  return true;
}
