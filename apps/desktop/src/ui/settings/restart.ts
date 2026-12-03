/**
 * Settings that apply after a restart, in the window (design: docs/superpowers/specs/
 * 2026-12-03-restart-prompt-design.md). Which ones wait is `restartPending` (registry.ts): the
 * value in use differs from the one this run started with. Here:
 * - the words that name them (`pendingWords`, the badge's and the prompt's);
 * - the prompt after the Settings dialog closes (`promptAfterSettings`): once per Settings
 *   session, only when what waits changed while it was open and something still waits;
 * - the restart itself (`restartKinetic`, the `app.restart` command): the page writes what it
 *   holds (`beforeRestart` steps, such as the layout's pending autosave, and the settings writes
 *   not answered yet), then main saves the rest and starts Kinetic again. Never on its own.
 */
import { useSyncExternalStore } from "react";
import type { AnySettingDef } from "../../shared/settings/types.js";
import { currentLocale, t, type UiText, userText } from "../../shared/strings/index.js";
import { getOverlay, setOverlay } from "../commands/overlays.js";
import { restartPending, settingsWritesDone, subscribeSettings } from "./registry.js";
import { keyText } from "./text.js";

/** What waits for a restart, as a React hook (the same array until it changes). */
export function useRestartPending(): readonly AnySettingDef[] {
  return useSyncExternalStore(subscribeSettings, restartPending);
}

/** The settings' names as the language joins a list ("Language and Runs Kept"). */
function namesOf(defs: readonly AnySettingDef[]): UiText<"data"> {
  const names = defs.map((d) => keyText(d.title)).filter((n) => n !== "");
  return userText(new Intl.ListFormat(currentLocale(), { type: "conjunction" }).format(names));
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

const before = new Set<() => Promise<void>>();

/** Adds a write the page does before a restart (the layout's pending autosave); returns its removal. */
export function beforeRestart(step: () => Promise<void>): () => void {
  before.add(step);
  return () => before.delete(step);
}

let restarting: Promise<void> | undefined;

/**
 * Restart now: the page's own writes first (each step and the settings writes not answered yet;
 * one that fails doesn't stop the rest), then main saves and relaunches (`app.restart`). Asked
 * again while it runs, it is the same restart. Rejects, with Kinetic still running, if main
 * couldn't save; the caller says so.
 */
export function restartKinetic(): Promise<void> {
  restarting ??= (async () => {
    try {
      await Promise.allSettled([...before].map((step) => step()));
      await settingsWritesDone();
      await window.kinetic.app.restart();
    } finally {
      restarting = undefined;
    }
  })();
  return restarting;
}
