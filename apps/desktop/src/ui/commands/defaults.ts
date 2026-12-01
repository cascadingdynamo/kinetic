/** The app-level commands. Later tasks register their own (playback, layout, ...) the same way. */

import { setOverlay, toggleOverlay } from "./overlays.js";
import { type Command, registerCommand } from "./registry.js";

export interface DefaultDeps {
  /** Shows a short message (a toast). */
  notify: (text: string) => void;
}

export function registerDefaultCommands({ notify }: DefaultDeps): () => void {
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
      id: "app.settings",
      title: "Open settings",
      category: "File",
      shortcut: "Ctrl+,",
      run: () => notify("Settings aren't available in this build yet."),
    },
    {
      id: "file.open",
      title: "Open project…",
      category: "File",
      shortcut: "Ctrl+O",
      run: () => notify("Opening projects isn't available in this build yet."),
    },
  ];
  const offs = defs.map(registerCommand);
  return () => {
    for (const off of offs) off();
  };
}
