import {
  type Animatable,
  FIT_TO_CLIPS,
  type LengthSetting,
  p,
  type TransformKey,
} from "@kinetic/engine";
import { z } from "zod";
import { framed } from "./frame-marks.js";

export const CURRENT_SCHEMA_VERSION = 3;

/** A clip's color label: a name from this fixed list, each a theme token in the app. */
export const CLIP_LABELS = [
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
  "gray",
] as const;
export type ClipLabel = (typeof CLIP_LABELS)[number];

const id = z.string().min(1);
/** A frame (a place in time): rescaled when the frame rate changes (frame-marks.ts). */
const frameInt = () => framed(z.number().int().min(0), { kind: "point" });
/** A length in frames from the clip's `from`. */
const clipLength = () => framed(z.number().int().min(1), { kind: "span", start: "from" });
/** Values that may be keyframed: each key's frame is a frame. */
const keyedValues = () => framed(z.record(z.string(), z.unknown()), { kind: "keyframed" });

const settingsSchema = z.looseObject({
  width: z.number().int().min(1),
  height: z.number().int().min(1),
  fps: z.number().int().min(1).max(240),
  // a set length in frames (rescaled with the frame rate), or "fit": Match length to final clip
  // (#273; read it only with the engine's `projectLength`)
  durationFrames: z.union([
    z.literal(FIT_TO_CLIPS),
    framed(z.number().int().min(1), { kind: "length" }),
  ]),
  background: p.color().schema,
});

const assetSchema = z.looseObject({
  id,
  type: z.enum(["image", "font", "audio"]),
  path: z.string().min(1),
});

// Members every clip kind has (format v2). `enabled` absent means enabled.
const clipMeta = {
  name: z.string().optional(),
  label: z.enum(CLIP_LABELS).optional(),
  enabled: z.boolean().optional(),
  group: id.optional(),
};

const modifierSchema = z.looseObject({
  id,
  type: z.string().min(1),
  enabled: z.boolean().optional(),
  // Values are checked per modifier type in the rules pass (keyframe ids and order here too).
  props: keyedValues(),
});

// Content time (format v3, ADR 0014): what split and trim keep so code animation stays put.
const contentOffset = {
  offset: framed(z.number().int().min(0), { kind: "skip", start: "from" }).optional(),
};
const contentIdentity = {
  contentLength: framed(z.number().int().min(1), {
    kind: "content",
    start: "from",
    skip: "offset",
  }).optional(),
  seed: z.string().min(1).optional(),
};

/** A named moment of the project (#753, ADR 0021). Clips and keys don't refer to it. */
const markerSchema = z.looseObject({ id, name: z.string().optional(), frame: frameInt() });

export const visualClipSchema = z.looseObject({
  id,
  ...clipMeta,
  component: z.string().min(1),
  from: frameInt(),
  duration: clipLength(),
  ...contentOffset,
  ...contentIdentity,
  props: keyedValues(),
  // Values are checked per key in the rules pass (keyframe rules, unknown keys as warnings).
  transform: keyedValues().optional(),
  modifiers: z.array(modifierSchema).optional(),
});

export const audioClipSchema = z.looseObject({
  id,
  ...clipMeta,
  asset: z.string().min(1),
  from: frameInt(),
  duration: clipLength(),
  ...contentOffset,
  volume: z.number().min(0).max(2).optional(),
});

/** A flag that belongs to the other kind of track: present at all is an error that says so. */
const notOnThisKind = (message: string) => z.undefined({ error: message }).optional();

// Each kind takes only the flags that mean something for it: a visual track has no sound to
// mute, an audio track draws nothing to hide. Locking (an editing rule) is for both.
const visualTrackFlags = {
  locked: z.boolean().optional(),
  hidden: z.boolean().optional(),
  muted: notOnThisKind("Only an audio track can be muted; this is a visual track"),
};
const audioTrackFlags = {
  locked: z.boolean().optional(),
  hidden: notOnThisKind("Only a visual track can be hidden; this is an audio track"),
  muted: z.boolean().optional(),
};

export const visualTrackSchema = z.looseObject({
  id,
  name: z.string(),
  ...visualTrackFlags,
  kind: z.literal("visual"),
  clips: z.array(visualClipSchema),
});

