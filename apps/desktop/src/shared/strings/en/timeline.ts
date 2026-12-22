import type { StringEntry } from "../types.js";

/** English strings, area: the Timeline panel (panels/timeline/). Merged with the other areas in ./index.ts. */
export const timeline = {
  "timeline.empty.title": {
    text: "No project open",
    slot: "emptyTitle",
    note: "Timeline panel with no project open. No hint follows (the Preview's empty state has the Open button).",
  },
  "timeline.noClips": {
    text: "No clips",
    slot: "emptyTitle",
    note: "Timeline panel while the open project has no clips, also when it has empty tracks. The Add Text button is under it; no hint follows.",
  },
  "timeline.clipAdded": {
    text: "Added {clip} to {track}",
    slot: "status",
    note: "Said by a screen reader when a clip was added; not shown. {clip} is the clip's name, {track} its track's name.",
  },
  "timeline.track.new": {
    text: "Track {n}",
    slot: "label",
    note: "Name given to a track made for a new clip, saved in the project; the user can't miss it in the track's header. {n} is a number that no other track's name has.",
  },
  "timeline.text.start": {
    text: "Text",
    slot: "label",
    note: "The words a new text clip starts with, drawn in the video and selected for typing over.",
  },
  "timeline.font.what": {
    text: "Couldn't copy the font into the project.",
    slot: "errorWhat",
    note: "Error toast, first sentence: Add Text needs a font, the project has none, and Kinetic's own font couldn't be copied into its folder, so no text was added. The next sentence says what to do.",
  },
  "timeline.font.diskFull.fix": {
    text: "Free some disk space, then try again.",
    slot: "errorFix",
    note: "Follows “Couldn't copy the font into the project.”: the disk is full.",
  },
  "timeline.font.readOnly.fix": {
    text: "Make the project folder writable, then try again.",
    slot: "errorFix",
    note: "Follows “Couldn't copy the font into the project.”: the folder or its disk is read-only.",
  },
  "timeline.font.notFolder.fix": {
    text: "Make “assets/fonts” a normal folder, then try again.",
    slot: "errorFix",
    note: "Follows “Couldn't copy the font into the project.”: assets, or fonts in it, is a file or a link to another place. “assets/fonts” is a path in the project folder: keep it as is.",
  },
  "timeline.font.failed.fix": {
    text: "Check the project folder, then try again.",
    slot: "errorFix",
    note: "Follows “Couldn't copy the font into the project.”: any other cause, such as a disk pulled out. The cause is in the log.",
  },
  "command.clip.addText": {
    text: "Add Text",
    slot: "menu",
    note: "Command and menu item (T), the Timeline's + button, the button in its empty state and the History row: puts a text clip at the playhead.",
  },
  "command.clip.addText.does": {
    text: "Adds a text clip at the playhead",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Add Text.",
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
  "timeline.keyRows": {
    text: "Show Keyframe Rows",
    slot: "button",
    note: "Timeline toggle. Shows one row per animated value under each selected clip. Press again to collapse.",
  },
  "timeline.keyRows.disabled": {
    text: "Select a clip with keyframes",
    slot: "tooltip",
    note: "Explains why the Timeline keyframe rows toggle is unavailable.",
  },
  "timeline.track.hide": {
    text: "Hide Track",
    slot: "button",
    note: "Toggle button (an eye, struck through) in a visual track's header: on, the track is hidden, not drawn in the Preview or the export. Its tooltip and accessible name; on or off is said as pressed, not in these words. Undo takes it back.",
  },
  "timeline.track.mute": {
    text: "Mute Track",
    slot: "button",
    note: "Toggle button (a speaker, crossed out) in an audio track's header, where a visual track has Hide Track: on, the track is not heard in the Preview or the export. Its tooltip and accessible name; on or off is said as pressed.",
  },
  "timeline.track.solo": {
    text: "Solo Track",
    slot: "button",
    note: "Toggle button (headphones) in a track's header: on, the Preview draws (or plays) only the soloed tracks of that kind. This computer's view of the project only: the export and project.json never change. Its tooltip and accessible name; on or off is said as pressed.",
  },
  "timeline.track.lock": {
    text: "Lock Track",
    slot: "button",
    note: "Toggle button (a padlock) in a track's header: on, the track's clips can't be changed by anyone, a person or an agent. Its tooltip and accessible name; on or off is said as pressed. Undo takes it back.",
  },
  "timeline.track.silenced.visual": {
    text: "{count, plural, one {Not drawn in the Preview: {names} is soloed} other {Not drawn in the Preview: {names} are soloed}}",
    slot: "description",
    note: "Read by a screen reader as the description of a visual track's header while another visual track is soloed, so this one isn't drawn in the Preview (the export still draws it). On screen its name is dim; its Hide Track toggle shows only its own flag (a plain eye, unpressed), since solo changes nothing in the project. {names}: the soloed tracks' names, joined as the language joins a list; {count}: how many.",
  },
  "timeline.track.silenced.audio": {
    text: "{count, plural, one {Not heard in the Preview: {names} is soloed} other {Not heard in the Preview: {names} are soloed}}",
    slot: "description",
    note: "As the visual one, for an audio track: another audio track is soloed, so this one isn't heard in the Preview (the export still plays it). Its name is dim; its Mute Track toggle shows only its own flag (a plain speaker, unpressed).",
  },
  "timeline.solo.status": {
    text: "Solo changes the Preview only; exports include every track. Click to end solo",
    slot: "status",
    note: "Status bar badge (headphones and the count of soloed tracks), its tooltip and the button's accessible name, while any track is soloed (Solo Track in the Timeline's headers). Each kind solos on its own: a soloed visual track keeps the other visual tracks out of the Preview, and audio still plays (and the other way round). Only the Preview skips them: exports and project.json never have solo. Clicking the badge runs Turn Off Solo at once (solo has no undo), so the words end with what the click does. The words say the two facts a person can't see from the badge: only the Preview changes, and exports keep every track (the Timeline's headers show which tracks are soloed; the badge's count says how many). Keep under the status slot's 80 characters.",
  },
  "command.timeline.soloOff": {
    text: "Turn Off Solo",
    slot: "menu",
    note: "Command and menu item, shown while any track is soloed: takes solo off every track, so the Preview draws and plays every track that isn't hidden or muted again. The status bar's solo badge runs it too.",
  },
  "command.timeline.soloOff.does": {
    text: "Brings every soloed-out track back into the Preview",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Turn Off Solo.",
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
    text: "Moves selected keys or clips one frame earlier",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Nudge Left.",
  },
  "command.clip.nudgeRight": {
    text: "Nudge Right",
    slot: "menu",
    note: "Command and menu item: the selected clips start one frame later.",
  },
  "command.clip.nudgeRight.does": {
    text: "Moves selected keys or clips one frame later",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Nudge Right.",
  },
  "command.clip.nudgeLeft10": {
    text: "Nudge Left 10 Frames",
    slot: "menu",
    note: "Command and menu item: the selected clips start ten frames earlier.",
  },
  "command.clip.nudgeLeft10.does": {
    text: "Moves selected keys or clips ten frames earlier",
    slot: "description",
    note: "The line under the command palette's list: what Enter does on Nudge Left 10 Frames.",
  },
  "command.clip.nudgeRight10": {
    text: "Nudge Right 10 Frames",
    slot: "menu",
    note: "Command and menu item: the selected clips start ten frames later.",
  },
  "command.clip.nudgeRight10.does": {
    text: "Moves selected keys or clips ten frames later",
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
} as const satisfies Record<string, StringEntry>;
