/** The app-level commands. Later tasks register their own (playback, layout, ...) the same way. */

import { t, type UiText } from "../../shared/strings/index.js";
import {
  type ChangeBy,
  type Conflict,
  canRedo,
  canUndo,
  redo,
  setConflictChooser,
  setNameSource,
  undo,
} from "../history.js";
import {
  agentNameOf,
  entryName,
  laterClipChange,
  type Named,
  type NameSource,
  rewindBackText,
  rewindReturnsText,
  valuesText,
} from "../history-names.js";
import { ask } from "../look/kit/confirm.js";
import { mainWindow } from "../look/kit/host-window.js";
import { pageNames } from "../page-names.js";
import { registerCommandEntries } from "../palette/commands-provider.js";
import { copyAiSetup } from "../settings/ai-setup.js";
import { redoSettings, undoSettings } from "../settings/feedback.js";
import { registerSettingCommands, registerSettingEntries } from "../settings/palette.js";
import { restartKinetic, sayRestartFailed } from "../settings/restart.js";
import { exportSettingsToFile, importSettingsFromFile } from "../settings/transfer.js";
import { canRedoSetting, canUndoSetting } from "../settings/undo.js";
import { useStore } from "../store.js";
import { checkForUpdates } from "../updates/update-status.js";
import { carryWindow, MAIN_WINDOW } from "../window-scope.js";
import { openSettings, setOverlay, toggleOverlay } from "./overlays.js";
import { type Command, commandStatesChanged, registerCommand } from "./registry.js";

/**
 * Whether the window fills the screen, as last asked of main: the Full Screen item's check. Asked
 * again at start, after the command and once a burst of resizes ends (full screen in and out
 * resizes the page, whoever started it: F11, the Preview's full screen, the window manager; a
 * window dragged to a new size sends many, and each answer would be a round trip to main).
 */
let fullScreen = false;
/** Who made a set of changes on the agents' track: one agent (by name; null: an agent that gave
    none, `kinetic apply` without `--as`), another program, or a mix ("Agents": saves by other
    programs count as agents' changes in the wording). */
function sourceOfAll(bys: readonly ChangeBy[]): { agent: string | null } | "outside" | "mixed" {
  const set = new Set(bys);
  const [only] = set;
  if (set.size !== 1 || only === undefined) return "mixed";
  if (only === "outside") return "outside";
  const agent = agentNameOf(only);
  return agent !== undefined ? { agent } : "mixed";
}

type Line = (v: Parameters<typeof t>[1]) => UiText<"description">;
/**
 * The conflict body's lines: by who made the agents' side (yours undone first, or theirs:
 * `after…`), each with the verb for what the later side did to the values both touched: changed
 * them, or removed or added each of them as a whole clip (`laterClipChange`).
 */
const BODY: Record<
  "agent" | "outside" | "agents" | "someAgent",
  Record<"yours" | "theirs", Record<"changed" | "removed" | "added", Line>>
> = {
  agent: {
    yours: {
      changed: (v) => t("history.conflict.body.agent", v),
      removed: (v) => t("history.conflict.body.agent.removed", v),
      added: (v) => t("history.conflict.body.agent.added", v),
    },
    theirs: {
      changed: (v) => t("history.conflict.body.afterAgent", v),
      removed: (v) => t("history.conflict.body.afterAgent.removed", v),
      added: (v) => t("history.conflict.body.afterAgent.added", v),
    },
  },
  outside: {
    yours: {
      changed: (v) => t("history.conflict.body.outside", v),
      removed: (v) => t("history.conflict.body.outside.removed", v),
      added: (v) => t("history.conflict.body.outside.added", v),
    },
    theirs: {
      changed: (v) => t("history.conflict.body.afterOutside", v),
      removed: (v) => t("history.conflict.body.afterOutside.removed", v),
      added: (v) => t("history.conflict.body.afterOutside.added", v),
    },
  },
  agents: {
    yours: {
      changed: (v) => t("history.conflict.body.agents", v),
      removed: (v) => t("history.conflict.body.agents.removed", v),
      added: (v) => t("history.conflict.body.agents.added", v),
    },
    theirs: {
      changed: (v) => t("history.conflict.body.afterAgents", v),
      removed: (v) => t("history.conflict.body.afterAgents.removed", v),
      added: (v) => t("history.conflict.body.afterAgents.added", v),
    },
  },
  someAgent: {
    yours: {
      changed: (v) => t("history.conflict.body.someAgent", v),
      removed: (v) => t("history.conflict.body.someAgent.removed", v),
      added: (v) => t("history.conflict.body.someAgent.added", v),
    },
    theirs: {
      changed: (v) => t("history.conflict.body.afterSomeAgent", v),
      removed: (v) => t("history.conflict.body.afterSomeAgent.removed", v),
      added: (v) => t("history.conflict.body.afterSomeAgent.added", v),
    },
  },
};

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
  // values are named as the changes' rows name them: from the names each kept from before it
  // (a clip removed or renamed since keeps the name it had then), then from the document shown
  const [earliest, ...befores] = [...c.chosen, ...c.others, ...(c.returning ?? [])]
    .map((e) => e.before)
    .filter((d) => d !== undefined);
  const src = earliest === undefined ? pageNames(doc) : pageNames(earliest, [...befores, doc]);
  // a marker without a name is told by where it was last, not by where it was before the changes
  const timesFrom = [doc, ...befores.toReversed(), earliest];
  const values = valuesText(c.values, { ...src, timesFrom });
  const [first] = c.chosen;
  const name = first ? entryName(first, src) : t("history.op.other");
  const [next] = c.others;
  const later = next ? entryName(next, src) : t("history.op.other");
  if (c.kind === "retry") {
    const by = sourceOfAll(c.others.map((o) => o.by));
    const count = c.others.length;
    let title: UiText<"confirm">;
    if (count > 1) title = t("history.conflict.retry.title.many", { count, name });
    else if (by === "outside" || by === "mixed")
      title = t("history.conflict.retry.title.outside", { name });
    else if (by.agent === null) title = t("history.conflict.retry.title.someAgent", { name });
    else title = t("history.conflict.retry.title.agent", { name, agent: by.agent });
    let body: UiText<"description">;
    if (by === "outside") body = t("history.conflict.retry.body.outside", { name, values });
    else if (by === "mixed")
      body = t("history.conflict.retry.body.agents", { count, name, values });
    else if (by.agent === null) body = t("history.conflict.retry.body.someAgent", { name, values });
    else body = t("history.conflict.retry.body.agent", { name, values, agent: by.agent });
    return {
      title,
      body,
      action: t("history.conflict.retry.action"),
      cancel: t("history.conflict.retry.leave"),
    };
  }
  if (c.kind === "rewind") return rewindQuestion(c, first, src);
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
        : by.agent === null
          ? t("history.conflict.title.someAgent", { name, later })
          : t("history.conflict.title.agent", { name, later, agent: by.agent });
  else
    title =
      by === "outside"
        ? t("history.conflict.title.afterOutside", { later })
        : by.agent === null
          ? t("history.conflict.title.afterSomeAgent", { name, later })
          : t("history.conflict.title.afterAgent", { name, later, agent: by.agent });
  // the later side's verb: "removed" or "added" when that is all it did to the shared values
  const who =
    by === "outside"
      ? "outside"
      : by === "mixed"
        ? "agents"
        : by.agent === null
          ? "someAgent"
          : "agent";
  const body = BODY[who][yours ? "yours" : "theirs"][
    laterClipChange(c.values, c.others) ?? "changed"
  ]({
    values,
    count: c.others.length,
    ...(typeof by === "object" && by.agent !== null ? { agent: by.agent } : {}),
  });
  return {
    title,
    body,
    action: t("history.conflict.action", { count: total }),
    cancel: t("kit.confirm.cancel"),
  };
}

