/**
 * Add Text (T; the Add menu, the Timeline's + and its empty state): a text clip at the playhead,
 * on the track `landingTrack` picks or a new one on top, as one entry. Its starting values are
 * written into the clip, so a later default never changes an old project. A project without a font
 * gets the starter font first (`project.copyStarterFont`); Undo takes back the clip and what came
 * with it but leaves that file, which the next Add Text uses again. Afterwards the clip is the
 * selection and, with the Inspector on screen, its words are ready to type over.
 */
import { createOperationContext, type OperationCall } from "@kinetic/project";
import type { StarterFontAnswer } from "../../../shared/bridge.js";
import { replaceSelection } from "../../../shared/selection.js";
import { t } from "../../../shared/strings/index.js";
import type { Command } from "../../commands/registry.js";
import { applyBatch, endGestureFirst } from "../../history.js";
import { getProjectSelection, setProjectSelection } from "../../selection.js";
import { useStore } from "../../store.js";
import { videoSizeOf } from "../../video-size.js";
import { carryWindow } from "../../window-scope.js";
import { askTextFocus } from "../inspector/text-focus.js";
import { isOnScreen } from "../on-screen.js";
import { sayClipAdded } from "./clip-added.js";
import { landingTrack } from "./model/landing.js";
import type { TimelineModel } from "./model/model.js";
import { currentTimelineModel } from "./use-model.js";
import { timelineViewport } from "./viewport-handle.js";

const SECONDS = 5;

/** The project's first font asset's id. */
function firstFont(doc: unknown): string | undefined {
  const assets = (doc as { assets?: unknown } | null)?.assets;
  if (!Array.isArray(assets)) return undefined;
  return assets.find((a) => a?.type === "font" && typeof a.id === "string")?.id;
}

/** "Track 3" for a third track, or the next number no track is named by. */
function newTrackName(m: TimelineModel): string {
  const names = new Set(m.tracks.map((x) => x.name));
  for (let n = m.tracks.length + 1; ; n++) {
    const name = t("timeline.track.new", { n });
    if (!names.has(name)) return name;
  }
}

function fontFix(problem: Extract<StarterFontAnswer, { problem: string }>["problem"]) {
  switch (problem) {
    case "diskFull":
      return t("timeline.font.diskFull.fix");
    case "readOnly":
      return t("timeline.font.readOnly.fix");
    case "notFolder":
      return t("timeline.font.notFolder.fix");
    default:
      return t("timeline.font.failed.fix");
  }
}

async function addText(): Promise<void> {
  endGestureFirst();
  const asked = useStore.getState();
  const opened = asked.project;
  if (!opened) return;
  const from = asked.playback.frame;
  const focused = getProjectSelection().track;
  const askedIn = carryWindow();

  let copied: string | undefined;
  // a read-only project gets no file: the change below is refused, and says why
  if (
    firstFont(opened.load.project) === undefined &&
    !opened.load.readOnly &&
    opened.sessionId !== undefined
  ) {
    const r = await window.kinetic.project
      .copyStarterFont(opened.sessionId)
      .catch((): StarterFontAnswer => ({ problem: "failed" }));
    if (useStore.getState().project?.sessionId !== opened.sessionId) return;
    if ("problem" in r) {
      if (r.problem === "closed") return;
      const words = { what: t("timeline.font.what"), fix: fontFix(r.problem) };
      askedIn(() => useStore.getState().toast(t("app.error.toast", words), "bad"));
      return;
    }
    copied = r.path;
  }

  // the document as it is now: it may have changed during the copy
  const project = useStore.getState().project;
  if (!project) return;
  const m = currentTimelineModel();
  const { newId } = createOperationContext();
  const calls: OperationCall[] = [];
  let font = firstFont(project.load.project);
  if (font === undefined && copied !== undefined) {
    font = newId("a");
    calls.push({ type: "addAsset", payload: { asset: { id: font, type: "font", path: copied } } });
  }
  const duration = Math.max(1, Math.round(SECONDS * project.fps));
  let track = landingTrack(m, { kind: "visual", from, length: duration, focused });
  if (track === null) {
    track = newId("t");
    const added = { id: track, name: newTrackName(m), kind: "visual", clips: [] };
    calls.push({ type: "addTrack", payload: { track: added } });
  }
  const { width, height } = videoSizeOf(project.load.project);
  const id = newId("c");
  const props = {
    text: t("timeline.text.start"),
    ...(font === undefined ? {} : { font }),
    size: Math.max(1, Math.round(Math.min(width, height) / 12)),
    maxWidth: Math.round(width * 0.8),
  };
  calls.push({
    type: "addClip",
    payload: { track, clip: { id, component: "Text", from, duration, props } },
  });

  const written = applyBatch(calls, { by: "you", label: "command.clip.addText" });
  // shown at once, except behind an Undo still being saved: then once it is written
  if (!currentTimelineModel().clips.has(id)) await written;
  const after = currentTimelineModel();
  const box = after.clips.get(id);
  if (!box) return;
  if (isOnScreen("inspector"))
    askTextFocus(id, ["props", "text"], () => timelineViewport()?.focusClip?.(id) ?? false);
  setProjectSelection(replaceSelection({ clips: [id] }));
  if (await written) sayClipAdded(box.name, after.tracks[box.track]?.name ?? track);
}

export function addTextCommand(): Command {
  return {
    id: "clip.addText",
    get title() {
      return t("command.clip.addText");
    },
    get does() {
      return t("command.clip.addText.does");
    },
    category: "Add",
    shortcut: "T",
    needsProject: true,
    run: addText,
  };
}
