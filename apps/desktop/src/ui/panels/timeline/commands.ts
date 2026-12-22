/**
 * The Timeline's commands, the keyboard's way to every pointer edit (WCAG 2.1.1, ADR 0005):
 *
 * - View: zoom in and out (one Ctrl+wheel notch, at the middle of the time area), zoom to fit the
 *   whole length, and pan sideways a quarter of the time area, through the Timeline's viewport
 *   while it is on screen (`needsPanel: "timeline"`; nothing opens it); and the magnet (N).
 * - Edit, on the selected clips, with or without the panel (a closed panel stays closed): split at
 *   the playhead (S; the later half is then selected, #683) and delete (Delete), the keys ADR 0005 kept for them; nudge by 1 or 10
 *   frames (Alt+Arrow, Alt+Shift+Arrow); trim the start or the end to the playhead ([ and ]);
 *   move to the previous or next track it may go on (Alt+ArrowUp/Down); and the ripple edits
 *   (Task 38): Delete and Close Gap (Shift+Delete) and ripple trim the start or the end to
 *   the playhead (Q and W, as in Premiere), each moving the later clips of the track with it.
 *
 * - Add (`add-clip.ts`): Add Text (T), each other component and both kinds of track, with or
 *   without the panel; the Add menu (A) opens under the panel's +.
 *
 * The keys come from what ADR 0005's commands leave free: the plain arrows step frames, Ctrl
 * pans the Preview and = and - zoom it, so the Timeline's moves take Alt. Each edit is the
 * geometry's call (`model/edits.ts`, the same answer a drag gets) written as one batch: one
 * history entry, nothing when nothing would change; repeated nudges of the same clips join one.
 */
import { t } from "../../../shared/strings/index.js";
import { type Command, registerCommand } from "../../commands/registry.js";
import { importCommand } from "../../import-files.js";
import type { Text } from "../../look/kit/text.js";
import { NOTCH_ZOOM } from "../../look/kit/viewport-math.js";
import { getProjectSelection, setProjectSelection } from "../../selection.js";
import { soloedNow, turnOffSolo } from "../../solo.js";
import { selectionAfterSplit } from "../../split-selection.js";
import { useStore } from "../../store.js";
import { registerAddCommands } from "./add-clip.js";
import { magnetOn, setMagnet } from "./magnet.js";
import { clipMetaCommands } from "./meta-commands.js";
import { editPoint } from "./model/edit-points.js";
import { moveToTrackCall, nudgeCall, splitCall, trimToCalls } from "./model/edits.js";
import { moveKeys, resolveKeyEdit } from "./model/key-edits.js";
import type { ClipBox, TimelineModel } from "./model/model.js";
import { rippleDeleteCalls, rippleTrimCalls } from "./model/ripple.js";
import { type SelectedEdit, selectedEdit } from "./selected-edit.js";
import { currentTimelineModel } from "./use-model.js";
import { type TimelineViewport, timelineViewport } from "./viewport-handle.js";

function def(
  id: string,
  shortcut: string,
  titleOf: () => string,
  doesOf: () => Text<"description">,
  run: (v: TimelineViewport) => void,
  o: { repeat?: true } = {},
): Command {
  return {
    id,
    get title() {
      return titleOf();
    },
    get does() {
      return doesOf();
    },
    category: "View",
    whileReviewing: "elsewhere",
    shortcut,
    ...o,
    needsProject: true,
    needsPanel: "timeline",
    run: () => {
      const v = timelineViewport();
      if (v) run(v);
    },
  };
}

export function registerTimelineCommands(): () => void {
  const q = 0.25;
  const defs: Command[] = [
    {
      id: "timeline.keyMenu",
      category: "Edit",
      menu: false,
      opens: true,
      needsProject: true,
      needsPanel: "timeline",
      get title() {
        return t("command.timeline.keyMenu");
      },
      get does() {
        return t("command.timeline.keyMenu.does");
      },
      when: () => useStore.getState().selection.keyframes.length > 0,
      run: () => timelineViewport()?.keyMenu?.(),
    },
    def(
      "timeline.zoomIn",
      "Alt+=",
      () => t("command.timeline.zoomIn"),
      () => t("command.timeline.zoomIn.does"),
      (v) => v.zoomBy(NOTCH_ZOOM),
      { repeat: true },
    ),
    def(
      "timeline.zoomOut",
      "Alt+-",
      () => t("command.timeline.zoomOut"),
      () => t("command.timeline.zoomOut.does"),
      (v) => v.zoomBy(1 / NOTCH_ZOOM),
      { repeat: true },
    ),
    def(
      "timeline.zoomFit",
      "Alt+0",
      () => t("command.timeline.zoomFit"),
      () => t("command.timeline.zoomFit.does"),
      (v) => v.fit(),
    ),
    def(
      "timeline.panLeft",
      "Alt+PageUp",
      () => t("command.timeline.panLeft"),
      () => t("command.timeline.panLeft.does"),
      (v) => v.stepBy(-q, 0),
      { repeat: true },
    ),
    def(
      "timeline.panRight",
      "Alt+PageDown",
      () => t("command.timeline.panRight"),
      () => t("command.timeline.panRight.does"),
      (v) => v.stepBy(q, 0),
      { repeat: true },
    ),
  ];
  const offAdd = registerAddCommands(importCommand());
  const offs = [
    ...defs,
    magnet(),
    soloOff(),
    editPointCommand("timeline.previousEditPoint", "ArrowUp", -1),
    editPointCommand("timeline.nextEditPoint", "ArrowDown", 1),
    ...editCommands(),
    ...clipMetaCommands(),
  ].map((d) => registerCommand(d));
  return () => {
    offAdd();
    for (const off of offs) off();
  };
}

