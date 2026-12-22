/**
 * The Mac's menu bar as the page tells it to main: the page's command registry is the one place
 * that defines menus (ui/shell/menu-model.ts), and main draws what it is sent (main/app-menu.ts).
 * Shared by main, preload and UI: no Node, no electron.
 */
import { z } from "zod";

const Text = z.string().min(1).max(500);

const ItemSchema = z.strictObject({
  /** The command's id, which a click sends back. */
  id: Text,
  label: Text,
  /** Its key as the registry writes it ("Ctrl+Shift+K"), only shown: the page runs keys. */
  key: Text.optional(),
  disabled: z.boolean(),
  /** An on/off item, and whether it is on. */
  checked: z.boolean().optional(),
  /** While a text field has the focus, the system's own Undo or Redo takes its place. */
  inField: z.enum(["undo", "redo"]).optional(),
});
export type SystemMenuItem = z.infer<typeof ItemSchema>;

const EntrySchema = z.union([ItemSchema, z.strictObject({ separator: z.literal(true) })]);
export type SystemMenuEntry = z.infer<typeof EntrySchema>;

/** The menus of the bar: the registry's categories ("Settings" is the app's own menu). */
const MENUS = [
  "Settings",
  "File",
  "Edit",
  "Add",
  "View",
  "Playback",
  "Layout",
  "Window",
  "Help",
] as const;

/** The items macOS runs itself. Electron's own names for them are English only, so the page names
    them in its language. */
export const STANDARD_ITEMS = [
  "about",
  "services",
  "hide",
  "hideOthers",
  "unhide",
  "quit",
  "close",
  "cut",
  "copy",
  "paste",
  "selectAll",
  "minimize",
  "zoom",
  "front",
] as const;
export type StandardItem = (typeof STANDARD_ITEMS)[number];

export const SystemMenuSchema = z.strictObject({
  menus: z
    .array(
      z.strictObject({ id: z.enum(MENUS), label: Text, items: z.array(EntrySchema).max(1000) }),
    )
    .max(MENUS.length),
  /** A text field has the focus. */
  editing: z.boolean(),
  standard: z.record(z.enum(STANDARD_ITEMS), Text),
});
export type SystemMenu = z.infer<typeof SystemMenuSchema>;
