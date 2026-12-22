/**
 * What the app remembers on its own (`<userData>/state.json`): window bounds, recent projects, the
 * dock layout, dismissed hints. Not settings: no row, no reset, no export (ADR 0009). Shared by
 * main, preload and UI: no Node, no electron.
 */
import { z } from "zod";
import { MAX_RECENT } from "./recent-projects.js";
import { SavedPlaceSchema } from "./windows.js";

export const WindowStateSchema = z.object({
  x: z.number().optional(),
  y: z.number().optional(),
  width: z.number().min(1),
  height: z.number().min(1),
  maximized: z.boolean(),
  displayId: z.number().optional(),
});

/** When the next automatic update check is due, and until when GitHub asked to wait (epoch ms). */
const UpdateTimingSchema = z.object({
  nextAt: z.number().int().min(0),
  retryAt: z.number().int().min(0),
});
export type UpdateTiming = z.infer<typeof UpdateTimingSchema>;

/** Loose: a field a newer build adds is kept on every write, and so is a newer `version`. */
export const StateSchema = z.looseObject({
  version: z.number().int().min(1).default(1),
  window: WindowStateSchema.default({ width: 1280, height: 800, maximized: false }),
  /** Recently opened project folders, newest first. Trim excess entries on read. */
  recent: z
    .array(z.string())
    .transform((a) => a.slice(0, MAX_RECENT))
    .default([]),
  lastProject: z.string().optional(),
  /** Set by "Restart now": the next start reopens `lastProject` whatever "When Kinetic Starts"
      says, then clears it (main/start-project.ts). */
  reopenAtStart: z.boolean().optional(),
  /** The folder the last new project was made in (New Project's Location starts here). */
  lastNewProjectParent: z.string().optional(),
  /** Docking layout; validated by the layout module, not here. */
  layout: z.unknown().optional(),
  dismissedCompactHint: z.boolean().default(false),
  /** The places of the extra windows that main remembers (`remember: "state"`, ADR 0016), by
      window key. Written by main only. */
  windows: z.record(z.string(), SavedPlaceSchema).optional(),
  /** The times of the update checks (`main/update-checks.ts`). Written by main only. */
  updateChecks: UpdateTimingSchema.optional(),
  /** The export that runs, first, and earlier ones whose unfinished file couldn't be looked for or
      removed, so that the next start can remove what they left (`main/app-export.ts`); `saved`:
      the name the video gets, once that is chosen beside `out`. Only the latest ones, since a drive
      may never come back. Written by main only. */
  exporting: z
    .array(
      z.object({ out: z.string(), pid: z.number().int().min(1), saved: z.string().optional() }),
    )
    .transform((a) => a.slice(0, MAX_RECENT))
    .optional(),
  /** Where each project was last exported to, the latest first. Written by main only. */
  exportPlaces: z
    .array(z.object({ project: z.string(), folder: z.string(), name: z.string() }))
    .transform((a) => a.slice(0, MAX_RECENT))
    .optional(),
  // `safeZonesShowOptional` was here until Task 18: it is the user setting
  // `kinetic.preview.safeZones.showOptional` now (moved by settings-migrate.ts); an older value
  // left behind is kept as a field this build doesn't know, and never read.
});

export type AppState = z.infer<typeof StateSchema>;
export type WindowState = AppState["window"];

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const DEFAULT_STATE: AppState = StateSchema.parse({});
