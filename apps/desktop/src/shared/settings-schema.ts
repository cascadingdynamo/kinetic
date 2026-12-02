/**
 * The v1 `settings.json` format (v0.6.0 and earlier), read only by the migration
 * (`main/settings-migrate.ts`). Shared by main and tests: no Node, no electron.
 */
import { z } from "zod";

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
