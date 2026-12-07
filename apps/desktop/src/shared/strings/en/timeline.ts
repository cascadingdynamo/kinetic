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
    text: "Timeline Playhead",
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
    slot: "status",
    note: "Words of the padlock badge in a track's header: the track is locked, so its clips can't be changed.",
  },
  "timeline.selected": {
    text: "{count, plural, one {# clip selected} other {# clips selected}}",
    slot: "status",
    note: "Words of the badge in the Timeline's top-left corner (its tooltip, and read aloud when the count changes), shown when more than one clip is selected; {count} is how many (2 or more). The only place the selected-clip count shows.",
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
  "command.timeline.magnet": {
    text: "Snap in Timeline",
    slot: "menu",
    note: "Command and menu item, with a check while on: a clip or edge dragged in the Timeline snaps to the playhead, clip edges, keys and the ruler's marks.",
  },
  "command.timeline.magnet.does.on": {
    text: "Turns snapping on in the Timeline",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Snap in Timeline.",
  },
  "command.timeline.magnet.does.off": {
    text: "Turns snapping off in the Timeline",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Snap in Timeline.",
  },
  "command.clip.split": {
    text: "Split Clips at Playhead",
    slot: "menu",
    note: "Command and menu item (S): each selected clip under the playhead becomes two clips, cut at the playhead.",
  },
  "command.clip.split.does": {
    text: "Cuts the selected clips in two at the playhead",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Split Clips at Playhead.",
  },
  "command.clip.delete": {
    text: "Delete Clips",
    slot: "menu",
    note: "Command and menu item (Delete): deletes the selected clips from the video.",
  },
  "command.clip.delete.does": {
    text: "Deletes the selected clips",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Delete Clips.",
  },
  "command.clip.nudgeLeft": {
    text: "Nudge Left",
    slot: "menu",
    note: "Command and menu item: the selected clips start one frame earlier.",
  },
  "command.clip.nudgeLeft.does": {
    text: "Moves the selected clips one frame earlier",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Nudge Left.",
  },
  "command.clip.nudgeRight": {
    text: "Nudge Right",
    slot: "menu",
    note: "Command and menu item: the selected clips start one frame later.",
  },
  "command.clip.nudgeRight.does": {
    text: "Moves the selected clips one frame later",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Nudge Right.",
  },
  "command.clip.nudgeLeft10": {
    text: "Nudge Left 10 Frames",
    slot: "menu",
    note: "Command and menu item: the selected clips start ten frames earlier.",
  },
  "command.clip.nudgeLeft10.does": {
    text: "Moves the selected clips ten frames earlier",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Nudge Left 10 Frames.",
  },
  "command.clip.nudgeRight10": {
    text: "Nudge Right 10 Frames",
    slot: "menu",
    note: "Command and menu item: the selected clips start ten frames later.",
  },
  "command.clip.nudgeRight10.does": {
    text: "Moves the selected clips ten frames later",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Nudge Right 10 Frames.",
  },
  "command.clip.trimStartToPlayhead": {
    text: "Trim Start to Playhead",
    slot: "menu",
    note: "Command and menu item ([): the selected clips start at the playhead; the part before it is cut off.",
  },
  "command.clip.trimStartToPlayhead.does": {
    text: "Cuts off the part of the selected clips before the playhead",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Trim Start to Playhead.",
  },
  "command.clip.trimEndToPlayhead": {
    text: "Trim End to Playhead",
    slot: "menu",
    note: "Command and menu item (]): the selected clips end at the playhead; the part after it is cut off.",
  },
  "command.clip.trimEndToPlayhead.does": {
    text: "Cuts off the part of the selected clips after the playhead",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Trim End to Playhead.",
  },
  "command.timeline.previousEditPoint": {
    text: "Previous Edit Point",
    slot: "menu",
    note: "Command and Playback menu item (ArrowUp): moves the playhead back to the nearest clip start or end, on any track. 'Edit point' is the editing term for a place where a clip starts or ends.",
  },
  "command.timeline.previousEditPoint.does": {
    text: "Moves the playhead to the nearest clip start or end before it",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Previous Edit Point.",
  },
  "command.timeline.nextEditPoint": {
    text: "Next Edit Point",
    slot: "menu",
    note: "Command and Playback menu item (ArrowDown): moves the playhead on to the nearest clip start or end, on any track.",
  },
  "command.timeline.nextEditPoint.does": {
    text: "Moves the playhead to the nearest clip start or end after it",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Next Edit Point.",
  },
  "command.clip.rippleDelete": {
    text: "Delete and Close Gap",
    slot: "menu",
    note: "Command and menu item (Shift+Delete): deletes the selected clips and moves the later clips on each one's track back by its length, so no gap is left. Clips grouped with a moved clip move with it.",
  },
  "command.clip.rippleDelete.does": {
    text: "Deletes the selected clips and moves the later clips back into their place",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Delete and Close Gap.",
  },
  "command.clip.rippleTrimStart": {
    text: "Ripple Trim Start",
    slot: "menu",
    note: "Command and menu item (Q): the part of the selected clips before the playhead is cut off, and the clip and the later clips on its track move back so it still starts where it did. 'Ripple' is the editing term for an edit that moves the clips after it.",
  },
  "command.clip.rippleTrimStart.does": {
    text: "Cuts off the part before the playhead and moves the later clips back by as much",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Ripple Trim Start.",
  },
  "command.clip.rippleTrimEnd": {
    text: "Ripple Trim End",
    slot: "menu",
    note: "Command and menu item (W): the selected clips end at the playhead, and the later clips on each one's track move back (or on) by as much, so no gap opens. 'Ripple' is the editing term for an edit that moves the clips after it.",
  },
  "command.clip.rippleTrimEnd.does": {
    text: "Ends the selected clips at the playhead and moves the later clips by as much",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Ripple Trim End.",
  },
  "command.clip.toPreviousTrack": {
    text: "Move to Track Above",
    slot: "menu",
    note: "Command (Alt+ArrowUp): the selected clips go to the nearest track above of the same kind (video or audio) that isn't locked, at the free spot nearest their time.",
  },
  "command.clip.toPreviousTrack.does": {
    text: "Moves the selected clips up to the nearest track of their kind that isn't locked",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Move to Track Above.",
  },
  "command.clip.toNextTrack": {
    text: "Move to Track Below",
    slot: "menu",
    note: "Command (Alt+ArrowDown): the selected clips go to the nearest track below of the same kind (video or audio) that isn't locked, at the free spot nearest their time.",
  },
  "command.clip.toNextTrack.does": {
    text: "Moves the selected clips down to the nearest track of their kind that isn't locked",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Move to Track Below.",
  },
  "timeline.clip.label": {
    text: "{name}, {track}, {start} to {end}",
    slot: "aria",
    note: "Accessible name of a clip on the Timeline: its name, its track's name, and its first and end frame in the user's time format.",
  },
  "timeline.clip.label.states": {
    text: "{name}, {track}, {start} to {end}, {states}",
    slot: "aria",
    note: 'As timeline.clip.label, for a clip with more to say: {states} lists what shows on it, in this order when they apply: its color label\'s name, Grouped, Off, Locked (such as "Red, Off and Locked").',
  },
  "timeline.clip.grouped": {
    text: "Grouped",
    slot: "aria",
    note: "Said in a Timeline clip's accessible name when the clip is in a group: clicking it selects the group and the group moves together.",
  },
  "timeline.clip.off": {
    text: "Off",
    slot: "aria",
    note: "Said in a Timeline clip's accessible name when the clip is turned off (neither drawn nor heard).",
  },
  "timeline.clip.locked": {
    text: "Locked",
    slot: "aria",
    note: "Said in a Timeline clip's accessible name when its track is locked (its clips can't be edited).",
  },
  "clip.color.none": {
    text: "None",
    slot: "label",
    note: "The choice of no color label for a clip (Inspector's Color Label list).",
  },
  "clip.color.red": {
    text: "Red",
    slot: "label",
    note: "A clip's color label: the name of the color its Timeline body is tinted with. In the Inspector's Color Label list, the Timeline clip's accessible name and the Label Clips commands.",
  },
  "clip.color.orange": {
    text: "Orange",
    slot: "label",
    note: "A clip's color label: the name of the color its Timeline body is tinted with. In the Inspector's Color Label list, the Timeline clip's accessible name and the Label Clips commands.",
  },
  "clip.color.yellow": {
    text: "Yellow",
    slot: "label",
    note: "A clip's color label: the name of the color its Timeline body is tinted with. In the Inspector's Color Label list, the Timeline clip's accessible name and the Label Clips commands.",
  },
  "clip.color.green": {
    text: "Green",
    slot: "label",
    note: "A clip's color label: the name of the color its Timeline body is tinted with. In the Inspector's Color Label list, the Timeline clip's accessible name and the Label Clips commands.",
  },
  "clip.color.teal": {
    text: "Teal",
    slot: "label",
    note: "A clip's color label: the name of the color its Timeline body is tinted with. In the Inspector's Color Label list, the Timeline clip's accessible name and the Label Clips commands.",
  },
  "clip.color.blue": {
    text: "Blue",
    slot: "label",
    note: "A clip's color label: the name of the color its Timeline body is tinted with. In the Inspector's Color Label list, the Timeline clip's accessible name and the Label Clips commands.",
  },
  "clip.color.purple": {
    text: "Purple",
    slot: "label",
    note: "A clip's color label: the name of the color its Timeline body is tinted with. In the Inspector's Color Label list, the Timeline clip's accessible name and the Label Clips commands.",
  },
  "clip.color.pink": {
    text: "Pink",
    slot: "label",
    note: "A clip's color label: the name of the color its Timeline body is tinted with. In the Inspector's Color Label list, the Timeline clip's accessible name and the Label Clips commands.",
  },
  "clip.color.gray": {
    text: "Gray",
    slot: "label",
    note: "A clip's color label: the name of the color its Timeline body is tinted with. In the Inspector's Color Label list, the Timeline clip's accessible name and the Label Clips commands.",
  },
  "command.clip.toggleEnabled.off": {
    text: "Turn Clips Off",
    slot: "menu",
    note: "Command and menu item (Shift+E), shown while every selected clip is on: turns them off (not drawn, not heard; still on the Timeline). Its twin is Turn Clips On.",
  },
  "command.clip.toggleEnabled.off.does": {
    text: "Turns the selected clips off",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Turn Clips Off.",
  },
  "command.clip.toggleEnabled.on": {
    text: "Turn Clips On",
    slot: "menu",
    note: "Command and menu item (Shift+E), shown while any selected clip is off: turns every selected clip on (a mix of on and off goes all on, as the Inspector's mixed switch does).",
  },
  "command.clip.toggleEnabled.on.does": {
    text: "Turns the selected clips on",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Turn Clips On.",
  },
  "command.clip.group": {
    text: "Group Clips",
    slot: "menu",
    note: "Command and menu item (Ctrl+G): the selected clips (two or more) become one group, which selects and moves together. Linking a sound to a picture clip is this.",
  },
  "command.clip.group.does": {
    text: "Makes the selected clips select and move together",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Group Clips.",
  },
  "command.clip.ungroup": {
    text: "Ungroup Clips",
    slot: "menu",
    note: "Command and menu item (Ctrl+Shift+G): every clip in the groups of the selected clips leaves its group, so they select and move on their own again.",
  },
  "command.clip.ungroup.does": {
    text: "Lets each clip of the selected groups select and move by itself",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Ungroup Clips.",
  },
  "command.clip.color": {
    text: "Label Clips {name}",
    slot: "menu",
    note: "Command in the palette: gives the selected clips a color label; {name} is its name (clip.color.*, such as Red). One command per color.",
  },
  "command.clip.color.does": {
    text: "Tints the selected clips {name} on the Timeline",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Label Clips {name}; {name} is the label's name.",
  },
  "command.clip.colorNone": {
    text: "Remove Clip Color Labels",
    slot: "menu",
    note: "Command in the palette: takes the color label off the selected clips.",
  },
  "command.clip.colorNone.does": {
    text: "Takes the color label off the selected clips",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Remove Clip Color Labels.",
  },
} as const satisfies Record<string, StringEntry>;
