import type { ComponentRegistry, DrawTime } from "./component.js";
import { type Animatable, resolveAnimatable } from "./keyframes.js";
import { type PropDef, p, propValueSchema } from "./props.js";
import { defaultTransform, TRANSFORM_KEYS, type Transform } from "./transform.js";

/** Minimal structural view of a project; the project package's `Project` satisfies it. */
export interface ResolvableClip {
  id: string;
  component: string;
  from: number;
  duration: number;
  props: Record<string, unknown>;
  transform?: Partial<Record<keyof Transform, Animatable<number>>>;
}

export interface ResolvableProject {
  settings: {
    width: number;
    height: number;
    fps: number;
    durationFrames: number;
    background: string;
  };
  tracks: ReadonlyArray<
    | { kind: "visual"; clips: ReadonlyArray<ResolvableClip> }
    | { kind: "audio"; clips: ReadonlyArray<unknown> }
  >;
}

export interface DrawItem {
  clipId: string;
  component: string;
  props: Record<string, unknown>;
  transform: Transform;
  time: Omit<DrawTime, "random">;
  /** Props (and "transform.<key>") that fell back to their default. */
  propIssues: string[];
}

export interface DrawList {
  frame: number;
  width: number;
  height: number;
  background: string;
  items: DrawItem[];
}

const numberSchema = propValueSchema(p.number());

function resolveProp(def: PropDef, value: unknown, frame: number): unknown {
  switch (def.kind) {
    case "number":
    case "int":
    case "color":
      return resolveAnimatable(value as Animatable<unknown>, frame, def.kind);
    case "select":
    case "asset":
      return resolveAnimatable(value as Animatable<unknown>, frame, "discrete");
    default:
      return value;
  }
}

/** Pure: what is on screen at `frame`, in draw order (track 0 first). */
export function resolveFrame(
  project: ResolvableProject,
  components: ComponentRegistry,
  frame: number,
): DrawList {
  const { width, height, fps, durationFrames, background } = project.settings;
  if (!Number.isInteger(frame) || frame < 0 || frame >= durationFrames) {
    throw new RangeError(
      `frame must be an integer in [0, ${durationFrames - 1}] (durationFrames=${durationFrames}), got ${frame}`,
    );
  }
  const items: DrawItem[] = [];
  for (const track of project.tracks) {
    if (track.kind !== "visual") continue;
    for (const clip of track.clips) {
      if (frame < clip.from || frame >= clip.from + clip.duration) continue;
      const propIssues: string[] = [];

      const transform = defaultTransform(width, height);
      for (const key of TRANSFORM_KEYS) {
        const raw = clip.transform?.[key];
        if (raw === undefined) continue;
        if (numberSchema.safeParse(raw).success) {
          transform[key] = resolveAnimatable(raw, frame, "number");
        } else {
          propIssues.push(`transform.${key}`);
        }
      }

      const props: Record<string, unknown> = {};
      const def = components.get(clip.component);
      if (def) {
        for (const [name, pd] of Object.entries(def.props)) {
          const raw = clip.props[name];
          if (raw === undefined) {
            props[name] = structuredClone(pd.default);
            continue;
          }
          // Leftover keys in object values are only warnings: drop them, keep the value.
          const parsed = propValueSchema(pd, { unknownKeys: "strip" }).safeParse(raw);
          if (parsed.success) {
            props[name] = resolveProp(pd, parsed.data, frame);
          } else {
            props[name] = structuredClone(pd.default);
            propIssues.push(name);
          }
        }
      }

      const clipFrame = frame - clip.from;
      items.push({
        clipId: clip.id,
        component: clip.component,
        props,
        transform,
        time: {
          frame,
          clipFrame,
          clipDuration: clip.duration,
          progress: clipFrame / clip.duration,
          fps,
          width,
          height,
        },
        propIssues,
      });
    }
  }
  return { frame, width, height, background, items };
}
