import type { StringEntry } from "../types.js";

/** English strings, area: the Timeline's clips (panels/timeline/): a clip's name and states, the colour labels and the clip-state commands. Merged with the other areas in ./index.ts. */
export const timelineClips = {
  "timeline.clip.label": {
    text: "{name}, {track}, {start} to {end}",
    slot: "aria",
    note: "Accessible name of a clip on the Timeline: its name, its track's name, and its first and end frame in the user's time format.",
  },
  "timeline.clip.label.states": {
    text: "{name}, {track}, {start} to {end}, {states}",
    slot: "aria",
    note: 'As timeline.clip.label, for a clip with more to say: {states} lists what shows on it, in this order when they apply: its color label\'s name, Grouped, Off, Locked (such as "Red, Off and Locked").',
  },
  "timeline.clip.grouped": {
    text: "Grouped",
    slot: "aria",
    note: "Said in a Timeline clip's accessible name when the clip is in a group: clicking it selects the group and the group moves together.",
  },
  "timeline.clip.off": {
    text: "Off",
    slot: "aria",
    note: "Said in a Timeline clip's accessible name when the clip is turned off (neither drawn nor heard).",
  },
  "timeline.clip.locked": {
    text: "Locked",
    slot: "aria",
    note: "Said in a Timeline clip's accessible name when its track is locked (its clips can't be edited).",
  },
  "clip.color.none": {
    text: "None",
    slot: "label",
    note: "The choice of no color label for a clip (Inspector's Color Label list).",
  },
  "clip.color.red": {
    text: "Red",
    slot: "label",
    note: "A clip's color label: the name of the color its Timeline body is tinted with. In the Inspector's Color Label list, the Timeline clip's accessible name and the Label Clips commands.",
  },
  "clip.color.orange": {
    text: "Orange",
    slot: "label",
    note: "A clip's color label: the name of the color its Timeline body is tinted with. In the Inspector's Color Label list, the Timeline clip's accessible name and the Label Clips commands.",
  },
  "clip.color.yellow": {
    text: "Yellow",
    slot: "label",
    note: "A clip's color label: the name of the color its Timeline body is tinted with. In the Inspector's Color Label list, the Timeline clip's accessible name and the Label Clips commands.",
  },
  "clip.color.green": {
    text: "Green",
    slot: "label",
    note: "A clip's color label: the name of the color its Timeline body is tinted with. In the Inspector's Color Label list, the Timeline clip's accessible name and the Label Clips commands.",
  },
  "clip.color.teal": {
    text: "Teal",
    slot: "label",
    note: "A clip's color label: the name of the color its Timeline body is tinted with. In the Inspector's Color Label list, the Timeline clip's accessible name and the Label Clips commands.",
  },
  "clip.color.blue": {
    text: "Blue",
    slot: "label",
    note: "A clip's color label: the name of the color its Timeline body is tinted with. In the Inspector's Color Label list, the Timeline clip's accessible name and the Label Clips commands.",
  },
  "clip.color.purple": {
    text: "Purple",
    slot: "label",
    note: "A clip's color label: the name of the color its Timeline body is tinted with. In the Inspector's Color Label list, the Timeline clip's accessible name and the Label Clips commands.",
  },
  "clip.color.pink": {
    text: "Pink",
    slot: "label",
    note: "A clip's color label: the name of the color its Timeline body is tinted with. In the Inspector's Color Label list, the Timeline clip's accessible name and the Label Clips commands.",
  },
  "clip.color.gray": {
    text: "Gray",
    slot: "label",
    note: "A clip's color label: the name of the color its Timeline body is tinted with. In the Inspector's Color Label list, the Timeline clip's accessible name and the Label Clips commands.",
  },
  "command.clip.toggleEnabled.off": {
    text: "Turn Clips Off",
    slot: "menu",
    note: "Command and menu item (Shift+E), shown while every selected clip is on: turns them off (not drawn, not heard; still on the Timeline). Its twin is Turn Clips On.",
  },
  "command.clip.toggleEnabled.off.does": {
    text: "Turns the selected clips off",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Turn Clips Off.",
  },
  "command.clip.toggleEnabled.on": {
    text: "Turn Clips On",
    slot: "menu",
    note: "Command and menu item (Shift+E), shown while any selected clip is off: turns every selected clip on (a mix of on and off goes all on, as the Inspector's mixed switch does).",
  },
  "command.clip.toggleEnabled.on.does": {
    text: "Turns the selected clips on",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Turn Clips On.",
  },
  "command.clip.group": {
    text: "Group Clips",
    slot: "menu",
    note: "Command and menu item (Ctrl+G): the selected clips (two or more) become one group, which selects and moves together. Linking a sound to a picture clip is this.",
  },
  "command.clip.group.does": {
    text: "Makes the selected clips select and move together",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Group Clips.",
  },
  "command.clip.ungroup": {
    text: "Ungroup Clips",
    slot: "menu",
    note: "Command and menu item (Ctrl+Shift+G): every clip in the groups of the selected clips leaves its group, so they select and move on their own again.",
  },
  "command.clip.ungroup.does": {
    text: "Lets each clip of the selected groups select and move by itself",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Ungroup Clips.",
  },
  "command.clip.color": {
    text: "Label Clips {name}",
    slot: "menu",
    note: "Command in the palette: gives the selected clips a color label; {name} is its name (clip.color.*, such as Red). One command per color.",
  },
  "command.clip.color.does": {
    text: "Tints the selected clips {name} on the Timeline",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Label Clips {name}; {name} is the label's name.",
  },
  "command.clip.colorNone": {
    text: "Remove Clip Color Labels",
    slot: "menu",
    note: "Command in the palette: takes the color label off the selected clips.",
  },
  "command.clip.colorNone.does": {
    text: "Takes the color label off the selected clips",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Remove Clip Color Labels.",
  },
} as const satisfies Record<string, StringEntry>;
