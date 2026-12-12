/**
 * The Timeline's commands, the keyboard's way to every pointer edit (WCAG 2.1.1, ADR 0005):
 *
 * - View: zoom in and out (one Ctrl+wheel notch, at the middle of the time area), zoom to fit the
 *   whole length, and pan sideways a quarter of the time area, through the Timeline's viewport
 *   while it is on screen (`needsPanel: "timeline"`; nothing opens it); and the magnet (N).
 * - Edit, on the selected clips, with or without the panel (a closed panel stays closed): split at
 *   the playhead (S) and delete (Delete), the keys ADR 0005 kept for them; nudge by 1 or 10
 *   frames (Alt+Arrow, Alt+Shift+Arrow); trim the start or the end to the playhead ([ and ]);
 *   move to the previous or next track it may go on (Alt+ArrowUp/Down).
 *
 * The keys come from what ADR 0005's commands leave free: the plain arrows step frames, Ctrl
 * pans the Preview and = and - zoom it, so the Timeline's moves take Alt. Each edit is the
 * geometry's call (`model/edits.ts`, the same answer a drag gets) written as one batch: one
 * history entry, nothing when nothing would change; repeated nudges of the same clips join one.
 */
import type { OperationCall } from "@kinetic/project";
import { t } from "../../../shared/strings/index.js";
import { type Command, registerCommand } from "../../commands/registry.js";
import { applyBatch, endGestureFirst } from "../../history.js";
import type { Text } from "../../look/kit/text.js";
import { NOTCH_ZOOM } from "../../look/kit/viewport-math.js";
import { soloedNow, turnOffSolo } from "../../solo.js";
import { useStore } from "../../store.js";
import { magnetOn, setMagnet } from "./magnet.js";
import { moveToTrackCall, nudgeCall, splitCall, trimToCalls } from "./model/edits.js";
import { moveKeys, resolveKeyEdit } from "./model/key-edits.js";
import type { TimelineModel } from "./model/model.js";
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
  const offs = [...defs, magnet(), soloOff(), ...editCommands()].map((d) => registerCommand(d));
  return () => {
    for (const off of offs) off();
  };
}

const selected = (): readonly string[] => useStore.getState().selection.clips;
const playhead = (): number => useStore.getState().playback.frame;

/** Writes `calls` as one entry; nothing when there are none. */
function write(calls: readonly (OperationCall | null)[], merge?: string): Promise<void> {
  const real = calls.filter((c): c is OperationCall => c !== null);
  if (real.length === 0) return Promise.resolve();
  return applyBatch(real, { by: "you", ...(merge ? { merge } : {}) }).then(() => {});
}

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
 * An edit of the selected clips: needs a project and a selection, not the panel. `repeat`: a held
 * key repeats it. `menu: false`: the palette and its key only, so the Edit menu holds the edits
 * one reaches for there (split, delete, trim to the playhead), not the nudges and track moves
 * (the keyboard twins of a drag). In the menu they are a group of their own, apart from Undo and
 * Redo.
 */
function edit(
  id: string,
  shortcut: string,
  titleOf: () => string,
  doesOf: () => Text<"description">,
  run: (m: TimelineModel, clips: readonly string[]) => Promise<void>,
  o: { repeat?: true; menu?: false } = {},
): Command {
  return {
    id,
    get title() {
      return titleOf();
    },
    get does() {
      return doesOf();
    },
    category: "Edit",
    menuGroup: "clip",
    shortcut,
    ...o,
    needsProject: true,
    when: () =>
      selected().length > 0 ||
      (id.startsWith("clip.nudge") && useStore.getState().selection.keyframes.length > 0),
    run: () => {
      // applyBatch would cancel the gesture after we built calls from its
      // preview. Restore the underlying document before reading frames or values.
      endGestureFirst();
      return run(currentTimelineModel(), selected());
    },
  };
}

