import type { ComponentRegistry, DrawTime } from "./component.js";
import { type Animatable, resolveAnimatable } from "./keyframes.js";
import { PROP_KIND_TRAITS, type PropDef, p, propValueSchema } from "./props.js";
import { defaultTransform, TRANSFORM_KEYS, type Transform } from "./transform.js";

/** Minimal structural view of a project; the project package's `Project` satisfies it. */
export interface ResolvableClip {
  id: string;
  component: string;
  from: number;
  duration: number;
  props: Record<string, unknown>;
  transform?: Partial<Record<keyof Transform, Animatable<number>>>;
  /** Absent means true. A disabled clip is not drawn or heard. */
  enabled?: boolean;
}

/** The part of an audio clip the mix needs. */
export interface ResolvableAudioClip {
  id: string;
  asset: string;
  from: number;
  duration: number;
  volume?: number;
  enabled?: boolean;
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
    | { kind: "visual"; clips: ReadonlyArray<ResolvableClip>; hidden?: boolean }
    | { kind: "audio"; clips: ReadonlyArray<unknown>; muted?: boolean }
  >;
}

/**
 * The audio clips an audio mix plays: those on audio tracks that are not muted, minus disabled
 * clips. (Locked tracks still play: a lock is an editing rule.)
 *
 * Kinetic has no audio export yet, so nothing calls this today. It is the required entry point
 * for that mix (and any audio preview): build the mix from this list, never from
 * `project.tracks` directly, so muted tracks and disabled clips stay silent.
 */
export function audibleAudioClips(project: {
  tracks: ReadonlyArray<{ kind: string; clips: ReadonlyArray<unknown>; muted?: boolean }>;
}): ResolvableAudioClip[] {
  const out: ResolvableAudioClip[] = [];
  for (const track of project.tracks) {
    if (track.kind !== "audio" || track.muted === true) continue;
    // The cast relies on the project schema having validated audio clips.
    for (const clip of track.clips as ReadonlyArray<ResolvableAudioClip>) {
      if (clip.enabled !== false) out.push(clip);
    }
  }
  return out;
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
  const { interp } = PROP_KIND_TRAITS[def.kind];
  return interp === "none" ? value : resolveAnimatable(value as Animatable<unknown>, frame, interp);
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
    if (track.kind !== "visual" || track.hidden === true) continue;
    for (const clip of track.clips) {
      if (clip.enabled === false) continue;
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
