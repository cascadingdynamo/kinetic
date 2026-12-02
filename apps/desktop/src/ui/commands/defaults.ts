/** The app-level commands. Later tasks register their own (playback, layout, ...) the same way. */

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
  ];
  const offs = defs.map(registerCommand);
  return () => {
    for (const off of offs) off();
  };
}
