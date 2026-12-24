/** Files dragged over the lanes: where they would go (`dropPlace`), what shows it (`askedOutline`)
    and the clips they become (`clipsOf`), placed by the Add menu's landing rule: the pictures one
    after another on one track, each sound on a track of its own. A font is no clip. */
import type { OperationCall, OperationContext } from "@kinetic/project";
import { MAX_SOUND_SECONDS } from "../../../../shared/readable-sounds.js";
import type { View } from "../../../look/kit/viewport-math.js";
import { frameUnderX } from "./frames.js";
import { landing, laneRefuses, type NewClip, type PointerPlace, placeAt } from "./landing.js";
import { type LaneLayout, laneAtY } from "./lanes.js";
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

/** What placing needs to know of an asset. */
export type PlacedAsset =
  | { kind: "image"; asset: string; width: number; height: number }
  | { kind: "audio"; asset: string; seconds: number }
  | { kind: "font"; asset: string };

type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">;
const inBox = (b: Box, p: { x: number; y: number }) =>
  p.x >= b.left && p.x < b.right && p.y >= b.top && p.y < b.bottom;

/** The place under the pointer, or null off the lanes. `lanes`: their whole box, `shown`: the box
    they scroll in, which other panels lie around. */
export function dropPlace(
  at: { x: number; y: number },
  lanes: Box,
  shown: Box,
  layout: LaneLayout,
  view: View,
  fps: number,
): PointerPlace | null {
  if (!inBox(lanes, at) || !inBox(shown, at)) return null;
  const lane = laneAtY(layout, at.y - lanes.top);
  return {
    track: lane === undefined ? null : (layout.lanes[lane]?.track ?? null),
    frame: frameUnderX(view, at.x - lanes.left),
    fps,
  };
}

/** What the lanes show while the Add menu is open at `place`, or while `what` is dragged there:
    where the clips would go (frames, and the top of their lane), or the lane that can't take them. */
export function askedOutline(o: {
  model: TimelineModel;
  layout: LaneLayout;
  place: PointerPlace;
  what?: Dragged | undefined;
  /** A new clip's length, in frames. */
  length: number;
}): { refused: string } | { from: number; length: number; y: number } {
  const { model, layout, place, what } = o;
  const lane = model.tracks.find((t) => t.id === place.track);
  if (lane && (what ? refusesAll(lane, what) : laneRefuses(lane, "visual")))
    return { refused: lane.id };
  const onlySounds = what !== undefined && what.sounds > 0 && what.pictures + what.unknown === 0;
  const kind = lane?.kind ?? (onlySounds ? "audio" : "visual");
  // shortcut: a dragged sound's length can't be read before the drop, so its outline has a
  // picture's; measure it if that misleads
  const length = o.length * (kind === "visual" ? Math.max(1, what?.pictures ?? 1) : 1);
  const { from } = landing(model, { kind, from: place.frame, length }, place);
  // a new track comes under the last lane
  return { from, length, y: layout.lanes.find((l) => l.track === lane?.id)?.y ?? layout.height };
}

/** Where clips go with no pointer: at the playhead, on the track with focus where it takes them. */
export interface PlayheadPlace {
  frame: number;
  fps: number;
  focused: string | undefined;
}

export function clipsOf(
  files: readonly PlacedAsset[],
  at: {
    model: TimelineModel;
    place: PointerPlace | PlayheadPlace;
    fps: number;
    video: { width: number; height: number };
    /** A picture's length, in frames. */
    length: number;
    newId: OperationContext["newId"];
    /** The call that adds a track; `made`: how many of this change's came before it. */
    newTrack: (id: string, kind: NewClip["kind"], made: number) => OperationCall;
  },
): { calls: OperationCall[]; clips: string[] } {
  const { model, newId } = at;
  const place = placeAt(at.place, at.fps);
  const pointer = "track" in place ? place : undefined;
  const focused = "track" in place ? undefined : place.focused;
  const calls: OperationCall[] = [];
  const clips: string[] = [];
  let made = 0;
  const used = new Set<string>();
  /** At the pointer, but where a clip without a pointer goes from a lane of the other kind, and
      from one that has a sound of this drop. */
  const spotFor = (asked: NewClip) => {
    const clip = { ...asked, focused };
    const lane = pointer && model.tracks.find((t) => t.id === pointer.track);
    const elsewhere = lane && (used.has(lane.id) || laneRefuses(lane, clip.kind) === "kind");
    const free = { ...model, tracks: model.tracks.filter((t) => !used.has(t.id)) };
    return landing(free, clip, elsewhere ? undefined : pointer);
  };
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
    const spot = spotFor({ kind: "visual", from: place.frame, length });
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

  for (const f of files) {
    if (f.kind !== "audio") continue;
    const duration = Math.max(1, Math.ceil(Math.min(f.seconds, MAX_SOUND_SECONDS) * at.fps));
    const spot = spotFor({ kind: "audio", from: place.frame, length: duration });
    if (spot.track !== null) used.add(spot.track);
    add(trackFor(spot.track, "audio"), { asset: f.asset, from: spot.from, duration });
  }
  return { calls, clips };
}
