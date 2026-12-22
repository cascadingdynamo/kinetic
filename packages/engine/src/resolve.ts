import type { DrawTime } from "./component.js";
import { type Animatable, resolveAnimatable } from "./keyframes.js";
import { type LengthSetting, projectLength } from "./length.js";
import type { ModifierRegistry } from "./modifiers/define.js";
import { BUILTIN_MODIFIERS } from "./modifiers/registry.js";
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
  /** Content frames skipped at the clip's start (ADR 0014). Absent means 0. */
  offset?: number;
  /** The length of the content the clip shows a part of (ADR 0014). Absent means offset + duration. */
  contentLength?: number;
  /** The clip's random identity for `time.random` (ADR 0014). Absent means the clip's id. */
  seed?: string;
  /** Absent means true. A disabled clip is not drawn or heard. */
  enabled?: boolean;
  /** Applied in order; a disabled one (enabled: false) is left out. */
  modifiers?: ReadonlyArray<{
    id: string;
    type: string;
    enabled?: boolean;
    props: Record<string, unknown>;
  }>;
}

/** The part of an audio clip the mix needs. */
export interface ResolvableAudioClip {
  id: string;
  asset: string;
  from: number;
  duration: number;
  /** Frames of the sound skipped at the clip's start (ADR 0014). Absent means 0. */
  offset?: number;
  volume?: number;
  enabled?: boolean;
}

export interface ResolvableProject {
  settings: {
    width: number;
    height: number;
    fps: number;
    /** A frame count, or "fit" (the length matches the final clip): read it with `projectLength`. */
    durationFrames: LengthSetting;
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
 * The mix (sound/) starts here, through `resolveSound`. Never read `project.tracks` for sound
 * directly, so muted tracks and disabled clips stay silent. Neither the Preview nor an export calls
 * the mix yet (#434, #435): export-sound.ts counts what an export leaves out.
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
  /** What `time.random` is seeded by: the clip's `seed`, else its id (ADR 0014). */
  seed: string;
  /** The clip's enabled, known modifiers in order, props resolved for this frame. */
  modifiers?: ResolvedModifier[];
  /**
   * Props (and "transform.<key>", "modifiers.<id>.<prop>") that fell back to their default, and
   * "modifiers.<id>" for a modifier of an unknown type (left out).
   */
  propIssues: string[];
}

export interface ResolvedModifier {
  type: string;
  props: Record<string, unknown>;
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

/**
 * Resolves `raw` against `defs` at `frame`: a missing value takes its default, an invalid one
 * takes its default and its name (with `prefix`) goes into `issues`.
 */
function resolveProps(
  defs: Record<string, PropDef>,
  raw: Record<string, unknown>,
  frame: number,
  issues: string[],
  prefix = "",
): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  for (const [name, pd] of Object.entries(defs)) {
    const value = raw[name];
    if (value === undefined) {
      props[name] = structuredClone(pd.default);
      continue;
    }
    // Leftover keys in object values are only warnings: drop them, keep the value.
    const parsed = propValueSchema(pd, { unknownKeys: "strip" }).safeParse(value);
    if (parsed.success) {
      props[name] = resolveProp(pd, parsed.data, frame);
    } else {
      props[name] = structuredClone(pd.default);
      issues.push(prefix + name);
    }
  }
  return props;
}

/**
 * A clip's code time at `frame` (ADR 0014): its content frame (`frame - from + offset`), the
 * content's length (`contentLength`, else `offset + duration`) and how far through it is. Split
 * and trim keep these, so code animation draws the same frames through them.
 */
export function contentTime(
  clip: Pick<ResolvableClip, "from" | "duration" | "offset" | "contentLength">,
  frame: number,
): { clipFrame: number; clipDuration: number; progress: number } {
  const offset = clip.offset ?? 0;
  const clipFrame = frame - clip.from + offset;
  const clipDuration = clip.contentLength ?? offset + clip.duration;
  return { clipFrame, clipDuration, progress: clipFrame / clipDuration };
}

/** Pure: what is on screen at `frame`, in draw order (track 0 first). `components`: a registry, or
    only the props each declares. */
export function resolveFrame(
  project: ResolvableProject,
  components: ReadonlyMap<string, { props: Record<string, PropDef> }>,
  frame: number,
  modifierDefs: ModifierRegistry = BUILTIN_MODIFIERS,
): DrawList {
  const { width, height, fps, background } = project.settings;
  // a project of length 0 (no clips, its length matching the final clip) still shows frame 0,
  // its background
  const last = Math.max(projectLength(project), 1) - 1;
  if (!Number.isInteger(frame) || frame < 0 || frame > last) {
    throw new RangeError(`frame must be an integer in [0, ${last}], got ${frame}`);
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

      const def = components.get(clip.component);
      const props = def ? resolveProps(def.props, clip.props, frame, propIssues) : {};

      const modifiers: ResolvedModifier[] = [];
      for (const m of clip.modifiers ?? []) {
        if (m.enabled === false) continue;
        const md = modifierDefs.get(m.type);
        if (!md) {
          propIssues.push(`modifiers.${m.id}`);
          continue;
        }
        const mp = resolveProps(md.props, m.props, frame, propIssues, `modifiers.${m.id}.`);
        modifiers.push({ type: m.type, props: mp });
      }

      const time = contentTime(clip, frame);
      items.push({
        clipId: clip.id,
        component: clip.component,
        props,
        transform,
        ...(clip.modifiers ? { modifiers } : {}),
        seed: clip.seed ?? clip.id,
        time: {
          frame,
          ...time,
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