const playhead = (): number => useStore.getState().playback.frame;
const ids = (clips: readonly ClipBox[]): string[] => clips.map((c) => c.id);

/** Turn Off Solo: every track back in the Preview; shown while any track is soloed. Works with
    the Timeline closed (its badge is the status bar's). */
function soloOff(): Command {
  return {
    id: "timeline.soloOff",
    get title() {
      return t("command.timeline.soloOff");
    },
    get does() {
      return t("command.timeline.soloOff.does");
    },
    category: "View",
    needsProject: true,
    when: () => soloedNow().length > 0,
    run: async () => void (await turnOffSolo()),
  };
}

function magnet(): Command {
  return {
    id: "timeline.magnet",
    get title() {
      return t("command.timeline.magnet");
    },
    get does() {
      return magnetOn()
        ? t("command.timeline.magnet.does.off")
        : t("command.timeline.magnet.does.on");
    },
    category: "View",
    shortcut: "N",
    checked: magnetOn,
    run: () => setMagnet(!magnetOn()),
  };
}

/**
 * Go to the previous or next edit point (Task 38, #51; `model/edit-points.ts`): Premiere's
 * ArrowUp and ArrowDown, the plain Left and Right being frame steps. Playback pauses first, as a
 * step does. Needs a project, not the panel; past the last edit point nothing moves.
 */
function editPointCommand(id: string, shortcut: string, dir: 1 | -1): Command {
  const titleOf = () =>
    dir === 1 ? t("command.timeline.nextEditPoint") : t("command.timeline.previousEditPoint");
  return {
    id,
    get title() {
      return titleOf();
    },
    get does() {
      return dir === 1
        ? t("command.timeline.nextEditPoint.does")
        : t("command.timeline.previousEditPoint.does");
    },
    category: "Playback",
    whileReviewing: "elsewhere",
    shortcut,
    repeat: true,
    needsProject: true,
    run: () => {
      const st = useStore.getState();
      const last = Math.max(0, (st.project?.length ?? 1) - 1);
      const to = editPoint(currentTimelineModel(), st.playback.frame, dir, last);
      if (to === null) return;
      if (st.playback.playing) st.pause();
      st.setFrame(to);
    },
  };
}

/** Repeated nudges of the same clips join one entry (the history's `merge`). */
const NUDGE_MERGE = "timeline.nudge:";
const selectedKeys = () => useStore.getState().selection.keyframes;
function nudgeMerge(clips: readonly ClipBox[]): string {
  const keys = selectedKeys();
  return keys.length
    ? `timeline.keyNudge:${JSON.stringify([...keys].sort())}`
    : NUDGE_MERGE + ids(clips).sort().join();
}

/** Selected keys take precedence over their clips, even with no selected clip.
    An unresolvable key selection must never move its clips instead. */
const nudge =
  (by: number): SelectedEdit["calls"] =>
  (clips, m) => {
    const keys = selectedKeys();
    const key = keys.at(-1);
    if (key !== undefined) {
      const edit = resolveKeyEdit(m, useStore.getState().project?.load.project, key, keys);
      return edit ? moveKeys(edit, edit.pressed.key.frame + by).calls : [];
    }
    const [first, ...rest] = ids(clips);
    return first === undefined ? [] : [nudgeCall(m, first, by, rest)];
  };

/** The selection to the nearest tracks it may all go on (`moveToTrackCall`), one clip or several. */
const toTrack =
  (dir: 1 | -1): SelectedEdit["calls"] =>
  (clips, m) => {
    const [first, ...rest] = ids(clips);
    return first === undefined ? [] : [moveToTrackCall(m, first, dir, rest)];
  };

/** After a split of `clips` (`before` is the model from before it): the later half of each clip it
    cut is selected in the clip's place; a clip the playhead didn't meet stays selected (#683). */
function selectLaterHalves(clips: readonly ClipBox[], before: TimelineModel): void {
  const now = currentTimelineModel();
  const doc = useStore.getState().project?.load.project;
  let selection = getProjectSelection();
  for (const c of clips) {
    const end = now.clips.get(c.id)?.end;
    const half = now.tracks[c.track]?.clips.find((x) => x.from === end && !before.clips.has(x.id));
    if (half) selection = selectionAfterSplit(selection, c.id, half.id, doc);
  }
  setProjectSelection(selection);
}

