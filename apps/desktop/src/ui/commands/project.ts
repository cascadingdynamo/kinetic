/**
 * The project commands: new, open, open recent, close, show the folder, find a missing file, retry
 * a failed save. The palette draws the recent ones through the recent projects provider (it claims
 * `file.openRecent.*`), registered and removed with them.
 */

import { MAX_RECENT } from "../../shared/recent-projects.js";
import { t, userText } from "../../shared/strings/index.js";
import { exportCommand } from "../exporting/export-command.js";
import { copyFrameCommand, saveFrameCommand } from "../exporting/save-frame.js";
import { retrySave, unsavedCount } from "../history.js";
import { findFileCommand } from "../import-files.js";
import { registerCommandFamily } from "../palette/commands-provider.js";
import {
  chooseAndOpenProject,
  closeProject,
  folderName,
  getRecent,
  openProjectFolder,
  subscribeRecent,
} from "../project.js";
import { useStore } from "../store.js";
import { MAIN_WINDOW } from "../window-scope.js";
import { setOverlay } from "./overlays.js";
import { type Command, registerCommand } from "./registry.js";

export function registerProjectCommands(): () => void {
  const isOpen = () => useStore.getState().project !== null;
  const defs: Command[] = [
    {
      // no `needsProject`: it is the start screen's main button too
      id: "file.new",
      get title() {
        return t("command.file.new");
      },
      get does() {
        return t("command.file.new.does");
      },
      category: "File",
      shortcut: "Ctrl+N",
      opens: true,
      // the start screen's dialog: the main window's
      run: () => setOverlay("newProject", { in: MAIN_WINDOW }),
    },
    {
      id: "file.open",
      get title() {
        return t("command.file.open");
      },
      get does() {
        return t("command.file.open.does");
      },
      category: "File",
      shortcut: "Ctrl+O",
      opens: true,
      run: () => chooseAndOpenProject(),
    },
    {
      id: "file.snapshots",
      get title() {
        return t("command.file.snapshots");
      },
      get does() {
        return t("command.file.snapshots.does");
      },
      category: "File",
      needsProject: true,
      when: isOpen,
      opens: true,
      run: () => setOverlay("snapshots", { in: MAIN_WINDOW }),
    },
    exportCommand(),
    saveFrameCommand(),
    copyFrameCommand(),
    findFileCommand(),
    {
      id: "file.close",
      get title() {
        return t("command.file.close");
      },
      get does() {
        return t("command.file.close.does");
      },
      category: "File",
      needsProject: true,
      // hidden, not dimmed, on the start screen: there is nothing to close or show
      when: isOpen,
      run: closeProject,
    },
    {
      id: "file.revealFolder",
      get title() {
        return t("command.file.revealFolder");
      },
      get does() {
        return t("command.file.revealFolder.does");
      },
      category: "File",
      needsProject: true,
      opens: true,
      when: isOpen,
      run: () => window.kinetic.project.revealFolder(),
    },
    {
      // plan Task 20: writes the changes a disk error kept unsaved (the status bar's badge runs
      // it too)
      id: "project.retrySave",
      get title() {
        return t("command.project.retrySave");
      },
      get does() {
        return t("command.project.retrySave.does");
      },
      category: "File",
      needsProject: true,
      when: () => unsavedCount() > 0,
      run: async () => void (await retrySave()),
    },
  ];
  const offs = defs.map(registerCommand);

  // One command per recent project, named for its folder; rebuilt when the list changes.
  let recentOffs: (() => void)[] = [];
  /** Each recent command's folder, for its palette entry's id. */
  const folders = new Map<string, string>();
  const syncRecent = () => {
    for (const off of recentOffs) off();
    folders.clear();
    recentOffs = getRecent()
      .slice(0, MAX_RECENT)
      .map((dir, i) => {
        const id = `file.openRecent.${i + 1}`;
        folders.set(id, dir);
        return registerCommand({
          id,
          get title() {
            return t("command.file.openRecent", { project: userText(folderName(dir)) });
          },
          category: "File",
          run: async () => void (await openProjectFolder(dir, "recent")),
        });
      });
  };
  syncRecent();
  const offList = subscribeRecent(syncRecent);
  const offEntries = registerCommandFamily({
    id: "recent",
    prefix: "file.openRecent.",
    // id by the folder, so the row keeps its id when the list reorders
    entry: (c) => {
      const dir = folders.get(c.id) ?? "";
      return {
        id: `project:${dir}`,
        kind: "project",
        gutter: { icon: "folder" },
        opens: true,
        does: () => t("palette.does.project", { project: userText(folderName(dir)) }),
      };
    },
  });

  return () => {
    offEntries();
    offList();
    for (const off of recentOffs) off();
    for (const off of offs) off();
  };
}
