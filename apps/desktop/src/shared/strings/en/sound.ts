/** The Sound panel and its commands. */
import type { StringEntry } from "../types.js";

export const sound = {
  "panel.sound.title": {
    text: "Sound",
    slot: "title",
    note: "Dock tab and Window menu name for measurements of the saved mix.",
  },
  "command.sound.measure": {
    text: "Measure Sound",
    slot: "menu",
    note: "Command and accessible name of the Sound panel button.",
  },
  "command.sound.measure.does": {
    text: "Measures the whole saved mix, ignoring solo and the play range",
    slot: "description",
    note: "Command description. The result includes loudness and true peak.",
  },
  "command.sound.cancel": {
    text: "Cancel Sound Measurement",
    slot: "menu",
    note: "Command and accessible name in place of Measure Sound while it runs.",
  },
  "command.sound.cancel.does": {
    text: "Stops measuring and keeps the last reading",
    slot: "description",
    note: "Command description. Cancel leaves any previous reading in the Sound panel.",
  },
  "sound.measure": {
    text: "Measure",
    slot: "button",
    note: "Start a measurement in the Sound panel.",
  },
  "sound.cancel": {
    text: "Cancel",
    slot: "button",
    note: "Stops only the current measurement.",
  },
  "sound.measuring": {
    text: "Measuring sound",
    slot: "status",
    note: "Accessible name of the progress bar in the Sound panel.",
  },
  "sound.done": {
    text: "Sound measured",
    slot: "status",
    note: "Announced once when a measurement finishes.",
  },
  "sound.done.warning": {
    text: "Sound measured. {warning}",
    slot: "status",
    note: "Announced once when the measurement found clipping. {warning} includes the full count.",
  },
  "sound.canceled": {
    text: "Measurement canceled",
    slot: "status",
    note: "Announced after Cancel. A previous reading stays.",
  },
  "sound.stale": {
    text: "Out of date. Measure again to check the current mix",
    slot: "status",
    note: "State badge when the mix differs from the one measured.",
  },
  "sound.loudness": {
    text: "Loudness",
    slot: "label",
    note: "Name of the reading for the whole project.",
  },
  "sound.peak": {
    text: "True Peak",
    slot: "label",
    note: "Name of the highest signal level before clipping.",
  },
  "sound.loudness.tip": {
    text: "Loudness of the whole mix in loudness units relative to full scale (LUFS).",
    slot: "tooltip",
    note: "Explains the unit for integrated loudness.",
  },
  "sound.peak.tip": {
    text: "Highest level before clipping in decibels relative to full scale (dBTP).",
    slot: "tooltip",
    note: "Explains true peak, including peaks between samples.",
  },
  "sound.loudness.value": {
    text: "{value} LUFS",
    slot: "status",
    note: "Integrated loudness. {value} is the measured level to one decimal.",
  },
  "sound.peak.value": {
    text: "{value} dBTP",
    slot: "status",
    note: "True peak. {value} is the measured level to one decimal.",
  },
  "sound.unmeasured": {
    text: "No reading",
    slot: "status",
    note: "Accessible words for the dash when a level is unavailable.",
  },
  "sound.jumpPeak": {
    text: "Go to True Peak at Frame {frame}, {level}",
    slot: "aria",
    note: "Name of the peak button. {frame} is the whole frame number and {level} includes dBTP.",
  },
  "sound.clipped": {
    text: "Clipped",
    slot: "label",
    note: "Heading above stretches where samples exceeded full scale.",
  },
  "sound.silent": {
    text: "Silent",
    slot: "label",
    note: "Heading above silent stretches of the mix.",
  },
  "sound.broken": {
    text: "Cut Short",
    slot: "label",
    note: "Heading above clips with sound that broke off.",
  },
  "sound.clipped.none": {
    text: "No clipping",
    slot: "status",
    note: "Count badge when the mix has no clipped samples.",
  },
  "sound.clipped.count": {
    text: "Warning, {count, plural, one {# clipped stretch} other {# clipped stretches}}",
    slot: "status",
    note: "Badge and announcement for any clipping. {count} includes all stretches in the mix.",
  },
  "sound.silent.count": {
    text: "{count, plural, one {# silent stretch} other {# silent stretches}}",
    slot: "status",
    note: "Neutral badge. {count} includes all stretches, even when the list is limited.",
  },
  "sound.broken.count": {
    text: "{count, plural, one {# clip cut short} other {# clips cut short}}",
    slot: "status",
    note: "Badge. {count} is the number of clips whose sound could only be read in part.",
  },
  "sound.limited": {
    text: "{summary}. Showing the first {limit, number}",
    slot: "status",
    note: "Badge tooltip and accessible text. {summary} gives the full count, {limit} is the number listed.",
  },
  "sound.clipped.jump": {
    text: "Go to Clipped Sound at Frame {frame}, {length}",
    slot: "aria",
    note: "Clipped stretch button. {frame} is its first frame and {length} is its duration in frames.",
  },
  "sound.silent.jump": {
    text: "Go to Silence at Frame {frame}, {length}",
    slot: "aria",
    note: "Silent stretch button. {frame} is its first frame and {length} is its duration in frames.",
  },
  "sound.broken.jump": {
    text: "Go to Frame {frame} Where {name} Falls Silent",
    slot: "aria",
    note: "Button for a damaged clip. {name} is the clip name and {frame} the first missing frame.",
  },
  "sound.broken.numbered": {
    text: "Clip {index} ({name})",
    slot: "label",
    note: "When clips cut off together, {index} is the position in the Cut Short list and {name} is the clip name.",
  },
  "sound.measured": {
    text: "{kind} at Original Frame {at}, {fps} fps, {info}",
    slot: "aria",
    note: "An old reading. {kind} names the result, {at} and {fps} are the original frame and rate, and {info} is the length, clip name or peak level.",
  },
  "sound.jumpMeasured": {
    text: "Go to Frame {frame}, {finding}",
    slot: "aria",
    note: "When several old frames can lead to the same jump. {frame} is the destination today and {finding} includes the original position.",
  },
  "sound.frames": {
    text: "{count, plural, one {# frame} other {# frames}}",
    slot: "status",
    note: "Length of a stretch. {count} includes both the first and last frames.",
  },
  "sound.none": {
    text: "No sound to measure",
    slot: "emptyTitle",
    note: "No clips contribute to the saved mix. Digital silence with audible clips still has a reading.",
  },
  "sound.failed": {
    text: "Couldn't measure sound.",
    slot: "errorWhat",
    note: "A read or measurement failed. When available the individual file problems follow.",
  },
  "sound.retry": {
    text: "Check the project files and measure again.",
    slot: "errorFix",
    note: "Recovery when no specific reason for a failed measurement is available.",
  },
  "sound.busy": {
    text: "Sound is already being measured.",
    slot: "errorWhat",
    note: "Only one measurement can run in the app.",
  },
  "sound.wait": {
    text: "Wait for the measurement to finish.",
    slot: "errorFix",
    note: "Recovery if another measurement was still running.",
  },
  "sound.unsaved": {
    text: "The project isn't saved.",
    slot: "errorWhat",
    note: "A project write failed or hasn't finished.",
  },
  "sound.save": {
    text: "Save the project and measure again.",
    slot: "errorFix",
    note: "Recovery for a measurement that needs the latest project changes on disk.",
  },
} as const satisfies Record<string, StringEntry>;
