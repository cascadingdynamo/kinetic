/* The layout's commands: presets, reset, Ctrl+B, Move tab left / right (Ctrl+Shift+Page Up /
   Page Down: the focused group's shown tab one place; Ctrl+K only) and one "Show <panel>" per registered panel.
   They show in the Layout and Window menus and in Ctrl+K. Saved presets get a command each;
   the set is rebuilt whenever the saved presets change. */
import { type Command, registerCommand } from "../commands/registry.js";
import { getPanels, subscribePanels } from "../panels/registry.js";
import { layout } from "./api.js";
import { BUILT_IN_PRESETS } from "./presets.js";

export interface LayoutCommandDeps {
  /** Asks for a name and saves the current layout as a preset (a dialog in the shell). */
  savePreset: () => void;
  notify: (text: string) => void;
}

const presetTitle = (name: string) =>
  (BUILT_IN_PRESETS as readonly string[]).includes(name)
    ? `${name} layout`
    : `“${name}” layout (saved)`;

export function registerLayoutCommands(deps: LayoutCommandDeps): () => void {
  const fixed: Command[] = [
    ...BUILT_IN_PRESETS.map(
      (name): Command => ({
        id: `layout.preset.${name}`,
        title: presetTitle(name),
        category: "Layout",
        run: () => {
          layout.applyPreset(name);
        },
      }),
    ),
    {
      id: "layout.toggleFocus",
      title: "Toggle side panels",
      category: "Layout",
      shortcut: "Ctrl+B",
      run: () => layout.toggleFocus(),
    },
    {
      id: "layout.savePreset",
      title: "Save layout as preset…",
      category: "Layout",
      run: deps.savePreset,
    },
    {
      id: "layout.movePanel",
      title: "Move panel…",
      category: "Layout",
      when: () => layout.openPanels().length > 1 && !layout.hasMaximized(),
      run: () => layout.openMoveChooser(),
    },
    {
      id: "layout.moveTabLeft",
      title: "Move tab left",
      category: "Layout",
      // Ctrl+K only: the owner keeps the menus short (#87)
      menu: false,
      shortcut: "Ctrl+Shift+PageUp",
      when: () => layout.canMoveShownTab(-1),
      run: () => layout.moveShownTab(-1),
    },
    {
      id: "layout.moveTabRight",
      title: "Move tab right",
      category: "Layout",
      // Ctrl+K only: the owner keeps the menus short (#87)
      menu: false,
      shortcut: "Ctrl+Shift+PageDown",
      when: () => layout.canMoveShownTab(1),
      run: () => layout.moveShownTab(1),
    },
    {
      id: "layout.reset",
      title: "Reset layout",
      category: "Layout",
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
        title: `Show ${p.title}`,
        category: "Window",
        run: () => layout.showPanel(p.id),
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
        title: presetTitle(p.name),
        category: "Layout",
        run: () => {
          if (!layout.applyPreset(p.name)) deps.notify(`The “${p.name}” layout can't be used.`);
        },
      }),
    );
  };
  syncUser();
  const offPresets = layout.onPresetsChange(syncUser);

  return () => {
    offPresets();
    offPanels();
    for (const off of [...offs, ...showOffs, ...userOffs]) off();
    showOffs = [];
    userOffs = [];
  };
}
