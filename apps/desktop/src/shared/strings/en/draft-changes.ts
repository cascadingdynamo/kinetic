import type { StringEntry } from "../types.js";

/** What a change of an agent's draft does (ui/drafts/change-names.ts, #401). */
export const draftChanges = {
  "drafts.change.move": {
    text: "Move {clip} to {time}",
    slot: "label",
    note: "A change in the draft review. {clip}: a clip's name. {time}: in the user's time format.",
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
    note: "A change in the draft review. {value}: a video setting, such as Width. {to}: what it becomes.",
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
  "drafts.change.addTrack": {
    text: "Add Track {track}",
    slot: "label",
    note: "A change in the draft review. {track}: the new track's name.",
  },
  "drafts.change.removeTrack": {
    text: "Remove Track {track}",
    slot: "label",
    note: "A change in the draft review. {track}: the track's name.",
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
    text: "{change}, {time} from Its Start",
    slot: "label",
    note: "A change in the draft review: a keyframe. {change}: such as 'Change Scale of Title to 150%'. {time}: how long after the clip's start.",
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
    note: "A change in the draft review. {name}: a check in Live Checks. {clip}: a clip's name.",
  },
  "drafts.change.checkUnmuteOf": {
    text: "Unmute {name} for {clip}",
    slot: "label",
    note: "A change in the draft review. {name}: a check in Live Checks. {clip}: a clip's name.",
  },
} satisfies Record<string, StringEntry>;
