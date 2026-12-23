/** Save Frame as Picture… (#47): the frame the Preview shows as a PNG, in the place picked in the
    system's save dialog (main/app-frame.ts). It asks, remembers and words its failures as a video
    export does. */
import type { ExportProblem } from "../../shared/exports.js";
import type { FrameAnswer } from "../../shared/frames.js";
import { t, userText } from "../../shared/strings/index.js";
import { type Command, commandStatesChanged } from "../commands/registry.js";
import { confirmReplace, onceSaved } from "../export-job.js";
import { appendOutput } from "../output/log.js";
import { soloTracks } from "../solo.js";
import { useStore } from "../store.js";
import { nameWords, problemWords } from "./export-words.js";

let saving = false;
/** The toast of a saved frame. */
const SAVED = "frame.saved";

export const saveFrameCommand = (): Command => ({
  id: "file.saveFrame",
  get title() {
    return t("command.file.saveFrame");
  },
  get does() {
    return t("command.file.saveFrame.does");
  },
  category: "File",
  keywords: ["export frame", "screenshot", "still", "png", "picture"],
  opens: true,
  needsProject: true,
  unavailable: () => {
    if (saving) return t("frame.running");
    return useStore.getState().project?.length === 0 ? t("export.empty") : undefined;
  },
  run: saveFrame,
});

async function saveFrame(): Promise<void> {
  const { project, playback } = useStore.getState();
  const sessionId = project?.sessionId;
  if (saving || sessionId === undefined) return;
  const { frames } = window.kinetic;
  // as they are at the press: playback and the user go on meanwhile
  const ask = { sessionId, frame: playback.frame, solo: soloTracks() };
  busy(true);
  try {
    let answer: FrameAnswer = await onceSaved(() =>
      frames.save({ ...ask, title: t("frame.dialog.title") }),
    );
    while ("exists" in answer && answer.exists)
      answer = await frames.replace(await confirmReplace(answer.name));
    tell(answer);
  } catch (error) {
    fail({ code: "export.failed", message: String(error) });
  } finally {
    busy(false);
  }
}

function busy(on: boolean) {
  saving = on;
  commandStatesChanged();
}

function tell(answer: FrameAnswer) {
  if ("problem" in answer) return fail(answer.problem);
  if (!answer.ok) return;
  const { id, failedClips: count } = answer;
  const name = userText(answer.name);
  const action = { label: t("export.show"), run: () => void show(id) };
  const { toast, toasts, dismissToast } = useStore.getState();
  // main shows the picture saved last only
  for (const old of toasts) if (old.key === SAVED) dismissToast(old.id);
  if (count > 0) toast(t("frame.done.clips", { name, count }), "warn", [action], SAVED);
  else toast(t("frame.done", { name }), "ok", [action], SAVED);
}

/** Main's own `message`, in English, goes to Output. */
function fail({ code, message }: ExportProblem) {
  appendOutput({ level: "error", source: "Save Frame", text: message });
  const { what, fix } =
    code === "export.failed"
      ? { what: t("frame.failed"), fix: t("frame.failed.fix") }
      : (nameWords(code) ?? problemWords(code));
  useStore.getState().toast(t("app.error.toast", { what, fix: fix ?? "" }), "bad");
}

async function show(id: number) {
  const answer = await window.kinetic.frames.show(id).catch(() => "gone" as const);
  if (answer === "ok") return;
  const words = { what: t("frame.gone"), fix: t("frame.gone.fix") };
  useStore.getState().toast(t("app.error.toast", words), "bad");
}