/**
 * The edits of the selected clips (`selectedEdit`). `repeat`: a held key repeats it. `menu:
 * false`: the palette and its key only, so the Edit menu holds the edits one reaches for there
 * (split, delete, trim to the playhead), not the nudges and track moves (the keyboard twins of a
 * drag). In the menu they are a group of their own, apart from Undo and Redo.
 */
function editCommands(): Command[] {
  const held = {
    repeat: true,
    menu: false,
    merge: nudgeMerge,
    when: (clips: readonly ClipBox[]) => clips.length > 0 || selectedKeys().length > 0,
  } as const;
  return [
    selectedEdit({
      id: "clip.split",
      shortcut: "S",
      titleOf: () => t("command.clip.split"),
      doesOf: () => t("command.clip.split.does"),
      calls: (clips, m) => clips.map((c) => splitCall(m, c.id, playhead())),
      shown: selectLaterHalves,
    }),
    selectedEdit({
      id: "clip.delete",
      shortcut: "Delete",
      titleOf: () => t("command.clip.delete"),
      doesOf: () => t("command.clip.delete.does"),
      calls: (clips) => clips.map((c) => ({ type: "removeClip", payload: { clip: c.id } })),
    }),
    selectedEdit({
      id: "clip.nudgeLeft",
      shortcut: "Alt+ArrowLeft",
      titleOf: () => t("command.clip.nudgeLeft"),
      doesOf: () => t("command.clip.nudgeLeft.does"),
      calls: nudge(-1),
      ...held,
    }),
    selectedEdit({
      id: "clip.nudgeRight",
      shortcut: "Alt+ArrowRight",
      titleOf: () => t("command.clip.nudgeRight"),
      doesOf: () => t("command.clip.nudgeRight.does"),
      calls: nudge(1),
      ...held,
    }),
    selectedEdit({
      id: "clip.nudgeLeft10",
      shortcut: "Alt+Shift+ArrowLeft",
      titleOf: () => t("command.clip.nudgeLeft10"),
      doesOf: () => t("command.clip.nudgeLeft10.does"),
      calls: nudge(-10),
      ...held,
    }),
    selectedEdit({
      id: "clip.nudgeRight10",
      shortcut: "Alt+Shift+ArrowRight",
      titleOf: () => t("command.clip.nudgeRight10"),
      doesOf: () => t("command.clip.nudgeRight10.does"),
      calls: nudge(10),
      ...held,
    }),
    selectedEdit({
      id: "clip.trimStartToPlayhead",
      shortcut: "[",
      titleOf: () => t("command.clip.trimStartToPlayhead"),
      doesOf: () => t("command.clip.trimStartToPlayhead.does"),
      calls: (clips, m) => trimToCalls(m, ids(clips), "start", playhead()),
    }),
    selectedEdit({
      id: "clip.trimEndToPlayhead",
      shortcut: "]",
      titleOf: () => t("command.clip.trimEndToPlayhead"),
      doesOf: () => t("command.clip.trimEndToPlayhead.does"),
      calls: (clips, m) => trimToCalls(m, ids(clips), "end", playhead()),
    }),
    // Task 38: the ripple edits (`model/ripple.ts`), commands rather than a mode (owner answer 5)
    selectedEdit({
      id: "clip.rippleDelete",
      shortcut: "Shift+Delete",
      titleOf: () => t("command.clip.rippleDelete"),
      doesOf: () => t("command.clip.rippleDelete.does"),
      calls: (clips, m) => rippleDeleteCalls(m, ids(clips)),
    }),
    selectedEdit({
      id: "clip.rippleTrimStart",
      shortcut: "Q",
      titleOf: () => t("command.clip.rippleTrimStart"),
      doesOf: () => t("command.clip.rippleTrimStart.does"),
      calls: (clips, m) => rippleTrimCalls(m, ids(clips), "start", playhead()),
    }),
    selectedEdit({
      id: "clip.rippleTrimEnd",
      shortcut: "W",
      titleOf: () => t("command.clip.rippleTrimEnd"),
      doesOf: () => t("command.clip.rippleTrimEnd.does"),
      calls: (clips, m) => rippleTrimCalls(m, ids(clips), "end", playhead()),
    }),
    selectedEdit({
      id: "clip.toPreviousTrack",
      shortcut: "Alt+ArrowUp",
      titleOf: () => t("command.clip.toPreviousTrack"),
      doesOf: () => t("command.clip.toPreviousTrack.does"),
      calls: toTrack(-1),
      menu: false,
    }),
    selectedEdit({
      id: "clip.toNextTrack",
      shortcut: "Alt+ArrowDown",
      titleOf: () => t("command.clip.toNextTrack"),
      doesOf: () => t("command.clip.toNextTrack.does"),
      calls: toTrack(1),
      menu: false,
    }),
  ];
}
