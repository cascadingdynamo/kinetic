/**
 * Settings that apply after a restart, in the window (design: docs/superpowers/specs/
 * 2026-12-03-restart-prompt-design.md). Which ones wait is `restartPending` (registry.ts): the
 * value in use differs from the one this run started with. Here:
 * - the words that name them (`pendingWords`, the badge's and the question's);
 * - the restart question (`showRestartPrompt`, the kit's `confirm`: Later or Restart Now), after
 *   the Settings dialog closes (`promptAfterSettings`): once per Settings session, only when what
 *   waits changed while it was open and something still waits, and not for a change whose
 *   restart the user already turned down (`restartAfterwards`' unticked box);
 * - "Restart Kinetic Afterwards" (`restartAfterwards`), the checkbox a confirmation offers when
 *   its action changes a setting that would then wait for a restart (Import Settings, Reset All);
 * - the restart itself (`restartKinetic`, the `app.restart` command): main runs the session's one
 *   ending (`endRun`, strict; it asks the page to save what it holds, shell/app-ending.ts) and
 *   starts Kinetic again. Never on its own.
 */

import { useSyncExternalStore } from "react";
import type { AnySettingDef } from "../../shared/settings/types.js";
import { listText, t, type UiText, userText } from "../../shared/strings/index.js";
import { exportRunning } from "../export-job.js";
import { notifyAll } from "../listeners.js";
import { holdClose } from "../look/kit/close-guard.js";
import { type ConfirmAfterwards, confirm, type HandedOff } from "../look/kit/confirm.js";
import { restoreFocus } from "../look/kit/focus-modality.js";
import { onEnding, settleEndingInput } from "../shell/app-ending.js";
import { blockingInput } from "../shell/unsaved-ending.js";
import { useStore } from "../store.js";
import { carryWindow, focusAppWindow, MAIN_WINDOW, windowDocument } from "../window-scope.js";
import { getWindow } from "../windows/index.js";
import { sayFollowUp } from "./feedback.js";
import {
  getValue,
  listSettings,
  restartPending,
  settingsWritesHanded,
  subscribeSettings,
  wouldWaitWith,
} from "./registry.js";
import { keyText } from "./text.js";
import { SETTINGS_WINDOW } from "./window-key.js";

/** What waits for a restart, as a React hook (the same array until it changes). */
export function useRestartPending(): readonly AnySettingDef[] {
  return useSyncExternalStore(subscribeSettings, restartPending, restartPending);
}

/** The settings' names as the language joins a list ("Language and Runs Kept"). */
function namesOf(defs: readonly AnySettingDef[]): UiText<"data"> {
  return listText(defs.map((d) => keyText(d.title)).filter((n) => n !== ""));
}

/** "Language applies after a restart": the badge's tooltip and accessible name. */
export function pendingWords(defs: readonly AnySettingDef[]): UiText<"status"> {
  return t("settings.restart.pending", { count: defs.length, names: namesOf(defs) });
}

/** The settings whose restart the user turned down, with the value they had then: while a
    setting still holds that value, closing Settings doesn't ask about it again (the badge stays). */
const declined = new Map<AnySettingDef, string>();

function stillDeclined(d: AnySettingDef): boolean {
  return declined.get(d) === JSON.stringify(getValue(d.id) ?? null);
}

/** What waits for a restart that the user has not already turned down. */
function undecided(defs: readonly AnySettingDef[]): AnySettingDef[] {
  return defs.filter((d) => !stillDeclined(d));
}

/** The restart question's text: what waits, then what restarting does to the open project. */
function promptBody(defs: readonly AnySettingDef[]): UiText<"description"> {
  const project = useStore.getState().project?.name;
  const names = namesOf(defs);
  return project === undefined
    ? t("settings.restart.bodyNone", { count: defs.length, names })
    : t("settings.restart.body", { count: defs.length, names, project: userText(project) });
}

