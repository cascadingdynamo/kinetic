/**
 * The Add menu: what can go on the Timeline, narrowed as you type. Without a pointer's `place` its
 * items run their commands (the playhead rule); with one a clip goes to that lane and frame. On a
 * lane that can't take what is seen, those items are greyed and say why; a track can still be added.
 */
import { useSyncExternalStore } from "react";
import { componentName } from "../../../shared/clip-name.js";
import { t } from "../../../shared/strings/index.js";
import { formatShortcut } from "../../commands/keys.js";
import { getCommands, runCommand, shortcutIn } from "../../commands/registry.js";
import { chooseAndImport } from "../../import-files.js";
import { Menu, type MenuEntry, type MenuItemEntry } from "../../look/kit/Menu.js";
import { pageComponents, subscribePageComponents } from "../../page-components.js";
import { ADDABLE, addCommandId, addComponent, projectComponents } from "./add-clip.js";
import { laneRefuses, type PointerPlace } from "./model/landing.js";
import type { TrackBox } from "./model/model.js";

/** The menu's items. `lane` is the track under the pointer, when it is on one. */
export function addMenuItems(place?: PointerPlace, lane?: TrackBox): MenuEntry[] {
  const refused = lane && laneRefuses(lane, "visual");
  const hint =
    refused &&
    (refused === "locked"
      ? t("timeline.add.locked", { track: lane.name })
      : t("timeline.add.soundOnly", { track: lane.name }));
  const item = (name: string): MenuItemEntry => {
    const id = addCommandId(name);
    const command = getCommands().find((c) => c.id === id);
    const key = !place && command ? shortcutIn(command).shortcut : undefined;
    return {
      id,
      label: componentName(name, pageComponents()),
      ...(key ? { shortcut: formatShortcut(key) } : {}),
      ...(hint ? { disabled: true, hint } : {}),
      onSelect: () => void (place ? addComponent(name, place) : runCommand(id)),
    };
  };
  const own = projectComponents().map(item);
  const importing = getCommands().find((c) => c.id === "file.import");
  const importKey = !place && importing ? shortcutIn(importing).shortcut : undefined;
  return [
    ...ADDABLE.map(item),
    ...(own.length > 0 ? [{ separator: true } as const, ...own] : []),
    { separator: true },
    {
      id: "file.import",
      label: t("command.file.import"),
      ...(importKey ? { shortcut: formatShortcut(importKey) } : {}),
      // a sound may still go to a lane that can't take what is seen
      ...(lane?.locked
        ? { disabled: true, hint: t("timeline.add.locked", { track: lane.name }) }
        : {}),
      onSelect: () => void (place ? chooseAndImport(place) : runCommand("file.import")),
    },
    { separator: true },
    {
      id: "track.addVisual",
      label: t("timeline.add.visualTrack"),
      onSelect: () => void runCommand("track.addVisual"),
    },
    {
      id: "track.addAudio",
      label: t("timeline.add.audioTrack"),
      onSelect: () => void runCommand("track.addAudio"),
    },
  ];
}

export function AddMenu({
  at,
  above,
  place,
  lane,
  opener,
  onClose,
}: {
  at: { x: number; y: number };
  /** Its bottom edge goes at `at.y`, not its top. */
  above: boolean;
  place?: PointerPlace;
  lane?: TrackBox | undefined;
  opener?: HTMLElement | null;
  onClose: () => void;
}) {
  // a component can load, change or go while the menu is open
  useSyncExternalStore(subscribePageComponents, pageComponents);
  return (
    <Menu
      // a filtered menu is placed once: placed again when the project's components come or go
      key={JSON.stringify(projectComponents())}
      at={at}
      placement={above ? "above" : "below"}
      fixedSide={!place}
      label={t("timeline.add")}
      filter={{
        label: t("timeline.add.findLabel"),
        placeholder: t("timeline.add.find"),
        noMatch: t("timeline.add.noMatch"),
        found: (count) => t("timeline.add.found", { count }),
      }}
      opener={opener ?? null}
      onClose={onClose}
      items={addMenuItems(place, lane)}
    />
  );
}
