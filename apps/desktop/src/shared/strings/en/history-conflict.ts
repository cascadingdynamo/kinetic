import type { StringEntry } from "../types.js";

/** English strings, area: the history's conflict question, its names for values, and the Redo
    refusal (ui/history-names.ts, commands/defaults.ts). Merged with the other areas in ./index.ts. */
export const historyConflict = {
  // A value a change touched, by name: the History's conflict question lists them
  "history.value.x": {
    text: "X Position",
    slot: "label",
    note: "Name of a clip's horizontal position, in History rows ('Change X Position') and the conflict question.",
  },
  "history.value.y": {
    text: "Y Position",
    slot: "label",
    note: "Name of a clip's vertical position, in History rows and the conflict question.",
  },
  "history.value.scale": {
    text: "Scale",
    slot: "label",
    note: "Name of a clip's size factor, in History rows and the conflict question.",
  },
  "history.value.rotation": {
    text: "Rotation",
    slot: "label",
    note: "Name of a clip's rotation angle, in History rows and the conflict question.",
  },
  "history.value.opacity": {
    text: "Opacity",
    slot: "label",
    note: "Name of a clip's opacity, in History rows ('Change Opacity') and the conflict question.",
  },
  "history.value.anchorX": {
    text: "Anchor X",
    slot: "label",
    note: "Name of the horizontal position of the point a clip turns and scales around, in History rows and the conflict question.",
  },
  "history.value.anchorY": {
    text: "Anchor Y",
    slot: "label",
    note: "Name of the vertical position of the point a clip turns and scales around, in History rows and the conflict question.",
  },
  "history.value.modifierProp": {
    text: "{prop} of {modifier}",
    slot: "label",
    note: "Name of an effect's value. {prop}: the value as the effect names it ('blur'); {modifier}: the effect's id in the project ('shadow').",
  },
  "history.value.ofClip": {
    text: "{value} of “{clip}”",
    slot: "label",
    note: "A clip's value in the conflict question's list ('Opacity of “Title”'). {value}: the value's name; {clip}: the clip's name (its id when it has none).",
  },
  "history.value.timing": {
    text: "Timing of “{clip}”",
    slot: "label",
    note: "A clip's start frame or length, in the conflict question's list. {clip}: the clip's name.",
  },
  "history.value.place": {
    text: "Track of “{clip}”",
    slot: "label",
    note: "Which track a clip sits on, in the conflict question's list. {clip}: the clip's name.",
  },
  "history.value.clip": {
    text: "Clip “{clip}”",
    slot: "label",
    note: "A whole clip (added, removed, or its name or on/off state), in the conflict question's list. {clip}: the clip's name.",
  },
  "history.value.settings": {
    text: "Video Settings",
    slot: "label",
    note: "The project's size, frame rate, length or background, in the conflict question's list. The same words as the History row 'Change Video Settings'.",
  },
  "history.value.track": {
    text: "Track “{track}”",
    slot: "label",
    note: "A track (its name, or its locked, hidden or muted state), in the conflict question's list. {track}: the track's name.",
  },
  "history.value.pref": {
    text: "Project Setting {setting}",
    slot: "label",
    note: "A setting kept in the project, in the conflict question's list. {setting}: the setting's id ('kinetic.preview.safeZones').",
  },
  "history.value.asset": {
    text: "Asset {asset}",
    slot: "label",
    note: "A file in the project's assets, in the conflict question's list. {asset}: its path in the project folder.",
  },
  "history.value.more": {
    text: "{count, plural, one {# more value} other {# more values}}",
    slot: "description",
    note: "Last item of the conflict question's list of values when it names only the first three. {count}: how many it doesn't name.",
  },
  // The question Undo asks when it would take back the other track's later change too
  // (commands/defaults.ts, conflictQuestion). {name}: the change being undone, as its History row
  // names it; {later}: the later change; {agent}: an agent's name as it gave it ('Claude');
  // {values}: the values both changed, a list ('Opacity of “Title” and Scale of “Title”').
  "history.conflict.title.agent": {
    text: "Undo “{name}” and {agent}'s “{later}”?",
    slot: "confirm",
    note: "Title of the question Undo (Ctrl+Z) asks when an AI agent changed a value of the user's change {name} later: undoing the user's change also undoes the agent's {later}.",
  },
  "history.conflict.title.outside": {
    text: "Undo “{name}” and another program's save?",
    slot: "confirm",
    note: "Title of the question Undo (Ctrl+Z) asks when another program (an editor, a script) saved project.json with a value of the user's change {name} later: undoing the user's change also undoes that save.",
  },
  "history.conflict.title.afterAgent": {
    text: "Undo {agent}'s “{name}” and your “{later}”?",
    slot: "confirm",
    note: "Title of the question Undo Agent Change asks when the user changed a value of the agent's change {name} later: undoing the agent's change also undoes the user's {later}.",
  },
  "history.conflict.title.afterOutside": {
    text: "Undo another program's save and your “{later}”?",
    slot: "confirm",
    note: "Title of the question Undo Agent Change asks when it would undo another program's save of project.json and the user changed one of its values later ({later}).",
  },
  "history.conflict.title.many": {
    text: "Undo “{name}” and {count, plural, other {# later changes}}?",
    slot: "confirm",
    note: "Title of the conflict question when more than two changes would be undone. {name}: the earliest of them; {count}: how many later changes come with it (2 or more).",
  },
  "history.conflict.body.agent": {
    text: "{agent} changed {values} after you. Undoing yours also undoes {agent}'s.",
    slot: "description",
    note: "Line under the question when undoing the user's change also undoes an agent's later change to the same values.",
  },
  "history.conflict.body.outside": {
    text: "Another program saved {values} to project.json after you. Undoing yours also undoes its save.",
    slot: "description",
    note: "Line under the question when undoing the user's change also undoes another program's later save of the same values.",
  },
  "history.conflict.body.agents": {
    text: "{count, plural, other {Agents changed {values} after you. Undoing yours also undoes their # changes.}}",
    slot: "description",
    note: "Line under the question when undoing the user's change also undoes later changes by several agents or other programs (saves by other programs count as agents'). {count}: how many of their changes.",
  },
  "history.conflict.body.afterAgent": {
    text: "You changed {values} after {agent}. Undoing {agent}'s also undoes yours.",
    slot: "description",
    note: "Line under the question when undoing an agent's change also undoes the user's later change to the same values.",
  },
  "history.conflict.body.afterOutside": {
    text: "You changed {values} after another program saved project.json. Undoing its save also undoes yours.",
    slot: "description",
    note: "Line under the question when undoing another program's save also undoes the user's later change to the same values.",
  },
  "history.conflict.body.afterAgents": {
    text: "You changed {values} after agents did. Undoing their changes also undoes yours.",
    slot: "description",
    note: "Line under the question when undoing several agents' (or other programs') changes also undoes the user's later changes to the same values.",
  },
  "history.conflict.action": {
    text: "Undo {count, plural, =2 {Both} other {All #}}",
    slot: "button",
    note: "Button of the conflict question: undoes all the changes it names, the latest first, as one step. {count}: how many (2 or more). Next to Cancel, which undoes nothing.",
  },
  // The question Undo asks when it can't undo the change on its own and takes back every write
  // since instead (#282 fix round 3, `rewindOf` in ui/history.ts): the file goes back to exactly
  // how it was before {name}, so a change undone since then comes back as done. Its own question,
  // never the Undo Both one: it names what it undoes and, apart, what comes back.
  "history.rewind.title.you": {
    text: "Rewind to before “{name}”?",
    slot: "confirm",
    note: "Title of the question Undo (Ctrl+Z) asks when it takes back every change and undo made since the user's change {name}, putting project.json back exactly as it was before it. {name}: that change, as its History row names it.",
  },
  "history.rewind.title.agent": {
    text: "Rewind to before {agent}'s “{name}”?",
    slot: "confirm",
    note: "Title of the question Undo Agent Change asks when it takes back every change and undo made since the agent {agent}'s change {name}, putting project.json back exactly as it was before it.",
  },
  "history.rewind.title.outside": {
    text: "Rewind to before another program's save?",
    slot: "confirm",
    note: "Title of the question Undo Agent Change asks when it takes back every change and undo made since another program saved project.json, putting the file back exactly as it was before that save.",
  },
  "history.rewind.back.you": {
    text: "Also undoes your “{name}”.",
    slot: "description",
    note: "One line of the rewind question per change it undoes besides the one in the title: the user's change {name}, as its History row names it.",
  },
  "history.rewind.back.agent": {
    text: "Also undoes {agent}'s “{name}”.",
    slot: "description",
    note: "One line of the rewind question per change it undoes besides the one in the title: the agent {agent}'s change {name}.",
  },
  "history.rewind.back.outside": {
    text: "Also undoes another program's save.",
    slot: "description",
    note: "One line of the rewind question per change it undoes besides the one in the title: a save of project.json by another program.",
  },
  "history.rewind.back.more": {
    text: "{count, plural, one {Also undoes # more change.} other {Also undoes # more changes.}}",
    slot: "description",
    note: "Last undo line of the rewind question when it names only the first three changes it undoes. {count}: how many it doesn't name.",
  },
  "history.rewind.returns.you": {
    text: "Your “{undone}” comes back, because it was undone after “{name}”.",
    slot: "description",
    note: "One line of the rewind question per change it makes again: the user undid {undone} after {name} was made, and rewinding to before {name} takes that undo back too, so {undone} is done again. {name}: the change in the title.",
  },
  "history.rewind.returns.agent": {
    text: "{agent}'s “{undone}” comes back, because it was undone after “{name}”.",
    slot: "description",
    note: "One line of the rewind question per change it makes again: the agent {agent}'s change {undone} was undone after {name} was made, and rewinding to before {name} takes that undo back too, so {undone} is done again.",
  },
  "history.rewind.returns.outside": {
    text: "Another program's save comes back, because it was undone after “{name}”.",
    slot: "description",
    note: "One line of the rewind question per change it makes again: another program's save of project.json was undone after {name} was made, and rewinding to before {name} takes that undo back too, so the save is in the file again.",
  },
  "history.rewind.returns.more": {
    text: "{count, plural, one {# more change comes back.} other {# more changes come back.}}",
    slot: "description",
    note: "Last comes-back line of the rewind question when it names only the first three changes it makes again. {count}: how many it doesn't name.",
  },
  "history.rewind.action": {
    text: "Rewind",
    slot: "button",
    note: "Button of the rewind question: takes back every change and undo since the change in the title, as one step (Redo puts them back). Next to Cancel, which changes nothing.",
  },
  // The question Retry Save (or Undo, which saves first) asks when a change a disk error kept
  // unsaved would now replace values another program saved to project.json since
  "history.conflict.retry.title.agent": {
    text: "Replace {agent}'s save with “{name}”?",
    slot: "confirm",
    note: "Title of the question when the kept change {name} would replace an AI agent's save of project.json (its kinetic apply). {agent}: the agent's name.",
  },
  "history.conflict.retry.title.outside": {
    text: "Replace another program's save with “{name}”?",
    slot: "confirm",
    note: "Title of the question when the kept change {name} would replace another program's save of project.json (an editor, a script).",
  },
  "history.conflict.retry.title.many": {
    text: "Replace {count, plural, other {# later saves}} with “{name}”?",
    slot: "confirm",
    note: "Title of the question when the kept change {name} would replace several later saves of project.json. {count}: how many (2 or more).",
  },
  "history.conflict.retry.body.agent": {
    text: "“{name}” failed to save. Then {agent} saved {values} to project.json.",
    slot: "description",
    note: "Line under the question: a disk error kept the change {name} unsaved, and the agent {agent} saved the same values meanwhile. {values}: those values, a list.",
  },
  "history.conflict.retry.body.outside": {
    text: "“{name}” failed to save. Then another program saved {values} to project.json.",
    slot: "description",
    note: "Line under the question: a disk error kept the change {name} unsaved, and another program saved the same values meanwhile. {values}: those values, a list.",
  },
  "history.conflict.retry.body.agents": {
    text: "{count, plural, other {“{name}” failed to save. Then agents saved {values} to project.json # times.}}",
    slot: "description",
    note: "Line under the question: a disk error kept the change {name} unsaved, and agents or other programs saved the same values meanwhile. {count}: how many saves.",
  },
  "history.conflict.retry.action": {
    text: "Replace",
    slot: "button",
    note: "Button of the Retry question: writes the kept change over the later saves. Next to 'Undo Unsaved Change'.",
  },
  "history.conflict.retry.leave": {
    text: "Undo Unsaved Change",
    slot: "button",
    note: "Safe button of the Retry question: takes the kept change back, as Undo would (Redo can put it back); the later saves stay. Closing the question instead leaves the change kept and unsaved.",
  },
  // The toast when Redo is refused: the other track changed a value the redo would set since the
  // undo. {name}: the change Redo would make again; {later}: the other track's later change
  "history.redo.changedSince.agent": {
    text: "Couldn't redo “{name}”: undo {agent}'s “{later}” first",
    slot: "toast",
    note: "Toast when Redo is refused because the agent {agent} changed one of its values after the undo. Nothing changed.",
  },
  "history.redo.changedSince.outside": {
    text: "Couldn't redo “{name}”: undo another program's save first",
    slot: "toast",
    note: "Toast when Redo is refused because another program saved one of its values to project.json after the undo. Nothing changed.",
  },
  "history.redo.changedSince.you": {
    text: "Couldn't redo “{name}”: undo your “{later}” first",
    slot: "toast",
    note: "Toast when Redo Agent Change is refused because the user changed one of its values after the undo. Nothing changed.",
  },
  // The toasts when Redo is refused because another change, made before it, was undone after it
  // and changed values the redo would set (#282): redoing that one first makes it possible.
  // {name}: the change Redo would make again; {later}: the change that is undone
  "history.redo.undoneSince.you": {
    text: "Couldn't redo “{name}” while your “{later}” is undone",
    slot: "toast",
    note: "Toast when Redo is refused because the user's change {later}, made before {name}, was undone after it and its undo changed values the redo would set. Nothing changed. Redoing {later} first makes it possible again.",
  },
  "history.redo.undoneSince.agent": {
    text: "Couldn't redo “{name}” while {agent}'s “{later}” is undone",
    slot: "toast",
    note: "Toast when Redo is refused because the agent {agent}'s change {later}, made before {name}, was undone after it and its undo changed values the redo would set. Nothing changed. Redoing {later} first makes it possible again.",
  },
  "history.redo.undoneSince.outside": {
    text: "Couldn't redo “{name}” while another program's save is undone",
    slot: "toast",
    note: "Toast when Redo is refused because another program's save of project.json, made before {name}, was undone after it and its undo changed values the redo would set. Nothing changed. Redoing that save first makes it possible again.",
  },
} as const satisfies Record<string, StringEntry>;
