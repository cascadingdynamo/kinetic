import type { StringEntry } from "../types.js";

/** English strings, area: the rewind question (an undo that takes back every write since the
    change, #282) and the Redo refusal when an earlier change is undone (ui/history-names.ts,
    commands/defaults.ts). Merged with the other areas in ./index.ts. */
export const historyRewind = {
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
  "history.rewind.title.someAgent": {
    text: "Rewind to before the agent's “{name}”?",
    slot: "confirm",
    note: "Title of the question Undo Agent Change asks when it takes back every change and undo made since the change {name} of an AI agent that gave no name (kinetic apply without --as), putting project.json back exactly as it was before it.",
  },
  "history.rewind.title.outside": {
    text: "Rewind to before another program's save?",
    slot: "confirm",
    note: "Title of the question Undo Agent Change asks when it takes back every change and undo made since another program saved project.json, putting the file back exactly as it was before that save.",
  },
  "history.rewind.back.you": {
    text: "{count, plural, one {Also undoes your “{name}”.} other {Also undoes your “{name}” ×#.}}",
    slot: "description",
    note: "One line of the rewind question per change it undoes besides the one in the title: the user's change {name}, as its History row names it. {count}: how many changes of that name and author it undoes (two or more are one line).",
  },
  "history.rewind.back.agent": {
    text: "{count, plural, one {Also undoes {agent}'s “{name}”.} other {Also undoes {agent}'s “{name}” ×#.}}",
    slot: "description",
    note: "One line of the rewind question per change it undoes besides the one in the title: the agent {agent}'s change {name}. {count}: how many changes of that name and author it undoes (two or more are one line).",
  },
  "history.rewind.back.someAgent": {
    text: "{count, plural, one {Also undoes the agent's “{name}”.} other {Also undoes the agent's “{name}” ×#.}}",
    slot: "description",
    note: "One line of the rewind question per change it undoes besides the one in the title: the change {name} of an AI agent that gave no name (kinetic apply without --as). {count}: how many changes of that name and author it undoes (two or more are one line).",
  },
  "history.rewind.back.outside": {
    text: "{count, plural, one {Also undoes another program's save.} other {Also undoes # saves by another program.}}",
    slot: "description",
    note: "One line of the rewind question per change it undoes besides the one in the title: a save of project.json by another program. {count}: how many such saves it undoes (two or more are one line).",
  },
  "history.rewind.back.more": {
    text: "{count, plural, one {Also undoes # more change.} other {Also undoes # more changes.}}",
    slot: "description",
    note: "Last undo line of the rewind question when it names only the first three changes it undoes. {count}: how many it doesn't name.",
  },
  "history.rewind.returns.you": {
    text: "{count, plural, one {Your “{undone}” comes back (undone after “{name}”).} other {Your “{undone}” ×# come back (undone after “{name}”).}}",
    slot: "description",
    note: "One line of the rewind question per change it makes again: the user undid {undone} after {name} was made, and rewinding to before {name} takes that undo back too, so {undone} is done again. {name}: the change in the title. {count}: how many changes of that name and author come back (two or more are one line).",
  },
  "history.rewind.returns.agent": {
    text: "{count, plural, one {{agent}'s “{undone}” comes back (undone after “{name}”).} other {{agent}'s “{undone}” ×# come back (undone after “{name}”).}}",
    slot: "description",
    note: "One line of the rewind question per change it makes again: the agent {agent}'s change {undone} was undone after {name} was made, and rewinding to before {name} takes that undo back too, so {undone} is done again. {count}: how many changes of that name and author come back (two or more are one line).",
  },
  "history.rewind.returns.someAgent": {
    text: "{count, plural, one {The agent's “{undone}” comes back (undone after “{name}”).} other {The agent's “{undone}” ×# come back (undone after “{name}”).}}",
    slot: "description",
    note: "One line of the rewind question per change it makes again: the change {undone} of an AI agent that gave no name (kinetic apply without --as) was undone after {name} was made, and rewinding to before {name} takes that undo back too, so {undone} is done again. {count}: how many changes of that name and author come back (two or more are one line).",
  },
  "history.rewind.returns.outside": {
    text: "{count, plural, one {Another program's save comes back (undone after “{name}”).} other {# saves by another program come back (undone after “{name}”).}}",
    slot: "description",
    note: "One line of the rewind question per change it makes again: another program's save of project.json was undone after {name} was made, and rewinding to before {name} takes that undo back too, so the save is in the file again. {count}: how many such saves come back (two or more are one line).",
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
  "history.redo.undoneSince.someAgent": {
    text: "Couldn't redo “{name}” while the agent's “{later}” is undone",
    slot: "toast",
    note: "Toast when Redo is refused because the change {later} of an AI agent that gave no name (kinetic apply without --as), made before {name}, was undone after it and its undo changed values the redo would set. Nothing changed. Redoing {later} first makes it possible again.",
  },
  "history.redo.undoneSince.outside": {
    text: "Couldn't redo “{name}” while another program's save is undone",
    slot: "toast",
    note: "Toast when Redo is refused because another program's save of project.json, made before {name}, was undone after it and its undo changed values the redo would set. Nothing changed. Redoing that save first makes it possible again.",
  },
} as const satisfies Record<string, StringEntry>;
