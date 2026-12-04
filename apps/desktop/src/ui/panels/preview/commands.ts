/**
 * The playback and preview-view commands. Registered once for the app; each shows in the
 * Playback or View menu, in Ctrl+K, in the shortcut list and in its transport button's tooltip.
 */
import { t } from "../../../shared/strings/index.js";
import { type Command, registerCommand } from "../../commands/registry.js";
import { NOTCH_ZOOM } from "../../look/kit/viewport-math.js";
import { useStore } from "../../store.js";
import { requestValue } from "../../values/index.js";
import { defineFrameValues, PLAYHEAD } from "./frame-kind.js";
import { getPreviewUi, setPreviewFull } from "./playback.js";
import { registerSafeZoneCommands } from "./safe-zones.js";
import { type PreviewViewport, previewViewport } from "./viewport-handle.js";

const s = () => useStore.getState();
const hasProject = () => s().project !== null;
const last = () => Math.max(0, (s().project?.durationFrames ?? 1) - 1);

/** Steps by `by` frames; stepping pauses playback first, as in other editors. */
function step(by: number): void {
  const st = s();
  if (st.playback.playing) st.pause();
  st.setFrame(s().playback.frame + by);
}

function second(): number {
  return Math.max(1, Math.round(s().project?.fps ?? 30));
}

export function togglePlayback(): void {
  const st = s();
  // Play from the end starts again from the beginning (unless looping, which wraps anyway).
  if (!st.playback.playing && !st.playback.loop && st.playback.frame >= last()) st.setFrame(0);
  st.togglePlay();
}

export function registerPlaybackCommands(): () => void {
  // The playhead G asks for (its home, the Preview's frame number, registers when it mounts).
  const offValues = defineFrameValues();
  const defs: Command[] = [
    {
      id: "playback.toggle",
      get title() {
        return t("command.playback.toggle");
      },
      category: "Playback",
      shortcut: "Space",
      run: togglePlayback,
    },
    {
      id: "playback.stepBack",
      get title() {
        return t("command.playback.stepBack");
      },
      category: "Playback",
      shortcut: "ArrowLeft",
      repeat: true,
      run: () => step(-1),
    },
    {
      id: "playback.stepForward",
      get title() {
        return t("command.playback.stepForward");
      },
      category: "Playback",
      shortcut: "ArrowRight",
      repeat: true,
      run: () => step(1),
    },
    {
      id: "playback.stepBackSecond",
      get title() {
        return t("command.playback.stepBackSecond");
      },
      category: "Playback",
      shortcut: "Shift+ArrowLeft",
      repeat: true,
      run: () => step(-second()),
    },
    {
      id: "playback.stepForwardSecond",
      get title() {
        return t("command.playback.stepForwardSecond");
      },
      category: "Playback",
      shortcut: "Shift+ArrowRight",
      repeat: true,
      run: () => step(second()),
    },
    {
      id: "playback.start",
      get title() {
        return t("command.playback.start");
      },
      category: "Playback",
      shortcut: "Home",
      run: () => s().setFrame(0),
    },
    {
      id: "playback.end",
      get title() {
        return t("command.playback.end");
      },
      category: "Playback",
      shortcut: "End",
      run: () => s().setFrame(last()),
    },
    {
      id: "playback.shuttleBack",
      get title() {
        return t("command.playback.shuttleBack");
      },
      category: "Playback",
      shortcut: "J",
      run: () => s().shuttle(-1),
    },
    {
      id: "playback.shuttleStop",
      get title() {
        return t("command.playback.shuttleStop");
      },
      category: "Playback",
      shortcut: "K",
      run: () => s().shuttle(0),
    },
    {
      id: "playback.shuttleForward",
      get title() {
        return t("command.playback.shuttleForward");
      },
      category: "Playback",
      shortcut: "L",
      run: () => s().shuttle(1),
    },
    {
      id: "playback.goTo",
      get title() {
        return t("command.playback.goTo");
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
      category: "Playback",
      shortcut: "Enter",
      run: () => s().stopAndReturn(),
    },
    {
      id: "playback.loop",
      get title() {
        return t("command.playback.loop");
      },
      category: "Playback",
      shortcut: "Shift+L",
      checked: () => s().playback.loop,
      run: () => s().setLoop(!s().playback.loop),
    },
    {
      id: "view.previewFullscreen",
      get title() {
        return t("command.view.previewFullscreen");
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
      category: "View",
      run: () => s().setZoom("fit"),
    },
    {
      id: "view.zoom100",
      get title() {
        return t("command.view.zoom100");
      },
      category: "View",
      run: () => s().setZoom(1),
    },
    ...viewportCommands(),
  ];
  const offs = defs.map((d) => registerCommand(withProject(d)));
  const offSafeZones = registerSafeZoneCommands();
  return () => {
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
    id: string,
    title: () => string,
    shortcut: string,
    run: (v: PreviewViewport) => void,
    inMenu = true,
    altShortcuts: readonly string[] = [],
  ): Command => ({
    id,
    get title() {
      return title();
    },
    category: "View",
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
      if (v) run(v);
    },
  });
  const pan = (fx: number, fy: number) => (v: PreviewViewport) => v.stepBy(fx, fy);
  const q = 0.25;
  return [
    def(
      "view.zoomIn",
      () => t("command.view.zoomIn"),
      "=",
      (v) => v.zoomBy(NOTCH_ZOOM),
      true,
      ["+"], // + on the main row (Shift+=) and the number pad's +: both type "+"
    ),
    def(
      "view.zoomOut",
      () => t("command.view.zoomOut"),
      "-",
      (v) => v.zoomBy(1 / NOTCH_ZOOM),
    ),
    def("view.panLeft", () => t("command.view.panLeft"), "Ctrl+ArrowLeft", pan(-q, 0)),
    def("view.panRight", () => t("command.view.panRight"), "Ctrl+ArrowRight", pan(q, 0)),
    def("view.panUp", () => t("command.view.panUp"), "Ctrl+ArrowUp", pan(0, -q)),
    def("view.panDown", () => t("command.view.panDown"), "Ctrl+ArrowDown", pan(0, q)),
    def(
      "view.panLeftPage",
      () => t("command.view.panLeftPage"),
      "Ctrl+Shift+ArrowLeft",
      pan(-1, 0),
      false,
    ),
    def(
      "view.panRightPage",
      () => t("command.view.panRightPage"),
      "Ctrl+Shift+ArrowRight",
      pan(1, 0),
      false,
    ),
    def(
      "view.panUpPage",
      () => t("command.view.panUpPage"),
      "Ctrl+Shift+ArrowUp",
      pan(0, -1),
      false,
    ),
    def(
      "view.panDownPage",
      () => t("command.view.panDownPage"),
      "Ctrl+Shift+ArrowDown",
      pan(0, 1),
      false,
    ),
  ];
}

/** Every preview command needs an open project. */
function withProject(c: Command): Command {
  const when = c.when;
  return { ...c, when: () => hasProject() && (when ? when() : true) };
}
