import type { StringEntry } from "../types.js";

/** English strings, area: the Timeline panel (panels/timeline/). Merged with the other areas in ./index.ts. */
export const timeline = {
  "command.timeline.keyMenu": {
    text: "Edit Keyframe…",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "command.timeline.keyMenu.does": {
    text: "Changes the frame or easing of the selected keyframe",
    slot: "description",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.step": {
    text: "Use the up and down arrows to select a keyframe and Shift+F10 to edit it",
    slot: "description",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.selected": {
    text: "{name}, frame {frame}",
    slot: "status",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.frame": {
    text: "Frame",
    slot: "label",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.invalid": {
    text: "Type a whole frame of {min} or more.",
    slot: "errorFix",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.occupied": {
    text: "Frame already has a key.",
    slot: "errorWhat",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.more": {
    text: "More Easing",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.back": {
    text: "Back",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.custom": {
    text: "Custom",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.in": {
    text: "Ease In",
    slot: "title",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.out": {
    text: "Ease Out",
    slot: "title",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.both": {
    text: "Ease in and Out",
    slot: "title",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.linear": {
    text: "Linear",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.hold": {
    text: "Hold",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.easeInCubic": {
    text: "Ease In",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.easeOutCubic": {
    text: "Ease Out",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.easeInOutCubic": {
    text: "Ease in and Out",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.easeInQuad": {
    text: "Quadratic In",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.easeOutQuad": {
    text: "Quadratic Out",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.easeInOutQuad": {
    text: "Quadratic in and Out",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.easeInBack": {
    text: "Back In",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.easeOutBack": {
    text: "Back Out",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },
  "timeline.key.easeInOutBack": {
    text: "Back in and Out",
    slot: "menu",
    note: "Timeline keyframe menu and keyboard controls. Easing applies to the segment after the selected key.",
  },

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
  "timeline.clip.label.off": {
    text: "{name}, {track}, {start} to {end}, Off",
    slot: "aria",
    note: "As timeline.clip.label, for a clip that is turned off (not drawn).",
  },
  "timeline.clip.label.locked": {
    text: "{name}, {track}, {start} to {end}, Locked",
    slot: "aria",
    note: "As timeline.clip.label, for a clip on a locked track (it can't be edited).",
  },
  "timeline.clip.label.offLocked": {
    text: "{name}, {track}, {start} to {end}, Off, Locked",
    slot: "aria",
    note: "As timeline.clip.label, for a clip that is off and on a locked track.",
  },
} as const satisfies Record<string, StringEntry>;