export const audioTrackSchema = z.looseObject({
  id,
  name: z.string(),
  ...audioTrackFlags,
  kind: z.literal("audio"),
  clips: z.array(audioClipSchema),
});

export const projectSchema = z.looseObject({
  schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
  settings: settingsSchema,
  assets: z.array(assetSchema),
  markers: z.array(markerSchema).optional(),
  tracks: z.array(z.discriminatedUnion("kind", [visualTrackSchema, audioTrackSchema])),
  checks: z
    .looseObject({
      muted: z
        .array(z.looseObject({ check: z.string().min(1), clip: id, reason: z.string() }))
        .optional(),
      mutedFiles: z
        .array(
          z.looseObject({ check: z.string().min(1), file: z.string().min(1), reason: z.string() }),
        )
        .optional(),
    })
    .optional(),
  // `prefs` (ADR 0009) is not in the schema: it is checked loosely in the rules pass, where a
  // non-object is a warning and is ignored, never an error that stops the project opening.
});

export interface Settings {
  width: number;
  height: number;
  fps: number;
  /** A set length in frames, or "fit" (Match length to final clip): `projectLength` reads it. */
  durationFrames: LengthSetting;
  background: string;
}

export interface Asset {
  id: string;
  type: "image" | "font" | "audio";
  path: string;
}

/** A named moment (ADR 0021): the order of the list says nothing. */
export interface Marker {
  id: string;
  name?: string;
  /** Whole, 0 or later; past the project's end is fine and never lengthens it. */
  frame: number;
}

/** Members every clip kind has (format v2). */
interface ClipMeta {
  /** Shown on the timeline instead of the component or asset name. */
  name?: string;
  label?: ClipLabel;
  /** Absent means true; a disabled clip is neither drawn nor heard. */
  enabled?: boolean;
  /** Clips with the same group id select and move together. */
  group?: string;
}

export interface Modifier {
  id: string;
  type: string;
  /** Absent means true. */
  enabled?: boolean;
  props: Record<string, unknown>;
}

/** Where a clip's content starts (format v3, ADR 0014). */
interface ContentOffset {
  /** Content frames skipped at the clip's start; absent means 0. Trim at the start keeps it. */
  offset?: number;
}

export interface VisualClip extends ClipMeta, ContentOffset {
  id: string;
  component: string;
  from: number;
  duration: number;
  /** The content's length (`time.clipDuration`); absent means offset + duration. */
  contentLength?: number;
  /** `time.random`'s seed; absent means the clip's id. A split's second half copies it. */
  seed?: string;
  props: Record<string, unknown>;
  transform?: Partial<Record<TransformKey, Animatable<number>>>;
  modifiers?: Modifier[];
}

export interface AudioClip extends ClipMeta, ContentOffset {
  id: string;
  asset: string;
  from: number;
  duration: number;
  /** 0..2, default 1 */
  volume?: number;
}

/** Track toggles (format v2); absent means false. Each kind has only the ones it can use. */
export interface VisualTrack {
  locked?: boolean;
  hidden?: boolean;
  id: string;
  name: string;
  kind: "visual";
  clips: VisualClip[];
}

export interface AudioTrack {
  locked?: boolean;
  muted?: boolean;
  id: string;
  name: string;
  kind: "audio";
  clips: AudioClip[];
}

export type Track = VisualTrack | AudioTrack;

/** A Live Checks result the user muted for one clip, with their reason. */
export interface MutedCheck {
  check: string;
  clip: string;
  reason: string;
}

/** A Live Checks suggestion the user muted for one component file, with their reason. */
export interface MutedFileCheck {
  check: string;
  /** The component file, from the project folder: `components/Title.ts`. */
  file: string;
  reason: string;
}

export interface Project {
  schemaVersion: 3;
  settings: Settings;
  assets: Asset[];
  /** Absent when there are none. */
  markers?: Marker[];
  tracks: Track[];
  /** Project prefs by setting id (`setProjectPref`); absent when there are none. */
  prefs?: Record<string, unknown>;
  /** Muted checks; `mutedFiles` is a list of its own so older readers keep it untouched (no
      schemaVersion bump: optional and additive, as `prefs`). */
  checks?: { muted?: MutedCheck[]; mutedFiles?: MutedFileCheck[] };
}
