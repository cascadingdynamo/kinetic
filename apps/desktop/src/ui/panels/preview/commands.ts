/**
 * The playback and preview-view commands. Registered once for the app; each shows in the
 * Playback or View menu, in Ctrl+K, in the shortcut list and in its transport button's tooltip.
 */
import { coreSetting, PREVIEW_MUTED_ID } from "../../../shared/settings/core.js";
import { t } from "../../../shared/strings/index.js";
import { type Command, registerCommand, runBy } from "../../commands/registry.js";
import { valueMergeKey } from "../../editing/edit-value.js";
import { applyBatch, gestureInProgress } from "../../history.js";
import type { Text } from "../../look/kit/text.js";
import { saveSetting } from "../../settings/feedback.js";
import { getValue } from "../../settings/registry.js";
import { soloTracks } from "../../solo.js";
import { canPlay, setPlayRangeSource, useStore } from "../../store.js";
import { requestValue } from "../../values/index.js";
import { activeRange, followFrameRate, playRangeCommands } from "../play-range.js";
import { defineFrameValues, PLAYHEAD } from "./frame-kind.js";
import { handleCalls, previewTarget, resolveTarget } from "./handle-edit.js";
import {
  canRetryPreview,
  getPreviewGeometry,
  getPreviewUi,
  type PreviewGeometry,
  retryPreview,
  setPreviewFull,
} from "./playback.js";
import { registerSafeZoneCommands } from "./safe-zones.js";
import { previewViewport, VIEWPORT_MOVES } from "./viewport-handle.js";

const s = () => useStore.getState();
const last = () => Math.max(0, (s().project?.length ?? 1) - 1);

/** Steps by `by` frames; stepping pauses playback first, as in other editors. */
function step(by: number): void {
  const st = s();
  if (st.playback.playing) st.pause();
  st.setFrame(s().playback.frame + by);
}

function second(): number {
  return Math.max(1, Math.round(s().project?.fps ?? 30));
}

/** Play or Pause; where Play starts (outside the play range, from the end) is the store's one
    rule, `playStartFrame`, shared with the shuttle keys. */
export function togglePlayback(): void {
  s().togglePlay();
}

/** Checks names one clip. The palette retries every clip the Preview stopped. */
export function retryDisabled(clip?: string | null): boolean {
  return runBy() === undefined && retryPreview(clip);
}

