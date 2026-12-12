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
import { keySchema } from "../../editing/key-schema.js";
import { keyShape } from "../../editing/keyframes.js";
import { KEY_ROW_HEIGHT } from "../../look/kit/timeline-geometry.js";
import type { View } from "../../look/kit/viewport-math.js";
import { framesPx, frameX, rawFrameAtX } from "./model/frames.js";
import { keyX, type LaneDims, type LaneLayout, lanesInY } from "./model/lanes.js";
import { preferStackKey, type TimelineModel, visibleClips } from "./model/model.js";

/** Drawn around the box on every side, so a small scroll or pan shows what is already there. */
export const OVERSCAN_PX = 64;
/** The narrowest a clip is drawn. */
export const MIN_CLIP_PX = 2;
/** Half a diamond (`--k-icon-xs`): a diamond's centre stays this far inside its clip, so one on a
    clip's first or last frame shows whole and doesn't meet the next clip's. */
export const KEY_HALF_PX = 6;
/**
 * The look pick T1 A (compact): 34 px a track (`--k-tl-lane-h`), a row per value when a clip is
 * expanded, the diamonds' centre 24 px into the lane, under the name (`--k-tlclip-keys-top` and
 * the clip's inset put them there: 3 + 15 + half of 12).
 */
export const TIMELINE_DIMS: LaneDims = {
  laneHeight: 34,
  rowHeight: KEY_ROW_HEIGHT,
  keyRow: 24,
  keyInset: KEY_HALF_PX,
};

export interface DrawnKey {
  readonly id: string;
  readonly shape: ReturnType<typeof keyShape>;
  readonly selected: boolean;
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
  /** Its clip row’s marks, one per drawn centre. */
  readonly keys: readonly DrawnKey[];
  readonly keyRows: readonly (readonly DrawnKey[])[];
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
  selectedKeys?: ReadonlySet<string>;
  schema?: ReturnType<typeof keySchema>;
}

const builtins = keySchema(null);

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
    let w = Math.min(x1, right) - x;
    if (w < MIN_CLIP_PX) {
      x -= (MIN_CLIP_PX - w) / 2;
      w = MIN_CLIP_PX;
    }
    const keys: DrawnKey[] = [];
    const keyRows: DrawnKey[][] = layout.expanded.has(c.id) ? c.rows.map(() => []) : [];
    const schema = o.schema ?? builtins;
    const discrete = c.rows.map((path) => schema(c.source, path) === "discrete");
    for (const k of c.keys) {
      const kx = frameX(view, k.frame) - x;
      if (kx < 0 || kx > w) continue;
      const mark: DrawnKey = {
        id: k.id,
        frame: k.frame,
        x: keyX(kx, w, TIMELINE_DIMS),
        shape: keyShape(k.easing, discrete[k.row] === true),
        selected: o.selectedKeys?.has(k.id) === true,
      };
      // Different frames can share a centre near the clip's inset edges.
      addMark(keys, mark, o.selectedKeys);
      const row = keyRows[k.row];
      if (row) addMark(row, mark, o.selectedKeys);
    }
    const t = model.tracks[c.track];
    clips.push({
      id: c.id,
      name: c.name,
      track: t?.name ?? "",
      from: c.from,
      end: c.end,
      ...(c.label ? { label: c.label } : {}),
      enabled: c.enabled,
      selected: o.selected.has(c.id),
      locked: t?.locked === true,
      x,
      w,
      top: layout.lanes[c.track]?.y ?? 0,
      nameX: Math.max(0, -x),
      keys,
      keyRows,
    });
  }
  return { lanes, clips, height: layout.height };
}

function addMark(row: DrawnKey[], mark: DrawnKey, selected: ReadonlySet<string> | undefined): void {
  const previous = row.at(-1);
  if (previous?.x !== mark.x) row.push(mark);
  else if (preferStackKey(previous, mark, selected)) row[row.length - 1] = mark;
}

/** The only playhead state a drawn clip needs. */
export function playheadKeyFrame(c: DrawnClip, frame: number): number | null {
  // Inset marks at different frames can coincide in the summary, yet
  // remain distinct on separate expanded rows.
  if (c.keys.some((k) => k.frame === frame)) return frame;
  return c.keyRows.some((row) => row.some((k) => k.frame === frame)) ? frame : null;
}
