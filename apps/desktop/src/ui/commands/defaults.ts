/** The app-level commands. Later tasks register their own (playback, layout, ...) the same way. */

import { agentOf } from "../../shared/change-by.js";
import { t, type UiText } from "../../shared/strings/index.js";
import {
  type ChangeBy,
  type Conflict,
  canRedo,
  canUndo,
  redo,
  setConflictChooser,
  undo,
} from "../history.js";
import { entryName, rewindBackText, rewindReturnsText, valuesText } from "../history-names.js";
import { ask } from "../look/kit/confirm.js";
import { registerCommandEntries } from "../palette/commands-provider.js";
import { registerSettingCommands, registerSettingEntries } from "../settings/palette.js";
import { restartKinetic, sayRestartFailed } from "../settings/restart.js";
import { exportSettingsToFile, importSettingsFromFile } from "../settings/transfer.js";
import { useStore } from "../store.js";
import { openSettings, setOverlay, toggleOverlay } from "./overlays.js";
import { type Command, commandStatesChanged, registerCommand } from "./registry.js";

/**
 * Whether the window fills the screen, as last asked of main: the Full Screen item's check. Asked
 * again at start, after the command and once a burst of resizes ends (full screen in and out
 * resizes the page, whoever started it: F11, the Preview's full screen, the window manager; a
 * window dragged to a new size sends many, and each answer would be a round trip to main).
 */
let fullScreen = false;
/** Who made a set of changes on the agents' track: one agent (by name), another program, or a
    mix ("Agents": saves by other programs count as agents' changes in the wording). */
function sourceOfAll(bys: readonly ChangeBy[]): { agent: string } | "outside" | "mixed" {
  const set = new Set(bys);
  const [only] = set;
  if (set.size !== 1 || only === undefined) return "mixed";
  if (only === "outside") return "outside";
  const agent = agentOf(only);
  return agent !== undefined ? { agent } : "mixed";
}

/**
 * The question Undo asks when it would take the other track's later changes back too, or a Retry
 * Save asks when a kept change would replace later saves of the same values. It names both edits
 * as their History rows do, says who changed which values after whom, and its button counts what
 * goes ("Undo Both", "Undo All 3"). `doc` is the document to read clip and track names from.
 */
export function conflictQuestion(
  c: Conflict,
  doc: unknown = useStore.getState().project?.load.project,
): Parameters<typeof ask>[0] {
  const values = valuesText(c.values, doc);
  const [first] = c.chosen;
  const name = first ? entryName(first) : t("history.op.other");
  const [next] = c.others;
  const later = next ? entryName(next) : t("history.op.other");
  if (c.kind === "retry") {
    const by = sourceOfAll(c.others.map((o) => o.by));
    const count = c.others.length;
    return {
      title:
        count > 1
          ? t("history.conflict.retry.title.many", { count, name })
          : by === "outside" || by === "mixed"
            ? t("history.conflict.retry.title.outside", { name })
            : t("history.conflict.retry.title.agent", { name, agent: by.agent }),
      body:
        by === "outside"
          ? t("history.conflict.retry.body.outside", { name, values })
          : by === "mixed"
            ? t("history.conflict.retry.body.agents", { count, name, values })
            : t("history.conflict.retry.body.agent", { name, values, agent: by.agent }),
      action: t("history.conflict.retry.action"),
      cancel: t("history.conflict.retry.leave"),
    };
  }
  if (c.kind === "rewind") return rewindQuestion(c, first);
  const total = c.chosen.length + c.others.length;
  const count = total - 1;
  const yours = c.track === "you";
  // the agents' side: the later changes when yours is undone, else the changes being undone
  const by = sourceOfAll((yours ? c.others : c.chosen).map((e) => e.by));
  let title: UiText<"confirm">;
  if (count > 1 || by === "mixed") title = t("history.conflict.title.many", { count, name });
  else if (yours)
    title =
      by === "outside"
        ? t("history.conflict.title.outside", { name })
        : t("history.conflict.title.agent", { name, later, agent: by.agent });
  else
    title =
      by === "outside"
        ? t("history.conflict.title.afterOutside", { later })
        : t("history.conflict.title.afterAgent", { name, later, agent: by.agent });
  let body: UiText<"description">;
  if (yours)
    body =
      by === "outside"
        ? t("history.conflict.body.outside", { values })
        : by === "mixed"
          ? t("history.conflict.body.agents", { count: c.others.length, values })
          : t("history.conflict.body.agent", { values, agent: by.agent });
  else
    body =
      by === "outside"
        ? t("history.conflict.body.afterOutside", { values })
        : by === "mixed"
          ? t("history.conflict.body.afterAgents", { values })
          : t("history.conflict.body.afterAgent", { values, agent: by.agent });
  return {
    title,
    body,
    action: t("history.conflict.action", { count: total }),
    cancel: t("kit.confirm.cancel"),
  };
}

/** The most changes a line of the rewind question names, each kind; the rest are counted. */
const REWIND_NAMED = 3;

/**
 * The question an undo asks when it rewinds (#282 fix round 3, `rewindOf`): the file goes back to
 * before the chosen change, so the title says that, one line names each other change it undoes,
 * and apart, each change undone since that comes back as done (re-review 2, I1).
 */
function rewindQuestion(c: Conflict, first: Conflict["chosen"][number] | undefined) {
  const name = first ? entryName(first) : t("history.op.other");
  const agent = first ? agentOf(first.by) : undefined;
  const title =
    first?.by === "outside"
      ? t("history.rewind.title.outside")
      : agent !== undefined
        ? t("history.rewind.title.agent", { agent, name })
        : t("history.rewind.title.you", { name });
  const returning = c.returning ?? [];
  const body: UiText<"description">[] = [
    ...c.others.slice(0, REWIND_NAMED).map(rewindBackText),
    ...(c.others.length > REWIND_NAMED
      ? [t("history.rewind.back.more", { count: c.others.length - REWIND_NAMED })]
      : []),
    ...(first ? returning.slice(0, REWIND_NAMED).map((e) => rewindReturnsText(e, first)) : []),
    ...(returning.length > REWIND_NAMED
      ? [t("history.rewind.returns.more", { count: returning.length - REWIND_NAMED })]
      : []),
  ];
  return {
    title,
    ...(body.length > 0 ? { body } : {}),
    action: t("history.rewind.action"),
    cancel: t("kit.confirm.cancel"),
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
  const win = typeof window === "undefined" ? undefined : window;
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
      run: () => restartKinetic().then(() => {}, sayRestartFailed),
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
