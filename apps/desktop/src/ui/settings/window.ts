/**
 * Settings in its own window (plan Task 6, #120; ADR 0016). One window at most (`single`): Ctrl+,
 * or any `openSettings` opens it, or brings it forward on the new target. It keeps its place in
 * main's state file and offers no keep on top.
 *
 * Closing it (its X, Alt+F4, Escape) asks to restart, once, when it changed a setting that
 * applies after a restart: in the Settings window, which closes after the answer (owner's pick
 * P2 A). A window that closes without that (main's backstop, a crash of its page) asks in the
 * main window instead (R8), and the ending never asks. Settings' undo list goes with the window.
 */

import type { AnySettingDef } from "../../shared/settings/types.js";
import { t } from "../../shared/strings/index.js";
import { setSettingsOpener } from "../commands/overlays.js";
import { sendDiag } from "../diagnostics.js";
import { isEnding } from "../shell/app-ending.js";
import { MAIN_WINDOW, onWindowClosed, runInWindow } from "../window-scope.js";
import { closeWindow, getWindow, openWindow, registerWindowKind } from "../windows/index.js";
import { restartPending } from "./registry.js";
import { promptAfterSettings } from "./restart.js";
import { SettingsView } from "./SettingsView.js";
import { clearSettingsUndo, watchProjectForSettingsUndo } from "./undo.js";
import { SETTINGS_WINDOW } from "./window-key.js";

export { SETTINGS_WINDOW } from "./window-key.js";

/** What waited for a restart when the window opened (closing asks only if that changed). */
let waitingAtOpen: readonly AnySettingDef[] = [];
/** True once the user's close has asked (or found nothing to ask). */
let asked = false;
/** The user's close is asking in Settings now: a window gone meanwhile takes the question with
    it (the kit's confirm cancels a question whose window went), so main asks instead (M8). */
let askingInSettings = false;

function report(error: unknown): void {
  sendDiag({
    type: "log",
    payload: {
      t: new Date().toISOString(),
      level: "error",
      proc: "ui",
      msg: "Settings' window",
      data: { error: String(error) },
    },
  });
}

/** Opens Settings' window, or brings the open one forward. */
function open(): void {
  if (!getWindow(SETTINGS_WINDOW)) {
    waitingAtOpen = restartPending();
    asked = false;
    // a new window, a new undo list: nothing from an earlier one, nor a write still in flight
    clearSettingsUndo();
  }
  void openWindow(SETTINGS_WINDOW).catch(report);
}

/** The user's close: asks in Settings when a restart now waits that didn't before, then closes.
    A Restart Now that failed keeps the window open, its footer saying so (review I2): a close
    then would take the only notice with it. */
async function closeRequested(key: string): Promise<void> {
  asked = true;
  askingInSettings = true;
  let said: Awaited<ReturnType<typeof promptAfterSettings>>;
  try {
    said = await runInWindow(key, () => promptAfterSettings(waitingAtOpen));
  } finally {
    askingInSettings = false;
  }
  if (said === "failed") {
    // the next close asks again
    asked = false;
    return;
  }
  await closeWindow(key);
}

/** Registers Settings' window kind and makes `openSettings` open it; returns the removal. */
export function registerSettingsWindow(): () => void {
  const offKind = registerWindowKind({
    id: SETTINGS_WINDOW,
    title: () => t("settings.dialog.title"),
    component: SettingsView,
    single: true,
    chrome: "tool",
    size: { default: { width: 760, height: 560 }, min: { width: 560, height: 420 } },
    remember: "state",
    onCloseRequest: closeRequested,
  });
  const offOpener = setSettingsOpener(open);
  const offProject = watchProjectForSettingsUndo();
  const offClosed = onWindowClosed((key) => {
    if (key !== SETTINGS_WINDOW) return;
    clearSettingsUndo();
    // closed without the user's close asking (main's backstop, its page gone), or while it
    // asked (the question went with the window): main asks
    if ((!asked || askingInSettings) && !isEnding())
      void runInWindow(MAIN_WINDOW, () => promptAfterSettings(waitingAtOpen)).catch(report);
    asked = true;
  });
  return () => {
    offProject();
    offClosed();
    offOpener();
    offKind();
  };
}
