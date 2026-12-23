/**
 * The shell's mount setup, run by App's mount effect. connectProject comes last on purpose: its
 * payload subscription makes the preload send "project:listening", which is the release smoke
 * check's "the shell has mounted" signal (main/smoke.ts). So that signal means every setup call
 * here has run, and so has Kinetic's own registration (startCore, called by main.tsx before the
 * extensions and the first render): a failed startCore makes this throw first, and a setup call
 * that throws stops the signal too, either way failing the smoke run. An extension that fails to
 * start does not: it is reported and the shell carries on.
 */

import { noticeText } from "../../shared/notices.js";
import type { UiText } from "../../shared/strings/index.js";
import { installCommandErrorReporter } from "../command-errors.js";
import { installKeyHandler } from "../commands/registry.js";
import { connectExports } from "../export-job.js";
import { connectImports } from "../import-files.js";
import { mainWindow } from "../look/kit/host-window.js";
import { machineFacts } from "../machine-facts.js";
import { watchChecksForOutput, watchMainForOutput } from "../output/events.js";
import { startPlayback } from "../panels/preview/playback.js";
import { connectProject } from "../project.js";
import { takeLanguageNotice } from "../settings/language.js";
import { restartSaysSaveFailure } from "../settings/restart.js";
import { MAIN_WINDOW } from "../window-scope.js";
import { startWindows } from "../windows/index.js";
import { coreFailure } from "./core.js";
import { startSystemMenu } from "./system-menu.js";

/** Runs the setup, the project connection last; returns the cleanup for the effect. */
export function startShell(toast: (text: UiText<"toast">, tone: "warn") => void): () => void {
  // Kinetic's own commands, check sources and status items are registered before the extensions
  // start (core.ts, from main.tsx), not here; if that failed, stop before the smoke signal.
  const core = coreFailure();
  if (core) throw new Error("Kinetic's core didn't start", { cause: core.error });
  const offPlayback = startPlayback();
  const offErrors = installCommandErrorReporter();
  const offOutputEvents = watchChecksForOutput();
  const offMainOutput = watchMainForOutput();
  const offKeys = installKeyHandler(mainWindow(), MAIN_WINDOW);
  // the user's close of an extra window (its X, Alt+F4) asks its kind what it means
  const offWindows = startWindows();
  const offMenu = machineFacts().os === "mac" ? startSystemMenu() : () => {};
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
    window.kinetic.settings.onNotice?.((n) => {
      // a restart's own failure says it (restart.ts), so not twice
      if (n.key === "settings.notice.saveFailed" && restartSaysSaveFailure()) return;
      toast(noticeText(n), "warn");
    }) ?? (() => {});
  // Last: this sends the smoke check's "shell mounted" signal (see the comment at the top).
  const offImports = connectImports();
  const offExports = connectExports();
  const offConnect = connectProject();
  return () => {
    offConnect();
    offExports();
    offImports();
    offNotice();
    offKeys();
    offMenu();
    offWindows();
    offErrors();
    offOutputEvents();
    offMainOutput();
    offPlayback();
  };
}
