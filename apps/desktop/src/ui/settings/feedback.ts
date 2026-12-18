/**
 * What the page says when a setting it asked to change couldn't be saved, and a reset or an
 * import with Undo: in the Settings dialog's footer while it is open (`routeFeedback`), else as a
 * toast (a failure) or a toast with its Undo (an import run with the dialog closed). The footer's
 * Undo is offered until the dialog closes or another setting change is the newest (the settings registry's change subscription, in the dialog);
 * closing never turns it into a toast. One
 * failure is said once: main's own notice (`settings.notice.saveFailed`) is only
 * for writes nobody asked for (state, a migration); a write the page asks for rejects, and its
 * caller reports it here.
 * - user and machine: "Couldn't save {setting}." then what to do (the value in use goes back to
 *   the one before, so the change is not kept);
 * - project-local: main's reason, a strings key (`projectWriteText`);
 * - project: nothing here: the history's own error toast already says why.
 */
import { ipcMessage } from "../../shared/project-error.js";
import { projectWriteParts, projectWriteProblemOf } from "../../shared/project-write.js";
import type { AnySettingDef } from "../../shared/settings/types.js";
import { listText, t, type UiText, userText } from "../../shared/strings/index.js";
import { agentOf, type ChangeBy, historyNames, type LaterOwn, lastChangeTo } from "../history.js";
import { valuesText } from "../history-names.js";
import { useStore } from "../store.js";
import { carryWindow, MAIN_WINDOW, runningInWindow } from "../window-scope.js";
import { SettingDeclined } from "./guards.js";
import {
  canReset,
  lastWriterOf,
  listSettings,
  putAsideDrafts,
  resetValue,
  type SettingWriter,
  setValue,
} from "./registry.js";
import { keyText } from "./text.js";
import {
  recordAction,
  redoSetting,
  type SettingsUndoEntry,
  type Skipped,
  undoFactNameAt,
  undoFactOf,
  undoSetting,
  undoSettingEntry,
} from "./undo.js";
import { SETTINGS_WINDOW } from "./window-key.js";

const toast = (...args: Parameters<ReturnType<typeof useStore.getState>["toast"]>) =>
  useStore.getState().toast(...args);

/** A failed save's two sentences: what failed, then what to do. */
export interface FailedParts {
  what: UiText<"errorWhat">;
  fix: UiText<"errorFix">;
}

/**
 * What the Settings dialog says in its footer slot instead of a toast while it is open (a toast
 * would sit behind the modal dialog): a reset with its Undo, or a failed save.
 */
export type Feedback =
  | { kind: "reset"; text: UiText<"toast">; undo: () => Promise<void> }
  | { kind: "failed"; error: FailedParts }
  | {
      /** Something finished (an export, an import, its undo), with an Undo when it can be. */
      kind: "done";
      tone: "info" | "warn";
      text: UiText<"toast">;
      undo?: { label: UiText<"button">; run: () => Promise<void> };
      /** A follow-up to the message before (a failed restart after an import): it keeps that
          message's Undo while the offer stands (`sayFollowUp`). */
      keepUndo?: true;
    };

let sink: { fn: (f: Feedback) => void; at: string } | null = null;

/** While the Settings window (`at`) is open, what an action run in it says goes to `fn`, its
    footer, never to a toast. An action run anywhere else is said in its own window (review I1).
    Returns the stop function. */
export function routeFeedback(fn: (f: Feedback) => void, at: string): () => void {
  const mine = { fn, at };
  sink = mine;
  return () => {
    if (sink === mine) sink = null;
  };
}

/** The footer to say it in: the routed one when the action running now ran in its window. */
function footer(): ((f: Feedback) => void) | null {
  return sink && runningInWindow() === sink.at ? sink.fn : null;
}

/** Says that something finished: in the open dialog's footer, else as a toast (`ok` tone for
    `info`), with its Undo as the toast's action. */
export function sayDone(
  text: UiText<"toast">,
  tone: "info" | "warn",
  undo?: { label: UiText<"button">; run: () => Promise<void> },
): void {
  const to = footer();
  if (to) to({ kind: "done", tone, text, ...(undo ? { undo } : {}) });
  else
    toast(
      text,
      tone === "info" ? "ok" : "warn",
      undo ? [{ label: undo.label, run: () => void undo.run() }] : undefined,
    );
}

