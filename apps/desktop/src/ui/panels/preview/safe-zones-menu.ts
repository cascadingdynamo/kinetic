/**
 * The Safe Zones menu (the Preview toolbar's chooser), built from the library, the view state and
 * the video size. One fixed-width list (owner, 2026-12-02):
 * - None and the built-in apps, then (after a line) the user's sets with a folder badge;
 * - the Viewer group, only for a user entry that has more than one viewer, while it is chosen;
 * - the two toggles, greyed out (with a hint saying to choose a set) while None is chosen (their
 *   remembered values stay);
 * - the editor and "Show Safe Zones Folder", after a line, at the end.
 * Checks go in the menu's own column (`checked`), never in the label. A set that doesn't fit the
 * video's shape is greyed out, with the reason as its hint. Every item runs its command.
 */
import type { ReactNode } from "react";
import { t, userText } from "../../../shared/strings/index.js";
import type { MenuEntry } from "../../look/kit/Menu.js";
import { appFits, unfitReason, type ZoneApp, zoneChoice } from "../../safe-zones/apps.js";
import type { SafeZonesView } from "../../store.js";

export const CMD = {
  none: "view.safeZones.none",
  set: (id: string) => `view.safeZones.set.${id}`,
  viewer: (id: string) => `view.safeZones.viewer.${id}`,
  crop: "view.safeZones.crop",
  showOptional: "view.safeZones.showOptional",
  edit: "view.safeZones.edit",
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
  const { app: chosen, viewer: on } = zoneChoice(o.apps, o.state, o.video);
  const app = (a: ZoneApp): MenuEntry => {
    const fits = appFits(a, o.video);
    return {
      id: a.id,
      label: userText(a.name),
      checked: chosen === a,
      ...(fits ? {} : { disabled: true, hint: unfitReason(a) }),
      ...(a.user && a.file !== undefined
        ? {
            badge: {
              icon: o.folderIcon,
              label: t("safeZones.fromFile", { file: userText(a.file) }),
            },
          }
        : {}),
      onSelect: () => o.run(CMD.set(a.id)),
    };
  };
  const out: MenuEntry[] = [
    {
      id: "none",
      label: t("safeZones.none"),
      checked: chosen === null,
      onSelect: () => o.run(CMD.none),
    },
    ...o.apps.filter((a) => !a.user).map(app),
  ];
  const mine = o.apps.filter((a) => a.user);
  if (mine.length > 0) out.push({ separator: true }, ...mine.map(app));
  if (chosen?.user && chosen.viewers.length > 1) {
    out.push(
      { separator: true },
      {
        group: t("safeZones.viewer"),
        items: chosen.viewers.map(
          (v): MenuEntry => ({
            id: `viewer:${v.id}`,
            label: userText(v.name),
            checked: v.id === on?.id,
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
      label: t("safeZones.crop"),
      checked: o.state.crop,
      toggle: true,
      hint: off ? t("safeZones.noSet") : t("safeZones.crop.hint"),
      ...(off ? { disabled: true } : {}),
      onSelect: () => o.run(CMD.crop),
    },
    {
      id: "showOptional",
      label: t("safeZones.optional"),
      checked: o.showOptional,
      toggle: true,
      hint: off ? t("safeZones.noSet") : t("safeZones.optional.hint"),
      ...(off ? { disabled: true } : {}),
      onSelect: () => o.run(CMD.showOptional),
    },
    { separator: true },
    {
      id: "edit",
      label: t("command.safeZones.edit"),
      onSelect: () => o.run(CMD.edit),
    },
    {
      id: "folder",
      label: t("command.safeZones.showFolder"),
      hint: t("safeZones.folder.hint"),
      onSelect: () => o.run(CMD.showFolder),
    },
  );
  return out;
}
