import type { StringEntry } from "../types.js";

/** What a change of an agent's draft does, and why it can't go in (ui/drafts/change-names.ts, #401). */
export const draftChanges = {
  "drafts.change.move": {
    text: "Move {clip} to {time}",
    slot: "label",
    note: "A change in the draft review. {clip}: a clip's name, or drafts.change.keyOf. {time}: in the user's time format.",
  },
  "drafts.change.moveTrack": {
    text: "Move {clip} to Track {track}",
    slot: "label",
    note: "A change in the draft review. {clip}: a clip's name. {track}: the track's name.",
  },
  "drafts.change.moveBoth": {
    text: "Move {clip} to {time} on {track}",
    slot: "label",
    note: "A change in the draft review: another time and track. {clip}: a clip's name. {time}: in the user's time format.",
  },
  "drafts.change.moveLater": {
    text: "Move {clip} {time} Later",
    slot: "label",
    note: "A change in the draft review. {clip}: a clip's name or '2 Clips'. {time}: how much later it starts.",
  },
  "drafts.change.moveEarlier": {
    text: "Move {clip} {time} Earlier",
    slot: "label",
    note: "As drafts.change.moveLater, to the left on the Timeline.",
  },
  "drafts.change.moveTracks": {
    text: "Move {clip} to Another Track",
    slot: "label",
    note: "A change in the draft review. {clip}: a clip's name or '2 Clips'.",
  },
  "drafts.change.clips": {
    text: "{count, plural, one {# Clip} other {# Clips}}",
    slot: "label",
    note: "In place of a clip's name when a change is about more than one.",
  },
  "drafts.change.trimStart": {
    text: "Trim Start of {clip} to {time}",
    slot: "label",
    note: "A change in the draft review: the clip starts at {time}, its end stays. {clip}: a clip's name.",
  },
  "drafts.change.trimEnd": {
    text: "Trim End of {clip} to {time}",
    slot: "label",
    note: "A change in the draft review: the clip ends at {time}, its start stays. {clip}: a clip's name.",
  },
  "drafts.change.split": {
    text: "Split {clip} at {time}",
    slot: "label",
    note: "A change in the draft review. {clip}: a clip's name. {time}: in the user's time format.",
  },
  "drafts.change.remove": {
    text: "Remove {name}",
    slot: "label",
    note: "A change in the draft review. {name}: the clip or the file taken out of the project.",
  },
  "drafts.change.add": {
    text: "Add {name}",
    slot: "label",
    note: "A change in the draft review. {name}: the path of the file added to the project.",
  },
  "drafts.change.addAt": {
    text: "Add {name} at {time}",
    slot: "label",
    note: "A change in the draft review. {name}: the new clip. {time}: where it starts.",
  },
  "drafts.change.addOn": {
    text: "Add {name} at {time} on {track}",
    slot: "label",
    note: "As drafts.change.addAt. {track}: the name of the track it goes on.",
  },
  "drafts.change.rename": {
    text: "Rename {name} to {to}",
    slot: "label",
    note: "A change in the draft review. {name}: a clip's name now. {to}: its new name.",
  },
  "drafts.change.set": {
    text: "Change {value} of {clip} to {to}",
    slot: "label",
    note: "A change in the draft review. {value}: a value's name, such as Opacity. {clip}: a clip's name. {to}: the new value, such as 80%.",
  },
  "drafts.change.value": {
    text: "Change {value} of {clip}",
    slot: "label",
    note: "As drafts.change.set, for a value too long to say, such as a list.",
  },
  "drafts.change.clear": {
    text: "Clear {value} of {clip}",
    slot: "label",
    note: "A change in the draft review: a text becomes empty. {value}: its name. {clip}: a clip's name.",
  },
  "drafts.change.setting": {
    text: "Change {value} to {to}",
    slot: "label",
    note: "A change in the draft review. {value}: a video setting, such as Width, or the file of an asset, such as images/logo.png. {to}: what it becomes.",
  },
  "drafts.change.reset": {
    text: "Reset {setting}",
    slot: "label",
    note: "A change in the draft review: a project setting goes back to its default. {setting}: its title.",
  },
  "drafts.change.on": {
    text: "On",
    slot: "label",
    note: "The new value of a switch, in drafts.change.set.",
  },
  "drafts.change.off": {
    text: "Off",
    slot: "label",
    note: "The new value of a switch, in drafts.change.set.",
  },
  "drafts.change.group": {
    text: "Group {clip}",
    slot: "label",
    note: "A change in the draft review. {clip}: a clip's name or '2 Clips'.",
  },
  "drafts.change.ungroup": {
    text: "Ungroup {clip}",
    slot: "label",
    note: "A change in the draft review. {clip}: a clip's name or '2 Clips'.",
  },
  "drafts.change.addMarker": {
    text: "Add Marker {marker} at {time}",
    slot: "label",
    note: "A change in the draft review. {marker}: the new marker's name. {time}: where it goes.",
  },
  "drafts.change.addMarkerAt": {
    text: "Add Marker at {time}",
    slot: "label",
    note: "As drafts.change.addMarker, for a marker without a name.",
  },
  "drafts.change.moveMarker": {
    text: "Move Marker {marker} to {time}",
    slot: "label",
    note: "A change in the draft review. {marker}: the marker's name, or its time when it has none. {time}: where it goes.",
  },
  "drafts.change.renameMarker": {
    text: "Rename Marker {marker} to {to}",
    slot: "label",
    note: "A change in the draft review. {marker}: the marker's name now, or its time when it has none. {to}: its new name.",
  },
  "drafts.change.removeMarker": {
    text: "Remove Marker {marker}",
    slot: "label",
    note: "A change in the draft review. {marker}: the marker's name, or its time when it has none.",
  },
  "drafts.change.addTrack": {
    text: "Add Track {track}",
    slot: "label",
    note: "A change in the draft review. {track}: the new track's name.",
  },
  "drafts.change.addTrackWith": {
    text: "Add Track {track} with {clips}",
    slot: "label",
    note: "As drafts.change.addTrack. {clips}: how many clips come with it, such as '2 Clips'.",
  },
  "drafts.change.removeTrack": {
    text: "Remove Track {track}",
    slot: "label",
    note: "A change in the draft review. {track}: the track's name.",
  },
  "drafts.change.removeTrackWith": {
    text: "Remove Track {track} and {clips}",
    slot: "label",
    note: "As drafts.change.removeTrack. {clips}: how many clips go with it, such as '2 Clips'.",
  },
  "drafts.change.renameTrack": {
    text: "Rename Track {track} to {to}",
    slot: "label",
    note: "A change in the draft review. {track}: its name now. {to}: its new name.",
  },
  "drafts.change.lock": {
    text: "Lock Track {track}",
    slot: "label",
    note: "A change in the draft review. {track}: the track's name.",
  },
  "drafts.change.lockOff": {
    text: "Turn Lock Track Off on {track}",
    slot: "label",
    note: "A change in the draft review. Lock Track: the name of the button on the track. {track}: the track's name.",
  },
  "drafts.change.hide": {
    text: "Hide Track {track}",
    slot: "label",
    note: "A change in the draft review. {track}: the track's name.",
  },
  "drafts.change.show": {
    text: "Show Track {track}",
    slot: "label",
    note: "A change in the draft review. {track}: the track's name.",
  },
  "drafts.change.mute": {
    text: "Mute Track {track}",
    slot: "label",
    note: "A change in the draft review. {track}: the track's name.",
  },
  "drafts.change.unmute": {
    text: "Unmute Track {track}",
    slot: "label",
    note: "A change in the draft review. {track}: the track's name.",
  },
  "drafts.change.addTo": {
    text: "Add {modifier} to {clip}",
    slot: "label",
    note: "A change in the draft review. {modifier}: an effect, such as Shadow. {clip}: a clip's name.",
  },
  "drafts.change.removeFrom": {
    text: "Remove {modifier} from {clip}",
    slot: "label",
    note: "A change in the draft review. {modifier}: an effect, such as Shadow. {clip}: a clip's name.",
  },
  "drafts.change.reorder": {
    text: "Reorder {modifier} on {clip}",
    slot: "label",
    note: "A change in the draft review: the effect is drawn earlier or later. {clip}: a clip's name.",
  },
  "drafts.change.key": {
    text: "{change} at {time}",
    slot: "label",
    note: "A change in the draft review of a keyframe or of what is animated. {change}: such as 'Change Scale of Title to 150%'. {time}: where it is on the Timeline.",
  },
  "drafts.change.keyOf": {
    text: "{prop} Keyframe of {clip}",
    slot: "label",
    note: "What moves, in drafts.change.move ('Move Size Keyframe of Title to 2.00s'). {prop}: the animated value's name. {clip}: a clip's name.",
  },
  "drafts.change.easing": {
    text: "{prop} Easing",
    slot: "label",
    note: "The value in drafts.change.set: how a value moves on from a keyframe ('Change Size Easing of Title to Hold'). {prop}: the animated value's name.",
  },
  "drafts.change.keyRemove": {
    text: "Remove {prop} Keyframe of {clip}",
    slot: "label",
    note: "A change in the draft review. {prop}: the animated value's name. {clip}: a clip's name.",
  },
  "drafts.change.animate": {
    text: "Animate {value} of {clip}",
    slot: "label",
    note: "A change in the draft review: the value gets keyframes. {clip}: a clip's name.",
  },
  "drafts.change.animateStop": {
    text: "Stop Animating {value} of {clip}",
    slot: "label",
    note: "A change in the draft review: the value's keyframes go. {clip}: a clip's name.",
  },
  "drafts.change.check": {
    text: "Check",
    slot: "label",
    note: "In place of a check's name in drafts.change.checkMuteOf and the like, when nothing names it ('Mute Check for Title').",
  },
  "drafts.change.checkMute": {
    text: "Mute {name}",
    slot: "label",
    note: "A change in the draft review. {name}: a check in Live Checks.",
  },
  "drafts.change.checkUnmute": {
    text: "Unmute {name}",
    slot: "label",
    note: "A change in the draft review. {name}: a check in Live Checks.",
  },
  "drafts.change.checkMuteOf": {
    text: "Mute {name} for {clip}",
    slot: "label",
    note: "A change in the draft review. {name}: a check in Live Checks. {clip}: a clip's name, or a component's file.",
  },
  "drafts.change.checkUnmuteOf": {
    text: "Unmute {name} for {clip}",
    slot: "label",
    note: "A change in the draft review. {name}: a check in Live Checks. {clip}: a clip's name, or a component's file.",
  },
  // why a change can't go in (ui/drafts/change-reasons.ts)
  "drafts.why.length": {
    text: "Length of “{clip}”",
    slot: "label",
    note: "A clip's length, in drafts.why.changed. {clip}: its name.",
  },
  "drafts.why.start": {
    text: "Start of “{clip}”",
    slot: "label",
    note: "Where a clip starts, in drafts.why.changed. {clip}: its name.",
  },
  "drafts.why.changed": {
    text: "{value} changed since the draft was made",
    slot: "tooltip",
    note: "Why a change of a draft can't go in. {value}: such as Length of “Title”. Never say who changed it: it may be another agent.",
  },
  "drafts.why.removed": {
    text: "“{clip}” was removed since the draft was made",
    slot: "tooltip",
    note: "Why a change of a draft can't go in. {clip}: the name of a clip that isn't in the project any more.",
  },
  "drafts.why.project": {
    text: "The project changed since the draft was made",
    slot: "tooltip",
    note: "Why a change of a draft can't go in, when what changed has no name.",
  },
  "drafts.why.needsOff": {
    text: "Needs “{name}”, which is off",
    slot: "tooltip",
    note: "Why a change of a draft can't go in. {name}: the earlier change the user turned off.",
  },
  "drafts.why.needsProposed": {
    text: "Needs “{name}” set to Proposed",
    slot: "tooltip",
    note: "Why a change of a draft can't go in. {name}: an earlier change set to Current. Proposed: the choice's word.",
  },
  "drafts.why.needsBlocked": {
    text: "Needs “{name}”, which can't go in either",
    slot: "tooltip",
    note: "Why a change of a draft can't go in. {name}: an earlier change that is held back too.",
  },
  "drafts.why.needsMany": {
    text: "{count, plural, one {Needs # change that is left out} other {Needs # changes that are left out}}",
    slot: "tooltip",
    note: "Why a change of a draft can't go in: it needs earlier ones that are off or can't go in.",
  },
  "drafts.why.both": {
    text: "{changed}, and “{name}” is left out",
    slot: "tooltip",
    note: "Two reasons why a change of a draft can't go in. {changed}: the sentence of drafts.why.changed, removed or project. {name}: an earlier change.",
  },
  "drafts.why.bothMany": {
    text: "{changed}, and {count, plural, one {# change is} other {# changes are}} left out",
    slot: "tooltip",
    note: "As drafts.why.both, with how many earlier changes.",
  },
  "drafts.why.lock": {
    text: "A draft can't turn off “Lock Track”",
    slot: "tooltip",
    note: "Why a change of a draft can't go in. Lock Track: the name of the button on a track.",
  },
  "drafts.why.other": {
    text: "What it depends on is different now",
    slot: "tooltip",
    note: "Why a change of a draft can't go in, when nothing more is known.",
  },
  "drafts.include": {
    text: "Include “{name}”",
    slot: "aria",
    note: "Button on a change that can't go in without an earlier one: turns that one on. {name}: the earlier change.",
  },
  "drafts.includeMany": {
    text: "{count, plural, one {Include # Change} other {Include # Changes}}",
    slot: "aria",
    note: "As drafts.include, for more than one earlier change.",
  },
} satisfies Record<string, StringEntry>;