/** Says a follow-up to the message before it (a ticked restart that failed after an import or a
    reset): in the open dialog's footer it takes the slot but keeps that message's Undo, while
    it is still offered; else a toast of its own (the toast before keeps its Undo). */
export function sayFollowUp(text: UiText<"toast">, tone: "info" | "warn"): void {
  const to = footer();
  if (to) to({ kind: "done", tone, text, keepUndo: true });
  else toast(text, tone === "info" ? "ok" : "warn");
}

/** Says that something failed, in two sentences: in the open dialog's footer, else a toast. */
export function sayFailed(error: FailedParts): void {
  const to = footer();
  if (to) to({ kind: "failed", error });
  else toast(t("app.error.toast", { what: error.what, fix: error.fix }), "bad");
}

/** A failed write of `def`, in two sentences (none for the project scope: the history's own
    toast says why). */
export function saveFailedParts(def: AnySettingDef, error: unknown): FailedParts | undefined {
  if (def.scope === "project") return undefined;
  if (def.scope === "project-local") {
    const problem = projectWriteProblemOf(ipcMessage(error));
    if (problem) return projectWriteParts(problem, keyText(def.title));
  }
  return {
    what: t("settings.save.failed.what", { setting: keyText(def.title) }),
    fix: t("settings.save.fix"),
  };
}

/** The toast for a write of `def` that failed (none for the project scope). */
export function saveFailedText(def: AnySettingDef, error: unknown): UiText<"toast"> | undefined {
  const parts = saveFailedParts(def, error);
  return parts && t("app.error.toast", { what: parts.what, fix: parts.fix });
}

/** Says that a write of `def` failed, once: in the open dialog's footer, else as a toast. */
export function reportSaveFailed(def: AnySettingDef, error: unknown): void {
  const parts = saveFailedParts(def, error);
  if (parts !== undefined) sayFailed(parts);
}
/** `setValue`, with its failure reported. Resolves true when it was saved. */
export async function saveSetting(def: AnySettingDef, value: unknown): Promise<boolean> {
  const back = carryWindow();
  try {
    await setValue(def.id, value);
    return true;
  } catch (e) {
    // declined by its guard's question (Cancel): the value stays, nothing failed
    if (!(e instanceof SettingDeclined)) back(() => reportSaveFailed(def, e));
    return false;
  }
}

/** `resetValue`, with its failure reported (by `report`, default at once). Resolves true when it
    was saved. */
export async function resetSetting(
  def: AnySettingDef,
  report: (def: AnySettingDef, error: unknown) => void = reportSaveFailed,
): Promise<boolean> {
  const back = carryWindow();
  try {
    await resetValue(def.id);
    return true;
  } catch (e) {
    if (!(e instanceof SettingDeclined)) back(() => report(def, e));
    return false;
  }
}

/**
 * Resets each changed setting of `defs` at once, then says so once with Undo in Settings' footer
 * (the only place a reset is made). The reset is one entry of Settings' undo: the footer's Undo and
 * Ctrl+Z are the same undo (review I3). `name`: it names that setting or section ("Interface Size
 * reset"); otherwise "Settings reset". Resolves with how many were reset.
 */
export async function resetWithUndo(
  defs: readonly AnySettingDef[],
  name?: string,
): Promise<number> {
  const { count, say } = await resetSayLater(defs, name);
  say();
  return count;
}

/**
 * `resetWithUndo` for a reset made inside a question (Reset All): it resets now and gives what to
 * say (each failure, then the reset with its Undo) for once the question has closed, when the
 * footer is no longer inert behind it.
 */
