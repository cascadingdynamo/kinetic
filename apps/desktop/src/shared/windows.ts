/**
 * The extra windows' shared shapes (ADR 0016): what the page asks main for when it opens a window
 * (`WindowSpec`, checked by main), where a window was (`SavedPlace`) and the displays the page may
 * place one on. Shared by main, preload and UI: no Node, no electron.
 */
import { z } from "zod";

/** An extra window's key: its name in `window.open` and the `#key` of its URL. "main" is the
    main window's, never an extra one's. */
export const WINDOW_KEY = /^[a-z][a-z0-9.:-]{0,63}$/;

export const WindowKeySchema = z
  .string()
  .regex(WINDOW_KEY)
  .refine((k) => k !== "main", "main is the main window's key");

/** Where a window was: its normal bounds, maximized, and the display it was on. On Wayland
    (`windowPlace: system`) only the size is kept. */
export const SavedPlaceSchema = z.object({
  x: z.number().int().optional(),
  y: z.number().int().optional(),
  width: z.number().int().min(1),
  height: z.number().int().min(1),
  maximized: z.boolean().optional(),
  displayId: z.number().int().optional(),
});
export type SavedPlace = z.infer<typeof SavedPlaceSchema>;

const Size = z.object({
  width: z.number().int().min(200).max(10000),
  height: z.number().int().min(200).max(10000),
});

/**
 * What the page announces before it opens a window (`windows.prepare`). `remember` says where its
 * place is kept: `"state"` main keeps it in state.json, `"page"` main reports it to the page
 * (`onPlaceChanged`; the layout keeps it), `"none"` nowhere. `place` (a place the page kept) wins
 * over main's; `fullScreenOn` opens it full screen on that display.
 */
export const WindowSpecSchema = z.strictObject({
  key: WindowKeySchema,
  title: z.string().max(200),
  size: Size,
  min: Size,
  remember: z.enum(["state", "page", "none"]),
  place: SavedPlaceSchema.optional(),
  fullScreenOn: z.number().int().optional(),
});
export type WindowSpec = z.infer<typeof WindowSpecSchema>;

/** A rectangle in screen pixels (state-schema.ts imports this file, so its Rect is not used). */
type WindowRect = { x: number; y: number; width: number; height: number };

/** A connected display, as the page sees it (`windows.displays()`). */
export interface WindowDisplay {
  id: number;
  bounds: WindowRect;
  workArea: WindowRect;
  primary: boolean;
  /** The main window is (mostly) on it. */
  hasMain: boolean;
}
