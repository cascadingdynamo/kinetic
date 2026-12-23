/** Save Frame as Picture… and Copy Frame as Picture (#47): the frame the Preview shows as a PNG, in
    the place picked in the system's save dialog or on the clipboard (main/app-frame.ts). They ask,
    remember and word their failures as a video export does. */
import type { ExportProblem } from "../../shared/exports.js";
import type { FrameAnswer, FrameAsk } from "../../shared/frames.js";
import { t, userText } from "../../shared/strings/index.js";
import { type Command, commandStatesChanged } from "../commands/registry.js";
import { confirmReplace, onceSaved } from "../export-job.js";
import { appendOutput } from "../output/log.js";
import { soloTracks } from "../solo.js";
import { useStore } from "../store.js";
import { nameWords, problemWords } from "./export-words.js";

let drawing = false;

const ofTheFrame = {
  category: "File",
  needsProject: true,
  unavailable: () => {
    if (drawing) return t("frame.running");
    return useStore.getState().project?.length === 0 ? t("export.empty") : undefined;
  },
} as const;

export const saveFrameCommand = (): Command => ({
  id: "file.saveFrame",
  get title() {
    return t("command.file.saveFrame");
  },
  get does() {
    return t("command.file.saveFrame.does");
  },
  ...ofTheFrame,
  keywords: ["export frame", "screenshot", "still", "png", "picture"],
  opens: true,
  run: () => withFrame(saveFrame, "Save Frame"),
});

export const copyFrameCommand = (): Command => ({
  id: "file.copyFrame",
  get title() {
    return t("command.file.copyFrame");
  },
  get does() {
    return t("command.file.copyFrame.does");
  },
  ...ofTheFrame,
  keywords: ["screenshot", "clipboard", "png", "picture"],
  run: () => withFrame(copyFrame, "Copy Frame"),
});

/** What Output calls it. */
type Source = "Save Frame" | "Copy Frame";

/** Runs `work` for the frame on screen, one at a time; what it gives back is told as a failure. */
async function withFrame(
  work: (ask: FrameAsk) => Promise<ExportProblem | undefined>,
  source: Source,
): Promise<void> {
  const { project, playback } = useStore.getState();
  const sessionId = project?.sessionId;
  if (drawing || sessionId === undefined) return;
  // as they are at the press: playback and the user go on meanwhile
  const ask = { sessionId, frame: playback.frame, solo: soloTracks() };
  busy(true);
  try {
    const problem = await work(ask);
    if (problem) fail(problem, source);
  } catch (error) {
    fail({ code: "export.failed", message: String(error) }, source);
  } finally {
    busy(false);
  }
}

function busy(on: boolean) {
  drawing = on;
  commandStatesChanged();
}

async function saveFrame(ask: FrameAsk) {
  const { frames } = window.kinetic;
  let answer: FrameAnswer = await onceSaved(() =>
    frames.save({ ...ask, title: t("frame.dialog.title") }),
  );
  while ("exists" in answer && answer.exists)
    answer = await frames.replace(await confirmReplace(answer.name));
  if ("problem" in answer) return answer.problem;
  if (!answer.ok) return;
  const { id, failedClips: count } = answer;
  const name = userText(answer.name);
  const action = { label: t("export.show"), run: () => void show(id) };
  // main shows the picture saved last only
  const toast = inPlaceOf("frame.saved");
  if (count > 0) toast(t("frame.done.clips", { name, count }), "warn", [action], "frame.saved");
  else toast(t("frame.done", { name }), "ok", [action], "frame.saved");
}

async function copyFrame(ask: FrameAsk) {
  const answer = await onceSaved(() => window.kinetic.frames.copy(ask));
  if (!answer.ok) return answer.problem;
  const { failedClips: count } = answer;
  const toast = inPlaceOf("frame.copied");
  if (count > 0) toast(t("frame.copied.clips", { count }), "warn", undefined, "frame.copied");
  else toast(t("frame.copied"), "ok", undefined, "frame.copied");
}

/** The store's `toast`, once the ones that say `key` are gone. */
function inPlaceOf(key: string) {
  const { toast, toasts, dismissToast } = useStore.getState();
  for (const old of toasts) if (old.key === key) dismissToast(old.id);
  return toast;
}

/** Main's own `message`, in English, goes to Output. */
function fail({ code, message }: ExportProblem, source: Source) {
  appendOutput({ level: "error", source, text: message });
  const failed = source === "Copy Frame" ? t("frame.copyFailed") : t("frame.failed");
  const { what, fix } =
    code === "export.failed"
      ? { what: failed, fix: t("frame.failed.fix") }
      : (nameWords(code) ?? problemWords(code));
  useStore.getState().toast(t("app.error.toast", { what, fix: fix ?? "" }), "bad");
}

async function show(id: number) {
  const answer = await window.kinetic.frames.show(id).catch(() => "gone" as const);
  if (answer === "ok") return;
  const words = { what: t("frame.gone"), fix: t("frame.gone.fix") };
  useStore.getState().toast(t("app.error.toast", words), "bad");
}
