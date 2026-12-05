/** The app-level commands. Later tasks register their own (playback, layout, ...) the same way. */

import { t } from "../../shared/strings/index.js";
import { canRedo, canUndo, redo, setConflictChooser, undo } from "../history.js";
import { confirm } from "../look/kit/confirm.js";
import { machineFacts } from "../machine-facts.js";
import { registerSettingCommands } from "../settings/palette.js";
import { restartKinetic, sayRestartFailed } from "../settings/restart.js";
import { exportSettingsToFile, importSettingsFromFile } from "../settings/transfer.js";
import { useStore } from "../store.js";
import { openSettings, setOverlay, toggleOverlay } from "./overlays.js";
import { type Command, registerCommand } from "./registry.js";

/**
 * Whether the window fills the screen, as last asked of main: the Full Screen item's check. Asked
 * again at start, after the command and once a burst of resizes ends (full screen in and out
 * resizes the page, whoever started it: F11, the Preview's full screen, the window manager; a
 * window dragged to a new size sends many, and each answer would be a round trip to main).
 */
let fullScreen = false;
/** How long the window must stop resizing before main is asked again. */
const RESIZE_SETTLE_MS = 150;
export const isFullScreen = (): boolean => fullScreen;
async function refreshFullScreen(): Promise<void> {
  try {
    fullScreen = await window.kinetic.window.isFullScreen();
  } catch {
    // keep the last answer
  }
}

export function registerDefaultCommands(): () => void {
  void refreshFullScreen();
  let settle: ReturnType<typeof setTimeout> | undefined;
  const onResize = () => {
    clearTimeout(settle);
    settle = setTimeout(() => void refreshFullScreen(), RESIZE_SETTLE_MS);
  };
  const win = typeof window === "undefined" ? undefined : window;
  win?.addEventListener?.("resize", onResize);
  const defs: Command[] = [
    {
      id: "app.palette",
      get title() {
        return t("command.app.palette");
      },
      category: "View",
      shortcut: "Ctrl+K",
      run: () => toggleOverlay("palette"),
    },
    {
      id: "app.shortcuts",
      get title() {
        return t("command.app.shortcuts");
      },
      category: "Help",
      shortcut: "?",
      run: () => setOverlay("shortcuts"),
    },
    {
      id: "app.fullscreen",
      get title() {
        return t("command.app.fullscreen");
      },
      category: "Window",
      shortcut: "F11",
      checked: isFullScreen,
      run: async () => {
        const w = window.kinetic.window;
        await w.setFullScreen(!(await w.isFullScreen()));
        await refreshFullScreen();
      },
    },
    {
      // The status bar's sandbox badge runs this; only there while the sandbox is off.
      id: "help.sandboxGuide",
      get title() {
        return t("command.help.sandboxGuide");
      },
      category: "Help",
      // #174 moves this to `requires: ["sandbox:off"]` (hidden where it can't apply, ADR 0012)
      when: () => machineFacts().sandbox === "off",
      run: () => window.kinetic.help.openSandboxGuide(),
    },
    {
      id: "app.settings",
      get title() {
        return t("command.app.settings");
      },
      // the Kinetic menu (the "Settings" category), apart from File's project items (owner)
      category: "Settings",
      shortcut: "Ctrl+,",
      run: () => openSettings(),
    },
    {
      // Saves everything, then starts Kinetic again with the same project and layout, so the
      // settings that apply after a restart take effect (ui/settings/restart.ts). The restart
      // prompt and the status bar's restart badge run it too. Never runs on its own.
      id: "app.restart",
      get title() {
        return t("command.app.restart");
      },
      category: "Settings",
      menu: false,
      // something couldn't be saved first: nothing restarted, nothing lost (main's diagnostics
      // log says why), and it is said
      run: () => restartKinetic().catch(sayRestartFailed),
    },
    {
      // Settings import and export (ui/settings/transfer.ts): user settings only, one file. In
      // the palette's Settings group and the Settings dialog's ⋯ menu, in no menu-bar menu
      // (owner: user-level items stay out of File; the Kinetic menu look page kept them out)
      id: "app.settings.export",
      get title() {
        return t("command.app.settings.export");
      },
      category: "Settings",
      menu: false,
      run: exportSettingsToFile,
    },
    {
      id: "app.settings.import",
      get title() {
        return t("command.app.settings.import");
      },
      category: "Settings",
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
      // your own changes only: agents' and other programs' are the other track (below)
      when: () => canUndo("you"),
      run: () => undo("you"),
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
      when: () => canRedo("you"),
      run: () => redo("you"),
    },
    {
      // the other track: changes by AI agents and other programs (spec §4.3, two tracks)
      id: "history.undoOthers",
      get title() {
        return t("command.history.undoOthers");
      },
      category: "Edit",
      shortcut: "Ctrl+Alt+Z",
      when: () => canUndo("others"),
      run: () => undo("others"),
    },
    {
      id: "history.redoOthers",
      get title() {
        return t("command.history.redoOthers");
      },
      category: "Edit",
      shortcut: "Ctrl+Alt+Shift+Z",
      when: () => canRedo("others"),
      run: () => redo("others"),
    },
  ];
  const offs = defs.map(registerCommand);
  // Undo asks before it takes back the other track's later change to the same values
  offs.push(
    setConflictChooser(({ track }) =>
      confirm({
        title: t("history.conflict.title"),
        body: track === "you" ? t("history.conflict.body.you") : t("history.conflict.body.others"),
        action: t("history.conflict.action"),
        cancel: t("history.conflict.leave"),
      }),
    ),
  );
  // one palette entry per setting (Settings group), following the registry
  offs.push(
    registerSettingCommands({
      category: "Settings",
      projectOpen: () => useStore.getState().project !== null,
    }),
  );
  return () => {
    win?.removeEventListener?.("resize", onResize);
    clearTimeout(settle);
    for (const off of offs) off();
  };
}
