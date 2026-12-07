import type { StringEntry } from "../types.js";

/** English strings, area: the History panel (ui/panels/history/). Merged with the other areas in ./index.ts. */
export const history = {
  "panel.history.title": {
    text: "History",
    slot: "title",
    note: "Name of a panel (the list of changes to the project, the user's and others', newest first; a click undoes back to one): its dock tab, Window > Show {panel}, the move menus.",
  },
  "history.list": {
    text: "Changes, Newest First",
    slot: "aria",
    note: "Accessible name of the History panel's list of changes.",
  },
  "history.list.hint": {
    text: "Choose a change to undo it and the later ones on its side.",
    slot: "description",
    note: "Accessible description of the History list: choosing a row undoes that change and every later change of the same side (the user's own, or agents' and other programs'), as one step. Read by screen readers only.",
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
    note: "Accessible name of the History panel's toolbar: its Undo and Undo Others' Change buttons.",
  },
  "history.row.undone": {
    text: "{name} at {time}, {source}, undone",
    slot: "status",
    note: "What a screen reader reads for a change in the History list that was undone (Redo can make it again). Placeholders as in the row's name.",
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
    note: "History row: a Live Checks result was muted for a clip.",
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
    note: "History row: a clip was removed.",
  },
  "history.op.removeKeyframe": {
    text: "Remove Key",
    slot: "label",
    note: "History row: an animation key (keyframe) was removed.",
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
    note: "History row: a value became keyframed (animated), or static again.",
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
    text: "Change Key",
    slot: "label",
    note: "History row: an animation key (keyframe) was added or changed.",
  },
  "history.op.setModifierEnabled": {
    text: "Change Modifier",
    slot: "label",
    note: "History row: a clip's effect (modifier) was turned off or on.",
  },
  "history.op.setProjectPref": {
    text: "Change Project Setting",
    slot: "label",
    note: "History row: a setting kept in the project changed.",
  },
  "history.op.setProp": {
    text: "Change Value",
    slot: "label",
    note: "History row: a clip's value (a prop, position, an effect's value) changed.",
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
    text: "Several Changes",
    slot: "label",
    note: "History row: one step that made changes of different kinds together.",
  },
  "history.op.outside": {
    text: "Saved Outside Kinetic",
    slot: "label",
    note: "History row: another program saved project.json and changed it.",
  },
  "history.op.other": {
    text: "Change",
    slot: "label",
    note: "History row: a change Kinetic has no name for.",
  },
} as const satisfies Record<string, StringEntry>;
