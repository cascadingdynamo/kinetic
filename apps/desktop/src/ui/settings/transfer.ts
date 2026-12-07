/**
 * Export Settings… and Import Settings… (plan Task 11; main/settings-transfer.ts does the work).
 * An import ends with one message: "Settings imported" with an Undo that calls `settings.restore`
 * (its own undo: the project history and Ctrl+Z are for project changes only). Each message goes
 * to the Settings dialog's footer while it is open (run from its ⋯ menu), else it is a toast
 * (`sayDone`, `sayFailed`). A cancelled file chooser says nothing and changes nothing.
 * Each skipped and kept id is one Output line; Output stays English (owner decision 3).
 */

import { isSettingId } from "../../shared/settings/define.js";
import type {
  ImportPlan,
  ImportResult,
  SettingsFileProblem,
} from "../../shared/settings-transfer.js";
import { settingsFileParts } from "../../shared/settings-transfer.js";
import { t } from "../../shared/strings/index.js";
import { sendDiag } from "../diagnostics.js";
import { confirm } from "../look/kit/confirm.js";
import { appendOutput } from "../output/log.js";
import { carryWindow, runningInWindow } from "../window-scope.js";
import { sayDone, sayFailed, undoAndSay } from "./feedback.js";
import { askMainToWrite, listSettings, settleSettings } from "./registry.js";
import { restartAfterwards } from "./restart.js";
import { type OwnWay, recordSettingChange, snapOf, undoSettingEntry } from "./undo.js";
import { SETTINGS_WINDOW } from "./window-key.js";

const RESTORE_FAILED: SettingsFileProblem = { key: "settings.import.restoreFailed" };

/** A bridge call that threw: a warning in the diagnostics log, with its cause. */
function bridgeFailed(msg: string, error: unknown): void {
  sendDiag({
    type: "log",
    payload: {
      t: new Date().toISOString(),
      level: "warn",
      proc: "ui",
      msg,
      data: { error: String(error) },
    },
  });
}

/** Asks where to save, writes the file, and says how it went. */
export async function exportSettingsToFile(): Promise<void> {
  // said where the export ran (review I1), after the file chooser
  const back = carryWindow();
  let r: Awaited<ReturnType<typeof window.kinetic.settings.exportTo>>;
  try {
    r = await window.kinetic.settings.exportTo();
  } catch (e) {
    // the bridge itself failed (a lost channel): its cause to the diagnostics log; said as a
    // failed export, where the dialog says things, never as an internal error behind the dialog
    bridgeFailed("settings export failed", e);
    back(() => sayFailed(settingsFileParts({ key: "settings.export.failed" })));
    return;
  }
  if ("cancelled" in r) return;
  const done = r;
  back(() => {
    if ("problem" in done) sayFailed(settingsFileParts(done.problem));
    else sayDone(t("settings.export.done"), "info");
  });
}

/** The most Output lines one import (or its undo) writes; the rest are one summary line. */
export const MAX_IMPORT_LINES = 20;
/** Ids longer than this are cut in Output lines. */
const MAX_ID_SHOWN = 80;

/** An id as an Output line shows it: cut at 80 characters, control characters escaped, so a
    crafted id can't fill Output or forge a line of its own. */
function shown(id: string): string {
  const chars = [...id];
  const cut = chars.length > MAX_ID_SHOWN ? `${chars.slice(0, MAX_ID_SHOWN).join("")}…` : id;
  let out = "";
  for (const c of cut) {
    const n = c.codePointAt(0) ?? 0;
    const control = n < 0x20 || (n >= 0x7f && n <= 0x9f) || n === 0x2028 || n === 0x2029;
    out += !control ? c : c === "\n" ? "\\n" : `\\u${n.toString(16).padStart(4, "0")}`;
  }
  return out;
}

type Line = { level: "info" | "warn"; text: string };

/** Writes `lines` to Output, at most `MAX_IMPORT_LINES` of them, then one line for the rest. */
function writeLines(lines: readonly Line[]): void {
  const source = "Settings";
  for (const l of lines.slice(0, MAX_IMPORT_LINES)) appendOutput({ ...l, source });
  const more = lines.length - MAX_IMPORT_LINES;
  if (more > 0) appendOutput({ level: "warn", source, text: `Settings import: …and ${more} more` });
}

/** The Output lines of an import: each kept id that no installed extension declares, and each
    skipped id with its reason. */
function report(r: ImportResult): void {
  const registered = new Set(listSettings().map((d) => d.id));
  const lines: Line[] = [];
  for (const id of r.kept) {
    if (registered.has(id)) continue; // an installed extension's setting: simply imported
    lines.push({
      level: "info",
      text: isSettingId(id)
        ? `Settings import kept ${shown(id)} for an extension that isn't installed`
        : `Settings import kept ${shown(id)} from an older Kinetic`,
    });
  }
  for (const s of r.skipped)
    lines.push({ level: "warn", text: `Settings import skipped ${shown(s.id)}: ${s.reason}` });
  if (r.previous.length === 0 && r.skipped.length === 0)
    lines.push({ level: "warn", text: "Settings import: the file holds no settings" });
  writeLines(lines);
}

/** Undo of one import: puts back what it changed, except settings changed since (kept, listed).
    Answers "kept" when the restore failed (said), so Settings' undo keeps its entry to try again
    (re-review minor 3), else "done". */
