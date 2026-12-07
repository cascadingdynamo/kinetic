import { type ComponentRegistry, defineComponent, p } from "@kinetic/engine";

const Box = defineComponent<unknown>({
  name: "Box",
  props: {
    size: p.number({ min: 0, default: 100 }),
    fill: p.color(),
    label: p.text(),
    shape: p.select({ options: ["square", "circle"] }),
    img: p.asset({ kind: "image" }),
  },
  draw: () => {},
});

export const registry: ComponentRegistry = new Map([["Box", Box]]);

/** The smallest valid project in the current format (v3). */
export function minimal(): Record<string, unknown> {
  return {
    schemaVersion: 3,
    settings: { width: 1920, height: 1080, fps: 30, durationFrames: 450, background: "#000000" },
    assets: [],
    tracks: [
      {
        id: "t1",
        name: "Main",
        kind: "visual",
        clips: [{ id: "c1", component: "Box", from: 0, duration: 30, props: { size: 50 } }],
      },
    ],
  };
}

/** The same project in format v1 (kept for the v1 to v2 migration tests). */
export function minimalV1(): Record<string, unknown> {
  return { ...minimal(), schemaVersion: 1 };
}

export function clip(id: string, from: number, duration: number, extra: object = {}) {
  return { id, component: "Box", from, duration, props: {}, ...extra };
}

/** A v2 keyframe: `kf("k1", 0, 1)` is `{ id: "k1", frame: 0, value: 1 }`. */
export function kf(id: string, frame: number, value: unknown, extra: object = {}) {
  return { id, frame, value, ...extra };
}

/**
 * A project for the structure and project operations: three assets (audio "snd" used by s1,
 * image "pic" used by c2's img, font "font" unused); t1 (c1 named and labelled, c2 with keys and
 * two modifiers m1 Shadow and m2 a disabled Blur); a locked t2 (c3 with a keyed transform.x and
 * modifiers m3, m4); an audio track a3 (s1); one muted check for c1.
 */
export function editingDoc(): Record<string, unknown> {
  const d = minimal();
  d.assets = [
    { id: "snd", type: "audio", path: "a.wav" },
    { id: "pic", type: "image", path: "p.png" },
    { id: "font", type: "font", path: "f.ttf" },
  ];
  d.tracks = [
    {
      id: "t1",
      name: "Main",
      kind: "visual",
      clips: [
        clip("c1", 0, 30, { name: "Intro", label: "red", props: { size: 50 } }),
        clip("c2", 60, 30, {
          props: { img: "pic", size: { keyframes: [kf("k1", 60, 0), kf("k2", 89, 10)] } },
          modifiers: [
            { id: "m1", type: "Shadow", props: { x: 4 } },
            { id: "m2", type: "Blur", enabled: false, props: { radius: 2 } },
          ],
        }),
      ],
    },
    {
      id: "t2",
      name: "Locked",
      kind: "visual",
      locked: true,
      clips: [
        clip("c3", 0, 30, {
          props: { size: 5 },
          transform: { x: { keyframes: [kf("k9", 0, 0), kf("k10", 20, 5)] } },
          modifiers: [
            { id: "m3", type: "Blur", props: {} },
            { id: "m4", type: "Shadow", props: {} },
          ],
        }),
      ],
    },
    {
      id: "a3",
      name: "Sound",
      kind: "audio",
      clips: [{ id: "s1", asset: "snd", from: 0, duration: 40 }],
    },
  ];
  d.checks = { muted: [{ check: "offscreen", clip: "c1", reason: "on purpose" }] };
  return d;
}
