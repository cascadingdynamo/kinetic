/** Adding clips and tracks: the Add menu, its commands, and what a new clip starts with. */
import type { StringEntry } from "../types.js";

export const timelineAdd = {
  "timeline.clipAdded": {
    text: "Added {clip} to {track}",
    slot: "status",
    note: "Said by a screen reader when a clip was added; not shown. {clip} is the clip's name, {track} its track's name.",
  },
  "timeline.trackAdded": {
    text: "Added {track}",
    slot: "status",
    note: "Said by a screen reader when an empty track was added; not shown. {track} is its name.",
  },
  "timeline.add": {
    text: "Add",
    slot: "menu",
    note: "Accessible name and tooltip (A) of the + button in the Timeline's corner, and the name of the menu it opens: what can be put on the Timeline. A verb.",
  },
  "timeline.add.find": {
    text: "Find a component or track",
    slot: "placeholder",
    note: "Placeholder of the field at the top of the Add menu: typing keeps the items whose name holds the text.",
  },
  "timeline.add.findLabel": {
    text: "Find a Component or Track",
    slot: "aria",
    note: "Accessible name of the field at the top of the Add menu that narrows its list.",
  },
  "timeline.add.noMatch": {
    text: "Nothing matches",
    slot: "emptyTitle",
    note: "Shown under the find field of the Add menu when no item's name holds the typed text.",
  },
  "timeline.add.found": {
    text: "{count, plural, one {# item matches} other {# items match}}",
    slot: "status",
    note: "Read out by a screen reader as the user types in the Add menu's find field. {count} is how many items the menu shows (1 or more).",
  },
  "timeline.add.text": {
    text: "Text",
    slot: "menu",
    note: "The Text component's name: the Add menu item, a clip without a name of its own, and its section in the Inspector. Puts a text clip on the Timeline.",
  },
  "timeline.add.caption": {
    text: "Caption",
    slot: "menu",
    note: "The Caption component's name: the Add menu item, a clip without a name of its own, and its section in the Inspector. Puts a caption (words on a box, low in the picture) on the Timeline.",
  },
  "timeline.add.rect": {
    text: "Rectangle",
    slot: "menu",
    note: "The Rect component's name: the Add menu item, a clip without a name of its own, and its section in the Inspector. Puts a rectangle on the Timeline.",
  },
  "timeline.add.gradient": {
    text: "Gradient",
    slot: "menu",
    note: "The Gradient component's name: the Add menu item, a clip without a name of its own, and its section in the Inspector. Puts a color gradient that fills the picture on the Timeline.",
  },
  "timeline.add.visualTrack": {
    text: "Visual Track",
    slot: "menu",
    note: "Add menu item: adds an empty track for things that are seen.",
  },
  "timeline.add.audioTrack": {
    text: "Audio Track",
    slot: "menu",
    note: "Add menu item: adds an empty track for sound.",
  },
  "timeline.add.locked": {
    text: "“{track}” is locked",
    slot: "tooltip",
    note: "Why an Add menu item is dimmed: the menu was opened on a locked track. {track} is its name.",
  },
  "timeline.add.soundOnly": {
    text: "“{track}” holds only sound",
    slot: "tooltip",
    note: "Why an Add menu item is dimmed: the menu was opened on an audio track, and the item is something seen. {track} is its name.",
  },
  "timeline.caption.start": {
    text: "Caption",
    slot: "label",
    note: "The words a new caption starts with, drawn in the video and selected for typing over.",
  },
  "timeline.track.new": {
    text: "Track {n}",
    slot: "label",
    note: "Name given to a track made for a new clip, saved in the project; the user can't miss it in the track's header. {n} is a number that no other track's name has.",
  },
  "timeline.text.start": {
    text: "Text",
    slot: "label",
    note: "The words a new text clip starts with, drawn in the video and selected for typing over.",
  },
  "timeline.font.what": {
    text: "Couldn't copy the font into the project.",
    slot: "errorWhat",
    note: "Error toast, first sentence: Add Text needs a font, the project has none, and Kinetic's own font couldn't be copied into its folder, so no text was added. The next sentence says what to do.",
  },
  "timeline.font.diskFull.fix": {
    text: "Free some disk space, then try again.",
    slot: "errorFix",
    note: "Follows “Couldn't copy the font into the project.”: the disk is full.",
  },
  "timeline.font.readOnly.fix": {
    text: "Make the project folder writable, then try again.",
    slot: "errorFix",
    note: "Follows “Couldn't copy the font into the project.”: the folder or its disk is read-only.",
  },
  "timeline.font.notFolder.fix": {
    text: "Make “assets/fonts” a normal folder, then try again.",
    slot: "errorFix",
    note: "Follows “Couldn't copy the font into the project.”: assets, or fonts in it, is a file or a link to another place. “assets/fonts” is a path in the project folder: keep it as is.",
  },
  "timeline.font.failed.fix": {
    text: "Check the project folder, then try again.",
    slot: "errorFix",
    note: "Follows “Couldn't copy the font into the project.”: any other cause, such as a disk pulled out. The cause is in the log.",
  },
  "command.clip.addText": {
    text: "Add Text",
    slot: "menu",
    note: "Command and menu item (T), the button in the Timeline's empty state and the History row: puts a text clip at the playhead.",
  },
  "command.clip.addText.does": {
    text: "Adds a text clip at the playhead",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Add Text.",
  },
  "command.clip.addCaption": {
    text: "Add Caption",
    slot: "menu",
    note: "Command, menu item and History row: puts a caption at the playhead, low in the picture.",
  },
  "command.clip.addRect": {
    text: "Add Rectangle",
    slot: "menu",
    note: "Command and History row: puts a rectangle at the playhead.",
  },
  "command.clip.addGradient": {
    text: "Add Gradient",
    slot: "menu",
    note: "Command and History row: puts a color gradient that fills the picture at the playhead.",
  },
  "command.clip.addComponent": {
    text: "Add {name}",
    slot: "menu",
    note: "Command in the palette for one of the project's own components. {name} is the component's name, such as BarChart.",
  },
  "command.clip.addComponent.does": {
    text: "Adds {name} at the playhead",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Add Caption, Add Rectangle and the like. {name} is what is added, such as Caption or BarChart.",
  },
  "command.timeline.addMenu": {
    text: "Add Component…",
    slot: "menu",
    note: "Command and menu item (A): opens the Timeline's Add menu, with everything that can be put on it and the project's own components.",
  },
  "command.timeline.addMenu.does": {
    text: "Lists what can go on the Timeline",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Add Component….",
  },
  "command.track.addVisual": {
    text: "Add Visual Track",
    slot: "menu",
    note: "Command, menu item and History row: adds an empty track for things that are seen, on top of the others.",
  },
  "command.track.addVisual.does": {
    text: "Adds an empty track for clips you see",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Add Visual Track.",
  },
  "command.track.addAudio": {
    text: "Add Audio Track",
    slot: "menu",
    note: "Command, menu item and History row: adds an empty track for sound.",
  },
  "command.track.addAudio.does": {
    text: "Adds an empty track for sound",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Add Audio Track.",
  },
} as const satisfies Record<string, StringEntry>;