export function registerPlaybackCommands(): () => void {
  // The playhead G asks for (its home, the Preview's frame number, registers when it mounts).
  const offValues = defineFrameValues();
  const defs: Command[] = [
    {
      id: "render.retryDisabled",
      get title() {
        return t("command.render.retryDisabled");
      },
      get does() {
        return t("command.render.retryDisabled.does");
      },
      category: "Playback",
      menu: false,
      when: () => canRetryPreview(),
      run: () => {
        retryDisabled();
      },
    },
    {
      id: "playback.toggle",
      get title() {
        return t("command.playback.toggle");
      },
      get does() {
        return t("command.playback.toggle.does");
      },
      category: "Playback",
      whileReviewing: "elsewhere",
      shortcut: "Space",
      // a project 0 frames long (no clips, its length matching the final clip) has nothing to
      // play; Pause is never held back (the store pauses when the length drops to 0 anyway)
      unavailable: () =>
        s().project?.load?.recovery?.unknown === 2
          ? t("preview.play.paused")
          : s().project && !canPlay(s()) && !s().playback.playing
            ? t("preview.play.empty")
            : undefined,
      run: togglePlayback,
    },
    {
      id: "playback.stepBack",
      get title() {
        return t("command.playback.stepBack");
      },
      get does() {
        return t("command.playback.stepBack.does");
      },
      category: "Playback",
      whileReviewing: "elsewhere",
      shortcut: "ArrowLeft",
      repeat: true,
      run: () => step(-1),
    },
    {
      id: "playback.stepForward",
      get title() {
        return t("command.playback.stepForward");
      },
      get does() {
        return t("command.playback.stepForward.does");
      },
      category: "Playback",
      whileReviewing: "elsewhere",
      shortcut: "ArrowRight",
      repeat: true,
      run: () => step(1),
    },
    {
      id: "playback.stepBackSecond",
      get title() {
        return t("command.playback.stepBackSecond");
      },
      get does() {
        return t("command.playback.stepBackSecond.does");
      },
      category: "Playback",
      whileReviewing: "elsewhere",
      shortcut: "Shift+ArrowLeft",
      repeat: true,
      run: () => step(-second()),
    },
    {
      id: "playback.stepForwardSecond",
      get title() {
        return t("command.playback.stepForwardSecond");
      },
      get does() {
        return t("command.playback.stepForwardSecond.does");
      },
      category: "Playback",
      whileReviewing: "elsewhere",
      shortcut: "Shift+ArrowRight",
      repeat: true,
      run: () => step(second()),
    },
    {
      id: "playback.start",
      get title() {
        return t("command.playback.start");
      },
      get does() {
        return t("command.playback.start.does");
      },
      category: "Playback",
      whileReviewing: "elsewhere",
      shortcut: "Home",
      run: () => s().setFrame(0),
    },
    {
      id: "playback.end",
      get title() {
        return t("command.playback.end");
      },
      get does() {
        return t("command.playback.end.does");
      },
      category: "Playback",
      whileReviewing: "elsewhere",
      shortcut: "End",
      run: () => s().setFrame(last()),
    },
    {
      id: "playback.shuttleBack",
      get title() {
        return t("command.playback.shuttleBack");
      },
      get does() {
        return t("command.playback.shuttleBack.does");
      },
      category: "Playback",
      whileReviewing: "elsewhere",
      shortcut: "J",
      run: () => s().shuttle(-1),
    },
    {
      id: "playback.shuttleStop",
      get title() {
        return t("command.playback.shuttleStop");
      },
      get does() {
        return t("command.playback.shuttleStop.does");
      },
      category: "Playback",
      whileReviewing: "elsewhere",
      shortcut: "K",
      run: () => s().shuttle(0),
    },
    {
      id: "playback.shuttleForward",
      get title() {
        return t("command.playback.shuttleForward");
      },
      get does() {
        return t("command.playback.shuttleForward.does");
      },
      category: "Playback",
      whileReviewing: "elsewhere",
      shortcut: "L",
      run: () => s().shuttle(1),
    },
    {
      id: "playback.goTo",
      get title() {
        return t("command.playback.goTo");
      },
      get does() {
        return t("command.playback.goTo.does");
      },
      category: "Playback",
      shortcut: "G",
      asks: PLAYHEAD,
      // Asks for the playhead: the Preview's frame number when it is on screen, else the palette
      // (always the palette when run from it). Paused first, so either one edits a playhead that
      // holds still.
      run: () => {
        const st = s();
        if (st.playback.playing) st.pause();
        requestValue<number>(PLAYHEAD, {
          title: t("command.playback.goTo"),
          apply: (frame) => {
            if (s().playback.playing) s().pause();
            s().setFrame(frame);
          },
        });
      },
    },
    {
      id: "playback.stopAndReturn",
      get title() {
        return t("command.playback.stopAndReturn");
      },
      get does() {
        return t("command.playback.stopAndReturn.does");
      },
      category: "Playback",
      whileReviewing: "elsewhere",
      shortcut: "Enter",
      run: () => s().stopAndReturn(),
    },
    {
      id: "playback.loop",
      get title() {
        return t("command.playback.loop");
      },
      category: "Playback",
      whileReviewing: "elsewhere",
      shortcut: "Shift+L",
      checked: () => s().playback.loop,
      run: () => s().setLoop(!s().playback.loop),
    },
    {
      // no key: beside J, K, L, I and O, editors use M to add a marker
      id: "playback.mute",
      get title() {
        return t("command.playback.mute");
      },
      get does() {
        return t("command.playback.mute.does");
      },
      category: "Playback",
      keywords: ["unmute", "audio", "volume"],
      whileReviewing: "elsewhere",
      checked: () => getValue(PREVIEW_MUTED_ID) === true,
      run: async () => {
        await saveSetting(
          coreSetting(PREVIEW_MUTED_ID, "boolean"),
          getValue(PREVIEW_MUTED_ID) !== true,
        );
      },
    },
    {
      id: "view.previewFullscreen",
      get title() {
        return t("command.view.previewFullscreen");
      },
      get does() {
        return t("command.view.previewFullscreen.does");
      },
      category: "View",
      shortcut: "F",
      run: () => setPreviewFull(!getPreviewUi().full),
    },
    {
      id: "view.exitPreviewFullscreen",
      get title() {
        return t("command.view.exitPreviewFullscreen");
      },
      get does() {
        return t("command.view.exitPreviewFullscreen.does");
      },
      category: "View",
      shortcut: "Escape",
      // Esc in an open dialog closes the dialog instead.
      when: () => getPreviewUi().full && document.querySelector("dialog[open]") === null,
      run: () => setPreviewFull(false),
    },
    {
      id: "view.zoomFit",
      get title() {
        return t("command.view.zoomFit");
      },
      get does() {
        return t("command.view.zoomFit.does");
      },
      category: "View",
      whileReviewing: "elsewhere",
      run: () => s().setZoom("fit"),
    },
    {
      id: "view.zoom100",
      get title() {
        return t("command.view.zoom100");
      },
      get does() {
        return t("command.view.zoom100.does");
      },
      category: "View",
      whileReviewing: "elsewhere",
      run: () => s().setZoom(1),
    },
    ...viewportCommands(),
    ...playRangeCommands(),
    ...nudgeCommands(),
  ];
  const offs = defs.map((d) => registerCommand(withProject(d)));
  const offSafeZones = registerSafeZoneCommands();
  // playback starts inside the play range (Play, the shuttle keys, Loop: `playStartFrame`)
  const offRange = setPlayRangeSource(activeRange);
  const offRate = followFrameRate();
  return () => {
    offRate();
    offRange();
    offSafeZones();
    for (const off of offs) off();
    offValues();
  };
}

