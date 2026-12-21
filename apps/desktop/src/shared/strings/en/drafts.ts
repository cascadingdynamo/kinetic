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
  "drafts.changes": {
    text: "Proposed Changes",
    slot: "aria",
    note: "List of the changes of the selected draft.",
  },
  "drafts.count": {
    text: "{count, plural, one {# change} other {# changes}}",
    slot: "status",
    note: "Badge words on a draft's row: how many changes it proposes.",
  },
  "drafts.conflicts": {
    text: "{count, plural, one {# change meets your edit} other {# changes meet your edits}}",
    slot: "status",
    note: "Badge words: how many proposed changes are to values the user changed since.",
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
  "drafts.loading": {
    text: "Loading drafts",
    slot: "emptyTitle",
    note: "Shown while the drafts are read.",
  },
  "drafts.yours": {
    text: "Current",
    slot: "label",
    note: "Choice for a value both the user and the agent changed: keep the value it has now.",
  },
  "drafts.agents": {
    text: "Proposed",
    slot: "label",
    note: "Choice for a value both the user and the agent changed: take the agent's value.",
  },
  "drafts.which": {
    text: "Value for {name}",
    slot: "aria",
    note: "Name of the Current or Proposed choice. {name}: the change, as History names it.",
  },
  "drafts.values": {
    text: "Current {current}, proposed {proposed}",
    slot: "tooltip",
    note: "Tooltip of a value both changed. {current}: the value now. {proposed}: the agent's value.",
  },
  "drafts.blocked": {
    text: "Can't be accepted: {reason}",
    slot: "tooltip",
    note: "Tooltip of a change that no longer fits the project. {reason}: why, in English.",
  },
  "drafts.needs": {
    text: "Can't go in without {name}: include that too",
    slot: "tooltip",
    note: "Tooltip of a change that only works after an earlier change the user left out (turned off, or kept the current value). {name}: that earlier change, as History names it.",
  },
  "drafts.nothing.needs": {
    text: "{name} can't go in without {needed}. Include {needed} too.",
    slot: "notice",
    note: "Why Accept is off: a change needs an earlier one the user left out (turned off, or kept the current value). {name}, {needed}: the changes, as History names them.",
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
  "drafts.error.unsaved": {
    text: "Save your changes before accepting a draft.",
    slot: "errorWhat",
    note: "Accept waits until the project's unsaved changes are written.",
  },
  "drafts.history": {
    text: "Accept Agent Draft",
    slot: "label",
    note: "History row for an accepted draft: one step that Undo Agent Change takes back.",
  },
} satisfies Record<string, StringEntry>;
