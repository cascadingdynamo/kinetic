import type { StringEntry } from "../types.js";

/** English strings, area: Settings sections, core settings, and the notices main sends. Merged with the other areas in ./index.ts. */
export const appSettings = {
  // Settings sections
  "settings.section.appearance": {
    text: "Appearance",
    slot: "title",
    note: "Settings window, App tab: section with the interface size and language.",
  },
  "settings.section.startup": {
    text: "Startup",
    slot: "title",
    note: "Settings window, App tab: section with what Kinetic shows when it starts.",
  },
  "settings.section.editing": {
    text: "Editing",
    slot: "title",
    note: "Settings window, App tab: section with the editor command.",
  },
  "settings.section.codeEditor": {
    text: "Code Editor",
    slot: "title",
    note: "Settings window, App tab: section for the built-in Code Editor window.",
  },
  "settings.section.layout": {
    text: "Layout",
    slot: "title",
    note: "Settings window, App tab: section with the saved layout presets.",
  },
  "settings.section.preview": {
    text: "Preview",
    slot: "title",
    note: "Settings window, App tab: section with what the Preview panel's safe-zone overlay shows.",
  },
  "settings.section.agents": {
    text: "Agents",
    slot: "title",
    note: "Settings window, App tab: section with what AI agents may do (programs that change or export projects with the kinetic command).",
  },
  "settings.section.output": {
    text: "Output",
    slot: "title",
    note: "Settings window, App tab: section with how many log runs are kept and what a crash report includes.",
  },
  "settings.section.video": {
    text: "Video",
    slot: "title",
    note: "Settings window, Project tab: section with the project's video settings (size, fps, length).",
  },
  "settings.section.snapshots": {
    text: "Snapshots",
    slot: "title",
    note: "Settings window, Project tab: section about the copies of the project Kinetic keeps in its .kinetic folder (taken when the project opens and every 10 minutes while editing).",
  },
  // Core settings
  "settings.appearance.uiScale.title": {
    text: "Interface Size",
    slot: "label",
    note: "Settings row label: a slider that scales the whole interface, shown in percent.",
  },
  "settings.appearance.paletteRows.title": {
    text: "Palette Rows",
    slot: "label",
    note: "Settings row label, Appearance: how many results the command palette lists before it scrolls.",
  },
  "settings.appearance.paletteRows.description": {
    text: "How many results the command palette lists before it scrolls. A short window lists fewer.",
    slot: "description",
    note: "Under Palette Rows in Settings. The palette never reaches past the window's bottom, so a short window shows fewer rows than set.",
  },
  "settings.appearance.language.title": {
    text: "Language",
    slot: "label",
    note: "Settings row label: the language of the interface; applies after a restart.",
  },
  "settings.startup.startWith.title": {
    text: "When Kinetic Starts",
    slot: "label",
    note: "Settings row label, Startup: what Kinetic shows when it starts without a project to open. A project given on the command line always opens.",
  },
  "settings.startup.startWith.startScreen": {
    text: "Start Screen",
    slot: "label",
    note: "A When Kinetic Starts choice: the screen with New Project, Open Project and the recent projects.",
  },
  "settings.startup.startWith.lastProject": {
    text: "Last Project",
    slot: "label",
    note: "A When Kinetic Starts choice: the project that was open last time opens again.",
  },
  "settings.editing.editorCommand.title": {
    text: "Editor Command",
    slot: "label",
    note: "Settings row label: the command line that opens a component file in the user's code editor.",
  },
  "settings.editing.editorCommand.description": {
    text: "Kinetic fills in '{file}' and '{line}'.",
    slot: "description",
    note: "Hint under Editor Command. {file} and {line} are shown literally: they are the tokens the user types into the command, not placeholders.",
  },
  "settings.editing.editorCommand.fileMissing": {
    text: "Add '{file}' where the file name goes.",
    slot: "errorFix",
    note: "Error line under Editor Command when the command has no {file} token. '{file}' is shown literally: the token the user types, not a placeholder.",
  },
  "settings.editing.timeFormat.title": {
    text: "Time Format",
    slot: "label",
    note: "Settings row label: how times are written everywhere (the ruler, the Preview's time, Go to Frame, the status bar): seconds, timecode or frames.",
  },
  "settings.editing.timeFormat.seconds": {
    text: "Seconds",
    slot: "label",
    note: "A Time Format choice: times as seconds with two decimals, like 1.50s.",
  },
  "settings.editing.timeFormat.timecode": {
    text: "Timecode",
    slot: "label",
    note: "A Time Format choice: times as hours:minutes:seconds:frames, like 00:00:01:15.",
  },
  "settings.editing.timeFormat.frames": {
    text: "Frames",
    slot: "label",
    note: "A Time Format choice: times as the frame number, like 45.",
  },
  "settings.codeEditor.tabPosition.title": {
    text: "Tab Position",
    slot: "label",
    note: "Settings row label: which edge of the Code Editor holds open files.",
  },
  "settings.codeEditor.tabPosition.top": {
    text: "Top",
    slot: "label",
    note: "Tab Position choice: a horizontal row of file tabs above the code.",
  },
  "settings.codeEditor.tabPosition.left": {
    text: "Left",
    slot: "label",
    note: "Tab Position choice: a vertical strip of file tabs to the left of the code.",
  },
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
    note: "Settings row label, Agents: whether an AI agent may save a file outside the project's folder through Kinetic's commands and tools, such as an exported video (Kinetic can't control what it does with files itself). Its choices are Allowed, Ask First and Blocked.",
  },
  "settings.agents.outsideFiles.description": {
    text: "Whether agents can save outside a project through Kinetic. Ask First needs a yes in your AI app's form, or Allowed here.",
    slot: "description",
    note: "Tooltip of Files Outside the Project in Settings. It applies beside Agent Exports, and only to what goes through Kinetic. With Ask First an AI app connected over MCP can show Kinetic's form, with the choices Allow Once (one file) and Don't Allow; that name stays in English. Without a form, and on the command line, the agent's export is refused and the agent is told to ask the user. A yes in the chat changes nothing.",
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
  // Copy AI App Setup (ui/settings/ai-setup.ts)
  "command.app.copyAiSetup": {
    text: "Copy AI App Setup",
    slot: "menu",
    note: "Button in Settings, Agents, and command in the palette's Settings group: copies the text that connects an AI app (such as Claude Code) to the open project, to paste into that app's setup file.",
  },
  "command.app.copyAiSetup.does": {
    text: "Copies what an AI app needs to connect to this project",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Copy AI App Setup.",
  },
  "settings.aiSetup.copied": {
    text: "AI app setup copied",
    slot: "toast",
    note: "After Copy AI App Setup worked: in the Settings window's footer, or a toast when run from the palette.",
  },
  "settings.aiSetup.failed.what": {
    text: "Couldn't copy the AI app setup.",
    slot: "errorWhat",
    note: "Error after Copy AI App Setup, first sentence: nothing was copied. The next sentence says what to do.",
  },
  "settings.aiSetup.failed.fix": {
    text: "Check that the project folder is still there, then try again.",
    slot: "errorFix",
    note: "Follows 'Couldn't copy the AI app setup.': the project's folder was moved or deleted, or the clipboard was busy.",
  },
  "settings.aiSetup.failed.move": {
    text: "Move Kinetic to the Applications folder, then try again.",
    slot: "errorFix",
    note: "Follows 'Couldn't copy the AI app setup.' on a Mac: Kinetic was opened from its disk image or right after the download, so the copied setup would stop working. Applications is the Mac's folder.",
  },
  "settings.layout.presets.title": {
    text: "Layout Presets",
    slot: "label",
    note: "Name of the setting that holds the user's saved layout presets; listed in exported settings and the settings doc, managed from the Layout menu.",
  },
  "settings.layout.presets.saveFailed": {
    text: "Couldn't save Layout Presets",
    slot: "toast",
    note: "Warning toast when the saved layout presets couldn't be written (a full disk, say). Layout Presets is the setting's name.",
  },
  // Notices main sends at start or while the app runs (shared/notices.ts): one toast each
  "settings.notice.backupUsed": {
    text: "Couldn't read your settings, so the backup is in use",
    slot: "toast",
    note: "Warning toast at start: a settings or app state file (window, recent projects) wasn't valid; it was set aside and the copy Kinetic kept from the last start that read it cleanly is in use instead of defaults.",
  },
  "settings.notice.backupUnsaved": {
    text: "Using your settings backup; changes revert on restart",
    slot: "toast",
    note: "Warning toast at start: a settings or app state file couldn't be used, and the copy Kinetic kept from the last clean start is in use, but the file couldn't be replaced (a read-only or locked folder), so changes made now stay until Kinetic closes.",
  },
  "settings.notice.locked": {
    text: "Another program holds {file}; changes save when it's free",
    slot: "toast",
    note: "Warning toast, at most once a session per file: another program (often an antivirus scanner or a sync tool) has held a settings file for 30 seconds. Kinetic keeps the changes made meanwhile in a separate file and puts them in the settings file once the other program lets it go. {file}: the settings file's name ('settings.json').",
  },
  "settings.notice.pendingStale": {
    text: "{file} changed on disk; changes you made meanwhile are in {kept}",
    slot: "toast",
    note: "Warning toast, at most once a session: while a settings file was held by another program, Kinetic kept the changes made meanwhile in a separate file; then the settings file was changed by something else (another copy or version of Kinetic, an editor). Kinetic uses that file as it is and keeps the earlier changes in a separate file (.pending.stale) instead of applying them. {file}: the settings file's name ('settings.json'); {kept}: the file the earlier changes are in ('settings.json.pending.stale').",
  },
  "settings.notice.reset": {
    text: "{file} was damaged; reset to defaults, old file kept as {kept}",
    slot: "toast",
    note: "Warning toast at start: a settings or app state file (window, recent projects) wasn't valid; a copy was kept and defaults are in use. {file}: the file's name ('settings.json'); {kept}: the copy's name ('settings.json.corrupt').",
  },
  "settings.notice.resetNotKept": {
    text: "{file} was damaged and reset to defaults",
    slot: "toast",
    note: "Warning toast at start: a settings or app state file wasn't valid and defaults are in use; no copy of it could be written. {file}: the file's name ('settings.json').",
  },
  "settings.notice.unreadable": {
    text: "Couldn't read your settings; changes revert on restart",
    slot: "toast",
    note: "Warning toast at start: a settings file couldn't be opened at all (no permission, say), so defaults are used and nothing is written this session: a change made now is lost when Kinetic quits. The cause goes to the diagnostics log.",
  },
  "settings.notice.notUpdated": {
    text: "Couldn't update the settings format; changes revert on restart",
    slot: "toast",
    note: "Warning toast at start: settings from an older version couldn't be moved to the new files (a full disk, say); this session keeps changes in memory only. The cause goes to the diagnostics log.",
  },
  "settings.notice.skipped": {
    text: "{count, plural, one {# setting} other {# settings}} left in {kept} during upgrade",
    slot: "toast",
    note: "Warning on upgrading settings. {count} values were nested too deeply for the new file. {kept} names the original backup, such as settings.v1.json.",
  },
  "settings.notice.badValues": {
    text: "{count, plural, one {# setting had an unusable value; it uses its default} other {# settings had unusable values; they use their defaults}}",
    slot: "toast",
    note: "Warning toast at start: stored settings were invalid; each uses its default and the stored value is kept. {count}: how many settings.",
  },
  "settings.notice.agentsChoose": {
    text: "Choose again what agents can do in Settings > Agents",
    slot: "toast",
    note: "Warning toast: at least one row of Settings, Agents has no usable choice, because Kinetic repaired or couldn't read the settings file and can't tell what the user chose, or the file holds a value it doesn't know. AI agents can't do what those rows cover until the user chooses again. Settings and Agents are the names of the window and its section.",
  },
  "settings.notice.saveFailed": {
    text: "Couldn't save settings; unsaved changes revert on restart",
    slot: "toast",
    note: "Warning toast, shown once a session, when a settings or app state file couldn't be written (a full disk, say).",
  },
  "settings.notice.languageUnavailable": {
    text: "Language “{language}” isn't available; using English",
    slot: "toast",
    note: "Warning toast at start: the chosen interface language has no usable file in this build (removed or damaged), so the interface is in English. {language} is that language's name in itself (Deutsch, polski), or its code. The setting keeps the choice.",
  },
  "app.notice.restarted": {
    text: "The window stopped responding and was restarted",
    slot: "toast",
    note: "Warning toast after the app's window crashed and was reloaded; the open project comes back.",
  },
  "app.startFailed": {
    text: "Kinetic couldn't start.",
    slot: "errorWhat",
    note: "Title of the system error box when the app can't open its window at all (a full disk, a folder it can't use). The system's own reason, in English, is shown under it.",
  },
  "app.notice.notLogged": {
    text: "Couldn't write to Kinetic's folder; this run isn't logged",
    slot: "toast",
    note: "Warning toast at start: Kinetic's own folder (its settings and diagnostics folder) can't be written, for example a full disk or no permission. The app works, but this session keeps no log file, no crash reports, and the next start can't tell whether it closed unexpectedly.",
  },
  "settings.output.runsKept.title": {
    text: "Runs Kept",
    slot: "label",
    note: "Settings row label: how many past app runs keep their Output log file.",
  },
  "settings.project.snapshotsKept.title": {
    text: "Snapshots Kept",
    slot: "label",
    note: "Settings row label (Project tab): how many snapshots of this project are kept on this computer; older ones are deleted.",
  },
  "settings.project.snapshotsKept.lower.title": {
    text: "Delete old snapshots?",
    slot: "confirm",
    note: "Question when the user lowers Snapshots Kept below how many snapshots the project has; the line under it says how many go.",
  },
  "settings.project.snapshotsKept.lower.body": {
    text: "{count, plural, one {The oldest snapshot of this project is deleted with the next snapshot.} other {The # oldest snapshots of this project are deleted with the next snapshot.}}",
    slot: "description",
    note: "Line under 'Delete N snapshots?'. Snapshots are copies of the project kept on this computer; the oldest go when the next one is taken.",
  },
  "settings.project.snapshotsKept.lower.action": {
    text: "Delete Snapshots",
    slot: "button",
    note: "Danger button of 'Delete N snapshots?': keeps the lower Snapshots Kept value. Next to Cancel, which keeps the old value.",
  },
  "settings.output.runSizeMb.title": {
    text: "Run Size Limit",
    slot: "label",
    note: "Settings row label: the largest size, in MB, of one run's Output log file.",
  },
  "settings.output.reportIncludeOutput.title": {
    text: "Include Output",
    slot: "label",
    note: "Checkbox label in the crash report viewer and Settings: add the Output log to a copied report.",
  },
  "settings.output.reportIncludeSystem.title": {
    text: "Include System Info",
    slot: "label",
    note: "Checkbox label in the crash report viewer and Settings: add the OS and graphics summary to a copied report.",
  },
  "settings.preview.safeZones.showOptional.title": {
    text: "Show Optional Areas",
    slot: "label",
    note: "Settings row label (a switch), the same words as the item in the Preview's Safe Zones menu: also hatch the areas an app covers only sometimes.",
  },
  "settings.preview.safeZones.showOptional.description": {
    text: "Also hatch areas the chosen app covers only in some states, such as a shop sticker or a taller caption.",
    slot: "description",
    note: "Tooltip of the Show Optional Areas row in Settings: what the switch adds to the Preview's safe-zone overlay.",
  },
  "settings.preview.playRange.title": {
    text: "Play Range",
    slot: "label",
    note: "Name of the setting that remembers, per project on this computer, the in and out points the Preview plays or loops between; listed in the settings doc, changed only with I, O, Clear Play Range and the ruler's brackets.",
  },
  "settings.timeline.solo.title": {
    text: "Soloed Tracks",
    slot: "label",
    note: "Name of the setting that remembers, per project on this computer, which tracks are soloed (the Preview draws or plays only those of their kind); listed in the settings doc, changed only with the Solo Track toggles in the Timeline's track headers.",
  },
  "settings.preview.safeZones.lastSet.title": {
    text: "Chosen Safe Zones",
    slot: "label",
    note: "Name of the setting that remembers, per project on this computer, which safe-zone set the Preview shows; listed in the settings doc, changed only from the Preview's Safe Zones menu.",
  },
  "settings.preview.scrubBar.show.title": {
    text: "Show Time Ruler",
    slot: "label",
    note: "Settings row label (a switch): the ruler with the times above the Preview's play controls, where you drag or click to move the playhead.",
  },
} as const satisfies Record<string, StringEntry>;
