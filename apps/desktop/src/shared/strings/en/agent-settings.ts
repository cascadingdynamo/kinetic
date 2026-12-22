import type { StringEntry } from "../types.js";

/** English strings, area: the rows of Settings > Agents and the notices about them. Merged with the other areas in ./index.ts. */
export const agentSettings = {
  "settings.agents.editing.title": {
    text: "Agent Edits",
    slot: "label",
    note: "Settings row label, Agents: whether an AI agent may change a project through Kinetic's commands (Kinetic can't control what it does to files itself). Its choices are Allowed, Ask First and Blocked.",
  },
  "settings.agents.editing.description": {
    text: "Whether agents can change projects through Kinetic. Ask First needs a yes in your AI app's form, or Allowed here.",
    slot: "description",
    note: "Tooltip of Agent Edits in Settings. With Ask First an AI app connected over MCP can show Kinetic's form, with the choices Allow Once (one change) and Don't Allow; that name stays in English. Without a form, and on the command line, the agent's change is refused and the agent is told to ask the user. A yes in the chat changes nothing.",
  },
  "settings.agents.exporting.title": {
    text: "Agent Exports",
    slot: "label",
    note: "Settings row label, Agents: whether an AI agent may export a project as a video file through Kinetic's commands. Its choices are Allowed, Ask First and Blocked.",
  },
  "settings.agents.exporting.description": {
    text: "Whether agents can export videos through Kinetic. Ask First needs a yes in your AI app's form, or Allowed here.",
    slot: "description",
    note: "Tooltip of Agent Exports in Settings. With Ask First an AI app connected over MCP can show Kinetic's form, with the choices Allow Once (one export) and Don't Allow; that name stays in English. Without a form, and on the command line, the agent's export is refused and the agent is told to ask the user. A yes in the chat changes nothing.",
  },
  "settings.agents.outsideFiles.title": {
    text: "Files Outside the Project",
    slot: "label",
    note: "Settings row label, Agents: whether an AI agent may read a file outside the project's folder (to import it) or save one there (an exported video) through Kinetic's commands and tools (Kinetic can't control what it does with files itself). Its choices are Allowed, Ask First and Blocked.",
  },
  "settings.agents.outsideFiles.description": {
    text: "Whether agents can read and save files outside a project. An older Allowed covered only saving, so it asks again.",
    slot: "description",
    note: "Tooltip of Files Outside the Project in Settings. It applies beside Agent Edits (importing files) and Agent Exports, and only to what goes through Kinetic. The second sentence: in older versions this row covered saving only, so a choice of Allowed made then was set back to Ask First once. With Ask First an AI app connected over MCP can show Kinetic's form, with the choices Allow Once (the files it names) and Don't Allow; that name stays in English. Without a form, and on the command line, the agent is refused and the agent is told to ask the user. A yes in the chat changes nothing.",
  },
  "settings.agents.workMode.title": {
    text: "Agent Work",
    slot: "label",
    note: "Settings row label, Agents: how an AI agent's request runs unless the agent asks for a draft. Its choices are Edit Directly and Prepare Draft.",
  },
  "settings.agents.workMode.description": {
    text: "Whether agents change your project at once or prepare a draft for you to review. An agent can always choose a draft.",
    slot: "description",
    note: "Tooltip of Agent Work in Settings. Edit Directly: the agent's changes go into the project as it makes them. Prepare Draft: they wait in a draft until the creator accepts it, and an agent can't switch a request back to direct editing.",
  },
  "settings.agents.workMode.direct": {
    text: "Edit Directly",
    slot: "label",
    note: "Choice of Agent Work in Settings: an agent's changes go into the project at once.",
  },
  "settings.agents.workMode.draft": {
    text: "Prepare Draft",
    slot: "label",
    note: "Choice of Agent Work in Settings: an agent's changes wait in a draft for the creator's review.",
  },
  "settings.agents.access.allowed": {
    text: "Allowed",
    slot: "label",
    note: "Choice of every row in Settings, Agents: agents may do it without asking.",
  },
  "settings.agents.access.ask": {
    text: "Ask First",
    slot: "label",
    note: "Choice of every row in Settings, Agents: the agent is stopped and told to ask the user first.",
  },
  "settings.agents.access.blocked": {
    text: "Blocked",
    slot: "label",
    note: "Choice of every row in Settings, Agents: agents may not do it.",
  },
  "settings.notice.agentsChoose": {
    text: "Choose again what agents can do in Settings > Agents",
    slot: "toast",
    note: "Warning toast: at least one row of Settings, Agents has no usable choice, because Kinetic repaired or couldn't read the settings file and can't tell what the user chose, or the file holds a value it doesn't know. AI agents can't do what those rows cover until the user chooses again. Settings and Agents are the names of the window and its section.",
  },
  "settings.notice.outsideFilesReset": {
    text: "Agents ask again about outside files: it now covers reading too",
    slot: "toast",
    note: "Warning toast, once after an update: Files Outside the Project (Settings, Agents) was Allowed when it covered saving only. It now also lets AI agents read files to import them, so Kinetic set it back to Ask First; the user can choose Allowed again there.",
  },
} as const satisfies Record<string, StringEntry>;
