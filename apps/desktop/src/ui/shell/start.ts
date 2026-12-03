/**
 * The shell's mount setup, run by App's mount effect. connectProject comes last on purpose: its
 * payload subscription makes the preload send "project:listening", which is the release smoke
 * check's "the shell has mounted" signal (main/smoke.ts). So that signal means every setup call
 * here has run; one that throws first stops the signal and fails the smoke run.
 */
import { noticeText } from "../../shared/notices.js";
import { installCommandErrorReporter } from "../command-errors.js";
import { installKeyHandler } from "../commands/registry.js";
import { watchChecksForOutput } from "../output/events.js";
import { startPlayback } from "../panels/preview/playback.js";
import { connectProject } from "../project.js";
import { takeLanguageNotice } from "../settings/language.js";

/** Runs the setup, the project connection last; returns the cleanup for the effect. */
export function startShell(toast: (text: string, tone: "warn") => void): () => void {
  // Kinetic's own commands, check sources and status items are registered before the extensions
  // start (core.ts, from main.tsx), not here.
  const offPlayback = startPlayback();
  const offErrors = installCommandErrorReporter();
  const offOutputEvents = watchChecksForOutput();
  const offKeys = installKeyHandler(window);
  // What went wrong at start (a settings file reset, say): one toast per notice, each once. The
  // page's own language notice comes first.
  const language = takeLanguageNotice();
  if (language) toast(noticeText(language), "warn");
  const nextNotice = (): Promise<void> =>
    window.kinetic.settings.notice().then((n) => {
      if (!n) return;
      toast(noticeText(n), "warn");
      return nextNotice();
    });
  void nextNotice().catch(() => {});
  const offNotice =
    window.kinetic.settings.onNotice?.((n) => toast(noticeText(n), "warn")) ?? (() => {});
  // Last: this sends the smoke check's "shell mounted" signal (see the comment at the top).
  const offConnect = connectProject();
  return () => {
    offConnect();
    offNotice();
    offKeys();
    offErrors();
    offOutputEvents();
    offPlayback();
  };
}