/**
 * Zoom In and Out (one Ctrl+wheel notch, at the centre) and keyboard pan (a quarter of the
 * panel, Shift a whole one; WCAG 2.1.1 and 2.5.7: everything a drag or the wheel does), through
 * the Preview's viewport while it is on screen (`needsPanel: "preview"`). Keys: = and - zoom (free; Ctrl+= is left to the
 * system's sense of page zoom), Ctrl+arrows pan (the bare arrows step frames, Alt is never used).
 * The whole-panel steps stay out of the menu (the palette and the shortcut list have them).
 */
function viewportCommands(): Command[] {
  const def = (
    id: keyof typeof VIEWPORT_MOVES,
    title: () => string,
    does: () => Text<"description">,
    shortcut: string,
    inMenu = true,
    altShortcuts: readonly string[] = [],
  ): Command => ({
    id,
    get title() {
      return title();
    },
    get does() {
      return does();
    },
    category: "View",
    whileReviewing: "elsewhere",
    shortcut,
    ...(altShortcuts.length ? { altShortcuts } : {}),
    repeat: true,
    ...(inMenu ? {} : { menu: false as const }),
    // Not on screen (closed, or a background tab): its key does nothing, the palette shows it
    // dimmed with the reason, and nothing opens the Preview. The viewport is only the bridge to
    // the hook.
    needsPanel: "preview",
    run: () => {
      const v = previewViewport();
      if (v) VIEWPORT_MOVES[id](v);
    },
  });
  return [
    def(
      "view.zoomIn",
      () => t("command.view.zoomIn"),
      () => t("command.view.zoomIn.does"),
      "=",
      true,
      ["+"], // + on the main row (Shift+=) and the number pad's +: both type "+"
    ),
    def(
      "view.zoomOut",
      () => t("command.view.zoomOut"),
      () => t("command.view.zoomOut.does"),
      "-",
    ),
    def(
      "view.panLeft",
      () => t("command.view.panLeft"),
      () => t("command.view.panLeft.does"),
      "Ctrl+ArrowLeft",
    ),
    def(
      "view.panRight",
      () => t("command.view.panRight"),
      () => t("command.view.panRight.does"),
      "Ctrl+ArrowRight",
    ),
    def(
      "view.panUp",
      () => t("command.view.panUp"),
      () => t("command.view.panUp.does"),
      "Ctrl+ArrowUp",
    ),
    def(
      "view.panDown",
      () => t("command.view.panDown"),
      () => t("command.view.panDown.does"),
      "Ctrl+ArrowDown",
    ),
    def(
      "view.panLeftPage",
      () => t("command.view.panLeftPage"),
      () => t("command.view.panLeftPage.does"),
      "Ctrl+Shift+ArrowLeft",
      false,
    ),
    def(
      "view.panRightPage",
      () => t("command.view.panRightPage"),
      () => t("command.view.panRightPage.does"),
      "Ctrl+Shift+ArrowRight",
      false,
    ),
    def(
      "view.panUpPage",
      () => t("command.view.panUpPage"),
      () => t("command.view.panUpPage.does"),
      "Ctrl+Shift+ArrowUp",
      false,
    ),
    def(
      "view.panDownPage",
      () => t("command.view.panDownPage"),
      () => t("command.view.panDownPage.does"),
      "Ctrl+Shift+ArrowDown",
      false,
    ),
  ];
}

