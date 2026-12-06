/** The project commands: open, open recent, close, show the folder, retry a failed save. */
import { t, userText } from "../../shared/strings/index.js";
import { retrySave, unsavedCount } from "../history.js";
import {
  chooseAndOpenProject,
  closeProject,
  folderName,
  getRecent,
  openProjectFolder,
  subscribeRecent,
} from "../project.js";
import { useStore } from "../store.js";
import { type Command, registerCommand } from "./registry.js";

const MAX_RECENT = 10;

export function registerProjectCommands(): () => void {
  const isOpen = () => useStore.getState().project !== null;
  const defs: Command[] = [
    {
      id: "file.open",
      get title() {
        return t("command.file.open");
      },
      category: "File",
      shortcut: "Ctrl+O",
      run: chooseAndOpenProject,
    },
    {
      id: "file.close",
      get title() {
        return t("command.file.close");
      },
      category: "File",
      when: isOpen,
      run: closeProject,
    },
    {
      id: "file.revealFolder",
      get title() {
        return t("command.file.revealFolder");
      },
      category: "File",
      when: isOpen,
      run: () => window.kinetic.project.revealFolder(),
    },
    {
      // plan Task 20: writes the changes a disk error kept unsaved (the status bar's badge runs
      // it too). TODO(main merge): `needsProject: true` once this branch has it; `when` covers it.
      id: "project.retrySave",
      get title() {
        return t("command.project.retrySave");
      },
      category: "File",
      when: () => isOpen() && unsavedCount() > 0,
      run: async () => void (await retrySave()),
    },
  ];
  const offs = defs.map(registerCommand);

  // One command per recent project, named for its folder; rebuilt when the list changes.
  let recentOffs: (() => void)[] = [];
  const syncRecent = () => {
    for (const off of recentOffs) off();
    recentOffs = getRecent()
      .slice(0, MAX_RECENT)
      .map((dir, i) =>
        registerCommand({
          id: `file.openRecent.${i + 1}`,
          get title() {
            return t("command.file.openRecent", { project: userText(folderName(dir)) });
          },
          category: "File",
          run: async () => void (await openProjectFolder(dir)),
        }),
      );
  };
  syncRecent();
  const offList = subscribeRecent(syncRecent);

  return () => {
    offList();
    for (const off of recentOffs) off();
    for (const off of offs) off();
  };
}
