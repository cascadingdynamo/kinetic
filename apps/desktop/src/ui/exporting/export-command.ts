/** Export Video…: the one command every way in runs (File, the palette, Ctrl+E, the Preview). */
import { t } from "../../shared/strings/index.js";
import { setOverlay } from "../commands/overlays.js";
import type { Command } from "../commands/registry.js";
import { exportRunning } from "../export-job.js";
import { useStore } from "../store.js";

export const exportCommand = (): Command => ({
  id: "file.export",
  get title() {
    return t("command.file.export");
  },
  get does() {
    return t("command.file.export.does");
  },
  category: "File",
  shortcut: "Ctrl+E",
  keywords: ["render", "movie", "mp4", "save video"],
  opens: true,
  needsProject: true,
  unavailable: () => {
    if (exportRunning()) return t("export.running");
    return useStore.getState().project?.length === 0 ? t("export.empty") : undefined;
  },
  run: () => setOverlay("export"),
});
