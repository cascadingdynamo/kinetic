/** The clips that dropped files become (`clipsOf`), placed by the Add menu's landing rule: the
    pictures one after another on one track, each sound on a track of its own. A font is no clip. */
import type { OperationCall, OperationContext } from "@kinetic/project";
import type { ImportedAsset } from "../../../../shared/imports.js";
import { landing, laneRefuses, type NewClip, type PointerPlace } from "./landing.js";
import type { TimelineModel } from "./model.js";

/** A picture's size in the video: its own, made smaller to fit but never larger. */
export function pictureSize(
  picture: { width: number; height: number },
  video: { width: number; height: number },
): { w: number; h: number } {
  const scale = Math.min(1, video.width / picture.width, video.height / picture.height);
  const side = (n: number) => Math.max(1, Math.round(n * scale));
  return { w: side(picture.width), h: side(picture.height) };
}

/** What a drag carries, as far as its types tell: how many pictures and sounds, and whether some
    item has no type (a folder, or a file of a kind the system doesn't know, such as HEIC). */
export interface Dragged {
  pictures: number;
  sounds: number;
  unknown: number;
}

/** Whether the lane under the pointer can take nothing of what is dragged. */
export function refusesAll(lane: TimelineModel["tracks"][number], d: Dragged): boolean {
  if (lane.locked) return true;
  const takes = (kind: NewClip["kind"], count: number) => count > 0 && !laneRefuses(lane, kind);
  return !takes("visual", d.pictures + d.unknown) && !takes("audio", d.sounds + d.unknown);
}

export function clipsOf(
  files: readonly ImportedAsset[],
  at: {
    model: TimelineModel;
    place: PointerPlace;
    fps: number;
    video: { width: number; height: number };
    /** A picture's length, in frames. */
    length: number;
    newId: OperationContext["newId"];
    /** The call that adds a track; `made`: how many of this change's came before it. */
    newTrack: (id: string, kind: NewClip["kind"], made: number) => OperationCall;
  },
): { calls: OperationCall[]; clips: string[] } {
  const { model, place, newId } = at;
  const calls: OperationCall[] = [];
  const clips: string[] = [];
  let made = 0;
  const trackFor = (track: string | null, kind: NewClip["kind"]): string => {
    if (track !== null) return track;
    const id = newId("t");
    calls.push(at.newTrack(id, kind, made++));
    return id;
  };
  const add = (track: string, clip: Record<string, unknown>) => {
    const id = newId("c");
    calls.push({ type: "addClip", payload: { track, clip: { id, ...clip } } });
    clips.push(id);
  };

  const pictures = files.flatMap((f) => (f.kind === "image" ? [f] : []));
  if (pictures.length > 0) {
    // placed as one piece, so they stay together
    const length = at.length * pictures.length;
    const spot = landing(model, { kind: "visual", from: place.frame, length }, place);
    const track = trackFor(spot.track, "visual");
    for (const [i, f] of pictures.entries()) {
      const props = { asset: f.asset, ...pictureSize(f, at.video), fit: "contain" };
      add(track, {
        component: "Image",
        from: spot.from + i * at.length,
        duration: at.length,
        props,
      });
    }
  }

  const used = new Set<string>();
  for (const f of files) {
    if (f.kind !== "audio") continue;
    const duration = Math.max(1, Math.ceil(f.seconds * at.fps));
    const clip: NewClip = { kind: "audio", from: place.frame, length: duration };
    const free = { ...model, tracks: model.tracks.filter((t) => !used.has(t.id)) };
    const lane = free.tracks.find((t) => t.id === place.track);
    // the first goes to the lane pointed at; the others, and all from a lane for pictures, where
    // a sound without a pointer goes
    const pointed = lane !== undefined && laneRefuses(lane, "audio") === undefined;
    const spot = landing(free, clip, pointed ? place : undefined);
    if (spot.track !== null) used.add(spot.track);
    add(trackFor(spot.track, "audio"), { asset: f.asset, from: spot.from, duration });
  }
  return { calls, clips };
}