async function undoImport(r: ImportResult): Promise<OwnWay> {
  const back = carryWindow();
  let left: readonly string[];
  try {
    // main's changes are this undo's, named so by Settings' undo (`askMainToWrite`), asked in
    // the window the undo ran in
    ({ left } = await back(() =>
      askMainToWrite(
        r.previous.map((p) => p.id),
        "importUndo",
        () => window.kinetic.settings.restore(r.previous),
      ),
    ));
  } catch {
    back(() => sayFailed(settingsFileParts(RESTORE_FAILED)));
    return "kept";
  }
  writeLines(
    left.map((id) => ({
      level: "info",
      text: `Settings import undo kept ${shown(id)}: changed since the import`,
    })),
  );
  back(() =>
    sayDone(
      left.length > 0
        ? t("settings.import.undonePartly", { count: left.length })
        : t("settings.import.undone"),
      "info",
    ),
  );
  return "done";
}

/** How an applied import went, to say (with Undo when anything changed), and whether it changed
    anything. Its Output lines are written now; the message is said by `say`, once whatever asked
    has closed, in the window the import ran in (`back`). */
async function importOutcome(
  r: ImportResult | { problem: SettingsFileProblem },
  back: ReturnType<typeof carryWindow>,
): Promise<{ changed: boolean; say: () => void }> {
  if ("problem" in r) {
    const problem = r.problem;
    return { changed: false, say: () => back(() => sayFailed(settingsFileParts(problem))) };
  }
  report(r);
  // the settings main wrote are read before the Undo is offered: the dialog ends an offer when
  // a setting changes after it, and this read is no such change
  await settleSettings();
  if (r.previous.length === 0)
    return { changed: false, say: () => back(() => sayDone(t("settings.import.none"), "warn")) };
  const undo = {
    label: t("settings.import.undo"),
    run: async (): Promise<void> => {
      await undoImport(r);
    },
  };
  // run in Settings' window: one entry of its undo, whose Ctrl+Z and footer Undo are the same
  // (review I3); main's restore is its way back
  if (back(() => runningInWindow()) === SETTINGS_WINDOW) {
    const entry = recordSettingChange(
      r.previous.map((p) => ({
        id: p.id,
        before: p.had ? { value: p.value } : undefined,
        after: snapOf(p.id),
      })),
      () => undoImport(r),
    );
    undo.run = () => undoAndSay(() => undoSettingEntry(entry));
  }
  // in use now, but main's settings are in memory only (the file couldn't be read)
  if (r.notSaved)
    return {
      changed: true,
      say: () => back(() => sayDone(t("settings.import.notSaved"), "warn", undo)),
    };
  const text =
    r.skipped.length > 0
      ? t("settings.import.partial", { count: r.skipped.length })
      : t("settings.import.done");
  return { changed: true, say: () => back(() => sayDone(text, "info", undo)) };
}

/** Asks to be sure, then for a file, imports it, and says how it went (with Undo when anything
    changed). Cancel, Escape or a cancelled file chooser change nothing. When it asks, the import
    runs inside the question and is said once it has closed; if the import changes a setting that
    applies after a restart, the question offers "Restart Kinetic Afterwards"
    (`restartAfterwards`), which follows the import there. */
export async function importSettingsFromFile(): Promise<void> {
  // The plan main still keeps the file of: whichever way this ends without applying it (Cancel,
  // nothing to import, a failure), the file is dropped here, in one place.
  let kept: string | undefined;
  // said, and asked, where the import ran (review I1), after the file chooser
  const back = carryWindow();
  try {
    const plan = await window.kinetic.settings.importPlan();
    if ("cancelled" in plan) return;
    if ("problem" in plan) {
      const problem = plan.problem;
      back(() => sayFailed(settingsFileParts(problem)));
      return;
    }
    kept = plan.token;
    // every value already matches: nothing to write, ask or undo
    if (plan.changes.length === 0 && plan.skipped === 0 && plan.total > 0) {
      back(() => sayDone(t("settings.import.nothing"), "info"));
      return;
    }
    // ask only when a value the user set would be replaced; if one more is at risk by the time
    // it is applied (a setting changed meanwhile), main answers `stale` and the page asks again
    let current: ImportPlan = plan;
    for (;;) {
      const next: { stale?: ImportPlan } = {};
      const token = current.token;
      // whether it changed anything (stale, refused or nothing usable: no, so nothing restarts)
      // and what to say, once the question (if any) has closed
      const apply = async (): Promise<{ changed: boolean; say: () => void }> => {
        // asked in the window the import ran in: past the file chooser's wait, only `back`
        // still knows it (re-review minor 2)
        const answer = await back(() =>
          askMainToWrite(current.changes, "import", () =>
            window.kinetic.settings.importApply(token),
          ),
        );
        if ("stale" in answer) {
          next.stale = answer.stale;
          kept = answer.stale.token;
          return { changed: false, say: () => {} };
        }
        kept = undefined;
        return await importOutcome(answer, back);
      };
      if (current.lost.length > 0) {
        const ask = current;
        const yes = await back(() =>
          confirm({
            title: t("settings.import.confirm.title"),
            body: t("settings.import.confirm.body", { count: ask.lost.length }),
            action: t("settings.import.confirm.action"),
            run: apply,
            busy: t("settings.import.busy"),
            afterwards: restartAfterwards(ask.changes),
          }),
        );
        if (!yes) return;
      } else (await apply()).say();
      if (!next.stale) return;
      current = next.stale;
    }
  } catch (e) {
    // as for an export: nothing was imported, said where the dialog says things
    bridgeFailed("settings import failed", e);
    back(() => sayFailed(settingsFileParts({ key: "settings.import.failed" })));
  } finally {
    if (kept !== undefined) await window.kinetic.settings.importDrop(kept).catch(() => {});
  }
}