/**
 * Asks to restart now (the badge's click, and Settings closing): Later or Restart Now. Restart
 * Now keeps the question open and busy (Saving…) until the app exits; if saving fails it closes
 * and says so, with Kinetic still running. Nothing waiting: nothing to ask.
 */
export function showRestartPrompt(): Promise<"failed" | undefined> {
  const pending = restartPending();
  if (pending.length === 0) return Promise.resolve(undefined);
  // the failure is said where the question asked (review I1)
  const back = carryWindow();
  return confirm({
    title: t("settings.restart.title"),
    body: promptBody(pending),
    action: t("settings.restart.now"),
    cancel: t("settings.restart.later"),
    run: restartThenWait,
    busy: t("settings.restart.saving"),
  }).then(
    // Restart Now may have returned focus to invalid text, or an export runs: nothing restarted.
    (yes) => (yes && blockedRestart() ? ("failed" as const) : undefined),
    () => {
      back(sayRestartFailed);
      return "failed" as const;
    },
  );
}

/**
 * Called as Settings closes, with what waited when it opened. Prompts once if what waits now is
 * not empty and not the same as then (a Later, then a Settings visit that changed nothing, doesn't
 * ask again); resolves once it is answered (at once when there is nothing to ask). A setting
 * whose restart the user turned down in a confirmation counts as not waiting. The question shows
 * in the window current then (Settings' own, as it closes: settings/window.ts). Resolves
 * "failed" when Restart Now couldn't restart (said there already).
 */
export function promptAfterSettings(
  atOpen: readonly AnySettingDef[],
): Promise<"failed" | undefined> {
  const now = undecided(restartPending());
  const then = undecided(atOpen);
  const same = now.length === then.length && now.every((d) => then.includes(d));
  if (now.length === 0 || same) return Promise.resolve(undefined);
  return showRestartPrompt();
}

/** Says that a restart couldn't save first (Kinetic still runs): in Settings' footer when it was
    asked for there, keeping the Undo of the change it followed (an import, Reset All), else a
    toast in the window it was asked for in. */
export function sayRestartFailed(): void {
  sayFollowUp(t("settings.restart.failed"), "warn");
}

/**
 * The checkbox "Restart Kinetic Afterwards" for a confirmation whose action changes the settings
 * `ids`, or undefined (no checkbox) when none of them would wait for a restart. `after`, when the
 * action knows it, gives the value a setting will have (Reset All: its default); a setting that
 * would then hold the value this run started with waits for nothing. Ticked: once the action is
 * done, Kinetic restarts (`restartKinetic`) if anything waits then; a failure is said after the
 * question closes (`sayRestartFailed`). Unticked: the change waits for the next start; the badge
 * shows it and closing Settings doesn't ask again about the settings this action changed.
 */
export function restartAfterwards(
  ids: Iterable<string>,
  after?: (def: AnySettingDef) => unknown,
): ConfirmAfterwards | undefined {
  const wanted = new Set(ids);
  const mine = listSettings().filter(
    (d) => d.applies === "restart" && wanted.has(d.id) && (!after || wouldWaitWith(d, after(d))),
  );
  if (mine.length === 0) return undefined;
  // a failed restart is said where the question asked (review I1)
  const back = carryWindow();
  return {
    label: t("settings.restart.afterwards"),
    busy: t("settings.restart.saving"),
    run: async (handedOff) => {
      // the change may have set everything back to what this run started with
      if (restartPending().length === 0) return;
      try {
        const blocked = await restartThenWait(handedOff);
        if (blocked) return blocked.say;
      } catch {
        return () => back(sayRestartFailed);
      }
    },
    declined: () => {
      for (const d of restartPending())
        if (mine.includes(d)) declined.set(d, JSON.stringify(getValue(d.id) ?? null));
    },
  };
}

