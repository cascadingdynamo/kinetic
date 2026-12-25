import type { StringEntry } from "../types.js";

/** English strings, area: Undo and Redo commands and the History panel (ui/panels/history/). Merged with the other areas in ./index.ts. */
export const history = {
  // The Edit menu (plan Task 10)
  "command.app.undo": {
    text: "Undo",
    slot: "menu",
    note: "Edit menu item and command (Ctrl+Z): takes back the last change to the project.",
  },
  "command.app.redo": {
    text: "Redo",
    slot: "menu",
    note: "Edit menu item and command (Ctrl+Shift+Z): makes the change Undo took back again.",
  },
  // Settings' own undo, in the Settings window (plan Task 6)
  "command.settings.undo": {
    text: "Undo Setting Change",
    slot: "menu",
    note: "Command (Ctrl+Z in the Settings window): takes back the last setting change made in Settings.",
  },
  "command.settings.redo": {
    text: "Redo Setting Change",
    slot: "menu",
    note: "Command (Ctrl+Shift+Z in the Settings window): puts back the last setting change Undo took back.",
  },
  "command.history.undoOthers": {
    text: "Undo Agent Change",
    slot: "menu",
    note: "Edit menu item and command (Ctrl+Alt+Z): takes back the last change by an AI agent to the project. Saves of project.json by other programs count as agents' changes here. Plain Undo (Ctrl+Z) takes back only the user's own changes.",
  },
  "command.history.redoOthers": {
    text: "Redo Agent Change",
    slot: "menu",
    note: "Edit menu item and command (Ctrl+Alt+Shift+Z): makes the agent's change (or another program's save) that 'Undo Agent Change' took back again.",
  },
  "history.snapshot.restore": {
    text: "Restore Snapshot",
    slot: "label",
    note: "History row for restoring the project and its component files together.",
  },
  "history.snapshot.dirty": {
    text: "Save your changes before restoring a snapshot",
    slot: "toast",
    note: "Undo or Redo of a restore stopped to protect unsaved typing.",
  },
  "history.snapshot.different": {
    text: "Redo needs the previous snapshot",
    slot: "toast",
    note: "A Redo on the other track would edit a different version of the project.",
  },
  "history.snapshot.refused": {
    text: "Couldn't restore the snapshot. See Output for details",
    slot: "toast",
    note: "A restore could not be undone or redone. Output has the reason from disk.",
  },
  "panel.history.title": {
    text: "History",
    slot: "title",
    note: "Name of a panel (the list of changes to the project, the user's and agents', newest first; a click undoes back to one): its dock tab, Window > Show {panel}, the move menus.",
  },
  "history.list": {
    text: "Changes, Newest First",
    slot: "aria",
    note: "Accessible name of the History panel's list of changes.",
  },
  "history.list.hint": {
    text: "Choosing a row undoes its change and every later one on its track: yours or the agents'.",
    slot: "description",
    note: "Accessible description of the History list: choosing a row undoes that change and every later change of its track, as one step: the user's own changes for the user's, agents' changes (saves by other programs count as agents') for an agent's. Read by screen readers only.",
  },
  "history.empty.title": {
    text: "No changes yet",
    slot: "emptyTitle",
    note: "History panel while the open project has no changes in this session. No hint follows.",
  },
  "history.row.name": {
    text: "{name} at {time}, {source}",
    slot: "aria",
    note: "Accessible name of a change in the History list. {name}: what the change did ('Move Clip'); {source}: who made it ('You', 'Agent: Claude', 'Another program'); {time}: the clock time it was made ('12:04').",
  },
  "history.row.tip": {
    text: "{name} at {time}",
    slot: "tooltip",
    note: "Tooltip of a change's name in the History list, shown only when the name is cut short or the panel is too narrow for the time. Placeholders as in the row's name.",
  },
  "history.toolbar": {
    text: "Undo Buttons",
    slot: "aria",
    note: "Accessible name of the History panel's toolbar: its Undo and Undo Agent Change buttons.",
  },
  "history.row.undone": {
    text: "{name} at {time}, {source}, Undone",
    slot: "aria",
    note: "Accessible name of a change in the History list that was undone (Redo can make it again). Placeholders as in the row's name.",
  },
  "history.group.name": {
    text: "{name}, {count, plural, one {# Change} other {# Changes}} at {time}, {source}",
    slot: "aria",
    note: "Accessible name of an AI agent's request of several changes, one row in the History list (choosing it undoes them all). {name}: what the last one did ('Move Clip'), the row's visible name; {count}: how many changes (2 or more); {time}: the clock time of the last; {source}: who made them ('Agent: Claude').",
  },
  "history.group.undone": {
    text: "{name}, {count, plural, one {# Change} other {# Changes}}, {time}, {source}, Undone",
    slot: "aria",
    note: "Accessible name of an agent's request of several changes in the History list once undone (Redo Agent Change makes it again). Placeholders as in the group row's name.",
  },
  "history.group.count": {
    text: "{count, plural, one {# change} other {# changes}} in one request",
    slot: "tooltip",
    note: "Tooltip of the count badge on a History row that holds an AI agent's request of several changes. {count}: how many (2 or more).",
  },
  "history.group.show": {
    text: "Show Changes",
    slot: "button",
    note: "Tooltip and accessible name of the arrow button on a History row holding an agent's request of several changes: lists each change under the row.",
  },
  "history.group.hide": {
    text: "Hide Changes",
    slot: "button",
    note: "Tooltip and accessible name of the arrow button on an opened History row of an agent's request: hides the list of its changes again.",
  },
  "history.source.you": {
    text: "You",
    slot: "tooltip",
    note: "Tooltip of the icon on a History row the user made (also part of the row's accessible name).",
  },
  "history.source.agent": {
    text: "Agent: {name}",
    slot: "tooltip",
    note: "Tooltip of the icon on a History row an AI agent made. {name}: the agent's name as it gave it ('Claude').",
  },
  "history.source.outside": {
    text: "Another program",
    slot: "tooltip",
    note: "Tooltip of the icon on a History row for a save of project.json by another program (an editor, a script).",
  },
  "history.source.extension": {
    text: "Extension: {name}",
    slot: "tooltip",
    note: "Tooltip of the icon on a History row an extension made (an action the user started). {name}: the extension's id ('align-tools').",
  },
  // What a change did, when it has no name of its own: by the edit operation it ran
  "history.op.addAsset": {
    text: "Add Asset",
    slot: "label",
    note: "History row: a file was added to the project's assets.",
  },
  "history.op.addClip": { text: "Add Clip", slot: "label", note: "History row: a clip was added." },
  "history.op.addModifier": {
    text: "Add Modifier",
    slot: "label",
    note: "History row: an effect (modifier: shadow, blur...) was added to a clip.",
  },
  "history.op.addMarker": {
    text: "Add Marker",
    slot: "label",
    note: "History row: a marker, a named moment on the Timeline, was added.",
  },
  "history.op.moveMarker": {
    text: "Move Marker",
    slot: "label",
    note: "History row: a marker was put at another time.",
  },
  "history.op.removeMarker": {
    text: "Remove Marker",
    slot: "label",
    note: "History row: a marker was removed.",
  },
  "history.op.setMarkerName": {
    text: "Rename Marker",
    slot: "label",
    note: "History row: a marker got another name, or none.",
  },
  "history.op.addTrack": {
    text: "Add Track",
    slot: "label",
    note: "History row: a track was added.",
  },
  "history.op.moveClip": {
    text: "Move Clip",
    slot: "label",
    note: "History row: a clip was moved in time or to another track.",
  },
  "history.op.moveModifier": {
    text: "Move Modifier",
    slot: "label",
    note: "History row: a clip's effect (modifier) was moved in its list.",
  },
  "history.op.muteCheck": {
    text: "Mute Check",
    slot: "label",
    note: "History row: a Live Checks result was muted for a clip, or a suggestion for a component file.",
  },
  "history.op.unmuteCheck": {
    text: "Unmute Check",
    slot: "label",
    note: "History row: a muted Live Checks result was shown again.",
  },
  "history.op.removeAsset": {
    text: "Remove Asset",
    slot: "label",
    note: "History row: a file was removed from the project's assets.",
  },
  "history.op.removeClip": {
    text: "Remove Clip",
    slot: "label",
    note: "History row: several clips were removed at once.",
  },
  "history.op.removeKeyframe": {
    text: "Remove Keyframes",
    slot: "label",
    note: "History row: keyframes of several values were removed in one step.",
  },
  "history.op.removeKeyframeOf": {
    text: "{count, plural, one {Remove {value} Keyframe} other {Remove # {value} Keyframes}}",
    slot: "label",
    note: "History row: keyframes of one value were removed. {value}: the value's name ('Opacity', a component's prop by its title, 'Offset Y', or an effect's, 'Blur of Shadow'); {count}: how many keyframes.",
  },
  "history.op.removeModifier": {
    text: "Remove Modifier",
    slot: "label",
    note: "History row: an effect (modifier) was removed from a clip.",
  },
  "history.op.removeTrack": {
    text: "Remove Track",
    slot: "label",
    note: "History row: a track was removed.",
  },
  "history.op.reorderTracks": {
    text: "Reorder Tracks",
    slot: "label",
    note: "History row: the tracks' layer order changed.",
  },
  "history.op.setAnimated": {
    text: "Change Animation",
    slot: "label",
    note: "History row: several values became keyframed (animated), or static again, in one step.",
  },
  "history.op.animate": {
    text: "Animate {value}",
    slot: "label",
    note: "History row: a value became keyframed (animated). {value}: the value's name ('Opacity', a component's prop by its title, 'Offset Y', or an effect's, 'Blur of Shadow').",
  },
  "history.op.stopAnimating": {
    text: "Stop Animating {value}",
    slot: "label",
    note: "History row: a keyframed value became one fixed value again. {value}: the value's name ('Opacity', a component's prop by its title, 'Offset Y', or an effect's, 'Blur of Shadow').",
  },
  "history.op.setAssetPath": {
    text: "Change Asset File",
    slot: "label",
    note: "History row: an asset (a picture, sound or font of the project) was given another file, so every clip that uses it shows or plays the new one.",
  },
  "history.op.setClipGroup": {
    text: "Change Group",
    slot: "label",
    note: "History row: clips were grouped, or taken out of their group.",
  },
  "history.op.setClipMeta": {
    text: "Change Clip",
    slot: "label",
    note: "History row: a clip's name, color label or on/off state changed.",
  },
  "history.op.setKeyframe": {
    text: "Change Keyframes",
    slot: "label",
    note: "History row: keyframes of several values were added or changed in one step.",
  },
  "history.op.setKeyframeOf": {
    text: "{count, plural, one {Change {value} Keyframe} other {Change # {value} Keyframes}}",
    slot: "label",
    note: "History row: keyframes of one value were added or changed. {value}: the value's name ('Opacity', a component's prop by its title, 'Offset Y', or an effect's, 'Blur of Shadow'); {count}: how many keyframes.",
  },
  "history.op.setModifierEnabled": {
    text: "Turn Modifiers Off and On",
    slot: "label",
    note: "History row: several of a clip's effects (modifiers) were turned off or on in one step.",
  },
  "history.op.modifierOn": {
    text: "Turn {modifier} On",
    slot: "label",
    note: "History row: a clip's effect (modifier) was turned on. {modifier}: the modifier's type ('Shadow'; its id in the project only when the type is unknown).",
  },
  "history.op.modifierOff": {
    text: "Turn {modifier} Off",
    slot: "label",
    note: "History row: a clip's effect (modifier) was turned off. {modifier}: the modifier's type ('Shadow'; its id in the project only when the type is unknown).",
  },
  "history.op.setProjectPref": {
    text: "Change Project Setting",
    slot: "label",
    note: "History row: a setting kept in the project changed.",
  },
  "history.op.setProp": {
    text: "Change {value}",
    slot: "label",
    note: "History row: one of a clip's values changed. {value}: the value's name: Kinetic's own ('Opacity', 'X Position'), a component's prop by the title its component declares ('Offset Y'), or an effect's ('Blur of Shadow').",
  },
  "history.op.setProps": {
    text: "{count, plural, one {Change # Value} other {Change # Values}}",
    slot: "label",
    note: "History row: several of a clip's values changed in one step. {count}: how many values.",
  },
  "history.op.setTrackMeta": {
    text: "Change Track",
    slot: "label",
    note: "History row: a track's name, or its locked, hidden or muted state, changed.",
  },
  "history.op.splitClip": {
    text: "Split Clip",
    slot: "label",
    note: "History row: a clip was cut in two.",
  },
  "history.op.trimClip": {
    text: "Trim Clip",
    slot: "label",
    note: "History row: a clip's start or end moved.",
  },
  "history.op.updateSettings": {
    text: "Change Video Settings",
    slot: "label",
    note: "History row: the project's size, frame rate, length or background changed.",
  },
  "history.op.several": {
    text: "{count, plural, one {# Change} other {# Changes}}",
    slot: "label",
    note: "History row: one step that made changes of different kinds together. {count}: how many changes.",
  },
  "history.op.changeValue": {
    text: "Change {value}",
    slot: "label",
    note: "History row: a save from another process (an AI agent's kinetic apply without its own words, or another program) that changed one value. {value}: the value's name ('Opacity', 'Offset Y', 'Video Settings'). Entry names hold no quotes: the sentences that embed them quote them.",
  },
  "history.op.changeTiming": {
    text: "Change Timing of {clip}",
    slot: "label",
    note: "History row for a change to a clip's start frame or length by another process. {clip} is its Timeline name. Leave it unquoted because sentences quote the whole row name.",
  },
  "history.op.changePlace": {
    text: "Change Track of {clip}",
    slot: "label",
    note: "History row when another process moved a clip to another track. {clip} is its Timeline name, unquoted.",
  },
  "history.op.changeClip": {
    text: "Change Clip {clip}",
    slot: "label",
    note: "History row when another process changed several values of a clip, its name or its on/off state. {clip} is its Timeline name. Leave it unquoted because sentences quote the whole row name.",
  },
  "history.op.removeClipNamed": {
    text: "Remove Clip {clip}",
    slot: "label",
    note: "History row when Kinetic or another process removed a clip. {clip} is its Timeline name before removal, unquoted.",
  },
  "history.op.addClipNamed": {
    text: "Add Clip {clip}",
    slot: "label",
    note: "History row when another process added a clip. {clip} is the new clip's Timeline name, unquoted.",
  },
  "history.op.changeTrack": {
    text: "Change Track {track}",
    slot: "label",
    note: "History row: a save from another process that changed one track (its name, or its locked, hidden or muted state). {track}: the track's name, unquoted.",
  },
  "history.op.changePref": {
    text: "Change Project Setting {setting}",
    slot: "label",
    note: "History row: a save from another process that changed one setting kept in the project. {setting}: the setting's title ('Safe Zones'), its id only when nothing declares it; unquoted.",
  },
  "history.op.outside": {
    text: "Saved Outside Kinetic",
    slot: "label",
    note: "History row: another program saved project.json and changed nothing Kinetic can name one by one (the whole file, or nothing it tracks).",
  },
  "history.op.other": {
    text: "Change",
    slot: "label",
    note: "History row: a change Kinetic has no name for.",
  },
  // An Undo, Redo or History row pressed while a long undo is still being planned (the progress
  // cursor shows): the press is dropped, and the first one in that time says so (ui/history.ts)
  "history.busy.ignored": {
    text: "Still undoing “{name}”: try again when it ends",
    slot: "toast",
    note: "Toast when the user presses Undo, Redo or a History row while Kinetic is still working out a long undo (thousands of changes): that press did nothing. Shown once per wait. {name}: the change being undone, as its History row names it.",
  },
} as const satisfies Record<string, StringEntry>;