/** Repeated nudges of the same clips join one entry (the history's `merge`). */
const NUDGE_MERGE = "timeline.nudge:";

const nudge = (by: number) => (m: TimelineModel, clips: readonly string[]) => {
  const {
    selection: { keyframes },
    project,
  } = useStore.getState();
  const key = keyframes.at(-1);
  if (key !== undefined) {
    const edit = resolveKeyEdit(m, project?.load.project, key, keyframes);
    if (!edit) return Promise.resolve();
    return write(
      moveKeys(edit, edit.pressed.key.frame + by).calls,
      `timeline.keyNudge:${JSON.stringify([...keyframes].sort())}`,
    );
  }
  const [first, ...rest] = clips;
  if (first === undefined) return Promise.resolve();
  return write([nudgeCall(m, first, by, rest)], NUDGE_MERGE + [...clips].sort().join());
};

function editCommands(): Command[] {
  return [
    edit(
      "clip.split",
      "S",
      () => t("command.clip.split"),
      () => t("command.clip.split.does"),
      (m, clips) => write(clips.map((c) => splitCall(m, c, playhead()))),
    ),
    edit(
      "clip.delete",
      "Delete",
      () => t("command.clip.delete"),
      () => t("command.clip.delete.does"),
      (m, clips) =>
        write(
          clips
            .filter((c) => m.clips.has(c))
            .map((clip) => ({ type: "removeClip", payload: { clip } })),
        ),
    ),
    edit(
      "clip.nudgeLeft",
      "Alt+ArrowLeft",
      () => t("command.clip.nudgeLeft"),
      () => t("command.clip.nudgeLeft.does"),
      nudge(-1),
      { repeat: true, menu: false },
    ),
    edit(
      "clip.nudgeRight",
      "Alt+ArrowRight",
      () => t("command.clip.nudgeRight"),
      () => t("command.clip.nudgeRight.does"),
      nudge(1),
      { repeat: true, menu: false },
    ),
    edit(
      "clip.nudgeLeft10",
      "Alt+Shift+ArrowLeft",
      () => t("command.clip.nudgeLeft10"),
      () => t("command.clip.nudgeLeft10.does"),
      nudge(-10),
      { repeat: true, menu: false },
    ),
    edit(
      "clip.nudgeRight10",
      "Alt+Shift+ArrowRight",
      () => t("command.clip.nudgeRight10"),
      () => t("command.clip.nudgeRight10.does"),
      nudge(10),
      { repeat: true, menu: false },
    ),
    edit(
      "clip.trimStartToPlayhead",
      "[",
      () => t("command.clip.trimStartToPlayhead"),
      () => t("command.clip.trimStartToPlayhead.does"),
      (m, clips) => write(trimToCalls(m, clips, "start", playhead())),
    ),
    edit(
      "clip.trimEndToPlayhead",
      "]",
      () => t("command.clip.trimEndToPlayhead"),
      () => t("command.clip.trimEndToPlayhead.does"),
      (m, clips) => write(trimToCalls(m, clips, "end", playhead())),
    ),
    edit(
      "clip.toPreviousTrack",
      "Alt+ArrowUp",
      () => t("command.clip.toPreviousTrack"),
      () => t("command.clip.toPreviousTrack.does"),
      (m, clips) => toTrack(m, clips, -1),
      { menu: false },
    ),
    edit(
      "clip.toNextTrack",
      "Alt+ArrowDown",
      () => t("command.clip.toNextTrack"),
      () => t("command.clip.toNextTrack.does"),
      (m, clips) => toTrack(m, clips, 1),
      { menu: false },
    ),
  ];
}

/** The selection to the nearest tracks it may all go on (`moveToTrackCall`), one clip or several. */
function toTrack(m: TimelineModel, clips: readonly string[], dir: 1 | -1): Promise<void> {
  const [first, ...rest] = clips;
  if (first === undefined) return Promise.resolve();
  return write([moveToTrackCall(m, first, dir, rest)]);
}
