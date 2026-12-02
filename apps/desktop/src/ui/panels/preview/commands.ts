/**
 * The playback and preview-view commands. Registered once for the app; each shows in the
 * Playback or View menu, in Ctrl+K, in the shortcut list and in its transport button's tooltip.
 */
import { type Command, registerCommand } from "../../commands/registry.js";
import { type SafeArea, useStore } from "../../store.js";
import { safeAreasApply, videoSizeOf } from "./format.js";
import { requestFrameEdit } from "./frame-edit.js";
import { getPreviewUi, setPreviewFull } from "./playback.js";
import { SAFE_AREAS } from "./SafeArea.js";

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

export function toggleSafeArea(area: Exclude<SafeArea, "none">): void {
  s().setSafeArea(s().view.safeArea === area ? "none" : area);
}

export function registerPlaybackCommands(): () => void {
  const defs: Command[] = [
    {
      id: "playback.toggle",
      title: "Play / pause",
      category: "Playback",
      shortcut: "Space",
      run: togglePlayback,
    },
    {
      id: "playback.stepBack",
      title: "Back one frame",
      category: "Playback",
      shortcut: "ArrowLeft",
      repeat: true,
      run: () => step(-1),
    },
    {
      id: "playback.stepForward",
      title: "Forward one frame",
      category: "Playback",
      shortcut: "ArrowRight",
      repeat: true,
      run: () => step(1),
    },
    {
      id: "playback.stepBackSecond",
      title: "Back one second",
      category: "Playback",
      shortcut: "Shift+ArrowLeft",
      repeat: true,
      run: () => step(-second()),
    },
    {
      id: "playback.stepForwardSecond",
      title: "Forward one second",
      category: "Playback",
      shortcut: "Shift+ArrowRight",
      repeat: true,
      run: () => step(second()),
    },
    {
      id: "playback.start",
      title: "Go to start",
      category: "Playback",
      shortcut: "Home",
      run: () => s().setFrame(0),
    },
    {
      id: "playback.end",
      title: "Go to end",
      category: "Playback",
      shortcut: "End",
      run: () => s().setFrame(last()),
    },
    {
      id: "playback.shuttleBack",
      title: "Play backwards (again: faster)",
      category: "Playback",
      shortcut: "J",
      run: () => s().shuttle(-1),
    },
    {
      id: "playback.shuttleStop",
      title: "Stop",
      category: "Playback",
      shortcut: "K",
      run: () => s().shuttle(0),
    },
    {
      id: "playback.shuttleForward",
      title: "Play forwards (again: faster)",
      category: "Playback",
      shortcut: "L",
      run: () => s().shuttle(1),
    },
    {
      id: "playback.goTo",
      title: "Go to frame…",
      category: "Playback",
      shortcut: "G",
      run: () => {
        requestFrameEdit();
      },
    },
    {
      id: "playback.stopAndReturn",
      title: "Stop and go back to where play started",
      category: "Playback",
      shortcut: "Enter",
      run: () => s().stopAndReturn(),
    },
    {
      id: "playback.loop",
      title: "Loop playback",
      category: "Playback",
      shortcut: "Shift+L",
      run: () => s().setLoop(!s().playback.loop),
    },
    {
      id: "view.previewFullscreen",
      title: "Preview full screen",
      category: "View",
      shortcut: "F",
      run: () => setPreviewFull(!getPreviewUi().full),
    },
    {
      id: "view.exitPreviewFullscreen",
      title: "Leave preview full screen",
      category: "View",
      shortcut: "Escape",
      // Esc in an open dialog closes the dialog instead.
      when: () => getPreviewUi().full && document.querySelector("dialog[open]") === null,
      run: () => setPreviewFull(false),
    },
    {
      id: "view.zoomFit",
      title: "Zoom preview to fit",
      category: "View",
      run: () => s().setZoom("fit"),
    },
    {
      id: "view.zoom100",
      title: "Zoom preview to 100%",
      category: "View",
      run: () => s().setZoom(1),
    },
    ...SAFE_AREAS.map(
      (a): Command => ({
        id: `view.safeArea.${a.id}`,
        title: `${a.name} safe area`,
        category: "View",
        when: () => {
          const { width, height } = videoSizeOf(s().project?.load.project);
          return safeAreasApply(width, height);
        },
        run: () => toggleSafeArea(a.id),
      }),
    ),
  ];
  const offs = defs.map((d) => registerCommand(withProject(d)));
  return () => {
    for (const off of offs) off();
  };
}

/** Every preview command needs an open project. */
function withProject(c: Command): Command {
  const when = c.when;
  return { ...c, when: () => hasProject() && (when ? when() : true) };
}
