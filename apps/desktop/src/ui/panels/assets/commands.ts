/**
 * The Assets panel's commands: the order of its list, Show Unused Assets Only, Play/Stop Sound,
 * Select Asset's Clips and Replace File…. The panel's own menus are their menu way, so they are in no
 * menu-bar menu.
 */
import { clipsByAsset, createOperationContext, type ProjectDoc } from "@kinetic/project";
import { replaceSelection } from "../../../shared/selection.js";
import {
  ASSETS_SORT_ID,
  ASSETS_UNUSED_ONLY_ID,
  type AssetsSort,
  coreSetting,
} from "../../../shared/settings/core.js";
import { t, type UiText } from "../../../shared/strings/index.js";
import { reportFailure } from "../../command-errors.js";
import { type Command, registerCommand } from "../../commands/registry.js";
import { findFile, replaceFile } from "../../import-files.js";
import { pageComponents } from "../../page-components.js";
import { setProjectSelection } from "../../selection.js";
import { resetSetting, saveSetting } from "../../settings/feedback.js";
import { getValue } from "../../settings/registry.js";
import { useStore } from "../../store.js";
import { currentTimelineModel } from "../timeline/use-model.js";
import { timelineViewport } from "../timeline/viewport-handle.js";
import { type AssetRow, whyNotPlayable, whyNotReplaceable } from "./assets-view.js";
import { type Chosen, chosenAsset } from "./chosen.js";

/** Shows only what no clip uses, or everything; a failed save says so. */
export function setUnusedOnly(on: boolean): Promise<boolean> {
  const def = coreSetting(ASSETS_UNUSED_ONLY_ID, "json");
  // off is the default, so prefs.json keeps nothing about it
  return on ? saveSetting(def, true) : resetSetting(def);
}
const unusedOnly = () => getValue(ASSETS_UNUSED_ONLY_ID) === true;

/** Select Asset's Clips, Play/Stop Sound and Replace File… (Find File… on a row whose file is
    missing), in the list; a row matches them itself (after a mouse click no panel shortcut runs). */
export const SELECT_CLIPS_KEY = "Shift+Enter";
export const PLAY_KEY = "P";
export const FILE_KEY = "R";

/** Selects every clip that uses `asset`, on locked and hidden tracks too (a click selects those as
    well), and puts the keyboard on the last, the primary one. A closed Timeline stays closed. */
export function selectClipsOf(asset: string): void {
  const doc = useStore.getState().project?.load.project as ProjectDoc | undefined;
  if (!doc) return;
  const clips = clipsByAsset(doc, createOperationContext(pageComponents())).get(asset) ?? [];
  const last = clips.at(-1);
  if (last === undefined) return;
  setProjectSelection(replaceSelection({ clips }));
  const model = currentTimelineModel();
  const track = model.tracks[model.clips.get(last)?.track ?? -1];
  if (track) timelineViewport()?.reveal?.(track.id, last);
}

/** Plays the sound from its start, or stops it while it plays; nothing for one that can't be. */
export function togglePlaying(row: Pick<AssetRow, "id" | "kind" | "file">): void {
  const { playingAsset, playAsset } = useStore.getState();
  if (whyNotPlayable(row) === undefined) playAsset(playingAsset === row.id ? null : row.id);
}

/** Asks for another file for the asset: Find File… while its own is missing, else Replace File…. */
export function askForFile(row: Chosen): void {
  const lost = row.file === "missing";
  if (!lost && whyNotReplaceable(row) !== undefined) return;
  const file = { asset: row.id, type: row.kind, name: row.fullName };
  const command = lost
    ? { id: "file.find", title: t("command.file.find") }
    : { id: "assets.replace", title: t("command.assets.replace") };
  (lost ? findFile(file) : replaceFile(file)).catch((e: unknown) => reportFailure(command, e));
}

const sort = (
  id: string,
  by: AssetsSort,
  name: () => UiText<"menu">,
  action: () => UiText<"description">,
): Command => ({
  id,
  get title() {
    return name();
  },
  get does() {
    return action();
  },
  category: "View",
  menu: false,
  needsProject: true,
  needsPanel: "assets",
  checked: () => getValue(ASSETS_SORT_ID) === by,
  run: async () => void (await saveSetting(coreSetting(ASSETS_SORT_ID, "json"), by)),
});

export function registerAssetsCommands(): () => void {
  const defs: Command[] = [
    sort(
      "assets.sortName",
      "name",
      () => t("command.assets.sortName"),
      () => t("command.assets.sortName.does"),
    ),
    sort(
      "assets.sortKind",
      "kind",
      () => t("command.assets.sortKind"),
      () => t("command.assets.sortKind.does"),
    ),
    sort(
      "assets.sortNewest",
      "newest",
      () => t("command.assets.sortNewest"),
      () => t("command.assets.sortNewest.does"),
    ),
    {
      id: "assets.unusedOnly",
      get title() {
        return t("command.assets.unusedOnly");
      },
      get does() {
        return unusedOnly()
          ? t("command.assets.unusedOnly.does.off")
          : t("command.assets.unusedOnly.does.on");
      },
      category: "View",
      menu: false,
      needsProject: true,
      needsPanel: "assets",
      checked: unusedOnly,
      run: async () => void (await setUnusedOnly(!unusedOnly())),
    },
    {
      id: "assets.play",
      get title() {
        return t("command.assets.play");
      },
      get does() {
        return t("command.assets.play.does");
      },
      category: "Playback",
      menu: false,
      needsProject: true,
      needsPanel: "assets",
      panelShortcut: ".k-assets-list",
      shortcut: PLAY_KEY,
      unavailable: () => {
        const chosen = chosenAsset();
        return chosen ? whyNotPlayable(chosen) : t("command.assets.noneChosen");
      },
      run: () => {
        const chosen = chosenAsset();
        if (chosen) togglePlaying(chosen);
      },
    },
    {
      id: "assets.selectClips",
      get title() {
        return t("command.assets.selectClips");
      },
      get does() {
        return t("command.assets.selectClips.does");
      },
      category: "Edit",
      menu: false,
      needsProject: true,
      needsPanel: "assets",
      panelShortcut: ".k-assets-list",
      shortcut: SELECT_CLIPS_KEY,
      unavailable: () => {
        const chosen = chosenAsset();
        if (!chosen) return t("command.assets.noneChosen");
        return chosen.uses === 0 ? t("command.assets.selectClips.unused") : undefined;
      },
      run: () => {
        const chosen = chosenAsset();
        if (chosen) selectClipsOf(chosen.id);
      },
    },
    {
      id: "assets.replace",
      get title() {
        return t("command.assets.replace");
      },
      get does() {
        return t("command.assets.replace.does");
      },
      category: "File",
      menu: false,
      opens: true,
      needsProject: true,
      needsPanel: "assets",
      panelShortcut: ".k-assets-list",
      shortcut: FILE_KEY,
      unavailable: () => {
        const chosen = chosenAsset();
        return chosen ? whyNotReplaceable(chosen) : t("command.assets.noneChosen");
      },
      run: () => {
        const chosen = chosenAsset();
        if (chosen) askForFile(chosen);
      },
    },
  ];
  const offs = defs.map(registerCommand);
  return () => {
    for (const off of offs) off();
  };
}
