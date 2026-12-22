/**
 * Importing in the app (`imports:*`): the files the user picked or dropped, through the one import
 * (import-files.ts), as a job that can be canceled and that the app's ending waits for. The page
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
  type WebContents,
} from "electron";
import type { ImportAnswer, ImportedAsset, ImportWrite, ShownJob } from "../shared/imports.js";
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
const NOT_SAVED: Refusal = {
  code: "import.notSaved",
  message: say`The change to the project wasn't made. Nothing was added.`,
};

/** Tells the page the running jobs: at once when one starts or ends, else a few times a second. */
export function jobsToPage(page: () => WebContents | undefined): (jobs: Job[]) => void {
  let ids = "";
  let last = 0;
  return (jobs) => {
    const now = Date.now();
    const next = jobs.map((j) => j.id).join();
    if (next === ids && now - last < SHOW_EVERY_MS) return;
    ids = next;
    last = now;
    const shown = jobs.map(({ id, done, total }): ShownJob => ({ id, done, total }));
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
  io?: FileIo | undefined;
  testHooks?: boolean | undefined;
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

  h.handle("imports:choose", async (e, title) => {
    h.requireUi(e, "imports:choose");
    if (h.testHooks && process.env.KINETIC_TEST_IMPORT_FILES !== undefined)
      return JSON.parse(process.env.KINETIC_TEST_IMPORT_FILES) as string[];
    // no filter: a file Kinetic can't use is refused with the reason, not dimmed without one
    const options = {
      ...(typeof title === "string" ? { title } : {}),
      properties: ["openFile" as const, "multiSelections" as const],
    };
    const win = BrowserWindow.fromWebContents(e.sender);
    const r = await (win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options));
    return r.canceled ? [] : r.filePaths;
  });

  h.handle("imports:run", async (e, run, sessionId, given): Promise<ImportAnswer> => {
    h.requireUi(e, "imports:run");
    if (typeof run !== "number") throw new Error("imports:run expects a number");
    if (
      !Array.isArray(given) ||
      given.length === 0 ||
      given.length > MOST_FILES ||
      !given.every((f): f is string => typeof f === "string" && isAbsolute(f) && !f.includes("\0"))
    )
      throw new Error("imports:run expects full paths");
    const files: string[] = given;
    const dir = h.folderOf(sessionId);
    if (dir === undefined) return { ok: false, problem: CLOSED, refused: [] };
    const page = e.sender;
    const left = era.signal;
    const work = h.jobs.run("import", (signal, progress) =>
      importFiles({
        dir,
        files,
        signal: AbortSignal.any([signal, left]),
        progress,
        ...(h.io ? { io: h.io } : {}),
        write: (calls, came) => {
          if (left.aborted || page.isDestroyed()) return Promise.resolve(CLOSED);
          const id = ++last;
          return new Promise((settle) => {
            asked.set(id, settle);
            const write: ImportWrite = {
              id,
              run,
              sessionId: sessionId as number,
              calls,
              files: came.map(shownFile),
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