/** Every preview command acts on the open project's video (`needsProject`, #174). */
function withProject(c: Command): Command {
  // keep `title` and `does` getters: they read the language when shown
  return Object.defineProperties(
    {},
    {
      ...Object.getOwnPropertyDescriptors(c),
      needsProject: { value: true, enumerable: true },
    },
  ) as Command;
}

/** Alt+arrows inside Preview shift the drawn clip by a project pixel at any zoom. */
function nudgeCommands(): Command[] {
  // History shows a new load synchronously. Only that load may reuse the nudged
  // transform while its bitmap is pending. Any other edit or rollback replaces it.
  const pending = new WeakMap<object, { geometry: PreviewGeometry; solo: readonly string[] }>();
  function currentTarget() {
    if (gestureInProgress()) return null;
    const { project, playback, selection } = s();
    if (!project || selection.clips.length !== 1) return null;
    if (getPreviewGeometry()) return previewTarget();
    const next = pending.get(project.load);
    if (
      !next ||
      project.load.readOnly ||
      playback.playing ||
      getPreviewUi().error !== null ||
      next.solo !== soloTracks()
    )
      return null;
    return resolveTarget(project.load.project, selection.clips, playback.frame, next.geometry);
  }

  return (
    [
      [
        "Left",
        "x",
        -1,
        () => t("command.preview.nudgeLeft"),
        () => t("command.preview.nudgeLeft.does"),
      ],
      [
        "Right",
        "x",
        1,
        () => t("command.preview.nudgeRight"),
        () => t("command.preview.nudgeRight.does"),
      ],
      ["Up", "y", -1, () => t("command.preview.nudgeUp"), () => t("command.preview.nudgeUp.does")],
      [
        "Down",
        "y",
        1,
        () => t("command.preview.nudgeDown"),
        () => t("command.preview.nudgeDown.does"),
      ],
    ] as const
  ).map(([direction, axis, step, title, description]) => ({
    id: `preview.nudge${direction}`,
    get title() {
      return title();
    },
    get does() {
      return description();
    },
    category: "Edit",
    needsPanel: "preview",
    panelShortcut: true,
    shortcut: `Alt+Arrow${direction}`,
    repeat: true,
    menu: false,
    when: () => currentTarget() !== null,
    async run() {
      const target = currentTarget();
      if (!target) return;
      const change = { [axis]: target.transform[axis] + step };
      const calls = handleCalls(target, change);
      if (!calls.length) return;
      const before = s().project?.load;
      const solo = soloTracks();
      const written = applyBatch(calls, {
        by: runBy() ?? "you",
        merge: valueMergeKey(`preview:${target.clip.id}:${axis}`, calls),
      });
      const load = s().project?.load;
      if (load && load !== before) {
        const { frame, clipId, transform, bounds } = target;
        pending.set(load, {
          solo,
          geometry: { frame, clips: [{ clipId, transform: { ...transform, ...change }, bounds }] },
        });
      }
      await written;
    },
  }));
}