/** Restarts, then never resolves: main exits once its restart has saved, and until it has the
    question that asked stays busy, so nothing else starts. Rejects as `restartKinetic` does.
    A launch that turns the restart back closes the question quietly (#147). Invalid input
    returns a step for the kit to run once the question has released focus.
    `handedOff` once the request is sent: the restart is main's work from then on. */
async function restartThenWait(handedOff: HandedOff) {
  const restarted = startRestart("question");
  if (typeof restarted === "function") return { changed: false, say: restarted };
  handedOff();
  // nothing restarted: the question closes, and nothing is said
  if ((await restarted) === "cancelled") return false;
  return new Promise<never>(() => {});
}

onEnding(async () => {
  await settingsWritesHanded();
  // Main can wait on project writes before it hides the windows. Check any typing in that gap.
  if (isRestarting() && blockingInput()) throw new Error("Unsaved input during restart");
});

/**
 * Restart now: main runs the one ending (`endRun`, strict, which asks the page to save what it
 * holds: shell/app-ending.ts) and relaunches (`app.restart`). Asked again while it runs, it is the
 * same restart. Rejects, with Kinetic still running and nothing lost, if anything couldn't be
 * saved; the caller says so (`sayRestartFailed`). "cancelled", still running, when a launch
 * turned it back (#147) or a field needs correction (#286).
 */
export async function restartKinetic(): Promise<"cancelled" | undefined> {
  const restarted = startRestart("command");
  if (typeof restarted === "function") {
    restarted();
    return "cancelled";
  }
  return restarted;
}

/** A question must close before its caller can return focus to the field. */
function startRestart(from: "command" | "question") {
  return blockedRestart() ?? sendRestart(from === "command");
}

/** Why it can't restart now, as the step that shows it: a restart would end a running export. */
const blockedRestart = () =>
  blockingInput() ?? (exportRunning() ? () => sayFollowUp(t("export.restart"), "info") : undefined);

async function sendRestart(direct: boolean) {
  const focused = direct ? windowDocument(SETTINGS_WINDOW)?.activeElement : undefined;
  // a value still being typed (Settings' field, never left) is sent before main refuses writes;
  // its write is then part of what the restart's ending waits for
  settleEndingInput();
  // The question already blocks interaction. For the direct command, keep Settings inert too:
  // search or a section change could unmount the field while main cannot accept its value.
  // Main may never answer, so this hold must leave the OS free to end the app.
  const release = direct
    ? holdClose(() => focusAppWindow(MAIN_WINDOW), { in: MAIN_WINDOW, window: false })
    : undefined;
  if (++restarting === 1) notifyAll(restartListeners, "restart");
  try {
    return await window.kinetic.app.restart();
  } finally {
    release?.();
    if (--restarting === 0) {
      // Main has restored the windows. Already delivered input takes priority over the old focus.
      const field = blockingInput();
      notifyAll(restartListeners, "restart");
      if (field) field();
      else if (focused) restoreFocus(focused);
    }
  }
}

/** Restarts asked of main and not answered yet. */
let restarting = 0;
const isRestarting = () => restarting > 0;
const restartListeners = new Set<() => void>();
function watchRestart(listener: () => void): () => void {
  restartListeners.add(listener);
  return () => restartListeners.delete(listener);
}

/** Main refuses new settings writes while it prepares a restart. */
export function useRestarting(): boolean {
  return useSyncExternalStore(watchRestart, isRestarting, isRestarting);
}

/**
 * Whether main's once-a-session "Couldn't save settings" notice is the failure of a restart under
 * way while Settings is open: that restart's failure is its one notice (in Settings' footer when
 * asked there), so the page doesn't toast the notice too (owner ruling: one notice per event, in
 * one place). Main reports the failed write before it answers the restart, so the notice comes
 * while the restart is still under way. With Settings closed, the toast shows as before.
 */
export function restartSaysSaveFailure(): boolean {
  return isRestarting() && getWindow(SETTINGS_WINDOW) !== undefined;
}