export async function resetSayLater(
  defs: readonly AnySettingDef[],
  name?: string,
): Promise<{ count: number; say: () => void }> {
  const back = carryWindow();
  const changed = defs.filter((d) => canReset(d.id));
  const ids = changed.map((d) => d.id);
  const edits = putAsideDrafts(ids);
  const failed: [AnySettingDef, unknown][] = [];
  const after = new Map<string, undefined>();
  let entry: SettingsUndoEntry | undefined;
  await recordAction(
    ids,
    async () => {
      for (const d of changed) {
        const edit = edits.get(d.id);
        const saved =
          edit?.current() && (await back(() => resetSetting(d, (def, e) => failed.push([def, e]))));
        edit?.finish?.(!!saved);
        if (saved) after.set(d.id, undefined);
      }
    },
    { after, entry: (e) => (entry = e) },
  );
  const count = after.size;
  const text =
    name !== undefined ? t("settings.reset.done", { setting: name }) : t("settings.resetAll.done");
  const say = () =>
    back(() => {
      for (const [def, e] of failed) reportSaveFailed(def, e);
      const mine = entry;
      if (count === 0) return;
      // no entry: only values that couldn't be used were reset, and there is nothing to go back to
      if (mine)
        footer()?.({ kind: "reset", text, undo: () => undoAndSay(() => undoSettingEntry(mine)) });
      else footer()?.({ kind: "done", tone: "info", text });
    });
  return { count, say };
}

/** Who changed a setting after Settings' change (review I3): what the footer names. */
type Changer =
  | { kind: "main" }
  | { kind: "undid" }
  | { kind: "agent"; name: string }
  | { kind: "extension"; id: string }
  | { kind: "outside" }
  | { kind: "import" }
  | { kind: "importUndo" }
  | { kind: "file"; file: string }
  /** A later change of yours in the way of an undo (re-review I8): what it changed, where, and
      the extension whose action it was, if one. */
  | { kind: "laterOwn"; values: string; in: "main" | "settings"; extension?: string };

/** The changer a later change of yours in the way names (`Skipped.laterOwn`). */
function changerOfLaterOwn(later: LaterOwn): Changer {
  const values = valuesText(later.touched, historyNames(), (v) =>
    "path" in v && v.clip === undefined ? undoFactNameAt(v.path) : undefined,
  );
  const extension = later.by.startsWith("extension:")
    ? later.by.slice("extension:".length)
    : undefined;
  return {
    kind: "laterOwn",
    values,
    in: later.window === SETTINGS_WINDOW ? "settings" : "main",
    ...(extension !== undefined ? { extension } : {}),
  };
}

const changerOf = (by: ChangeBy, undone: boolean): Changer | undefined => {
  if (undone) return { kind: "undid" };
  if (by === "you") return { kind: "main" };
  if (by === "outside") return { kind: "outside" };
  const agent = agentOf(by);
  if (agent !== undefined) return { kind: "agent", name: agent };
  if (by.startsWith("extension:")) return { kind: "extension", id: by.slice("extension:".length) };
  return undefined;
};

/** The changer a user or machine setting's last writer names: undefined for Settings' own
    writes (its window's own change, an import run there). */
function changerOfWriter(w: SettingWriter): Changer | undefined {
  if (w.by === "file") return { kind: "file", file: w.file };
  if (w.by === "import" || w.by === "importUndo")
    return w.window === MAIN_WINDOW ? { kind: w.by } : undefined;
  if (w.by === "you" && w.window !== MAIN_WINDOW) return undefined;
  return changerOf(w.by, false);
}

/**
 * Who changed setting `id` since Settings' change, when the app can tell: a project setting (and
 * a value of Settings' undo that is no registry setting: a Video value) by the history's newest
 * entry on it written after Settings' change (`since`, I7); a user or machine one by its last
 * writer as this page knows it (its own writes, an import or its undo it asked main for, another
 * program's change to the file). Undefined: it can't tell.
 */
function changerOfSetting(
  id: string,
  scope: string | undefined,
  since: number | undefined,
): Changer | undefined {
  const fact = undoFactOf(id);
  if (fact || scope === "project") {
    if (since === undefined) return undefined;
    const last = lastChangeTo(fact ? fact.path : ["prefs", id], since);
    return last && changerOf(last.by, last.undone);
  }
  const w = lastWriterOf(id);
  return w && changerOfWriter(w);
}

