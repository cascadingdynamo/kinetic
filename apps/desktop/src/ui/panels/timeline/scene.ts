/**
 * What the Timeline panel draws, in pixels (plan Task 27): the lanes and the clips on screen for
 * a view, each clip's box and its diamonds, and the selection. The playhead is not part of it:
 * playing redraws only the playhead's own parts (the ruler, its line, the diamonds it is on),
 * so a frame of playback costs the same at fit as zoomed in. The model
 * (`model/`) holds the project's time; this turns it into places, and the components only put
 * what it gives where it says (no geometry in a component).
 *
 * Windowing: only the lanes and clips that show, with OVERSCAN_PX around the box, so a scroll or
 * a pan of less than that draws nothing new before the next render. Finding them is sub-linear in
 * the clips (`visibleClips`), so a 500-clip project draws a screenful, not 500.
 *
 * A clip far wider than the box is cut to the box and the margin (a 1000× zoom would otherwise
 * ask for a box of millions of pixels); one under MIN_CLIP_PX wide is drawn that wide, to be seen
 * and hit. A clip that starts left of the view keeps its name at the view's left edge (`nameX`),
 * so a zoomed-in Timeline still says what each clip is.
 */

import type { ClipLabel } from "@kinetic/project";
import type { View } from "../../look/kit/viewport-math.js";
import { framesPx, frameX, rawFrameAtX } from "./model/frames.js";
import { type LaneDims, type LaneLayout, lanesInY } from "./model/lanes.js";
import { groupOf, type TimelineModel, visibleClips } from "./model/model.js";
import { WAVE_COLUMN_PX } from "./waveform/peaks.js";

/**
 * The look pick T1 A (compact): 34 px a track (`--k-tl-lane-h`), a value row 20 px when a clip is
 * expanded, the diamonds' centre 24 px into the lane, under the name (`--k-tlclip-keys-top` and
 * the clip's inset put them there: 3 + 15 + half of 12).
 */
export const TIMELINE_DIMS: LaneDims = { laneHeight: 34, rowHeight: 20, keyRow: 24 };
/** Drawn around the box on every side, so a small scroll or pan shows what is already there. */
export const OVERSCAN_PX = 64;
/** The narrowest a clip is drawn. */
export const MIN_CLIP_PX = 2;
/** Half a diamond (`--k-icon-xs`): a diamond's centre stays this far inside its clip, so one on a
    clip's first or last frame shows whole and doesn't meet the next clip's. */
export const KEY_HALF_PX = 6;

export interface DrawnKey {
  readonly frame: number;
  /** From the drawn clip's left edge. */
  readonly x: number;
}

export interface DrawnClip {
  readonly id: string;
  readonly name: string;
  /** Its track's name, and its frames (from, and the frame after its last): its accessible name. */
  readonly track: string;
  readonly from: number;
  readonly end: number;
  readonly label?: ClipLabel;
  readonly enabled: boolean;
  /** In a group (it selects and moves with the group's other clips). */
  readonly grouped: boolean;
  /** Its group's id, while the group has two or more clips (pointing at it rings the others). */
  readonly group?: string;
  /** An audio clip's sound (Task 39): its asset, and the content frames (fractional: drawing
      only) its drawn box shows, from its left to its right. */
  readonly sound?: { readonly asset: string; readonly from: number; readonly to: number };
  readonly selected: boolean;
  /** On a locked track. */
  readonly locked: boolean;
  /** Its left edge and width in the lanes' box (cut to the box and the margin). */
  readonly x: number;
  readonly w: number;
  /** Its lane's top, in the lanes' full height. */
  readonly top: number;
  /** How far right of its left edge its name sits: 0, or as far as the view's left edge. */
  readonly nameX: number;
  /** Its clip row's diamonds, one per frame that has keys, inside what is drawn. */
  readonly keys: readonly DrawnKey[];
}

export interface DrawnLane {
  readonly id: string;
  readonly name: string;
  readonly kind: "visual" | "audio";
  readonly locked: boolean;
  /** Hidden or muted (`TrackBox.off`). */
  readonly off: boolean;
  readonly index: number;
  readonly y: number;
  readonly height: number;
}

export interface Scene {
  readonly lanes: readonly DrawnLane[];
  readonly clips: readonly DrawnClip[];
  /** Every lane's height together: the scroll height. */
  readonly height: number;
}

