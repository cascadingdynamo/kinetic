/**
 * The page's side of an export (main/app-export.ts does the work): what runs or ran last, how one
 * is asked for, what is said when it ends, and the question before a quit stops it
 * (shell/unsaved-ending.ts). What the status bar shows of it (exporting/ExportStatus.tsx) is here
 * too: a finished or failed export stays there until it was opened, or the next one starts.
 */
import type { ExportAsk, ExportStart, ExportState } from "../shared/exports.js";
import { t, userText } from "../shared/strings/index.js";
import { commandStatesChanged } from "./commands/registry.js";
import { doneWords, failureWords } from "./exporting/export-words.js";
import { notifyAll } from "./listeners.js";
import { confirm } from "./look/kit/confirm.js";
import { keepFocusAcross } from "./look/kit/focus-modality.js";
import { mainWindow } from "./look/kit/host-window.js";
import { appendOutput } from "./output/log.js";
import { useStore } from "./store.js";
import { unsavedForVideo } from "./unsaved-sources.js";

let current: ExportState | null = null;
/** The ended export whose result was read: the status bar shows it no more. */
let seen: number | undefined;
/** The status bar's popover is open. */
let open = false;
/** Since when the open popover tells how the export ended. */
let toldSince = 0;
/** A result shown for less than this was not read: a double click, or an export that ended just as
    its popover was closed. */
const READ_MS = 1000;
/** What a screen reader hears of the export; a toast says its end while the popover is shut. */
let said = "";
/** Since when, and from which frame, the running export draws. */
let pace: { id: number; at: number; done: number } | undefined;
let left: number | null = null;
const listeners = new Set<() => void>();

export const exportState = (): ExportState | null => current;
export const exportRunning = (): boolean => current?.state === "running";
export function subscribeExport(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** What the status bar shows. */
export const shownExport = (): Exclude<ExportState, { state: "cancelled" }> | null =>
  current && current.state !== "cancelled" && current.id !== seen ? current : null;
export const exportOpen = (): boolean => open;
export const exportSaid = (): string => said;
/** The minutes a running export still takes, rounded up; null until its speed is known. */
export const exportMinutesLeft = (): number | null => left;

/** Opens or shuts the status bar's popover. One that told for a while how an export ended was read. */
export function openExport(on: boolean): void {
  if (on === open) return;
  if (on) toldSince = performance.now();
  const ended = !on && !exportRunning();
  const read = ended && performance.now() - toldSince >= READ_MS;
  const tell = () => {
    open = on;
    if (ended) said = "";
    if (read) seen = current?.id;
    notifyAll(listeners, "export listener");
  };
  // the button it was opened with goes too: the keyboard mustn't
  if (read) keepFocusAcross(tell);
  else tell();
}

/** A button of the popover was pressed, so what it tells was read, however short a time. */
export function exportRead(): void {
  toldSince = Number.NEGATIVE_INFINITY;
}

/** The user is back from another app, where nobody read what the popover told; a press still counts. */
function tellAnew(): void {
  if (toldSince !== Number.NEGATIVE_INFINITY) toldSince = performance.now();
}

/** An export is measured this long before its time left is told. */
const MEASURE_MS = 3000;
/** The minutes left at the speed since `from`, rounded up; null while that says too little. */
export function minutesLeft(
  from: { at: number; done: number },
  now: number,
  done: number,
  total: number,
): number | null {
  const ms = now - from.at;
  if (ms < MEASURE_MS || done <= from.done) return null;
  return Math.ceil(((ms / (done - from.done)) * (total - done)) / 60_000);
}

function measure(state: ExportState | null): void {
  if (state?.state !== "running" || state.step !== "drawing") {
    left = null;
    return;
  }
  const { id, done, total } = state;
  const now = performance.now();
  if (pace?.id !== id) pace = { id, at: now, done };
  left = minutesLeft(pace, now, done, total);
}

/** The details of how an export ended, in Output. */
function logEnd(state: ExportState): void {
  if (state.state === "failed")
    appendOutput({ level: "error", source: "Export", text: state.problem.message });
  else if (state.state === "done")
    for (const text of [...state.warnings, ...state.notes])
      appendOutput({ level: "warn", source: "Export", text });
}

/** Says once how an export ended: a toast, or the open popover's own words. */
function sayEnd(state: ExportState): void {
  const { toast } = useStore.getState();
  const name = userText(state.name);
  if (state.state === "cancelled") {
    if (state.by === "user") toast(t("export.canceled"));
    else toast(t("export.stopped"), "warn");
  } else if (state.state === "failed") {
    const what = t("export.failed", { name });
    const words = t("app.error.toast", { what, fix: failureWords(state.problem.code).fix });
    if (open) said = words;
    else toast(words, "bad");
  } else if (state.state === "done") {
    const { tone, toast: words } = doneWords(state);
    if (open) said = words;
    else toast(words, tone);
  }
}

/** Connects the page to main's export, also one that a page before this one started. */
export function connectExports(): () => void {
  const { exports } = window.kinetic;
  let heard = false;
  const take = (state: ExportState | null) => {
    const was = exportRunning();
    const shown = shownExport() !== null;
    // one that ended before this page was loaded has its details in no Output yet
    const news = was || current?.id !== state?.id;
    current = state;
    measure(state);
    if (state?.state === "running") {
      // not at "starting": the dialog is still open then, and silences the page behind it
      said = state.step === "starting" ? "" : t("export.now", { name: userText(state.name) });
    } else {
      said = "";
      if (was) toldSince = performance.now();
      if (state && news) logEnd(state);
      if (was && state) sayEnd(state);
    }
    const tell = () => {
      if (!shownExport()) open = false;
      notifyAll(listeners, "export listener");
    };
    // its button goes with it: the keyboard mustn't
    if (shown && !shownExport()) keepFocusAcross(tell);
    else tell();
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
  mainWindow().addEventListener("focus", tellAnew);
  return () => {
    mainWindow().removeEventListener("focus", tellAnew);
    off();
  };
}

/** What `ask` answers once all that main draws from is saved: it reads the files, not the screen. */
export async function onceSaved<T>(ask: () => Promise<T>) {
  const unsaved = await unsavedForVideo();
  if (!unsaved) return ask();
  const problem =
    unsaved === "code"
      ? { code: "export.codeNotSaved", message: t("export.codeNotSaved") }
      : { code: "export.notSaved", message: t("export.notSaved") };
  return { ok: false as const, exists: undefined, problem };
}

/** Asks for an export. */
export const startExport = (ask: ExportAsk): Promise<ExportStart> =>
  onceSaved(() => window.kinetic.exports.start(ask));

/** Whether the file `name` that is there may be replaced. */
export const confirmReplace = (name: string): Promise<boolean> =>
  confirm({
    title: t("export.replace.title", { name }),
    body: t("export.replace.body"),
    action: t("export.replace.action"),
    cancel: t("export.cancel"),
    variant: "danger",
  });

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
