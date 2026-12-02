/** Per-user settings (`<userData>/settings.json`). Shared by main, preload and UI: no Node, no electron. */
import { z } from "zod";

export const WindowStateSchema = z.object({
  x: z.number().optional(),
  y: z.number().optional(),
  width: z.number().min(1),
  height: z.number().min(1),
  maximized: z.boolean(),
  displayId: z.number().optional(),
});

export const SettingsSchema = z.object({
  version: z.literal(1).default(1),
  window: WindowStateSchema.default({ width: 1280, height: 800, maximized: false }),
  /** Recently opened project folders, newest first (at most 10; a longer list is cut, not
      treated as a broken file). */
  recent: z
    .array(z.string())
    .transform((a) => a.slice(0, 10))
    .default([]),
  lastProject: z.string().optional(),
  uiScale: z.number().min(0.8).max(2).default(1),
  editorCommand: z.string().optional(),
  /** Docking layout; validated by the layout module, not here. */
  layout: z.unknown().optional(),
  /** The safe-zone chooser's "Show optional areas" toggle, remembered with the layout. It is not
      a registry setting in this build: when the settings registry (#22) lands, it becomes
      `kinetic.preview.safeZones.showOptional` (user scope), carrying this value over. */
  safeZonesShowOptional: z.boolean().default(true),
  userPresets: z.array(z.object({ name: z.string(), layout: z.unknown() })).default([]),
  dismissedCompactHint: z.boolean().default(false),
});

export type Settings = z.infer<typeof SettingsSchema>;
export type WindowState = Settings["window"];

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const DEFAULT_SETTINGS: Settings = SettingsSchema.parse({});