export interface SceneInput {
  model: TimelineModel;
  layout: LaneLayout;
  /** The Viewport's view on x: pixels a frame and frame 0's x. */
  view: View;
  /** The lanes' box: its width, the scroll position and the height it shows. */
  width: number;
  scrollTop: number;
  viewHeight: number;
  selected: ReadonlySet<string>;
}

export function timelineScene(o: SceneInput): Scene {
  const { model, layout, view } = o;
  const left = -OVERSCAN_PX;
  const right = o.width + OVERSCAN_PX;
  const shown = lanesInY(
    layout,
    o.scrollTop - OVERSCAN_PX,
    o.scrollTop + o.viewHeight + OVERSCAN_PX,
  );
  const lanes: DrawnLane[] = [];
  const clips: DrawnClip[] = [];
  if (!shown || !(view.scale > 0)) return { lanes, clips, height: layout.height };
  for (let i = shown.first; i <= shown.last; i++) {
    const lane = layout.lanes[i];
    const t = model.tracks[i];
    if (!lane || !t) continue;
    lanes.push({
      id: t.id,
      name: t.name,
      kind: t.kind,
      locked: t.locked,
      off: t.off,
      index: i,
      y: lane.y,
      height: lane.height,
    });
  }
  const frames = {
    from: Math.max(0, Math.floor(rawFrameAtX(view, left))),
    to: Math.max(0, Math.ceil(rawFrameAtX(view, right))),
  };
  for (const c of visibleClips(model, frames, shown)) {
    const x0 = frameX(view, c.from);
    const x1 = x0 + framesPx(view, c.end - c.from);
    if (x1 <= left || x0 >= right) continue;
    let x = Math.max(x0, left);
    // Overscan up to one extra column, anchoring the wave to absolute clip pixels.
    if (c.sound && x > x0) x = x0 + Math.floor((x - x0) / WAVE_COLUMN_PX) * WAVE_COLUMN_PX;
    let w = Math.min(x1, right) - x;
    if (w < MIN_CLIP_PX) {
      x -= (MIN_CLIP_PX - w) / 2;
      w = MIN_CLIP_PX;
    }
    const keys: DrawnKey[] = [];
    for (const k of c.keys) {
      if (keys.at(-1)?.frame === k.frame) continue;
      const kx = frameX(view, k.frame) - x;
      if (kx < 0 || kx > w) continue;
      // inside the clip (a clip narrower than a diamond: its middle)
      const inside =
        w < 2 * KEY_HALF_PX ? w / 2 : Math.min(Math.max(kx, KEY_HALF_PX), w - KEY_HALF_PX);
      keys.push({ frame: k.frame, x: inside });
    }
    const t = model.tracks[c.track];
    // a group of one (its other clips deleted) is not called grouped
    const grouped = groupOf(model, c.id).length > 1;
    clips.push({
      id: c.id,
      name: c.name,
      track: t?.name ?? "",
      from: c.from,
      end: c.end,
      ...(c.label ? { label: c.label } : {}),
      enabled: c.enabled,
      grouped,
      ...(grouped && c.group !== undefined ? { group: c.group } : {}),
      ...(c.sound
        ? {
            sound: {
              asset: c.sound.asset,
              // a clip widened to its least width shows no more than its own frames
              from: c.sound.offset + Math.max(0, (x - x0) / framesPx(view, 1)),
              to: c.sound.offset + Math.min(c.end - c.from, (x + w - x0) / framesPx(view, 1)),
            },
          }
        : {}),
      selected: o.selected.has(c.id),
      locked: t?.locked === true,
      x,
      w,
      top: layout.lanes[c.track]?.y ?? 0,
      nameX: Math.max(0, -x),
      keys,
    });
  }
  return { lanes, clips, height: layout.height };
}

/** The clips the pointer's clip `pointed` rings (owner pick, Task 37 step 0c): its group's other
    clips, so several groups that look alike tell apart while pointed at. None for a clip in no
    group, or no clip. */
export function matesOf(
  clips: readonly { readonly id: string; readonly group?: string | undefined }[],
  pointed: string | null,
): ReadonlySet<string> {
  const group = pointed === null ? undefined : clips.find((c) => c.id === pointed)?.group;
  if (group === undefined) return new Set();
  return new Set(clips.filter((c) => c.group === group && c.id !== pointed).map((c) => c.id));
}
