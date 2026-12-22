import type { StringEntry } from "../types.js";

/** Reviewing an agent's draft (#401). */
export const drafts = {
  "command.edit.reviewDrafts": {
    text: "Review Agent Drafts…",
    slot: "menu",
    note: "Command and Settings, Agents button. Opens the changes agents prepared as drafts, to accept or discard.",
  },
  "command.edit.reviewDrafts.does": {
    text: "Shows what agents prepared, to accept or discard it",
    slot: "description",
    note: "Command palette hint for Review Agent Drafts.",
  },
  "drafts.waiting": {
    text: "{count, plural, one {# agent draft} other {# agent drafts}} to review",
    slot: "status",
    note: "Status bar badge: its tooltip, its name and what a screen reader hears as a draft arrives. A click opens Agent Drafts.",
  },
  "drafts.title": {
    text: "Agent Drafts",
    slot: "title",
    note: "Dialog title: changes agents prepared that wait for the user.",
  },
  "drafts.list": {
    text: "Drafts Waiting",
    slot: "aria",
    note: "List of the drafts, one row per agent request.",
  },
  "drafts.row": {
    text: "{agent} at {time}",
    slot: "title",
    note: "A draft in the list. {agent}: the agent's name. {time}: when it was last changed, such as 2:32 PM or Dec 20, 9:05 AM.",
  },
  "drafts.changes": {
    text: "Proposed Changes",
    slot: "aria",
    note: "List of the changes of the selected draft.",
  },
  "drafts.others.off": {
    text: "{count, plural, one {# other change went off} other {# other changes went off}}",
    slot: "status",
    note: "Read by a screen reader after the user turned a change on or off: how many others can't go in now.",
  },
  "drafts.others.on": {
    text: "{count, plural, one {# other change went on} other {# other changes went on}}",
    slot: "status",
    note: "Read by a screen reader after the user turned a change on or off: how many others go in now.",
  },
  "drafts.count": {
    text: "{count, plural, one {# change} other {# changes}}",
    slot: "status",
    note: "Badge words on a draft's row: how many changes it proposes.",
  },
  "drafts.conflicts": {
    text: "{count, plural, one {# change offers another value} other {# changes offer other values}}",
    slot: "status",
    note: "Badge words: how many changes offer Current or Proposed. The current value is the user's, or one an earlier change of the draft sets.",
  },
  "drafts.unreadable": {
    text: "Unreadable Draft",
    slot: "title",
    note: "Row for a stored draft Kinetic can't read. It can't be reviewed, only discarded.",
  },
  "drafts.empty": {
    text: "No drafts waiting",
    slot: "emptyTitle",
    note: "Shown when no agent prepared a draft for this project.",
  },
  "drafts.pick": {
    text: "Choose a draft",
    slot: "emptyTitle",
    note: "Shown when drafts wait but none is shown, such as after one was accepted.",
  },
  "drafts.unloaded": {
    text: "Can't load drafts",
    slot: "emptyTitle",
    note: "Shown when the list of drafts couldn't be read. A Try Again button follows.",
  },
  "drafts.retry": {
    text: "Try Again",
    slot: "button",
    note: "Loads the drafts again after that failed.",
  },
  "drafts.changed": {
    text: "{count, plural, one {The draft or the project changed.} other {The draft or the project changed # times.}} Check the changes, then mark them as reviewed.",
    slot: "notice",
    note: "Why Accept is off: what the dialog shows isn't what the user last saw. {count}: how often that changed since. The button Mark as Reviewed is above the changes.",
  },
  "drafts.switched": {
    text: "Nothing was accepted or discarded: another project opened.",
    slot: "errorWhat",
    note: "The user confirmed Accept or Discard after another project had opened behind that question.",
  },
  "drafts.looked": {
    text: "Mark as Reviewed",
    slot: "button",
    note: "The user has looked at a draft that changed while it was open. Accept can be used again.",
  },
  "drafts.loading": {
    text: "Loading drafts",
    slot: "emptyTitle",
    note: "Shown while the drafts are read.",
  },
  "drafts.yours": {
    text: "Current",
    slot: "label",
    note: "Choice for a value that isn't as the agent found it: keep the value it has now.",
  },
  "drafts.agents": {
    text: "Proposed",
    slot: "label",
    note: "Choice for a value that isn't as the agent found it: take the agent's value.",
  },
  "drafts.which": {
    text: "Value for {name}",
    slot: "aria",
    note: "Name of the Current or Proposed choice. {name}: what the change does, such as Move Title to 2.00s.",
  },
  "drafts.values": {
    text: "Current {current}, proposed {proposed}",
    slot: "tooltip",
    note: "Tooltip of a value with that choice. {current}: the value now. {proposed}: the agent's value.",
  },
  "drafts.blocked": {
    text: "{name} can't go in: {reason}",
    slot: "tooltip",
    note: "Tooltip of a change that can't be accepted. {name}: what it does, such as Move Title to 2.00s. {reason}: one of drafts.why, or the refusal in English.",
  },
  "drafts.nothing.needs": {
    text: "{name} can't go in without “{needed}”. Include that too.",
    slot: "notice",
    note: "Why Accept is off: a change needs an earlier one the user left out (turned off, or kept the current value). {name}, {needed}: what the changes do.",
  },
  "drafts.nothing": {
    text: "Nothing to accept. Every change is off or can't go in.",
    slot: "notice",
    note: "Why Accept is off: no change is left on that can go into the project.",
  },
  "drafts.unchanged": {
    text: "Already in the project",
    slot: "tooltip",
    note: "Tooltip of a proposed change the project already has.",
  },
  "drafts.accept": {
    text: "Accept",
    slot: "button",
    note: "Writes the selected changes as one step the user can undo.",
  },
  "drafts.discard": {
    text: "Discard",
    slot: "button",
    note: "Throws the draft away. The project stays as it is.",
  },
  "drafts.close": {
    text: "Close",
    slot: "button",
    note: "Closes the dialog. The drafts keep waiting.",
  },
  "drafts.dropped.title": {
    text: "Accept {kept} of {total} changes?",
    slot: "confirm",
    note: "Asked before accepting when some changes are left out.",
  },
  "drafts.dropped.body": {
    text: "Changes left off are dropped, and the agent's request ends.",
    slot: "description",
    note: "Body of the question before accepting part of a draft.",
  },
  "drafts.discard.title": {
    text: "Discard the draft by {agent}?",
    slot: "confirm",
    note: "Asked before discarding a draft. {agent}: the agent's name.",
  },
  "drafts.discard.body": {
    text: "The project stays as it is, and the agent's request ends.",
    slot: "description",
    note: "Body of the question before discarding a draft.",
  },
  "drafts.interrupted": {
    text: "Accepting this draft was interrupted: check each change against the project",
    slot: "tooltip",
    note: "Tooltip of the badge on a draft whose earlier acceptance stopped halfway, such as in a crash.",
  },
  "drafts.applied": {
    text: "Accepted into the project before a crash, with no step in History",
    slot: "tooltip",
    note: "Tooltip of the badge on a draft whose acceptance was written before a crash, without its History step.",
  },
  "drafts.maybeApplied": {
    text: "An accept stopped in a crash and the project changed since: check it",
    slot: "tooltip",
    note: "Tooltip of the badge on a draft whose accept stopped in a crash; the project changed afterwards, so its changes may already be in it.",
  },
  "drafts.unreadable.empty": {
    text: "Can't read this draft",
    slot: "emptyTitle",
    note: "Shown for a stored draft Kinetic can't read, or whose review failed.",
  },
  "drafts.discardUnreadable.title": {
    text: "Discard the unreadable draft?",
    slot: "confirm",
    note: "Asked before discarding a stored draft Kinetic can't read.",
  },
  "drafts.error.changed": {
    text: "The project or the draft changed. Review it again.",
    slot: "errorWhat",
    note: "Accept or Discard stopped because something changed since the review; the review is refreshed.",
  },
  "drafts.error.gone": {
    text: "This draft is no longer waiting.",
    slot: "errorWhat",
    note: "The draft on screen ended or was removed elsewhere, so none is shown.",
  },
  "drafts.error.unloaded": {
    text: "Couldn't load the drafts.",
    slot: "errorWhat",
    note: "The list of drafts, or one draft's changes, couldn't be read.",
  },
  "drafts.error.blocked": {
    text: "Agent edits are blocked in Settings › Agents.",
    slot: "errorWhat",
    note: "Accept stopped because the user blocks agents' edits.",
  },
  "drafts.error.other": {
    text: "Nothing was accepted. See Output.",
    slot: "errorWhat",
    note: "Accept or Discard failed for another reason; Output has the details.",
  },
  "drafts.error.linked": {
    text: "project.json has a second name on disk (a hard link).",
    slot: "errorWhat",
    note: "A draft can't be reviewed: another file name leads to the same file. The next sentence says what to do. project.json is a file name: keep it as is.",
  },
  "drafts.error.linked.fix": {
    text: "Make any change to the project to separate them, then review again.",
    slot: "errorFix",
    note: "Follows the sentence above. Any saved change gives project.json a file of its own; the other name keeps the old version.",
  },
  "drafts.error.unsaved": {
    text: "Save your changes before accepting a draft.",
    slot: "errorWhat",
    note: "Accept waits until the project's unsaved changes are written.",
  },
  "drafts.picture": {
    text: "Picture",
    slot: "aria",
    note: "Name of the part of the draft review that draws the project with or without the draft.",
  },
  "drafts.picture.version": {
    text: "Version Shown",
    slot: "aria",
    note: "Name of the Current or Draft switch over the picture.",
  },
  "drafts.picture.draft": {
    text: "Draft",
    slot: "label",
    note: "In the switch over the picture, beside Current: the project with the draft's changes that are on.",
  },
  "drafts.picture.of": {
    text: "Picture of {version}",
    slot: "aria",
    note: "Name of the picture. {version}: Current or Draft.",
  },
  "drafts.picture.fit": {
    text: "Fit Picture",
    slot: "aria",
    note: "Button over the picture: shows all of it, after zooming or moving it.",
  },
  "drafts.picture.loading": {
    text: "Loading picture",
    slot: "emptyTitle",
    note: "In the picture's place until its first frame is drawn.",
  },
  "drafts.picture.none": {
    text: "Can't draw Current",
    slot: "emptyTitle",
    note: "In the picture's place when the project as it is now can't be drawn. The reason follows. Current: the switch's word.",
  },
  "drafts.picture.end": {
    text: "Past the end",
    slot: "emptyTitle",
    note: "In the picture's place when the version shown is shorter than the other one and has no such frame.",
  },
  "drafts.picture.past": {
    text: "{version} ends before this frame.",
    slot: "emptyHint",
    note: "Under Past the end. {version}: Current or Draft.",
  },
  "drafts.picture.off": {
    text: "Can't draw the draft: {reason}",
    slot: "tooltip",
    note: "Why Draft can't be chosen over the picture. {reason}: a sentence, or the error in English.",
  },
  "drafts.picture.failed": {
    text: "Couldn't draw the draft.",
    slot: "errorWhat",
    note: "Over the picture of Current, after the draft failed to draw. The reason follows.",
  },
  "drafts.picture.clips": {
    text: "Couldn't draw {count, plural, one {clip {clip}} other {# clips}}.",
    slot: "errorWhat",
    note: "Over the picture, when a component failed or took too long. {clip}: the clip's id. The first clip's reason follows.",
  },
  "drafts.picture.stopped": {
    text: "Drawing stopped.",
    slot: "errorWhat",
    note: "Reason in Can't draw the draft, when no other one is known.",
  },
  "drafts.picture.paused": {
    text: "Drawing is paused after a crash. Resume it in the Preview.",
    slot: "errorWhat",
    note: "Reason why the draft can't be drawn. The Preview has a Try Again button after a crash.",
  },
  "drafts.picture.crashed": {
    text: "Drawing this crashed Kinetic. Change the draft or the project to retry.",
    slot: "errorWhat",
    note: "Reason why Current or Draft can't be drawn. Changing which changes are on, or a file of the project, is enough.",
  },
  "drafts.picture.arrived": {
    text: "Picture of {version} updated",
    slot: "status",
    note: "Read by a screen reader when a version's picture is drawn for the first time or after a change. {version}: Current or Draft.",
  },
  "drafts.history": {
    text: "Accept Agent Draft",
    slot: "label",
    note: "History row for an accepted draft: one step that Undo Agent Change takes back.",
  },
} satisfies Record<string, StringEntry>;
