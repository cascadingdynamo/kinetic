/** The app-level commands. Later tasks register their own (playback, layout, ...) the same way. */

import { t } from "../../shared/strings/index.js";
import { canRedo, canUndo, redo, undo } from "../history.js";
import { registerSettingCommands } from "../settings/palette.js";
import { exportSettingsToFile, importSettingsFromFile } from "../settings/transfer.js";
import { useStore } from "../store.js";
import { openSettings, setOverlay, toggleOverlay } from "./overlays.js";
import { type Command, registerCommand } from "./registry.js";

export function registerDefaultCommands(): () => void {
  const defs: Command[] = [
    {
      id: "app.palette",
      title: "Open command palette",
      category: "View",
      shortcut: "Ctrl+K",
      run: () => toggleOverlay("palette"),
    },
    {
      id: "app.shortcuts",
      title: "Show keyboard shortcuts",
      category: "Help",
      shortcut: "?",
      run: () => setOverlay("shortcuts"),
    },
    {
      id: "app.fullscreen",
      title: "Toggle full screen",
      category: "Window",
      shortcut: "F11",
      run: async () => {
        const w = window.kinetic.window;
        await w.setFullScreen(!(await w.isFullScreen()));
      },
    },
    {
      // The status bar's sandbox badge runs this; only there while the sandbox is off.
      id: "help.sandboxGuide",
      title: "Open sandbox guide",
      category: "Help",
      when: () => window.kinetic?.app?.sandboxDisabled === true,
      run: () => window.kinetic.help.openSandboxGuide(),
    },
    {
      id: "app.settings",
      title: "Open settings",
      category: "File",
      shortcut: "Ctrl+,",
      run: () => openSettings(),
    },
    {
      // Settings import and export (ui/settings/transfer.ts): user settings only, one file. In
      // the palette only (owner): user-level items stay out of File, next to project items;
      // the Settings dialog's ⋯ menu runs them too
      id: "app.settings.export",
      get title() {
        return t("command.app.settings.export");
      },
      category: "File",
      menu: false,
      run: exportSettingsToFile,
    },
    {
      id: "app.settings.import",
      get title() {
        return t("command.app.settings.import");
      },
      category: "File",
      menu: false,
      run: importSettingsFromFile,
    },
    {
      // Undo and Redo of project changes (ui/history.ts). In a text field the field's own undo
      // runs instead: the key handler leaves typing keys to it.
      id: "app.undo",
      // read when shown: these register before the language loads (main.tsx)
      get title() {
        return t("command.app.undo");
      },
      category: "Edit",
      shortcut: "Ctrl+Z",
      when: canUndo,
      run: undo,
    },
    {
      id: "app.redo",
      get title() {
        return t("command.app.redo");
      },
      category: "Edit",
      shortcut: "Ctrl+Shift+Z",
      // the Windows convention, harmless elsewhere
      altShortcuts: ["Ctrl+Y"],
      when: canRedo,
      run: redo,
    },
  ];
  const offs = defs.map(registerCommand);
  // one palette entry per setting (Settings group), following the registry
  offs.push(
    registerSettingCommands({
      category: "Settings",
      projectOpen: () => useStore.getState().project !== null,
    }),
  );
  return () => {
    for (const off of offs) off();
  };
}
