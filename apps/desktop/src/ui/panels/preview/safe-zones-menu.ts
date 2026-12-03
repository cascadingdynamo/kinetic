/**
 * The Safe Zones menu (the Preview toolbar's chooser), built from the library, the view state and
 * the video size. One fixed-width list (owner, 2026-12-02):
 * - None and the built-in apps, then (after a line) the user's sets with a folder badge;
 * - the Viewer group, only for a user entry that has more than one viewer, while it is chosen;
 * - the two toggles, greyed out with "Choose a set first." while None is chosen (their
 *   remembered values stay);
 * - "Show Safe Zones Folder", after a line, at the end.
 * Checks go in the menu's own column (`checked`), never in the label. A set that doesn't fit the
 * video's shape is greyed out, with the reason as its hint. Every item runs its command.
 */
import type { ReactNode } from "react";
import type { MenuEntry } from "../../look/kit/Menu.js";
import { appFits, unfitReason, type ZoneApp } from "../../safe-zones/apps.js";
import type { SafeZonesView } from "../../store.js";

export const SAFE_ZONES = "Safe Zones";
export const CROP_MARKS = "Crop Marks";
export const SHOW_OPTIONAL = "Show Optional Areas";
export const SHOW_FOLDER = "Show Safe Zones Folder";
export const CROP_HINT = "Mark where taller phones crop the sides.";
export const OPTIONAL_HINT = "Hatch areas that only sometimes cover the video.";
export const FOLDER_HINT = "Add a set file here to list it in this menu.";
export const NO_SET_HINT = "Choose a set first.";
export const fromFile = (file: string) => `From ${file} in the safe zones folder`;

export const CMD = {
  none: "view.safeZones.none",
  set: (id: string) => `view.safeZones.set.${id}`,
  viewer: (id: string) => `view.safeZones.viewer.${id}`,
  crop: "view.safeZones.crop",
  showOptional: "view.safeZones.showOptional",
  showFolder: "view.safeZones.showFolder",
} as const;

export interface SafeZonesMenuInput {
  apps: readonly ZoneApp[];
  state: SafeZonesView;
  showOptional: boolean;
  video: { width: number; height: number };
  folderIcon: ReactNode;
  run: (commandId: string) => void;
}

export function safeZonesMenu(o: SafeZonesMenuInput): MenuEntry[] {
  const chosen = o.apps.find((a) => a.id === o.state.set) ?? null;
  const app = (a: ZoneApp): MenuEntry => {
    const fits = appFits(a, o.video);
    return {
      id: a.id,
      label: a.name,
      checked: chosen === a,
      ...(fits ? {} : { disabled: true, hint: unfitReason(a) }),
      ...(a.user && a.file !== undefined
        ? { badge: { icon: o.folderIcon, label: fromFile(a.file) } }
        : {}),
      onSelect: () => o.run(CMD.set(a.id)),
    };
  };
  const out: MenuEntry[] = [
    { id: "none", label: "None", checked: chosen === null, onSelect: () => o.run(CMD.none) },
    ...o.apps.filter((a) => !a.user).map(app),
  ];
  const mine = o.apps.filter((a) => a.user);
  if (mine.length > 0) out.push({ separator: true }, ...mine.map(app));
  if (chosen?.user && chosen.viewers.length > 1) {
    const on = chosen.viewers.find((v) => v.id === o.state.viewer) ?? chosen.viewers[0];
    out.push(
      { separator: true },
      {
        group: "Viewer",
        items: chosen.viewers.map(
          (v): MenuEntry => ({
            id: `viewer:${v.id}`,
            label: v.name,
            checked: v === on,
            onSelect: () => o.run(CMD.viewer(v.id)),
          }),
        ),
      },
    );
  }
  const off = chosen === null;
  out.push(
    { separator: true },
    {
      id: "crop",
      label: CROP_MARKS,
      checked: o.state.crop,
      toggle: true,
      hint: off ? NO_SET_HINT : CROP_HINT,
      ...(off ? { disabled: true } : {}),
      onSelect: () => o.run(CMD.crop),
    },
    {
      id: "showOptional",
      label: SHOW_OPTIONAL,
      checked: o.showOptional,
      toggle: true,
      hint: off ? NO_SET_HINT : OPTIONAL_HINT,
      ...(off ? { disabled: true } : {}),
      onSelect: () => o.run(CMD.showOptional),
    },
    { separator: true },
    { id: "folder", label: SHOW_FOLDER, hint: FOLDER_HINT, onSelect: () => o.run(CMD.showFolder) },
  );
  return out;
}
