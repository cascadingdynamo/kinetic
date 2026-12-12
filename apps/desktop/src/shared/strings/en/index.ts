import { appSettings } from "./app-settings.js";
import { checkTitles } from "./check-titles.js";
import { checksView } from "./checks-view.js";
import { code } from "./code.js";
import { codeEditor } from "./code-editor.js";
import { dock } from "./dock.js";
import { engineComponents } from "./engine-components.js";
import { engineModifiers } from "./engine-modifiers.js";
import { errorsAndWrites } from "./errors-and-writes.js";
import { history } from "./history.js";
import { historyConflict } from "./history-conflict.js";
import { historyRewind } from "./history-rewind.js";
import { inspector } from "./inspector.js";
import { layout } from "./layout.js";
import { menus } from "./menus.js";
import { newProject } from "./new-project.js";
import { outputChecks } from "./output-checks.js";
import { palette } from "./palette.js";
import { preview } from "./preview.js";
import { safeZones } from "./safe-zones.js";
import { settingsDialog } from "./settings-dialog.js";
import { snapshots } from "./snapshots.js";
import { startCrash } from "./start-crash.js";
import { timeline } from "./timeline.js";
import { transferExtensions } from "./transfer-extensions.js";
import { videoSettings } from "./video-settings.js";

/**
 * The English strings by area file: the file name to its table. A key must be in one file only
 * (strings-split.test.ts names both files when it is in two); add a new area file here. The
 * engine-* areas are generated from the built-ins' words (npm run docs:gen): edit the engine.
 */
export const areas = {
  "app-settings": appSettings,
  "settings-dialog": settingsDialog,
  "video-settings": videoSettings,
  "errors-and-writes": errorsAndWrites,
  "transfer-extensions": transferExtensions,
  menus: menus,
  "start-crash": startCrash,
  snapshots,
  dock: dock,
  preview: preview,
  "safe-zones": safeZones,
  layout: layout,
  "output-checks": outputChecks,
  "checks-view": checksView,
  "check-titles": checkTitles,
  "new-project": newProject,
  palette: palette,
  code: code,
  "code-editor": codeEditor,
  inspector: inspector,
  "engine-components": engineComponents,
  "engine-modifiers": engineModifiers,
  history: history,
  timeline: timeline,
  "history-conflict": historyConflict,
  "history-rewind": historyRewind,
} as const;

/**
 * Every English UI string: the only English source, the areas' tables merged in this order. Keys
 * are flat and dotted; an extension's keys start with its owner id. Rules: docs/guide/copy.md;
 * format and how to add a key: docs/guide/strings.md.
 */
export const en = {
  ...appSettings,
  ...settingsDialog,
  ...videoSettings,
  ...errorsAndWrites,
  ...transferExtensions,
  ...menus,
  ...startCrash,
  ...snapshots,
  ...dock,
  ...preview,
  ...safeZones,
  ...layout,
  ...outputChecks,
  ...checksView,
  ...checkTitles,
  ...newProject,
  ...palette,
  ...code,
  ...codeEditor,
  ...inspector,
  ...engineComponents,
  ...engineModifiers,
  ...history,
  ...timeline,
  ...historyConflict,
  ...historyRewind,
} as const;
