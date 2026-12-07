/** The app-level commands. Later tasks register their own (playback, layout, ...) the same way. */

import { t } from "../../shared/strings/index.js";
import { type Conflict, canRedo, canUndo, redo, setConflictChooser, undo } from "../history.js";
import { ask, type confirm } from "../look/kit/confirm.js";
import { mainWindow } from "../look/kit/host-window.js";
import { registerCommandEntries } from "../palette/commands-provider.js";
import { redoSettings, undoSettings } from "../settings/feedback.js";
import { registerSettingCommands, registerSettingEntries } from "../settings/palette.js";
import { restartKinetic, sayRestartFailed } from "../settings/restart.js";
import { exportSettingsToFile, importSettingsFromFile } from "../settings/transfer.js";
import { canRedoSetting, canUndoSetting } from "../settings/undo.js";
import { useStore } from "../store.js";
import { carryWindow } from "../window-scope.js";
import { openSettings, setOverlay, toggleOverlay } from "./overlays.js";
import { type Command, commandStatesChanged, registerCommand } from "./registry.js";

/**
 * Whether the window fills the screen, as last asked of main: the Full Screen item's check. Asked
 * again at start, after the command and once a burst of resizes ends (full screen in and out
 * resizes the page, whoever started it: F11, the Preview's full screen, the window manager; a
 * window dragged to a new size sends many, and each answer would be a round trip to main).
 */
let fullScreen = false;
/**
 * The question Undo asks when the other track changed the same values since (Undo Both, Keep
 * Both), or a Retry Save asks when another program saved values a kept change would write over
 * (Save Mine, Keep Theirs).
 */
export function conflictQuestion(c: Conflict): Parameters<typeof confirm>[0] {
  if (c.kind === "retry") {
    // the kept change is the user's, or an agent's (the others' track): never "mine" then
    const agent = c.track !== "you";
    return {
      title: t("history.conflict.retry.title"),
      body: agent ? t("history.conflict.retry.body.agent") : t("history.conflict.retry.body"),
      action: agent ? t("history.conflict.retry.action.agent") : t("history.conflict.retry.action"),
      cancel: t("history.conflict.retry.leave"),
    };
  }
  return {
    title: t("history.conflict.title"),
    body: c.track === "you" ? t("history.conflict.body.you") : t("history.conflict.body.others"),
    action: t("history.conflict.action"),
    cancel: t("history.conflict.leave"),
  };
}

