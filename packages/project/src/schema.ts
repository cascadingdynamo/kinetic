import { type Animatable, p, type TransformKey } from "@kinetic/engine";
import { z } from "zod";

export const CURRENT_SCHEMA_VERSION = 1;

const id = z.string().min(1);
const frameInt = z.number().int().min(0);

const settingsSchema = z.looseObject({
  width: z.number().int().min(1),
  height: z.number().int().min(1),
  fps: z.number().int().min(1).max(240),
  durationFrames: z.number().int().min(1),
  background: p.color().schema,
});

const assetSchema = z.looseObject({
  id,
  type: z.enum(["image", "font", "audio"]),
  path: z.string().min(1),
});

const visualClipSchema = z.looseObject({
  id,
  component: z.string().min(1),
  from: frameInt,
  duration: z.number().int().min(1),
  props: z.record(z.string(), z.unknown()),
  // Values are checked per key in the rules pass (keyframe rules, unknown keys as warnings).
  transform: z.record(z.string(), z.unknown()).optional(),
});

const audioClipSchema = z.looseObject({
  id,
  asset: z.string().min(1),
  from: frameInt,
  duration: z.number().int().min(1),
  volume: z.number().min(0).max(2).optional(),
});

const visualTrackSchema = z.looseObject({
  id,
  name: z.string(),
  kind: z.literal("visual"),
  clips: z.array(visualClipSchema),
});

const audioTrackSchema = z.looseObject({
  id,
  name: z.string(),
  kind: z.literal("audio"),
  clips: z.array(audioClipSchema),
});

export const projectSchema = z.looseObject({
  schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
  settings: settingsSchema,
  assets: z.array(assetSchema),
  tracks: z.array(z.discriminatedUnion("kind", [visualTrackSchema, audioTrackSchema])),
  // Project prefs (ADR 0009): optional and additive, so no schemaVersion bump. Values are checked
  // per setting by the app's registry, not here; unknown ids are kept. A custom check, not
  // z.record: zod rebuilds a record and drops an own "__proto__" key, and prefs keep every key.
  prefs: z
    .custom<Record<string, unknown>>(
      (v) => typeof v === "object" && v !== null && !Array.isArray(v),
      "prefs must be an object",
    )
    .optional(),
});

export interface Settings {
  width: number;
  height: number;
  fps: number;
  durationFrames: number;
  background: string;
}

export interface Asset {
  id: string;
  type: "image" | "font" | "audio";
  path: string;
}

export interface VisualClip {
  id: string;
  component: string;
  from: number;
  duration: number;
  props: Record<string, unknown>;
  transform?: Partial<Record<TransformKey, Animatable<number>>>;
}

export interface AudioClip {
  id: string;
  asset: string;
  from: number;
  duration: number;
  /** 0..2, default 1 */
  volume?: number;
}

export interface VisualTrack {
  id: string;
  name: string;
  kind: "visual";
  clips: VisualClip[];
}

export interface AudioTrack {
  id: string;
  name: string;
  kind: "audio";
  clips: AudioClip[];
}

export type Track = VisualTrack | AudioTrack;

export interface Project {
  schemaVersion: 1;
  settings: Settings;
  assets: Asset[];
  tracks: Track[];
  /** Project prefs by setting id (`setProjectPref`); absent when there are none. */
  prefs?: Record<string, unknown>;
}
