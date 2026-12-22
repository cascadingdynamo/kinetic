/**
 * The page's side of an export (main/app-export.ts does the work): what runs or ran last, how one
 * is asked for, and the question before a quit stops it (shell/unsaved-ending.ts).
 */
import type { ExportAsk, ExportStart, ExportState } from "../shared/exports.js";
import { t } from "../shared/strings/index.js";
import { commandStatesChanged } from "./commands/registry.js";
import { changesAnsweredInTime, unsavedCount } from "./history.js";
import { notifyAll } from "./listeners.js";
import { confirm } from "./look/kit/confirm.js";

let current: ExportState | null = null;
const listeners = new Set<() => void>();

export const exportState = (): ExportState | null => current;
export const exportRunning = (): boolean => current?.state === "running";
export function subscribeExport(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Connects the page to main's export, also one that a page before this one started. */
export function connectExports(): () => void {
  const { exports } = window.kinetic;
  let heard = false;
  const take = (state: ExportState | null) => {
    const was = exportRunning();
    current = state;
    notifyAll(listeners, "export listener");
    // Export Video… can't run meanwhile
    if (was !== exportRunning()) commandStatesChanged();
  };
  const off = exports.onState((state) => {
    heard = true;
    take(state);
  });
  void exports.state().then(
    (state) => {
      if (!heard && state) take(state);
    },
    () => {},
  );
  return off;
}

/** Asks for an export, once the changes on screen are saved: the video is made from the file. */
export async function startExport(ask: ExportAsk): Promise<ExportStart> {
  if (!(await changesAnsweredInTime()) || unsavedCount() > 0)
    return {
      ok: false,
      problem: {
        code: "export.notSaved",
        message: t("export.notSaved"),
      },
    };
  return window.kinetic.exports.start(ask);
}

/** True when the app may quit: no export runs, or the user lets it be stopped. */
export async function confirmStopExport(): Promise<boolean> {
  if (!exportRunning()) return true;
  return confirm({
    title: t("export.quit.title"),
    body: t("export.quit.body"),
    action: t("export.quit.action"),
    cancel: t("export.quit.keep"),
    variant: "danger",
  });
}
