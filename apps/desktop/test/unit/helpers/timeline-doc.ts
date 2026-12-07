/**
 * Projects for the Timeline model's tests (`ui/panels/timeline/model/`): a small one every case
 * reads, and a big one for the windowing and budget rows. Both validate, so the operations the
 * model's edits produce can be applied to them.
 */
import type { ProjectDoc } from "@kinetic/project";

type Obj = Record<string, unknown>;

const kf = (id: string, frame: number, value: number): Obj => ({ id, frame, value });

const rect = (id: string, from: number, duration: number, extra: Obj = {}): Obj => ({
  id,
  component: "Rect",
  from,
  duration,
  props: {},
  ...extra,
});

/**
 * Tracks, top to bottom:
 * - `main` (visual): a 0–30, b 60–90 (keys: x at 60 and 75, w at 75, and one at 120 past its end;
 *   a Shadow's x at 80), c 100–110.
 * - `over` (visual): d 40–50.
 * - `sound` (audio): s 0–40.
 * - `held` (visual, locked): e 200–210.
 *
 * The length fits the final clip by default (`"fit"`, new projects' default since release 3), so
 * every Timeline test meets the length a drag's preview changes (release fix C1).
 */
export function timelineDoc(o: { durationFrames?: number | "fit" } = {}): ProjectDoc {
  return {
    schemaVersion: 3,
    settings: {
      width: 1920,
      height: 1080,
      fps: 30,
      durationFrames: o.durationFrames ?? "fit",
      background: "#000000",
    },
    assets: [{ id: "snd", type: "audio", path: "a.wav" }],
    tracks: [
      {
        id: "main",
        name: "Main",
        kind: "visual",
        clips: [
          rect("a", 0, 30),
          rect("b", 60, 30, {
            transform: { x: { keyframes: [kf("k1", 60, 0), kf("k2", 75, 10), kf("k3", 120, 0)] } },
            props: { w: { keyframes: [kf("k4", 75, 100)] } },
            modifiers: [
              { id: "m1", type: "Shadow", props: { x: { keyframes: [kf("k5", 80, 4)] } } },
            ],
          }),
          rect("c", 100, 10),
        ],
      },
      { id: "over", name: "Over", kind: "visual", clips: [rect("d", 40, 10)] },
      {
        id: "sound",
        name: "Sound",
        kind: "audio",
        clips: [{ id: "s", asset: "snd", from: 0, duration: 40 }],
      },
      { id: "held", name: "Held", kind: "visual", locked: true, clips: [rect("e", 200, 10)] },
    ],
  };
}

/**
 * `tracks` visual tracks of `perTrack` clips each, 15 frames long every 20 frames, each with two
 * keys on its x: the windowing and budget rows' project.
 */
export function bigProject(tracks: number, perTrack: number): ProjectDoc {
  let k = 0;
  return {
    schemaVersion: 3,
    settings: {
      width: 1920,
      height: 1080,
      fps: 30,
      durationFrames: "fit",
      background: "#000000",
    },
    assets: [],
    tracks: Array.from({ length: tracks }, (_, t) => ({
      id: `t${t}`,
      name: `Track ${t}`,
      kind: "visual",
      clips: Array.from({ length: perTrack }, (_, i) =>
        rect(`c${t}_${i}`, i * 20, 15, {
          transform: {
            x: { keyframes: [kf(`k${k++}`, i * 20, 0), kf(`k${k++}`, i * 20 + 14, 200)] },
          },
        }),
      ),
    })),
  };
}
