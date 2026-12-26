/**
 * Importing in the app (`imports:*`): the files the user picked or dropped, through the one import
 * (import-files.ts), as a job that can be canceled and that the app's ending waits for. The page
 * never chooses a path to read. Main keeps what its own dialog gave and what the preload heard dropped
 * (ui/preload.ts), each only until it is used, replaced or its project or page is gone. The page
 * writes the change itself (`imports:write`), so an import is one entry of its history like any
 * other edit, with the clips it adds. A project that closes, or a page that goes, ends its
 * imports: they add nothing and take their copies back, unless the change was made by then.
 */
import { basename, isAbsolute } from "node:path";
import { say } from "@kinetic/engine";
import type { Refusal } from "@kinetic/project";
import {
  BrowserWindow,
  dialog,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type OpenDialogOptions,
  type WebContents,
} from "electron";
import type {
  ImportAnswer,
  ImportedAsset,
  ImportSource,
  ImportWrite,
  Relink,
  ShownJob,
} from "../shared/imports.js";
import { isAssetFile } from "../shared/relink.js";
import type { FileIo } from "./atomic-file.js";
import { type ImportedFile, importFiles } from "./import-files.js";
import type { createJobs, Job } from "./jobs.js";

/** At most this many files in one import. */
const MOST_FILES = 10_000;
/** The page hears of progress at most this often. */
const SHOW_EVERY_MS = 100;

const CLOSED: Refusal = {
  code: "import.closed",
  message: say`The project was closed during the import. Nothing was added.`,
};
const NOT_CHOSEN: Refusal = {
  code: "import.notChosen",
  message: say`No files were chosen or dropped for this import. Choose or drop them again.`,
};
const NOT_SAVED: Refusal = {
  code: "import.notSaved",
  message: say`The change to the project wasn't made. Nothing was added.`,
};

/** Tells the page the running imports: at once when one starts, ends or changes its step, else a
    few times a second. */
export function jobsToPage(page: () => WebContents | undefined): (jobs: Job[]) => void {
  let shape = "";
  let last = 0;
  return (all) => {
    // an export tells the page about itself (app-export.ts)
    const jobs = all.filter((j) => j.name === "import");
    const now = Date.now();
    const next = jobs.map((j) => `${j.id} ${j.step}`).join();
    if (next === shape && (next === "" || now - last < SHOW_EVERY_MS)) return;
    shape = next;
    last = now;
    const shown = jobs.map(
      ({ id, done, total, step }): ShownJob => ({ id, done, total, ...(step ? { step } : {}) }),
    );
    page()?.send("imports:jobs", shown);
  };
}

