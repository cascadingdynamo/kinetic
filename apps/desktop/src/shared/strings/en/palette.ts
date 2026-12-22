import type { StringEntry } from "../types.js";

/** English strings, area: what Enter does on a command palette row (the line under the list). Merged with the other areas in ./index.ts. */
export const palette = {
  "palette.does.run": {
    text: "Runs {command}",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on a command that has no words of its own (an extension's); {command} is its name.",
  },
  "palette.does.turnOn": {
    text: "Turns {command} on",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on an on/off command that is off now and has no words of its own; {command} is its name (Loop Playback).",
  },
  "palette.does.turnOff": {
    text: "Turns {command} off",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on an on/off command that is on now and has no words of its own; {command} is its name (Loop Playback).",
  },
  "palette.does.openSetting": {
    text: "Opens Settings at {setting}",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on a setting's row; {setting} is the setting's title (Interface Size). The section is in the row's tooltip, not here.",
  },
  "palette.does.panel": {
    text: "Shows the {panel} panel",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on a Show {panel} row; {panel} is the panel's name (Timeline).",
  },
  "palette.does.layout": {
    text: "Arranges the panels as {preset}",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on a layout row; {preset} is the layout's name (Edit, or a name the user saved).",
  },
  "palette.does.project": {
    text: "Opens the project {project}",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on a recent project's row; {project} is the project's folder name.",
  },
  "command.app.shortcuts.does": {
    text: "Shows every keyboard shortcut in a window",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Keyboard Shortcuts (a dialog listing every shortcut opens).",
  },
  "command.app.settings.does": {
    text: "Opens the Settings window",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Settings (the Settings window opens).",
  },
  "command.app.settings.export.does": {
    text: "Asks where to save your settings in the file picker",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Export Settings… (the file picker opens to choose where the settings file is saved).",
  },
  "command.app.settings.import.does": {
    text: "Asks for a settings file in the file picker",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Import Settings… (the file picker opens to pick a settings file).",
  },
  "command.app.undo.does": {
    text: "Takes back the last change to the project",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Undo.",
  },
  "command.app.redo.does": {
    text: "Puts back the last change that was undone",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Redo.",
  },
  "command.settings.undo.does": {
    text: "Takes back the last setting change",
    slot: "description",
    note: "The line under the command palette's list in the Settings window: what Enter does on Undo Setting Change.",
  },
  "command.settings.redo.does": {
    text: "Puts back the last setting change that was undone",
    slot: "description",
    note: "The line under the command palette's list in the Settings window: what Enter does on Redo Setting Change.",
  },
  "command.history.undoOthers.does": {
    text: "Takes back the last agent change, saves by other programs included",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Undo Agent Change (the user's own changes are left alone).",
  },
  "command.history.redoOthers.does": {
    text: "Puts back the last agent change that “Undo Agent Change” took back",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Redo Agent Change (agents' changes and other programs' saves).",
  },
  "command.project.retrySave.does": {
    text: "Writes the unsaved changes to project.json again",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Retry Save (shown only while a disk error kept changes unsaved).",
  },
  "command.app.checkUpdates.does": {
    text: "Looks for a newer verified release of Kinetic",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Check for Updates (a check now; a toast says what it found). Nothing is downloaded or installed.",
  },
  "command.help.sandboxGuide.does": {
    text: "Opens the guide to running Kinetic with the sandbox on",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Sandbox Guide (shown only while Chromium's sandbox is off); the guide opens.",
  },
  "command.file.new.does": {
    text: "Opens a dialog to name and create a new project",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on New Project… (the New Project dialog opens).",
  },
  "command.file.open.does": {
    text: "Asks for a project folder in the folder picker",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Open Project… (the folder picker opens).",
  },
  "command.file.close.does": {
    text: "Closes the open project",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Close Project.",
  },
  "command.file.revealFolder.does": {
    text: "Shows the project's folder in the file manager",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Show Project Folder (the file manager opens).",
  },
  "command.playback.toggle.does": {
    text: "Plays the video, or pauses it while it plays",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Play/Pause.",
  },
  "command.playback.stepBack.does": {
    text: "Moves the playhead back one frame",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Back 1 Frame.",
  },
  "command.playback.stepForward.does": {
    text: "Moves the playhead forward one frame",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Forward 1 Frame.",
  },
  "command.playback.stepBackSecond.does": {
    text: "Moves the playhead back one second",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Back 1 Second.",
  },
  "command.playback.stepForwardSecond.does": {
    text: "Moves the playhead forward one second",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Forward 1 Second.",
  },
  "command.playback.start.does": {
    text: "Moves the playhead to the first frame",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Go to Start.",
  },
  "command.playback.end.does": {
    text: "Moves the playhead to the last frame",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Go to End.",
  },
  "command.keyframe.previous.does": {
    text: "Moves to the previous keyframe of the value you're editing or of the selected clips",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Previous Keyframe. The value is the one being edited in the Inspector; with none, any value of the selected clips.",
  },
  "command.keyframe.next.does": {
    text: "Moves to the next keyframe of the value you're editing or of the selected clips",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Next Keyframe. The value is the one being edited in the Inspector; with none, any value of the selected clips.",
  },
  "command.playback.shuttleBack.does": {
    text: "Plays backward, faster with each press up to 4×",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Play Reverse: each press while playing backward doubles the speed, up to 4×.",
  },
  "command.playback.shuttleStop.does": {
    text: "Pauses playback",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Stop.",
  },
  "command.playback.shuttleForward.does": {
    text: "Plays forward, faster with each press up to 4×",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Play Forward: each press while playing forward doubles the speed, up to 4×.",
  },
  "command.playback.goTo.does": {
    text: "Asks for the frame to go to",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Go to Frame… (the palette asks for the frame in its own field).",
  },
  "command.playback.stopAndReturn.does": {
    text: "Stops playing and moves the playhead back to where it started",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Stop and Return.",
  },
  "command.playback.mute": {
    text: "Mute Preview Sound",
    slot: "menu",
    note: "Command and menu item: on/off item with a check: the Preview plays without sound on this computer; the project and its exports keep theirs. Also the tooltip and name of its speaker button under the Preview, which is pressed while it is on.",
  },
  "command.playback.mute.does": {
    text: "Turns the Preview's sound off or on, never an export's",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Mute Preview Sound.",
  },
  "command.view.previewFullscreen.does": {
    text: "Fills the screen with the Preview",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Full Screen Preview.",
  },
  "command.view.exitPreviewFullscreen.does": {
    text: "Leaves the full screen Preview",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Exit Full Screen Preview.",
  },
  "command.view.zoomFit.does": {
    text: "Scales the Preview to fit its panel",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Zoom Preview to Fit.",
  },
  "command.view.zoom100.does": {
    text: "Shows the Preview at 100%",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Zoom Preview to 100%.",
  },
  "command.view.zoomIn.does": {
    text: "Zooms the Preview in by one step",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Zoom Preview In.",
  },
  "command.view.zoomOut.does": {
    text: "Zooms the Preview out by one step",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Zoom Preview Out.",
  },
  "command.view.panLeft.does": {
    text: "Pans the Preview left by one step",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Pan Preview Left.",
  },
  "command.view.panRight.does": {
    text: "Pans the Preview right by one step",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Pan Preview Right.",
  },
  "command.view.panUp.does": {
    text: "Pans the Preview up by one step",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Pan Preview Up.",
  },
  "command.view.panDown.does": {
    text: "Pans the Preview down by one step",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Pan Preview Down.",
  },
  "command.view.panLeftPage.does": {
    text: "Moves the Preview's view one page to the left",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Pan Preview Page Left.",
  },
  "command.view.panRightPage.does": {
    text: "Moves the Preview's view one page to the right",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Pan Preview Page Right.",
  },
  "command.view.panUpPage.does": {
    text: "Moves the Preview's view one page up",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Pan Preview Page Up.",
  },
  "command.view.panDownPage.does": {
    text: "Moves the Preview's view one page down",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Pan Preview Page Down.",
  },
  "command.safeZones.none.does": {
    text: "Hides the safe zones",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Safe Zones: None.",
  },
  "command.safeZones.set.does": {
    text: "Draws the safe zones of {set} over the Preview",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on a Safe Zones: {set} row; {set} is the set's name (TikTok).",
  },
  "command.safeZones.viewer.does": {
    text: "Draws the safe zones for {viewer} over the Preview",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on a Safe Zones Viewer row of a user's set; {viewer} is the viewer's name (Stories).",
  },
  "command.safeZones.showFolder.does": {
    text: "Shows your safe zone sets in the file manager",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Show Safe Zones Folder (the file manager opens).",
  },
  "command.layout.savePreset.does": {
    text: "Asks for a name, then saves the panels as a layout preset",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Save Layout Preset… (a small dialog asks for the preset's name).",
  },
  "command.layout.movePanel.does": {
    text: "Opens a list of places to move the active panel to",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Move Panel… (a list of places a panel can go opens).",
  },
  "command.layout.moveTabLeft.does": {
    text: "Moves the shown tab one place to the left in its group",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Move Tab Left.",
  },
  "command.layout.moveTabRight.does": {
    text: "Moves the shown tab one place to the right in its group",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Move Tab Right.",
  },
  "command.layout.closeOthers.does": {
    text: "Closes the other tabs beside the active panel",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Close Others. The tabs of the active panel's group, the panel itself stays.",
  },
  "command.keyframe.stopAnimating.does": {
    text: "Makes the value you're editing static, keeping what it shows now",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Stop Animating. The value is the one being edited in the Inspector, on every selected clip; its keyframes go and the value at the playhead stays.",
  },
  "command.layout.reset.does": {
    text: "Puts the panels back in the default layout",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Reset Layout.",
  },
} as const satisfies Record<string, StringEntry>;
