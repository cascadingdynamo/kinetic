/** The project commands: open, open recent, open the example, close, show the folder. */
import {
  chooseAndOpenProject,
  closeProject,
  folderName,
  getRecent,
  openExampleProject,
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
      title: "Open project…",
      category: "File",
      shortcut: "Ctrl+O",
      run: chooseAndOpenProject,
    },
    {
      id: "file.openExample",
      title: "Open example project",
      category: "File",
      run: async () => void (await openExampleProject()),
    },
    {
      id: "file.close",
      title: "Close project",
      category: "File",
      when: isOpen,
      run: closeProject,
    },
    {
      id: "file.revealFolder",
      title: "Show project folder",
      category: "File",
      when: isOpen,
      run: () => window.kinetic.project.revealFolder(),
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
          title: `Open recent: ${folderName(dir)}`,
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