/** The most lines of each kind the rewind question has; the changes past them are counted. */
const REWIND_NAMED = 3;

/**
 * The rewind question's lines for `entries`: one per name and author (a line made for one is the
 * key), oldest first, with how many it stands for; past `REWIND_NAMED` lines, one `more` line
 * counts the changes left.
 */
function rewindLines(
  entries: readonly Named[],
  line: (e: Named, count: number) => UiText<"description">,
  more: (count: number) => UiText<"description">,
): UiText<"description">[] {
  const groups = new Map<string, { e: Named; n: number }>();
  for (const e of entries) {
    const key = String(line(e, 1));
    const g = groups.get(key);
    if (g) g.n++;
    else groups.set(key, { e, n: 1 });
  }
  const all = [...groups.values()];
  const shown = all.slice(0, REWIND_NAMED);
  const left = all.slice(REWIND_NAMED).reduce((sum, g) => sum + g.n, 0);
  return [...shown.map((g) => line(g.e, g.n)), ...(left > 0 ? [more(left)] : [])];
}

/**
 * The question an undo asks when it rewinds (#282 fix round 3, `rewindOf`): the file goes back to
 * before the chosen change, so the title says that, one line names each other change it undoes,
 * and apart, each change undone since that comes back as done (re-review 2, I1). Changes of one
 * name and author share a line with their count (re-review 3, m4: two of your “Move Clip”).
 */
function rewindQuestion(
  c: Conflict,
  first: Conflict["chosen"][number] | undefined,
  src: NameSource,
) {
  const name = first ? entryName(first, src) : t("history.op.other");
  const agent = first ? agentNameOf(first.by) : undefined;
  const title =
    first?.by === "outside"
      ? t("history.rewind.title.outside")
      : agent === null
        ? t("history.rewind.title.someAgent", { name })
        : agent !== undefined
          ? t("history.rewind.title.agent", { agent, name })
          : t("history.rewind.title.you", { name });
  const body: UiText<"description">[] = [
    ...rewindLines(
      c.others,
      (e, n) => rewindBackText(e, src, n),
      (count) => t("history.rewind.back.more", { count }),
    ),
    ...(first
      ? rewindLines(
          c.returning ?? [],
          (e, n) => rewindReturnsText(e, first, src, n),
          (count) => t("history.rewind.returns.more", { count }),
        )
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
      whileReviewing: "anywhere",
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
      // the Kinetic menu, beside Settings, where a Mac app keeps it; main checks (#27)
      id: "app.checkUpdates",
      get title() {
        return t("command.app.checkUpdates");
      },
      get does() {
        return t("command.app.checkUpdates.does");
      },
      category: "Settings",
      run: checkForUpdates,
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
      // the Agents section's button too (ADR 0018)
      id: "app.copyAiSetup",
      get title() {
        return t("command.app.copyAiSetup");
      },
      get does() {
        return t("command.app.copyAiSetup.does");
      },
      category: "Settings",
      menu: false,
      needsProject: true,
      run: copyAiSetup,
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
      // an agent's drafts (#401); the Agents section's button too (ADR 0018)
      id: "edit.reviewDrafts",
      get title() {
        return t("command.edit.reviewDrafts");
      },
      get does() {
        return t("command.edit.reviewDrafts.does");
      },
      category: "Edit",
      needsProject: true,
      opens: true,
      run: () => setOverlay("draftReview", { in: MAIN_WINDOW }),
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
  // the history's messages name settings by their titles (the registry's)
  offs.push(setNameSource(() => pageNames()));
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
