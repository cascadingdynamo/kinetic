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

/** The smallest valid project in the current format (v2). */
export function minimal(): Record<string, unknown> {
  return {
    schemaVersion: 2,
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
