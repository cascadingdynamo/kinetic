import type { StringEntry } from "../types.js";

/** English strings, area: Layout: commands, presets, the tab menu and the move chooser. Merged with the other areas in ./index.ts. */
export const layout = {
  // Dock tabs and a narrow strip's hidden-tab list (layout/DockTabContent.tsx, layout/TabMore.tsx)
  "layout.tab.close": {
    text: "Close {panel}",
    slot: "aria",
    note: "Accessible name of a dock tab's X button, and of the X on a row of the hidden-tab list. {panel} is the panel's title (Preview, Timeline...).",
  },
  "layout.more.count": {
    text: "{count, plural, one {# more tab} other {# more tabs}}",
    slot: "tooltip",
    note: "Tooltip and accessible name of the button at the end of a narrow tab strip that opens the list of tabs with no room; its face is a chevron and the count. {count} is how many tabs are hidden (1 or more).",
  },
  "layout.more.list": {
    text: "More Tabs",
    slot: "aria",
    note: "Accessible name of the list that the hidden-tab button opens: one row per tab the strip has no room for.",
  },
  // Layout: commands, presets, the tab menu and the move chooser (layout/)
  "command.layout.preset": {
    text: "{preset} Layout",
    slot: "menu",
    note: "Layout menu item and command: switches to a built-in layout; {preset} is its name (Edit, Focus, Compact).",
  },
  "command.layout.userPreset": {
    text: "“{name}” Layout",
    slot: "menu",
    note: "Layout menu item and command: switches to a layout the user saved; {name} is the name they gave it.",
  },
  "layout.preset.edit": {
    text: "Edit",
    slot: "menu",
    note: "Name of the built-in layout for editing (every panel), in '{preset} Layout'.",
  },
  "layout.preset.focus": {
    text: "Focus",
    slot: "menu",
    note: "Name of the built-in layout with the side panels hidden, in '{preset} Layout'.",
  },
  "layout.preset.compact": {
    text: "Compact",
    slot: "menu",
    note: "Name of the built-in layout for small windows, in '{preset} Layout'.",
  },
  "command.layout.focusMode": {
    text: "Focus Mode",
    slot: "menu",
    note: "Layout menu on/off item with a check (Ctrl+B): switches to the Focus layout, and back to the layout from before.",
  },
  "command.layout.savePreset": {
    text: "Save Layout Preset…",
    slot: "menu",
    note: "Layout menu item and command: asks for a name, then saves the current layout under it.",
  },
  "command.layout.movePanel": {
    text: "Move Panel…",
    slot: "menu",
    note: "Layout menu item and command: lists the places the focused panel can move to.",
  },
  "command.layout.moveTabLeft": {
    text: "Move Tab Left",
    slot: "menu",
    note: "Ctrl+K command (Ctrl+Shift+Page Up): moves the focused group's shown tab one place left.",
  },
  "command.layout.moveTabRight": {
    text: "Move Tab Right",
    slot: "menu",
    note: "Ctrl+K command (Ctrl+Shift+Page Down): moves the focused group's shown tab one place right.",
  },
  "command.layout.reset": {
    text: "Reset Layout",
    slot: "menu",
    note: "Layout menu item and command: back to the Edit layout.",
  },
  "command.window.show": {
    text: "Show {panel}",
    slot: "menu",
    note: "Window menu item and command, one per panel: shows the panel (opens it where it belongs if it was closed); {panel} is its name.",
  },
  "layout.preset.unusable": {
    text: "Couldn't use the “{name}” layout",
    slot: "toast",
    note: "Toast when a saved layout no longer fits the app's panels; {name} is the name the user gave it.",
  },
  "layout.restore.failed": {
    text: "Couldn't read the saved layout, showing the {preset} layout",
    slot: "toast",
    note: "Warning toast at start when the layout saved last time can't be used; {preset} is the built-in layout shown instead (Edit).",
  },
  "layout.tab.menu": {
    text: "{panel} Tab",
    slot: "aria",
    note: "Accessible name of a dock tab's right-click menu; {panel} is the tab's panel name.",
  },
  "layout.tab.maximize": {
    text: "Maximize",
    slot: "menu",
    note: "Tab menu item: the tab's group fills the dock (double-click on the tab does the same).",
  },
  "layout.tab.restore": {
    text: "Restore Size",
    slot: "menu",
    note: "Tab menu item while the tab's group fills the dock: back to its place.",
  },
  "layout.tab.closeItem": {
    text: "Close",
    slot: "menu",
    note: "Tab menu item: closes the panel (Delete).",
  },
  "command.layout.closeOthers": {
    text: "Close Others",
    slot: "menu",
    note: "Command, Layout menu item and tab menu item: closes the other tabs of the active panel's group (in the tab menu, of that tab's group).",
  },
  "layout.tab.doubleClick": {
    text: "Double-Click",
    slot: "label",
    note: "Shown where a shortcut goes, beside Maximize in a tab's menu: a double-click on the tab does the same.",
  },
  "layout.move.inGroup": {
    text: "In This Group…",
    slot: "menu",
    note: "Tab menu item: lists the places for the tab in its own group (first tab, after another tab).",
  },
  "layout.move.tabWith": {
    text: "Tab with {panels}…",
    slot: "menu",
    note: "Tab menu item: lists the places for the tab in another group; {panels} names that group's panels (Preview, or Preview and Output).",
  },
  "layout.move.nextTo": {
    text: "Next to {panels}…",
    slot: "menu",
    note: "Tab menu item: lists the places beside another group; {panels} names that group's panels.",
  },
  "layout.chooser.move": {
    text: "Move {panel}",
    slot: "aria",
    note: "Accessible name of the list that Move Panel… opens (the places a panel can go); {panel} is the panel being moved.",
  },
  "layout.chooser.inGroup": {
    text: "Move {panel} in This Group",
    slot: "aria",
    note: "Accessible name of the list that 'In This Group…' opens; {panel} is the tab being moved.",
  },
  "layout.chooser.tabWith": {
    text: "Move {panel} to a Tab with {panels}",
    slot: "aria",
    note: "Accessible name of the list that 'Tab with {panels}…' opens; {panel} is the tab being moved, {panels} the panels of the group it goes to.",
  },
  "layout.chooser.nextTo": {
    text: "Move {panel} Next to {panels}",
    slot: "aria",
    note: "Accessible name of the list that 'Next to {panels}…' opens; {panel} is the tab being moved, {panels} the panels it goes beside.",
  },
  "layout.place.firstTab": {
    text: "First Tab",
    slot: "menu",
    note: "A place in the move list: the tab becomes its group's first tab.",
  },
  "layout.place.after": {
    text: "After {tab}",
    slot: "menu",
    note: "A place in the move list: the tab goes right after another tab; {tab} is that tab's panel name.",
  },
  "layout.place.top": {
    text: "Across the Top",
    slot: "menu",
    note: "A place in the move list: the panel spans the whole width of the dock, at the top.",
  },
  "layout.place.bottom": {
    text: "Across the Bottom",
    slot: "menu",
    note: "A place in the move list: the panel spans the whole width of the dock, at the bottom.",
  },
  "layout.place.left": {
    text: "Down the Left Side",
    slot: "menu",
    note: "A place in the move list: the panel is a full-height column on the left.",
  },
  "layout.place.right": {
    text: "Down the Right Side",
    slot: "menu",
    note: "A place in the move list: the panel is a full-height column on the right.",
  },
  "layout.place.above": {
    text: "Above {panels}",
    slot: "menu",
    note: "A place in the move list: above the named panels ({panels}: Preview, or Preview and Output).",
  },
  "layout.place.under": {
    text: "Under {panels}",
    slot: "menu",
    note: "A place in the move list: under the named panels.",
  },
  "layout.place.leftOf": {
    text: "Left of {panels}",
    slot: "menu",
    note: "A place in the move list: left of the named panels.",
  },
  "layout.place.rightOf": {
    text: "Right of {panels}",
    slot: "menu",
    note: "A place in the move list: right of the named panels.",
  },
  "layout.drop.none": {
    text: "Nothing changed",
    slot: "status",
    note: "Said to screen readers after a drop or move that changed nothing.",
  },
  "layout.drop.firstTab": {
    text: "{panel} is now the first tab",
    slot: "status",
    note: "Said to screen readers after a move; {panel} is the moved panel's name.",
  },
  "layout.drop.after": {
    text: "{panel} is now after {tab}",
    slot: "status",
    note: "Said to screen readers after a move within a group; {panel} is the moved panel, {tab} the tab it now follows.",
  },
  "layout.drop.tabWith": {
    text: "{panel} is now a tab with {panels}",
    slot: "status",
    note: "Said to screen readers after a move into another group; {panels} names that group's other panels.",
  },
  "layout.drop.top": {
    text: "{panel} is now across the top",
    slot: "status",
    note: "Said to screen readers after a move to the top edge of the dock. Same place words as the move menu's 'Across the Top' (layout.place.top).",
  },
  "layout.drop.bottom": {
    text: "{panel} is now across the bottom",
    slot: "status",
    note: "Said to screen readers after a move to the bottom edge of the dock. Same place words as the move menu's 'Across the Bottom' (layout.place.bottom).",
  },
  "layout.drop.left": {
    text: "{panel} is now down the left side",
    slot: "status",
    note: "Said to screen readers after a move to the left edge of the dock. Same place words as the move menu's 'Down the Left Side' (layout.place.left).",
  },
  "layout.drop.right": {
    text: "{panel} is now down the right side",
    slot: "status",
    note: "Said to screen readers after a move to the right edge of the dock. Same place words as the move menu's 'Down the Right Side' (layout.place.right).",
  },
  "layout.drop.above": {
    text: "{panel} now sits above {panels}",
    slot: "status",
    note: "Said to screen readers after a move above other panels ({panels}: Preview, or Preview and Output).",
  },
  "layout.drop.under": {
    text: "{panel} now sits under {panels}",
    slot: "status",
    note: "Said to screen readers after a move under other panels.",
  },
  "layout.drop.leftOf": {
    text: "{panel} now sits left of {panels}",
    slot: "status",
    note: "Said to screen readers after a move to the left of other panels.",
  },
  "layout.drop.rightOf": {
    text: "{panel} now sits right of {panels}",
    slot: "status",
    note: "Said to screen readers after a move to the right of other panels.",
  },
} as const satisfies Record<string, StringEntry>;
