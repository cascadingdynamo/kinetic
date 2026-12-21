/* The layout's commands: presets, reset, Focus Mode (Ctrl+B), Close Others (also the tab menu's), Move Tab Left / Right (Ctrl+Shift+Page Up /
   Page Down: the focused group's shown tab one place; Ctrl+K only) and one "Show <panel>" per registered panel.
   They show in the Layout and Window menus and in Ctrl+K. Saved presets get a command each;
   the set is rebuilt whenever the saved presets change. The palette draws the Show commands
   through the panels provider and the presets through the layouts provider (each claims its
   family), registered and removed with the commands. Every one acts on the main window's dock:
   `windows: "main"` (greyed with "Only in the main window" elsewhere, ADR 0016). */
import { t, type UiText, userText } from "../../shared/strings/index.js";
import { type Command, registerCommand } from "../commands/registry.js";
import { registerCommandFamily } from "../palette/commands-provider.js";
import { getPanel, getPanels, panelName, subscribePanels } from "../panels/registry.js";
import { showStartPanel } from "../panels/start-panel-command.js";
import { useStore } from "../store.js";
import { layout } from "./api.js";
import { BUILT_IN_PRESETS, type BuiltInPreset, isBuiltInPreset } from "./presets.js";

export interface LayoutCommandDeps {
  /** Asks for a name and saves the current layout as a preset (a dialog in the shell). */
  savePreset: () => void;
  notify: (text: UiText<"toast">) => void;
}

/** A built-in preset's name in the window's language. */
function builtInName(name: BuiltInPreset): UiText<"menu"> {
  if (name === "Edit") return t("layout.preset.edit");
  return name === "Focus" ? t("layout.preset.focus") : t("layout.preset.compact");
}

/** "Edit Layout" for a built-in preset, "“Mine” Layout" for one the user saved. */
const presetTitle = (name: string): UiText<"menu"> =>
  isBuiltInPreset(name)
    ? t("command.layout.preset", { preset: builtInName(name) })
    : t("command.layout.userPreset", { name: userText(name) });

export function registerLayoutCommands(deps: LayoutCommandDeps): () => void {
  const fixed: Command[] = [
    ...BUILT_IN_PRESETS.map(
      (name): Command => ({
        id: `layout.preset.${name}`,
        get title() {
          return presetTitle(name);
        },
        category: "Layout",
        windows: "main",
        needsProject: true,
        run: () => {
          layout.applyPreset(name);
        },
      }),
    ),
    {
      id: "layout.toggleFocus",
      get title() {
        return t("command.layout.focusMode");
      },
      category: "Layout",
      windows: "main",
      needsProject: true,
      shortcut: "Ctrl+B",
      checked: () => layout.inFocusMode(),
      run: () => layout.toggleFocus(),
    },
    {
      id: "layout.savePreset",
      get title() {
        return t("command.layout.savePreset");
      },
      get does() {
        return t("command.layout.savePreset.does");
      },
      category: "Layout",
      windows: "main",
      needsProject: true,
      opens: true,
      run: deps.savePreset,
    },
    {
      id: "layout.movePanel",
      get title() {
        return t("command.layout.movePanel");
      },
      opens: true,
      get does() {
        return t("command.layout.movePanel.does");
      },
      category: "Layout",
      windows: "main",
      needsProject: true,
      when: () => layout.openPanels().length > 1 && !layout.hasMaximized(),
      run: () => layout.openMoveChooser(),
    },
    {
      id: "layout.moveTabLeft",
      get title() {
        return t("command.layout.moveTabLeft");
      },
      get does() {
        return t("command.layout.moveTabLeft.does");
      },
      category: "Layout",
      windows: "main",
      needsProject: true,
      // Ctrl+K only: the owner keeps the menus short (#87)
      menu: false,
      shortcut: "Ctrl+Shift+PageUp",
      when: () => layout.canMoveShownTab(-1),
      run: () => layout.moveShownTab(-1),
    },
    {
      id: "layout.moveTabRight",
      get title() {
        return t("command.layout.moveTabRight");
      },
      get does() {
        return t("command.layout.moveTabRight.does");
      },
      category: "Layout",
      windows: "main",
      needsProject: true,
      // Ctrl+K only: the owner keeps the menus short (#87)
      menu: false,
      shortcut: "Ctrl+Shift+PageDown",
      when: () => layout.canMoveShownTab(1),
      run: () => layout.moveShownTab(1),
    },
    {
      id: "layout.closeOthers",
      get title() {
        return t("command.layout.closeOthers");
      },
      get does() {
        return t("command.layout.closeOthers.does");
      },
      category: "Layout",
      windows: "main",
      needsProject: true,
      when: () => layout.canCloseOthers(),
      run: () => layout.closeOthers(),
    },
    {
      id: "layout.reset",
      get title() {
        return t("command.layout.reset");
      },
      get does() {
        return t("command.layout.reset.does");
      },
      category: "Layout",
      windows: "main",
      needsProject: true,
      run: () => layout.reset(),
    },
  ];
  const offs = fixed.map(registerCommand);

  let showOffs: (() => void)[] = [];
  const syncShow = () => {
    for (const off of showOffs) off();
    showOffs = getPanels().map((p) =>
      registerCommand({
        id: `window.show.${p.id}`,
        get title() {
          return t("command.window.show", { panel: userText(p.title) });
        },
        category: "Window",
        windows: "main",
        ...(p.availableOnStart ? {} : { needsProject: true }),
        run: () => {
          if (p.availableOnStart && useStore.getState().project === null) showStartPanel(p.id);
          else layout.showPanel(p.id);
        },
      }),
    );
  };
  syncShow();
  const offPanels = subscribePanels(syncShow);

  let userOffs: (() => void)[] = [];
  const syncUser = () => {
    for (const off of userOffs) off();
    userOffs = layout.userPresets().map((p) =>
      registerCommand({
        id: `layout.preset.${p.name}`,
        get title() {
          return presetTitle(p.name);
        },
        category: "Layout",
        windows: "main",
        needsProject: true,
        run: () => {
          if (!layout.applyPreset(p.name))
            deps.notify(t("layout.preset.unusable", { name: userText(p.name) }));
        },
      }),
    );
  };
  syncUser();
  const offPresets = layout.onPresetsChange(syncUser);

  const offEntries = [
    registerCommandFamily({
      id: "panels",
      prefix: "window.show.",
      entry: (_, panel) => ({
        id: `panel:${panel}`,
        kind: "panel",
        gutter: { icon: "panel" },
        opens: true,
        does: () => t("palette.does.panel", { panel: panelName(getPanel(panel)?.title ?? panel) }),
      }),
    }),
    registerCommandFamily({
      id: "layouts",
      prefix: "layout.preset.",
      entry: (_, name) => ({
        id: `layout:${name}`,
        kind: "layout",
        gutter: { icon: "layout" },
        does: () =>
          t("palette.does.layout", {
            preset: isBuiltInPreset(name) ? builtInName(name) : userText(name),
          }),
      }),
    }),
  ];

  return () => {
    for (const off of offEntries) off();
    offPresets();
    offPanels();
    for (const off of [...offs, ...showOffs, ...userOffs]) off();
    showOffs = [];
    userOffs = [];
  };
}