export interface AppImportHost {
  handle(channel: string, fn: (e: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void;
  listen(channel: string, fn: (e: IpcMainEvent, ...args: unknown[]) => void): void;
  /** Throws unless the call is the app's own page's. */
  requireUi(e: IpcMainInvokeEvent, call: string): void;
  fromUi(e: IpcMainEvent): boolean;
  jobs: ReturnType<typeof createJobs>;
  /** The folder of the project open as this session, unless it is closing. */
  folderOf(sessionId: unknown): string | undefined;
  /** Once every project write asked for so far has ended. */
  writesDone(): Promise<unknown>;
  /** Has the open project read again. */
  lookAgain(): void;
  io?: FileIo | undefined;
  testHooks?: boolean | undefined;
}

const isFullPath = (f: unknown): f is string =>
  typeof f === "string" && isAbsolute(f) && !f.includes("\0");

/** What the page asks a file for; undefined for a plain import. */
function relinkOf(given: unknown): Relink | undefined {
  if (given === undefined) return undefined;
  const { asset, type, path, missing } = (given ?? {}) as Partial<Relink>;
  const shown = { id: asset, type, path };
  if (!isAssetFile(shown) || typeof missing !== "boolean")
    throw new Error("imports:choose expects an asset and whether its file is missing");
  return { asset: shown.id, type: shown.type, path: shown.path, missing };
}

const shownFile = (f: ImportedFile): ImportedAsset => {
  const { index, asset, already } = f;
  const base = { index, asset, already, name: basename(f.path) };
  if (f.kind === "image")
    return { ...base, kind: f.kind, width: f.width, height: f.height, moving: f.moving };
  return f.kind === "audio"
    ? { ...base, kind: f.kind, seconds: f.seconds }
    : { ...base, kind: f.kind };
};

interface Offered {
  page: WebContents;
  files: string[];
  relink?: Relink;
}

/** Registers the handlers. */
export function registerAppImport(h: AppImportHost): {
  /** The open project or the page is gone: its imports end. Resolves once they have cleaned up. */
  end(): Promise<void>;
} {
  let last = 0;
  /** Changes the page was asked to make and hasn't answered, by number. */
  const asked = new Map<number, (refusal: Refusal | null) => void>();
  let era = new AbortController();
  const running = new Set<Promise<unknown>>();
  /** The files the page may import: the latest of each kind, for the page they were given to. */
  let offered: Partial<Record<ImportSource, Offered>> = {};
  const offer = (from: ImportSource, page: WebContents, files: unknown, relink?: Relink) => {
    delete offered[from];
    if (!Array.isArray(files) || files.length === 0 || !files.every(isFullPath)) return 0;
    offered[from] = { page, files, ...(relink ? { relink } : {}) };
    return files.length;
  };

  h.handle("imports:choose", async (e, title, given) => {
    h.requireUi(e, "imports:choose");
    const relink = relinkOf(given);
    if (h.testHooks && process.env.KINETIC_TEST_IMPORT_FILES !== undefined)
      return offer(
        "dialog",
        e.sender,
        JSON.parse(process.env.KINETIC_TEST_IMPORT_FILES) as unknown,
        relink,
      );
    // no filter: a file Kinetic can't use is refused with the reason, not dimmed without one
    const options: OpenDialogOptions = {
      ...(typeof title === "string" ? { title } : {}),
      // a Mac shows no title, and which file is asked for matters here
      ...(relink && typeof title === "string" ? { message: title } : {}),
      properties: relink ? ["openFile"] : ["openFile", "multiSelections"],
    };
    const asked = era;
    const win = BrowserWindow.fromWebContents(e.sender);
    const r = await (win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options));
    // the project it was opened for may be gone
    return r.canceled || era !== asked ? 0 : offer("dialog", e.sender, r.filePaths, relink);
  });

  h.listen("imports:dropped", (e, files) => {
    if (h.fromUi(e)) offer("drop", e.sender, files);
  });

  h.handle("imports:run", async (e, run, sessionId, from): Promise<ImportAnswer> => {
    h.requireUi(e, "imports:run");
    if (typeof run !== "number") throw new Error("imports:run expects a number");
    if (from !== "dialog" && from !== "drop") throw new Error("imports:run expects dialog or drop");
    const given = offered[from];
    delete offered[from]; // good for one import, also a refused one
    const dir = h.folderOf(sessionId);
    if (dir === undefined) return { ok: false, problem: CLOSED, refused: [] };
    const page = e.sender;
    if (given?.page !== page) return { ok: false, problem: NOT_CHOSEN, refused: [] };
    const { files, relink } = given;
    if (files.length > MOST_FILES) throw new Error("imports:run: too many files");
    const left = era.signal;
    const work = h.jobs.run("import", (signal, progress) =>
      importFiles({
        dir,
        files,
        signal: AbortSignal.any([signal, left]),
        progress,
        converting: (before, total) => progress(before, total, "converting"),
        ...(h.io ? { io: h.io } : {}),
        ...(relink ? { relink: { ...relink, sessionId: sessionId as number } } : {}),
        write: (calls, came, choice) => {
          // a closing project takes no change, though `end` comes only after its last saves
          if (left.aborted || page.isDestroyed() || h.folderOf(sessionId) === undefined)
            return Promise.resolve(CLOSED);
          const id = ++last;
          return new Promise((settle) => {
            asked.set(id, settle);
            const write: ImportWrite = {
              id,
              run,
              sessionId: sessionId as number,
              calls,
              files: came.map(shownFile),
              ...(choice ? { choice } : {}),
            };
            page.send("imports:write", write);
          });
        },
      }),
    );
    running.add(work);
    try {
      const r = await work;
      const refused = r.refused.map(({ file, refusal }) => ({
        name: basename(file),
        code: refusal.code,
        message: refusal.message,
      }));
      // the file is back, though the project as shown still says it is missing
      if (r.ok && relink && r.files.length === 0) h.lookAgain();
      if (r.ok) return { ok: true, files: r.files.map(shownFile), refused };
      const { code, message } = left.aborted ? CLOSED : r.refusal;
      const short = r.short === undefined ? {} : { short: r.short };
      return { ok: false, problem: { code, message }, ...short, refused };
    } finally {
      running.delete(work);
    }
  });

  h.listen("imports:written", (e, id, made) => {
    if (!h.fromUi(e) || typeof id !== "number") return;
    asked.get(id)?.(made === true ? null : NOT_SAVED);
    asked.delete(id);
  });

  h.handle("imports:cancel", (e, id) => {
    h.requireUi(e, "imports:cancel");
    if (typeof id === "number") h.jobs.cancel(id);
  });

  return {
    async end() {
      era.abort();
      era = new AbortController();
      offered = {};
      const waiting = [...asked.values()];
      asked.clear();
      const imports = [...running];
      if (waiting.length > 0) {
        // the change may be on its way to the disk: the copies stay only if it lands
        await h.writesDone();
        for (const settle of waiting) settle(CLOSED);
      }
      await Promise.allSettled(imports);
    },
  };
}