/** How long the window must stop resizing before main is asked again. */
const RESIZE_SETTLE_MS = 150;
export const isFullScreen = (): boolean => fullScreen;
async function refreshFullScreen(): Promise<void> {
  try {
    const was = fullScreen;
    fullScreen = await window.kinetic.window.isFullScreen();
    if (fullScreen !== was) commandStatesChanged();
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
  const win = typeof window === "undefined" ? undefined : mainWindow();
  win?.addEventListener?.("resize", onResize);
  const defs: Command[] = [
    {
      id: "app.palette",
      get title() {
        return t("command.app.palette");
      },
      // heads the Kinetic menu, above Settings (owner)
      category: "Settings",
      shortcut: "Ctrl+K",
      // "Command Palette is hidden from its own list."
      palette: false,
      run: () => toggleOverlay("palette"),
    },
    {
      id: "app.shortcuts",
      get title() {
        return t("command.app.shortcuts");
      },
      get does() {
        return t("command.app.shortcuts.does");
      },
      category: "Help",
      shortcut: "?",
      opens: true,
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
      get does() {
        return t("command.help.sandboxGuide.does");
      },
      category: "Help",
      // only where the sandbox is off: hidden everywhere else, for the whole run (ADR 0012)
      requires: ["sandbox:off"],
      run: () => window.kinetic.help.openSandboxGuide(),
    },
    {
      id: "app.settings",
      get title() {
        return t("command.app.settings");
      },
      get does() {
        return t("command.app.settings.does");
      },
      // the Kinetic menu (the "Settings" category), apart from File's project items (owner)
      category: "Settings",
      shortcut: "Ctrl+,",
      opens: true,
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
      // "Nothing in the palette ever shows a restart badge or restart wording."
      palette: false,
      // something couldn't be saved first: nothing restarted, nothing lost (main's diagnostics
      // log says why), and it is said
      // a launch that turned it back ("cancelled") says nothing either
      run: () => {
        // said where it was run (review I1), after main's answer
        const back = carryWindow();
        return restartKinetic().then(
          () => {},
          () => back(sayRestartFailed),
        );
      },
    },
    {
      // Settings import and export (ui/settings/transfer.ts): user settings only, one file. In
      // the palette's Settings group and the Settings dialog's ⋯ menu, in no menu-bar menu
      // (owner: user-level items stay out of File; the Kinetic menu look page kept them out)
      id: "app.settings.export",
      get title() {
        return t("command.app.settings.export");
      },
      get does() {
        return t("command.app.settings.export.does");
      },
      category: "Settings",
      menu: false,
      opens: true,
      run: exportSettingsToFile,
    },
    {
      id: "app.settings.import",
      get title() {
        return t("command.app.settings.import");
      },
      get does() {
        return t("command.app.settings.import.does");
      },
      category: "Settings",
      menu: false,
      opens: true,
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
      get does() {
        return t("command.app.undo.does");
      },
      category: "Edit",
      shortcut: "Ctrl+Z",
      // the project's, in every window but Settings, whose Ctrl+Z is its own (settings.undo)
      windows: { except: ["settings"] },
      needsProject: true,
      // your own changes only: agents' and other programs' are the other track (below)
      when: () => canUndo("you"),
      run: () => undo("you"),
    },
    {
      id: "app.redo",
      get title() {
        return t("command.app.redo");
      },
      get does() {
        return t("command.app.redo.does");
      },
      category: "Edit",
      shortcut: "Ctrl+Shift+Z",
      // the Windows convention, harmless elsewhere
      altShortcuts: ["Ctrl+Y"],
      windows: { except: ["settings"] },
      needsProject: true,
      when: () => canRedo("you"),
      run: () => redo("you"),
    },
    {
      // the other track: changes by AI agents and other programs (spec §4.3, two tracks)
      id: "history.undoOthers",
      get title() {
        return t("command.history.undoOthers");
      },
      get does() {
        return t("command.history.undoOthers.does");
      },
      category: "Edit",
      shortcut: "Ctrl+Alt+Z",
      needsProject: true,
      when: () => canUndo("others"),
      run: () => undo("others"),
    },
    {
      id: "history.redoOthers",
      get title() {
        return t("command.history.redoOthers");
      },
      get does() {
        return t("command.history.redoOthers.does");
      },
      category: "Edit",
      shortcut: "Ctrl+Alt+Shift+Z",
      needsProject: true,
      when: () => canRedo("others"),
      run: () => redo("others"),
    },
    {
      // Settings' own undo (settings/undo.ts): the setting changed last in the Settings window
      id: "settings.undo",
      get title() {
        return t("command.settings.undo");
      },
      get does() {
        return t("command.settings.undo.does");
      },
      category: "Edit",
      shortcut: "Ctrl+Z",
      windows: ["settings"],
      menu: false,
      when: canUndoSetting,
      run: undoSettings,
    },
    {
      id: "settings.redo",
      get title() {
        return t("command.settings.redo");
      },
      get does() {
        return t("command.settings.redo.does");
      },
      category: "Edit",
      shortcut: "Ctrl+Shift+Z",
      // the Windows convention, as app.redo's
      altShortcuts: ["Ctrl+Y"],
      windows: ["settings"],
      menu: false,
      when: canRedoSetting,
      run: redoSettings,
    },
  ];
  const offs = defs.map(registerCommand);
  // Undo asks before it takes back the other track's later change to the same values
  offs.push(
    setConflictChooser(async (c) => {
      const a = await ask(conflictQuestion(c));
      return a === "action" ? true : a === "dismiss" ? "dismissed" : false;
    }),
  );
  // the palette lists every command through its commands provider (ui/palette/)
  offs.push(registerCommandEntries());
  // one command per setting (Settings group), following the registry, drawn in the palette by
  // the settings provider with the setting's value
  const projectOpen = () => useStore.getState().project !== null;
  offs.push(registerSettingCommands({ category: "Settings", projectOpen }));
  offs.push(registerSettingEntries({ projectOpen }));
  return () => {
    win?.removeEventListener?.("resize", onResize);
    clearTimeout(settle);
    for (const off of offs) off();
  };
}
