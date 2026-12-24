import type { StringEntry } from "../types.js";

/** English strings, area: Panels, the Preview panel, Playback and View commands. Merged with the other areas in ./index.ts. */
export const preview = {
  "command.render.retryDisabled": {
    text: "Try Disabled Clips Again",
    slot: "menu",
    note: "Palette command for clips that took too long to draw or were disabled after a crash.",
  },
  "command.render.retryDisabled.does": {
    text: "Resumes Preview and lets Kinetic draw disabled clips again",
    slot: "description",
    note: "Includes clips outside the current frame. Clears crash holds for renders and exports too.",
  },
  "preview.crashPaused": {
    text: "Preview paused after a crash in {project}.",
    slot: "errorWhat",
    note: "Kinetic could not identify a single clip to disable in the project named project.",
  },
  "preview.resume": {
    text: "Try Again",
    slot: "button",
    note: "Draw this project again after the window crashed. Playback stays stopped.",
  },
  "preview.play.paused": {
    text: "Resume Preview to play",
    slot: "description",
    note: "Why the Play button is unavailable after the window crashed.",
  },
  "preview.retryFailed": {
    text: "Couldn't resume rendering. Check that Kinetic can save settings",
    slot: "toast",
    note: "Main could not clear the saved record of a rendering failure.",
  },
  "command.preview.nudgeDown": {
    text: "Nudge Down in Preview",
    slot: "menu",
    note: "Command to move the selected clip down by one pixel with Preview focused.",
  },
  "command.preview.nudgeDown.does": {
    text: "Moves the selected clip down by one pixel",
    slot: "description",
    note: "Palette action for the Preview position shortcut.",
  },
  "command.preview.nudgeUp": {
    text: "Nudge Up in Preview",
    slot: "menu",
    note: "Command to move the selected clip up by one pixel with Preview focused.",
  },
  "command.preview.nudgeUp.does": {
    text: "Moves the selected clip up by one pixel",
    slot: "description",
    note: "Palette action for the Preview position shortcut.",
  },
  "command.preview.nudgeRight": {
    text: "Nudge Right in Preview",
    slot: "menu",
    note: "Command to move the selected clip right by one pixel with Preview focused.",
  },
  "command.preview.nudgeRight.does": {
    text: "Moves the selected clip right by one pixel",
    slot: "description",
    note: "Palette action for the Preview position shortcut.",
  },
  "command.preview.nudgeLeft": {
    text: "Nudge Left in Preview",
    slot: "menu",
    note: "Command to move the selected clip left by one pixel with Preview focused.",
  },
  "command.preview.nudgeLeft.does": {
    text: "Moves the selected clip left by one pixel",
    slot: "description",
    note: "Palette action for the Preview position shortcut.",
  },
  // Panels (panels/builtins.tsx, Placeholder.tsx, PanelErrorBoundary.tsx)
  "panel.preview.title": {
    text: "Preview",
    slot: "title",
    note: "Name of a panel (the video viewer): its dock tab, Window > Show {panel}, the move menus.",
  },
  "panel.checks.title": {
    text: "Live Checks",
    slot: "title",
    note: "Name of a panel (the list of what is wrong with the open project right now): its dock tab, Window > Show {panel}, the move menus.",
  },
  "panel.inspector.title": {
    text: "Inspector",
    slot: "title",
    note: "Name of a panel (the selected clip's settings, from milestone 3): its dock tab, Window > Show {panel}, the move menus.",
  },
  "panel.timeline.title": {
    text: "Timeline",
    slot: "title",
    note: "Name of a panel (the clips and tracks, from milestone 3): its dock tab, Window > Show {panel}, the move menus.",
  },
  "panel.code.title": {
    text: "Code",
    slot: "title",
    note: "Name of a panel (a read-only view of the selected clip's component code): its dock tab, Window > Show {panel}, the move menus.",
  },
  "panel.output.title": {
    text: "Output",
    slot: "title",
    note: "Name of a panel (the log of events and errors): its dock tab, Window > Show {panel}, the move menus.",
  },
  "panel.crashed.title": {
    text: "{panel} stopped working",
    slot: "emptyTitle",
    note: "A panel that crashed shows this in its place; {panel} is its name (Preview, Output). The error's own words follow, then a Try Again button.",
  },
  "panel.crashed.again": {
    text: "{panel} still isn't working",
    slot: "emptyTitle",
    note: "As '{panel} stopped working', after Try Again failed too.",
  },
  "panel.crashed.noDetails": {
    text: "No details.",
    slot: "errorWhat",
    note: "Under '{panel} stopped working' when the error gave no message.",
  },
  "panel.crashed.retry": {
    text: "Try Again",
    slot: "button",
    note: "Button in a crashed panel: draws the panel again.",
  },
  // Preview: the empty state, the picture and the transport (panels/preview/)
  "preview.empty.title": {
    text: "No project open",
    slot: "emptyTitle",
    note: "Preview panel with no project open (E11).",
  },
  "preview.empty.hint": {
    text: "Open a project folder, or drop one here.",
    slot: "emptyHint",
    note: "Under 'No project open' in the Preview (E11); an Open Project… button follows.",
  },
  "preview.canvas": {
    text: "Video Preview",
    slot: "aria",
    note: "Accessible name of the picture in the Preview panel: the open project's video at the current frame.",
  },
  "preview.drawFailed": {
    text: "Couldn't draw frame {frame, number}.",
    slot: "errorWhat",
    note: "Over the Preview's picture when the project's code failed to draw a frame. {frame}: that frame's number. The error's own message (from the user's code, untranslated) follows.",
  },
  "preview.loadFailed": {
    text: "Couldn't load the project in the Preview.",
    slot: "errorWhat",
    note: "Over the Preview's picture when the project's components or assets failed to load. The error's own message (untranslated) follows.",
  },
  "preview.playhead": {
    text: "Playhead",
    slot: "aria",
    note: "Accessible name of the scrub bar above the Preview's controls: a slider for the current frame.",
  },
  "preview.playhead.value": {
    text: "Frame {frame, number}, {time}",
    slot: "aria",
    note: "What a screen reader says for the scrub bar's value (E10): {frame} is the frame number, {time} the same as a time in the user's time format (4.33s or 00:00:04:10).",
  },
  "preview.playhead.value.alone": {
    text: "Frame {frame, number}",
    slot: "aria",
    note: "What a screen reader says for the scrub bar's value when the user's time format is frames (the time would only repeat the number); {frame} is the frame number.",
  },
  "preview.more": {
    text: "{count, plural, one {# More Control} other {# More Controls}}",
    slot: "aria",
    note: "Name and tooltip for the Preview menu of controls that do not fit under the picture.",
  },
  "preview.more.muted": {
    text: "{count, plural, one {# More Control, Muted} other {# More Controls, Muted}}",
    slot: "aria",
    note: "The same menu's name and tooltip while the Preview's sound is off and Mute Preview Sound is in the menu: its button then has a small crossed-out speaker over its corner.",
  },
  "preview.play": {
    text: "Play",
    slot: "button",
    note: "Accessible name and tooltip of the play button under the Preview (Space).",
  },
  "preview.play.empty": {
    text: "No clips to play",
    slot: "description",
    note: "Why Play can't run: the project has no clips and its length matches its final clip, so it is 0 frames long and there is nothing to play. The tooltip of the grayed-out Play button, and the palette's reason on Play.",
  },
  "preview.pause": {
    text: "Pause",
    slot: "button",
    note: "The play button's name while playing (Space).",
  },
  "preview.zoom": {
    text: "Zoom",
    slot: "menu",
    note: "Name of the zoom button under the Preview; it shows the zoom (Fit or a percentage) and opens a menu of zooms.",
  },
  "preview.zoom.tip": {
    text: "Zoom ({ctrl}+wheel)",
    slot: "tooltip",
    note: "Tooltip of the zoom button under the Preview: its name and how to zoom with the mouse. {ctrl} is the Ctrl key's name as printed on the key cap (Strg); wheel is the mouse wheel (a trackpad pinch zooms too).",
  },
  "preview.zoom.fit": {
    text: "Fit",
    slot: "menu",
    note: "Zoom menu item under the Preview: the picture as large as the panel allows.",
  },
  "preview.zoom.fitValue": {
    text: "Fit",
    slot: "label",
    note: "The zoom button's face under the Preview while the picture fits the panel (its name reads 'Zoom: Fit').",
  },
  "preview.safeZones": {
    text: "Safe Zones",
    slot: "menu",
    note: "Name of the Safe Zones button under the Preview and of its menu: overlays that mark where an app's buttons and captions cover the video. Its face shows the chosen set ('Safe Zones: Reels').",
  },
  "preview.safeZones.noneValue": {
    text: "None",
    slot: "label",
    note: "The Safe Zones button's face when no set is chosen (its name reads 'Safe Zones: None').",
  },
  // Playback and Preview view commands (panels/preview/commands.ts): Playback and View menus, Ctrl+K, button tooltips
  "command.playback.toggle": {
    text: "Play/Pause",
    slot: "menu",
    note: "Command and menu item: plays or pauses (Space). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.playback.stepBack": {
    text: "Back 1 Frame",
    slot: "menu",
    note: "Command and menu item: moves one frame back (Left arrow). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.playback.stepForward": {
    text: "Forward 1 Frame",
    slot: "menu",
    note: "Command and menu item: moves one frame on (Right arrow). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.playback.stepBackSecond": {
    text: "Back 1 Second",
    slot: "menu",
    note: "Command and menu item: moves one second of frames back (Shift+Left). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.playback.stepForwardSecond": {
    text: "Forward 1 Second",
    slot: "menu",
    note: "Command and menu item: moves one second of frames on (Shift+Right). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.playback.start": {
    text: "Go to Start",
    slot: "menu",
    note: "Command and menu item: goes to the first frame (Home). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.playback.end": {
    text: "Go to End",
    slot: "menu",
    note: "Command and menu item: goes to the last frame (End). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.keyframe.previous": {
    text: "Previous Keyframe",
    slot: "menu",
    note: "Command and menu item: moves the playhead to the previous keyframe of the value being edited in the Inspector, or of any value of the selected clips (Shift+J).",
  },
  "command.keyframe.next": {
    text: "Next Keyframe",
    slot: "menu",
    note: "Command and menu item: moves the playhead to the next keyframe of the value being edited in the Inspector, or of any value of the selected clips (Shift+K).",
  },
  "command.playback.shuttleBack": {
    text: "Play Reverse",
    slot: "menu",
    note: "Command and menu item: plays backwards; pressing it again plays faster (J, E03). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.playback.shuttleStop": {
    text: "Stop",
    slot: "menu",
    note: "Command and menu item: stops playback (K). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.playback.shuttleForward": {
    text: "Play Forward",
    slot: "menu",
    note: "Command and menu item: plays forwards; pressing it again plays faster (L). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.playback.goTo": {
    text: "Go to Frame…",
    slot: "menu",
    note: "Command and menu item: opens the frame number for typing a frame or a time (G). Also the tooltip of its button under the Preview, followed by the shortcut. Where the command palette asks for the frame (picked there, or G with the Preview not on screen) it also shows as the chip in the field (without the ellipsis), and names the field: Go to Frame, editing.",
  },
  "command.playback.stopAndReturn": {
    text: "Stop and Return",
    slot: "menu",
    note: "Command and menu item: stops and goes back to the frame where play started (Enter, E04). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.playback.loop": {
    text: "Loop Playback",
    slot: "menu",
    note: "Command and menu item: on/off item with a check: playback starts again at the end (Shift+L). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.playback.setIn": {
    text: "Mark In",
    slot: "menu",
    note: "Command and Playback menu item (I): the play range starts at the playhead ('Mark In', as in video editors). While a range is set, the Preview plays (or loops) only from its in point to its out point; the ruler shows it with brackets.",
  },
  "command.playback.setIn.does": {
    text: "Starts the play range at the playhead",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Mark In. A range is at least two frames, so on the project's last frame the in point goes one frame before it (the ruler's bracket shows where).",
  },
  "command.playback.setOut": {
    text: "Mark Out",
    slot: "menu",
    note: "Command and Playback menu item (O): the play range ends at the playhead, that frame still played ('Mark Out', as in video editors).",
  },
  "command.playback.setOut.does": {
    text: "Ends the play range at the playhead",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Mark Out.",
  },
  "command.playback.clearRange": {
    text: "Clear Play Range",
    slot: "menu",
    note: "Command and Playback menu item (Alt+X), shown while a play range is set: removes it, so the Preview plays the whole project again.",
  },
  "command.playback.clearRange.does": {
    text: "Removes the play range, so the whole project plays",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Clear Play Range.",
  },

  "command.view.previewFullscreen": {
    text: "Full Screen Preview",
    slot: "menu",
    note: "Command and menu item: the Preview fills the window (F). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.view.exitPreviewFullscreen": {
    text: "Exit Full Screen Preview",
    slot: "menu",
    note: "Command and menu item: the Preview goes back into the layout (Esc). Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.view.zoomFit": {
    text: "Zoom Preview to Fit",
    slot: "menu",
    note: "Command and menu item: the picture as large as the panel allows. Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.view.zoom100": {
    text: "Zoom Preview to 100%",
    slot: "menu",
    note: "Command and menu item: one video pixel per screen pixel. Also the tooltip of its button under the Preview, followed by the shortcut.",
  },
  "command.view.zoomIn": {
    text: "Zoom Preview In",
    slot: "menu",
    note: "Command and menu item: the picture one step larger, around the center of the Preview (the same step as one Ctrl+wheel notch).",
  },
  "command.view.zoomOut": {
    text: "Zoom Preview Out",
    slot: "menu",
    note: "Command and menu item: the picture one step smaller, around the center of the Preview.",
  },
  "command.view.panLeft": {
    text: "Pan Preview Left",
    slot: "menu",
    note: "Command and menu item: when the zoomed picture is bigger than the Preview, shows more of it to the left, a quarter of the panel at a time.",
  },
  "command.view.panLeftPage": {
    text: "Pan Preview Page Left",
    slot: "menu",
    note: "Command (palette and shortcut list): as Pan Preview Left, a whole panel at a time.",
  },
  "command.view.panRight": {
    text: "Pan Preview Right",
    slot: "menu",
    note: "Command and menu item: when the zoomed picture is bigger than the Preview, shows more of it to the right, a quarter of the panel at a time.",
  },
  "command.view.panRightPage": {
    text: "Pan Preview Page Right",
    slot: "menu",
    note: "Command (palette and shortcut list): as Pan Preview Right, a whole panel at a time.",
  },
  "command.view.panUp": {
    text: "Pan Preview Up",
    slot: "menu",
    note: "Command and menu item: when the zoomed picture is bigger than the Preview, shows more of it above, a quarter of the panel at a time.",
  },
  "command.view.panUpPage": {
    text: "Pan Preview Page Up",
    slot: "menu",
    note: "Command (palette and shortcut list): as Pan Preview Up, a whole panel at a time.",
  },
  "command.view.panDown": {
    text: "Pan Preview Down",
    slot: "menu",
    note: "Command and menu item: when the zoomed picture is bigger than the Preview, shows more of it below, a quarter of the panel at a time.",
  },
  "command.view.panDownPage": {
    text: "Pan Preview Page Down",
    slot: "menu",
    note: "Command (palette and shortcut list): as Pan Preview Down, a whole panel at a time.",
  },
} as const satisfies Record<string, StringEntry>;
