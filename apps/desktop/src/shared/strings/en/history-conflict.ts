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
    note: "Name of an effect's value ('Blur of Shadow'). {prop}: the value's title as the effect declares it ('Blur'); {modifier}: the effect's type ('Shadow'). Each is the key or id in the project only when Kinetic doesn't know the effect.",
  },
  "history.value.ofClip": {
    text: "{value} of “{clip}”",
    slot: "label",
    note: "A clip's value in the conflict question's list ('Opacity of “Title”'). {value} is the value's name. {clip} is the Timeline name or the clip id if the name is missing or two clips would have the same value label.",
  },
  "history.value.timing": {
    text: "Timing of “{clip}”",
    slot: "label",
    note: "A clip's start frame or length in the conflict question's list. {clip} is the Timeline name or the clip id if the name is missing or two clips would have the same value label.",
  },
  "history.value.place": {
    text: "Track of “{clip}”",
    slot: "label",
    note: "Which track a clip sits on in the conflict question's list. {clip} is the Timeline name or the clip id if the name is missing or two clips would have the same value label.",
  },
  "history.value.clip": {
    text: "Clip “{clip}”",
    slot: "label",
    note: "A whole clip in the conflict question's list when it was added, removed, renamed or turned on or off. {clip} is the Timeline name or the clip id if the name is missing or two clips would have the same value label.",
  },
  "history.value.settings": {
    text: "Video Settings",
    slot: "label",
    note: "The project's size, frame rate, length or background, in the conflict question's list. The same words as the History row 'Change Video Settings'.",
  },
  "history.value.track": {
    text: "Track “{track}”",
    slot: "label",
    note: "A track (its name, or its hidden or muted state), in the conflict question's list. {track}: the track's name.",
  },
  "history.value.trackLock": {
    text: "“Lock Track” on “{track}”",
    slot: "label",
    note: "A track's lock (the Lock Track toggle in its header), in the conflict question's list: undoing the change turns it back. Same words as the lock's refusal (“Turn off “Lock Track” on …”). {track}: the track's name.",
  },
  "history.value.pref": {
    text: "Project Setting “{setting}”",
    slot: "label",
    note: "A setting kept in the project, in the conflict question's list. {setting}: the setting's title ('Safe Zones'); its id only when no installed extension declares it.",
  },
  "history.value.marker": {
    text: "Marker “{marker}”",
    slot: "label",
    note: "A marker (a named moment on the Timeline), in the conflict question's list. {marker}: its name, or its id if two markers would have the same value label.",
  },
  "history.value.markerAt": {
    text: "Marker at {time}",
    slot: "label",
    note: "As history.value.marker, for a marker without a name. {time}: where it is, in the user's time format ('1.50s').",
  },
  "history.value.markers": {
    text: "Markers",
    slot: "label",
    note: "As history.value.marker, for all of the project's markers.",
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
    text: "You changed {values} after agents did. Undoing the agents' also undoes yours.",
    slot: "description",
    note: "Line under the question when undoing several agents' (or other programs') changes also undoes the user's later changes to the same values.",
  },
  "history.conflict.title.someAgent": {
    text: "Undo “{name}” and the agent's “{later}”?",
    slot: "confirm",
    note: "Title of the question Undo (Ctrl+Z) asks when an AI agent that gave no name (kinetic apply without --as) changed a value of the user's change {name} later: undoing it also undoes the agent's {later}.",
  },
  "history.conflict.title.afterSomeAgent": {
    text: "Undo the agent's “{name}” and your “{later}”?",
    slot: "confirm",
    note: "Title of the question Undo Agent Change asks when the user changed a value of the change {name} of an AI agent that gave no name later: undoing the agent's change also undoes the user's {later}.",
  },
  "history.conflict.body.someAgent": {
    text: "An agent changed {values} after you. Undoing yours also undoes the agent's.",
    slot: "description",
    note: "Line under the question when undoing the user's change also undoes a later change to the same values by an AI agent that gave no name.",
  },
  "history.conflict.body.afterSomeAgent": {
    text: "You changed {values} after an agent did. Undoing the agent's also undoes yours.",
    slot: "description",
    note: "Line under the question when undoing the change of an AI agent that gave no name also undoes the user's later change to the same values.",
  },
  // The same lines when the later side removed or added the clips the changes share
  // ({values}: those clips, a list such as 'Clip “Logo”'): the verb says what it did
  "history.conflict.body.agent.removed": {
    text: "{agent} removed {values} after you. Undoing yours also undoes {agent}'s.",
    slot: "description",
    note: "Line under the conflict question when undoing the user's change also undoes an agent's later change, which removed the clip(s) {values} ({agent}: the agent's name).",
  },
  "history.conflict.body.agent.added": {
    text: "{agent} added {values} after you. Undoing yours also undoes {agent}'s.",
    slot: "description",
    note: "Line under the conflict question when undoing the user's change also undoes an agent's later change, which added the clip(s) {values} ({agent}: the agent's name).",
  },
  "history.conflict.body.outside.removed": {
    text: "Another program removed {values} from project.json after you. Undoing yours also undoes its save.",
    slot: "description",
    note: "Line under the conflict question when undoing the user's change also undoes another program's later save of project.json, which removed the clip(s) {values}.",
  },
  "history.conflict.body.outside.added": {
    text: "Another program added {values} to project.json after you. Undoing yours also undoes its save.",
    slot: "description",
    note: "Line under the conflict question when undoing the user's change also undoes another program's later save of project.json, which added the clip(s) {values}.",
  },
  "history.conflict.body.agents.removed": {
    text: "{count, plural, other {Agents removed {values} after you. Undoing yours also undoes their # changes.}}",
    slot: "description",
    note: "Line under the conflict question when undoing the user's change also undoes later changes by several agents or other programs, which removed the clip(s) {values}. {count}: how many of their changes.",
  },
  "history.conflict.body.agents.added": {
    text: "{count, plural, other {Agents added {values} after you. Undoing yours also undoes their # changes.}}",
    slot: "description",
    note: "Line under the conflict question when undoing the user's change also undoes later changes by several agents or other programs, which added the clip(s) {values}. {count}: how many of their changes.",
  },
  "history.conflict.body.someAgent.removed": {
    text: "An agent removed {values} after you. Undoing yours also undoes the agent's.",
    slot: "description",
    note: "Line under the conflict question when undoing the user's change also undoes the later change of an AI agent that gave no name, which removed the clip(s) {values}.",
  },
  "history.conflict.body.someAgent.added": {
    text: "An agent added {values} after you. Undoing yours also undoes the agent's.",
    slot: "description",
    note: "Line under the conflict question when undoing the user's change also undoes the later change of an AI agent that gave no name, which added the clip(s) {values}.",
  },
  "history.conflict.body.afterAgent.removed": {
    text: "You removed {values} after {agent}. Undoing {agent}'s also undoes yours.",
    slot: "description",
    note: "Line under the conflict question when undoing an agent's change also undoes the user's later change, which removed the clip(s) {values} ({agent}: the agent's name).",
  },
  "history.conflict.body.afterAgent.added": {
    text: "You added {values} after {agent}. Undoing {agent}'s also undoes yours.",
    slot: "description",
    note: "Line under the conflict question when undoing an agent's change also undoes the user's later change, which added the clip(s) {values} ({agent}: the agent's name).",
  },
  "history.conflict.body.afterOutside.removed": {
    text: "You removed {values} after another program saved project.json. Undoing its save also undoes yours.",
    slot: "description",
    note: "Line under the conflict question when undoing another program's save of project.json also undoes the user's later change, which removed the clip(s) {values}.",
  },
  "history.conflict.body.afterOutside.added": {
    text: "You added {values} after another program saved project.json. Undoing its save also undoes yours.",
    slot: "description",
    note: "Line under the conflict question when undoing another program's save of project.json also undoes the user's later change, which added the clip(s) {values}.",
  },
  "history.conflict.body.afterAgents.removed": {
    text: "You removed {values} after changes by agents. Undoing the agents' also undoes yours.",
    slot: "description",
    note: "Line under the conflict question when undoing several agents' (or other programs') changes also undoes the user's later changes, which removed the clip(s) {values}.",
  },
  "history.conflict.body.afterAgents.added": {
    text: "You added {values} after changes by agents. Undoing the agents' also undoes yours.",
    slot: "description",
    note: "Line under the conflict question when undoing several agents' (or other programs') changes also undoes the user's later changes, which added the clip(s) {values}.",
  },
  "history.conflict.body.afterSomeAgent.removed": {
    text: "You removed {values} after a change by an agent. Undoing the agent's also undoes yours.",
    slot: "description",
    note: "Line under the conflict question when undoing the change of an AI agent that gave no name also undoes the user's later change, which removed the clip(s) {values}.",
  },
  "history.conflict.body.afterSomeAgent.added": {
    text: "You added {values} after a change by an agent. Undoing the agent's also undoes yours.",
    slot: "description",
    note: "Line under the conflict question when undoing the change of an AI agent that gave no name also undoes the user's later change, which added the clip(s) {values}.",
  },
  "history.conflict.action": {
    text: "Undo {count, plural, =2 {Both} other {All #}}",
    slot: "button",
    note: "Button of the conflict question: undoes all the changes it names, the latest first, as one step. {count}: how many (2 or more). Next to Cancel, which undoes nothing.",
  },
  // The question Retry Save (or Undo, which saves first) asks when a change a disk error kept
  // unsaved would now replace values another program saved to project.json since
  "history.conflict.retry.title.agent": {
    text: "Replace {agent}'s save with “{name}”?",
    slot: "confirm",
    note: "Title of the question when the kept change {name} would replace an AI agent's save of project.json (its kinetic apply). {agent}: the agent's name.",
  },
  "history.conflict.retry.title.someAgent": {
    text: "Replace an agent's save with “{name}”?",
    slot: "confirm",
    note: "Title of the question when the kept change {name} would replace a save of project.json by an AI agent that gave no name (kinetic apply without --as).",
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
  "history.conflict.retry.body.someAgent": {
    text: "“{name}” failed to save. Then an agent saved {values} to project.json.",
    slot: "description",
    note: "Line under the question: a disk error kept the change {name} unsaved, and an AI agent that gave no name saved the same values meanwhile. {values}: those values, a list.",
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
  "history.unsaved.frameRate": {
    text: "“{name}” needs its original frame rate of {fps, number} fps",
    slot: "toast",
    note: "Retry Save or Redo would apply the unsaved edit {name} at the wrong frame rate. {fps} is the original number of frames per second.",
  },
  // The toast when Redo is refused: the other track changed a value the redo would set since the
  // undo. {name}: the change Redo would make again; {later}: the other track's later change
  "history.redo.changedSince.agent": {
    text: "Couldn't redo “{name}”: undo {agent}'s “{later}” first",
    slot: "toast",
    note: "Toast when Redo is refused because the agent {agent} changed one of its values after the undo. Nothing changed.",
  },
  "history.redo.changedSince.someAgent": {
    text: "Couldn't redo “{name}”: undo the agent's “{later}” first",
    slot: "toast",
    note: "Toast when Redo is refused because an AI agent that gave no name (kinetic apply without --as) changed one of its values after the undo. {later}: the agent's change. Nothing changed.",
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
} as const satisfies Record<string, StringEntry>;
