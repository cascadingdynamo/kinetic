import type { StringEntry } from "../types.js";

/** English strings, area: the Timeline panel (panels/timeline/). Merged with the other areas in ./index.ts. */
export const timeline = {
  "timeline.empty.title": {
    text: "No project open",
    slot: "emptyTitle",
    note: "Timeline panel with no project open. No hint follows (the Preview's empty state has the Open button).",
  },
  "timeline.noTracks": {
    text: "No tracks",
    slot: "emptyTitle",
    note: "Timeline panel when the open project has no tracks it can show. No hint follows.",
  },
  "timeline.playhead": {
    text: "Playhead",
    slot: "aria",
    note: "Accessible name of the Timeline's time ruler: a slider for the current frame.",
  },
  "timeline.clips": {
    text: "Clips",
    slot: "aria",
    note: "Accessible name of the Timeline's area of clips, one row per track.",
  },
  "timeline.locked": {
    text: "Locked",
    slot: "tooltip",
    note: "Tooltip of the padlock badge in a track's header: the track is locked, so its clips can't be changed.",
  },
  "timeline.selected": {
    text: "{count} clips selected",
    slot: "tooltip",
    note: "Tooltip of the badge in the Timeline's top-left corner, shown when more than one clip is selected; {count} is how many (2 or more).",
  },
  "command.timeline.zoomIn": {
    text: "Zoom Timeline In",
    slot: "menu",
    note: "Command: the Timeline's time area one step closer (more pixels a frame), around its middle (the same step as one Ctrl+wheel notch).",
  },
  "command.timeline.zoomIn.does": {
    text: "Zooms the Timeline in by one step",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Zoom Timeline In.",
  },
  "command.timeline.zoomOut": {
    text: "Zoom Timeline Out",
    slot: "menu",
    note: "Command: the Timeline's time area one step farther (fewer pixels a frame), around its middle.",
  },
  "command.timeline.zoomOut.does": {
    text: "Zooms the Timeline out by one step",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Zoom Timeline Out.",
  },
  "command.timeline.zoomFit": {
    text: "Zoom Timeline to Fit",
    slot: "menu",
    note: "Command: the Timeline's time area shows the video's whole length.",
  },
  "command.timeline.zoomFit.does": {
    text: "Shows the whole video's length in the Timeline",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Zoom Timeline to Fit.",
  },
  "command.timeline.panLeft": {
    text: "Pan Timeline Left",
    slot: "menu",
    note: "Command: when the Timeline is zoomed in, shows earlier frames, a quarter of the time area at a time.",
  },
  "command.timeline.panLeft.does": {
    text: "Shows earlier frames in the Timeline",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Pan Timeline Left.",
  },
  "command.timeline.panRight": {
    text: "Pan Timeline Right",
    slot: "menu",
    note: "Command: when the Timeline is zoomed in, shows later frames, a quarter of the time area at a time.",
  },
  "command.timeline.panRight.does": {
    text: "Shows later frames in the Timeline",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Pan Timeline Right.",
  },
} as const satisfies Record<string, StringEntry>;
