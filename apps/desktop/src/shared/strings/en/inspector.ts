import type { StringEntry } from "../types.js";

/** English strings, area: Inspector. Merged with the other areas in ./index.ts. */
export const inspector = {
  // The Inspector panel (panels/inspector/)
  "inspector.empty": {
    text: "Nothing Selected",
    slot: "aria",
    note: "Accessible name of the Inspector's picture when no clip is selected (the picture shows a clip being clicked; no words are shown).",
  },
  "inspector.section.clip": {
    text: "Clip",
    slot: "title",
    note: "Header of the Inspector section with the selected clip's own values (name, start, duration).",
  },
  "inspector.section.transform": {
    text: "Transform",
    slot: "title",
    note: "Header of the Inspector section with where the clip is drawn: position, scale, rotation, opacity.",
  },
  "inspector.section.audio": {
    text: "Audio",
    slot: "title",
    note: "Header of the Inspector section with an audio clip's own values: its volume and the sound it plays.",
  },
  "inspector.audio.volume": {
    text: "Volume",
    slot: "label",
    note: "Inspector field of an audio clip: how loud it plays, as a percentage (100% is as recorded, up to 200%).",
  },
  "inspector.audio.asset": {
    text: "Sound",
    slot: "label",
    note: "Inspector field of an audio clip: which of the project's audio files it plays.",
  },
  "inspector.section.modifiers": {
    text: "Modifiers",
    slot: "title",
    note: "Header of the Inspector section with the clip's effects (Shadow, Blur), drawn in their order.",
  },
  "inspector.item.add": {
    text: "Add Item",
    slot: "button",
    note: "Button at the end of a list value in the Inspector (a chart's bars): adds one item at the end, with its default values.",
  },
  "inspector.key.menu": {
    text: "Keyframes of {name}",
    slot: "aria",
    note: "Accessible name of the menu that opens on a right-click (or the menu key) on a value's keyframe diamond in the Inspector; {name} is the value's name (Opacity).",
  },
  "command.keyframe.stopAnimating": {
    text: "Stop Animating",
    slot: "menu",
    note: "Command, Edit menu item and item of the keyframe diamond's menu in the Inspector: removes every keyframe of the value being edited and keeps the value it shows at the playhead (Undo puts the keyframes back).",
  },
  "inspector.item.more": {
    text: "More for {list} {index}",
    slot: "aria",
    note: "Accessible name and tooltip of the ⋯ button on one item of a list value in the Inspector; {list} is the list's name (Items), {index} the item's place (1, 2). It opens Move Up, Move Down and Remove.",
  },
  "inspector.item.moveUp": {
    text: "Move Up",
    slot: "menu",
    note: "Item of a list item's ⋯ menu in the Inspector: moves the item one place earlier in its list.",
  },
  "inspector.item.moveDown": {
    text: "Move Down",
    slot: "menu",
    note: "Item of a list item's ⋯ menu in the Inspector: moves the item one place later in its list.",
  },
  "inspector.item.remove": {
    text: "Remove",
    slot: "menu",
    note: "Item of a list item's ⋯ menu in the Inspector: takes the item out of its list (Undo puts it back).",
  },
  "inspector.modifier.add": {
    text: "Add Modifier",
    slot: "button",
    note: "Button at the end of the Inspector's Modifiers section: opens the list of effects to add to the clip.",
  },
  "inspector.modifier.list": {
    text: "Modifiers",
    slot: "aria",
    note: "Accessible name of the list Add Modifier opens: the effects that can be added to the clip.",
  },
  "inspector.modifier.find": {
    text: "Find a modifier",
    slot: "placeholder",
    note: "Placeholder of the field at the top of Add Modifier's list: typing keeps the effects whose name holds the text.",
  },
  "inspector.modifier.findLabel": {
    text: "Find a Modifier",
    slot: "aria",
    note: "Accessible name of the field at the top of Add Modifier's list that narrows the list of effects.",
  },
  "inspector.modifier.noMatch": {
    text: "No modifiers match",
    slot: "emptyTitle",
    note: "Shown under the find field of Add Modifier's list when no effect's name holds the typed text.",
  },
  "inspector.modifier.found": {
    text: "{count, plural, one {# modifier matches} other {# modifiers match}}",
    slot: "status",
    note: "Read out by a screen reader as the user types in Add Modifier's find field. {count} is how many effects the list shows (1 or more).",
  },
  "inspector.modifier.onOff.tip": {
    text: "{name} on: drawn on the clip",
    slot: "tooltip",
    note: "Tooltip (and description) of the on/off switch in a modifier's header in the Inspector; {name} is the modifier (Shadow, Blur). Says what on means; off leaves it in the list, not drawn.",
  },
  "inspector.clip.onOff.tip": {
    text: "Clip on: drawn and heard",
    slot: "tooltip",
    note: "Tooltip (and description) of the on/off switch in the Inspector's Clip section header: an off clip stays on the Timeline but is neither drawn nor heard.",
  },
  "inspector.modifier.more": {
    text: "More for {name}",
    slot: "aria",
    note: "Accessible name and tooltip of the ⋯ button on one of a clip's modifiers in the Inspector; {name} is the modifier (Shadow, Blur). It opens Move Up, Move Down, Reset and Remove.",
  },
  "inspector.modifier.moveUp": {
    text: "Move Up",
    slot: "menu",
    note: "Item of a modifier's ⋯ menu in the Inspector: draws it one place earlier (modifiers apply in order).",
  },
  "inspector.modifier.moveDown": {
    text: "Move Down",
    slot: "menu",
    note: "Item of a modifier's ⋯ menu in the Inspector: draws it one place later.",
  },
  "inspector.modifier.reset": {
    text: "Reset",
    slot: "menu",
    note: "Item of a modifier's ⋯ menu in the Inspector: puts every value of that modifier back to its default.",
  },
  "inspector.modifier.remove": {
    text: "Remove",
    slot: "menu",
    note: "Item of a modifier's ⋯ menu in the Inspector: takes the modifier off the clip (Undo puts it back).",
  },
  "inspector.section.findings": {
    text: "{count, plural, one {# Live Checks finding} other {# Live Checks findings}}",
    slot: "status",
    note: "Words of the warning badge on an Inspector section's header: how many Live Checks findings its values have.",
  },
  "inspector.section.animated": {
    text: "{count, plural, one {# animated value} other {# animated values}}",
    slot: "status",
    note: "Words of the keyframe badge on an Inspector section's header: how many of its values change over time.",
  },
  "inspector.field.finding": {
    text: "{severity}: {message}",
    slot: "status",
    note: "Tooltip of the badge after an Inspector field with a Live Checks finding: {severity} is Error or Warning (translated here), {message} the check's own text. Change the colon or the order if your language needs to.",
  },
  "inspector.field.addsLine": {
    text: "Shift+Enter adds a line",
    slot: "tooltip",
    note: "Of an Inspector field whose text may have several lines (a Text clip's words): in the tooltip of the field's name, in brackets after the value's description, and read by a screen reader as the field's description.",
  },
  "inspector.field.stale.agent": {
    text: "{agent} set {value} as you typed. Enter keeps yours. Esc takes {value}",
    slot: "status",
    note: "Tooltip and accessible name of the mark after an Inspector field whose value an AI agent changed while the user typed in it; nothing was written yet. {agent}: the agent's name as it gave it ('Helper'). {value}: the value it set, as the field shows it. Enter writes what the user typed, Esc drops it.",
  },
  "inspector.field.stale.someAgent": {
    text: "An agent set {value} as you typed. Enter keeps yours. Esc takes {value}",
    slot: "status",
    note: "As inspector.field.stale.agent, for an agent that gave no name. {value}: the value it set, as the field shows it.",
  },
  "inspector.field.stale.outside": {
    text: "Another program set {value} as you typed. Enter keeps yours. Esc takes {value}",
    slot: "status",
    note: "As inspector.field.stale.agent, when another program saved project.json with the new value. {value}: the value, as the field shows it.",
  },
  "inspector.field.stale.extension": {
    text: "{extension} set {value} as you typed. Enter keeps yours. Esc takes {value}",
    slot: "status",
    note: "As inspector.field.stale.agent, for an extension. {extension}: the extension's id ('align-tools'). {value}: the value it set, as the field shows it.",
  },
  "inspector.field.stale.unknown": {
    text: "Changed to {value} as you typed. Enter keeps yours. Esc takes {value}",
    slot: "status",
    note: "As inspector.field.stale.agent, when the change was the user's own, made elsewhere (another window, the History). {value}: the new value, as the field shows it.",
  },
  "inspector.field.stale.undo": {
    text: "An undo set {value} as you typed. Enter keeps yours. Esc takes {value}",
    slot: "status",
    note: "As inspector.field.stale.agent, when the newest change to the value was an undo. {value}: the value it put back, as the field shows it.",
  },
  "inspector.field.stale.dropped": {
    text: "{name} changed as you typed, so “{typed}” wasn't used",
    slot: "toast",
    note: "Toast when the user typed a value in an Inspector field, someone else (an agent, another program) changed that value meanwhile, and the user then selected another clip: the newer value stays, the typed one is dropped. {name}: the field's name ('Rotation'). {typed}: what the user typed, on one line, cut short when long.",
  },
  "inspector.number.what": {
    text: "Not a number.",
    slot: "errorWhat",
    note: "Under an Inspector number field when its box holds text that is not a number.",
  },
  "inspector.number.fix": {
    text: "Type a number from {min} to {max}.",
    slot: "errorFix",
    note: "After 'Not a number.' under an Inspector number field; {min} and {max} are its limits.",
  },
  "inspector.number.fixOpen": {
    text: "Type a number.",
    slot: "errorFix",
    note: "After 'Not a number.' under an Inspector number field that has no limits.",
  },
  "inspector.time.what": {
    text: "Not a time.",
    slot: "errorWhat",
    note: "Under the Inspector's Start or Duration field when its box holds text that is not a time.",
  },
  "inspector.time.fixSeconds": {
    text: "Type seconds (1.5) or a timecode (00:00:01:15).",
    slot: "errorFix",
    note: "After 'Not a time.' under the Inspector's Start or Duration field when times show as seconds: a bare number is seconds there.",
  },
  "inspector.time.fixFrames": {
    text: "Type a frame number (45), seconds (1.5s) or a timecode (00:00:01:15).",
    slot: "errorFix",
    note: "After 'Not a time.' under the Inspector's Start or Duration field when times show as frame numbers: a bare number is a frame there.",
  },
  "inspector.time.fixTimecode": {
    text: "Type a timecode (00:00:01:15), a frame number (45) or seconds (1.5s).",
    slot: "errorFix",
    note: "After 'Not a time.' under the Inspector's Start or Duration field when times show as timecode: a bare number is a frame there.",
  },
  "inspector.clip.name": {
    text: "Name",
    slot: "label",
    note: "Inspector field: the clip's own name, shown on it in the Timeline.",
  },
  "inspector.clip.color": {
    text: "Color Label",
    slot: "label",
    note: "Inspector field: the clip's color label, a choice of None or a named color; the clip's body on the Timeline is tinted with it.",
  },
  "inspector.clip.start": {
    text: "Start",
    slot: "label",
    note: "Inspector field: when the clip starts in the video.",
  },
  "inspector.clip.duration": {
    text: "Duration",
    slot: "label",
    note: "Inspector field: how long the clip lasts.",
  },
  "inspector.transform.x": {
    text: "X",
    slot: "label",
    note: "Inspector field: how far right the clip is moved, in pixels.",
  },
  "inspector.transform.y": {
    text: "Y",
    slot: "label",
    note: "Inspector field: how far down the clip is moved, in pixels.",
  },
  "inspector.transform.scale": {
    text: "Scale",
    slot: "label",
    note: "Inspector field: the clip's size, in percent of its own (100% as drawn).",
  },
  "inspector.transform.rotation": {
    text: "Rotation",
    slot: "label",
    note: "Inspector field: how far the clip is turned, in degrees.",
  },
  "inspector.transform.opacity": {
    text: "Opacity",
    slot: "label",
    note: "Inspector field: how solid the clip is, 0% clear to 100% solid.",
  },
  "inspector.transform.anchorX": {
    text: "Anchor X",
    slot: "label",
    note: "Inspector field: across the clip, the point it turns and scales around, in pixels.",
  },
  "inspector.transform.anchorY": {
    text: "Anchor Y",
    slot: "label",
    note: "Inspector field: down the clip, the point it turns and scales around, in pixels.",
  },
  "inspector.unit.px": {
    text: "px",
    slot: "label",
    note: "Unit after an Inspector number: pixels.",
  },
  "inspector.unit.deg": {
    text: "°",
    slot: "label",
    note: "Unit after an Inspector number: degrees.",
  },
  "inspector.unit.percent": {
    text: "%",
    slot: "label",
    note: "Unit after an Inspector number: percent.",
  },
  "inspector.unit.times": {
    text: "×",
    slot: "label",
    note: "Unit after an Inspector number: a multiplier (1.2× the size).",
  },
  "inspector.unit.seconds": {
    text: "s",
    slot: "label",
    note: "Unit after an Inspector time: seconds.",
  },
  "inspector.unit.frames": {
    text: "fr",
    slot: "label",
    note: "Unit after an Inspector number: frames.",
  },
  "inspector.unit.fps": {
    text: "fps",
    slot: "label",
    note: "Unit after an Inspector number: frames per second.",
  },
} satisfies Record<string, StringEntry>;