/** The footer's words for `names` a redo left alone, naming who changed them. */
function notRedoneText(count: number, names: string, who: Changer | undefined): UiText<"toast"> {
  switch (who?.kind) {
    case "main":
      return t("settings.redo.notRedone.main", { count, names });
    case "undid":
      return t("settings.redo.notRedone.undid", { count, names });
    case "agent":
      return t("settings.redo.notRedone.agent", { count, names, agent: userText(who.name) });
    case "extension":
      return t("settings.redo.notRedone.extension", { count, names, extension: userText(who.id) });
    case "outside":
      return t("settings.redo.notRedone.outside", { count, names });
    case "import":
      return t("settings.redo.notRedone.import", { count, names });
    case "importUndo":
      return t("settings.redo.notRedone.importUndo", { count, names });
    case "file":
      return t("settings.redo.notRedone.file", { count, names, file: userText(who.file) });
    default:
      // a later change of yours is in the way of an undo only
      return t("settings.redo.notRedone", { count, names });
  }
}

/** The footer's words for `names` an undo left alone, naming who changed them. */
function notUndoneText(count: number, names: string, who: Changer | undefined): UiText<"toast"> {
  switch (who?.kind) {
    case "laterOwn": {
      const values = userText(who.values);
      if (who.extension !== undefined)
        return t("settings.undo.notUndone.laterExtension", {
          names,
          values,
          extension: userText(who.extension),
        });
      return who.in === "settings"
        ? t("settings.undo.notUndone.laterSettings", { names, values })
        : t("settings.undo.notUndone.laterMain", { names, values });
    }
    case "main":
      return t("settings.undo.notUndone.main", { count, names });
    case "undid":
      return t("settings.undo.notUndone.undid", { count, names });
    case "agent":
      return t("settings.undo.notUndone.agent", { count, names, agent: userText(who.name) });
    case "extension":
      return t("settings.undo.notUndone.extension", { count, names, extension: userText(who.id) });
    case "outside":
      return t("settings.undo.notUndone.outside", { count, names });
    case "import":
      return t("settings.undo.notUndone.import", { count, names });
    case "importUndo":
      return t("settings.undo.notUndone.importUndo", { count, names });
    case "file":
      return t("settings.undo.notUndone.file", { count, names, file: userText(who.file) });
    default:
      return t("settings.undo.notUndone", { count, names });
  }
}

/**
 * Runs an undo or redo (`dir`) of Settings' list and says, in the window it ran in, which settings
 * it left because they were changed after, and by whom (review I3): one part per actor, in the
 * order the settings were left, on one line (the owner's wording, 2026-12-07: name each setting's
 * actor). A later change of yours in the way of an undo is named by what it changed (I8).
 */
export async function undoAndSay(
  run: () => Promise<Skipped>,
  dir: "undo" | "redo" = "undo",
): Promise<void> {
  const back = carryWindow();
  const { skipped, since, laterOwn } = await run();
  if (skipped.length === 0) return;
  const byId = new Map(listSettings().map((d) => [d.id, d]));
  const groups = new Map<string, { who: Changer | undefined; ids: string[] }>();
  for (const id of skipped) {
    const later = laterOwn?.get(id);
    const who: Changer | undefined = later
      ? changerOfLaterOwn(later)
      : changerOfSetting(id, byId.get(id)?.scope, since?.get(id));
    const key = JSON.stringify(who ?? null);
    const g = groups.get(key);
    if (g) g.ids.push(id);
    else groups.set(key, { who, ids: [id] });
  }
  const textOf = dir === "redo" ? notRedoneText : notUndoneText;
  const lines = [...groups.values()].map((g) =>
    textOf(g.ids.length, listText(g.ids.map((id) => nameOfSkipped(id, byId.get(id)))), g.who),
  );
  const [first, ...rest] = lines;
  if (first === undefined) return;
  const text = rest.reduce((all, next) => t("settings.undo.notUndone.then", { all, next }), first);
  back(() => sayDone(text, "warn"));
}

/** A skipped setting's name: its title, or a Video value's row name. */
function nameOfSkipped(id: string, def: AnySettingDef | undefined): string {
  if (def) return keyText(def.title);
  return undoFactOf(id)?.name() ?? id;
}

/** Ctrl+Z in Settings' window. */
export const undoSettings = (): Promise<void> => undoAndSay(undoSetting);
/** Ctrl+Shift+Z (and Ctrl+Y) in Settings' window. */
export const redoSettings = (): Promise<void> => undoAndSay(redoSetting, "redo");
