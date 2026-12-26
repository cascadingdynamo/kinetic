import { agentSettings } from "./agent-settings.js";
import { appSettings } from "./app-settings.js";
import { assets } from "./assets.js";
import { checkTitles } from "./check-titles.js";
import { checksView } from "./checks-view.js";
import { code } from "./code.js";
import { codeEditor } from "./code-editor.js";
import { dock } from "./dock.js";
import { draftChanges } from "./draft-changes.js";
import { drafts } from "./drafts.js";
import { engineComponents } from "./engine-components.js";
import { engineModifiers } from "./engine-modifiers.js";
import { errorsAndWrites } from "./errors-and-writes.js";
import { exporting } from "./export.js";
import { exportStatus } from "./export-status.js";
import { history } from "./history.js";
import { historyConflict } from "./history-conflict.js";
import { historyRewind } from "./history-rewind.js";
import { importing } from "./import.js";
import { inspector } from "./inspector.js";
import { kit } from "./kit.js";
import { layout } from "./layout.js";
import { menus } from "./menus.js";
import { newProject } from "./new-project.js";
import { outputChecks } from "./output-checks.js";
import { palette } from "./palette.js";
import { preview } from "./preview.js";
import { recentProjects } from "./recent-projects.js";
import { safeZones } from "./safe-zones.js";
import { savingFrame } from "./save-frame.js";
import { settingsDialog } from "./settings-dialog.js";
import { snapshots } from "./snapshots.js";
import { sound } from "./sound.js";
import { startCrash } from "./start-crash.js";
import { timeline } from "./timeline.js";
import { timelineAdd } from "./timeline-add.js";
import { timelineClips } from "./timeline-clips.js";
import { timelineKeys } from "./timeline-keys.js";
import { transferExtensions } from "./transfer-extensions.js";
import { updates } from "./updates.js";
import { videoSettings } from "./video-settings.js";
import { zoneEditor } from "./zone-editor.js";

/**
 * The English strings by area file: the file name to its table. A key must be in one file only
 * (strings-split.test.ts names both files when it is in two); add a new area file here. The
 * engine-* areas are generated from the built-ins' words (npm run docs:gen): edit the engine.
 */
export const areas = {
  "app-settings": appSettings,
  "agent-settings": agentSettings,
  "settings-dialog": settingsDialog,
  "video-settings": videoSettings,
  "errors-and-writes": errorsAndWrites,
  "transfer-extensions": transferExtensions,
  menus: menus,
  "start-crash": startCrash,
  "recent-projects": recentProjects,
  snapshots,
  drafts,
  "draft-changes": draftChanges,
  dock: dock,
  preview: preview,
  "safe-zones": safeZones,
  "zone-editor": zoneEditor,
  layout: layout,
  "output-checks": outputChecks,
  kit: kit,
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
  "timeline-add": timelineAdd,
  export: exporting,
  "export-status": exportStatus,
  "save-frame": savingFrame,
  import: importing,
  assets,
  sound,
  "timeline-clips": timelineClips,
  "timeline-keys": timelineKeys,
  "history-conflict": historyConflict,
  "history-rewind": historyRewind,
  updates,
} as const;

/**
 * Every English UI string: the only English source, the areas' tables merged in this order. Keys
 * are flat and dotted; an extension's keys start with its owner id. Rules: docs/guide/copy.md;
 * format and how to add a key: docs/guide/strings.md.
 */
export const en = {
  ...appSettings,
  ...agentSettings,
  ...settingsDialog,
  ...videoSettings,
  ...errorsAndWrites,
  ...transferExtensions,
  ...menus,
  ...startCrash,
  ...recentProjects,
  ...snapshots,
  ...drafts,
  ...draftChanges,
  ...dock,
  ...preview,
  ...safeZones,
  ...zoneEditor,
  ...layout,
  ...outputChecks,
  ...kit,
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
  ...timelineAdd,
  ...exporting,
  ...exportStatus,
  ...savingFrame,
  ...importing,
  ...assets,
  ...sound,
  ...timelineClips,
  ...timelineKeys,
  ...historyConflict,
  ...historyRewind,
  ...updates,
} as const;
