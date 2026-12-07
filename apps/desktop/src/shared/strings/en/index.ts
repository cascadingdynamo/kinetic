import { appSettings } from "./app-settings.js";
import { checkTitles } from "./check-titles.js";
import { checksView } from "./checks-view.js";
import { dock } from "./dock.js";
import { errorsAndWrites } from "./errors-and-writes.js";
import { history } from "./history.js";
import { historyConflict } from "./history-conflict.js";
import { layout } from "./layout.js";
import { menus } from "./menus.js";
import { newProject } from "./new-project.js";
import { outputChecks } from "./output-checks.js";
import { palette } from "./palette.js";
import { preview } from "./preview.js";
import { safeZones } from "./safe-zones.js";
import { settingsDialog } from "./settings-dialog.js";
import { startCrash } from "./start-crash.js";
import { transferExtensions } from "./transfer-extensions.js";

/**
 * The English strings by area file: the file name to its table. A key must be in one file only
 * (strings-split.test.ts names both files when it is in two); add a new area file here.
 */
export const areas = {
  "app-settings": appSettings,
  "settings-dialog": settingsDialog,
  "errors-and-writes": errorsAndWrites,
  "transfer-extensions": transferExtensions,
  menus: menus,
  "start-crash": startCrash,
  dock: dock,
  preview: preview,
  "safe-zones": safeZones,
  layout: layout,
  "output-checks": outputChecks,
  "checks-view": checksView,
  "check-titles": checkTitles,
  "new-project": newProject,
  palette: palette,
  history: history,
  "history-conflict": historyConflict,
} as const;

/**
 * Every English UI string: the only English source, the areas' tables merged in this order. Keys
 * are flat and dotted; an extension's keys start with its owner id. Rules: docs/guide/copy.md;
 * format and how to add a key: docs/guide/strings.md.
 */
export const en = {
  ...appSettings,
  ...settingsDialog,
  ...errorsAndWrites,
  ...transferExtensions,
  ...menus,
  ...startCrash,
  ...dock,
  ...preview,
  ...safeZones,
  ...layout,
  ...outputChecks,
  ...checksView,
  ...checkTitles,
  ...newProject,
  ...palette,
  ...history,
  ...historyConflict,
} as const;
