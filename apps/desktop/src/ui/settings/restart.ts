/**
 * Settings that apply after a restart, in the window (design: docs/superpowers/specs/
 * 2026-12-03-restart-prompt-design.md). Which ones wait is `restartPending` (registry.ts): the
 * value in use differs from the one this run started with. Here:
 * - the words that name them (`pendingWords`, the badge's and the prompt's);
 * - the prompt after the Settings dialog closes (`promptAfterSettings`): once per Settings
 *   session, only when what waits changed while it was open and something still waits;
 * - the restart itself (`restartKinetic`, the `app.restart` command), through the app's ending
 *   (shell/app-ending.ts): agent work stops, the page writes what it holds (the layout's pending
 *   autosave, the settings writes not answered yet), then main saves the rest and starts Kinetic
 *   again. Never on its own.
 */
import { useSyncExternalStore } from "react";
import type { AnySettingDef } from "../../shared/settings/types.js";
import { listText, t, type UiText } from "../../shared/strings/index.js";
import { getOverlay, setOverlay } from "../commands/overlays.js";
import { endApp, onEnding } from "../shell/app-ending.js";
import { restartPending, settingsWritesDone, subscribeSettings } from "./registry.js";
import { keyText } from "./text.js";

/** What waits for a restart, as a React hook (the same array until it changes). */
export function useRestartPending(): readonly AnySettingDef[] {
  return useSyncExternalStore(subscribeSettings, restartPending);
}

/** The settings' names as the language joins a list ("Language and Runs Kept"). */
function namesOf(defs: readonly AnySettingDef[]): UiText<"data"> {
  return listText(defs.map((d) => keyText(d.title)).filter((n) => n !== ""));
}

/** "Language applies after Kinetic restarts": the badge's tooltip and accessible name. */
export function pendingWords(defs: readonly AnySettingDef[]): UiText<"status"> {
  return t("settings.restart.pending", { count: defs.length, names: namesOf(defs) });
}

/** The prompt's first line: the same, as a sentence. */
export function pendingSentence(defs: readonly AnySettingDef[]): UiText<"description"> {
  return t("settings.restart.body", { count: defs.length, names: namesOf(defs) });
}

/** Opens the restart prompt (the badge's click). */
export function showRestartPrompt(): void {
  setOverlay("restart");
}

/**
 * Called as the Settings dialog closes, with what waited when it opened. Prompts once if what
 * waits now is not empty and not the same as then (a Later, then a Settings visit that changed
 * nothing, doesn't ask again), and nothing else took the screen (the palette opened from it).
 */
export function promptAfterSettings(atOpen: readonly AnySettingDef[]): void {
  const now = restartPending();
  const same = now.length === atOpen.length && now.every((d) => atOpen.includes(d));
  if (now.length === 0 || same) return;
  if (getOverlay() !== null) return;
  setOverlay("restart");
}

let busy = false;
const busyListeners = new Set<() => void>();
function setBusy(on: boolean): void {
  busy = on;
  for (const l of busyListeners) l();
}
const subscribeBusy = (l: () => void) => {
  busyListeners.add(l);
  return () => busyListeners.delete(l);
};

/** True while Restart Now saves (the prompt shows it and takes no input). */
export function isRestarting(): boolean {
  return busy;
}

/** `isRestarting`, for a component. */
export function useRestarting(): boolean {
  return useSyncExternalStore(subscribeBusy, isRestarting);
}

// a settings write not answered yet is part of what the page saves before an ending
onEnding("save", settingsWritesDone);

/**
 * Restart now, through the app's ending (shell/app-ending.ts: agent work stops, the page saves),
 * then main saves the rest and relaunches (`app.restart`). Asked again while it runs, it is the
 * same restart. Rejects, with Kinetic still running and nothing lost, if anything couldn't be
 * saved; the caller says so.
 */
export async function restartKinetic(): Promise<void> {
  setBusy(true);
  try {
    await endApp(() => window.kinetic.app.restart());
  } catch (e) {
    setBusy(false);
    throw e;
  }
}
