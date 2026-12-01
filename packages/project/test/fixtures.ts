import { type ComponentRegistry, defineComponent, p } from "@video-app/engine";

const Box = defineComponent<unknown>({
  name: "Box",
  props: {
    size: p.number({ min: 0, default: 100 }),
    fill: p.color(),
    label: p.text(),
  },
  draw: () => {},
});

export const registry: ComponentRegistry = new Map([["Box", Box]]);

export function minimal(): Record<string, unknown> {
  return {
    schemaVersion: 1,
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

export function clip(id: string, from: number, duration: number, extra: object = {}) {
  return { id, component: "Box", from, duration, props: {}, ...extra };
}
