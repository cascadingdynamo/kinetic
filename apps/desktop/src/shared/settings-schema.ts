/**
 * The v1 `settings.json` format (v0.6.0 and earlier), and the old bridge shape built on it.
 * `SettingsV1Schema` is read only by the migration (`main/settings-migrate.ts`). `Settings` is the
 * shape the bridge still hands the UI until the bridge moves to settings and state (plan Task 6
 * removes it). Shared by main, preload and UI: no Node, no electron.
 */
import { z } from "zod";
import { WindowStateSchema } from "./state-schema.js";

/** A v1 file: every field optional, unknown fields kept. Values are not checked here: each is
    checked in its new home, so one bad value never costs the others. */
export const SettingsV1Schema = z.looseObject({
  version: z.literal(1).optional(),
  window: z.unknown().optional(),
  recent: z.unknown().optional(),
  lastProject: z.unknown().optional(),
  uiScale: z.unknown().optional(),
  editorCommand: z.unknown().optional(),
  layout: z.unknown().optional(),
  userPresets: z.unknown().optional(),
  dismissedCompactHint: z.unknown().optional(),
  safeZonesShowOptional: z.unknown().optional(),
});

/** The old bridge shape (`settings:get`, `settings:update`), until Task 6. */
export const SettingsSchema = z.object({
  version: z.literal(1).default(1),
  window: WindowStateSchema.default({ width: 1280, height: 800, maximized: false }),
  recent: z
    .array(z.string())
    .transform((a) => a.slice(0, 10))
    .default([]),
  lastProject: z.string().optional(),
  uiScale: z.number().min(0.8).max(2).default(1),
  editorCommand: z.string().optional(),
  /** Docking layout; validated by the layout module, not here. */
  layout: z.unknown().optional(),
  userPresets: z.array(z.object({ name: z.string(), layout: z.unknown() })).default([]),
  dismissedCompactHint: z.boolean().default(false),
});

export type Settings = z.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = SettingsSchema.parse({});
