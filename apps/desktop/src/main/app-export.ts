/**
 * Exporting from the app (`exports:*`, design 2026-12-21): one export at a time, as a job
 * (jobs.ts), in a render host of its own that is closed afterwards. It draws, checks and writes
 * through the one path the command line and agents use (`RenderHost.exportMp4`), from the project
 * as it was on disk when Export was pressed, so editing, closing or opening another project
 * doesn't touch it. The page never names a path: main keeps the folder it showed, and takes a file
 * name for it. A file that is there is replaced only after a yes to that very file.
 */
import type { BigIntStats } from "node:fs";
import { lstat, stat } from "node:fs/promises";
import { basename, dirname, join, sep } from "node:path";
import {
  BUILTIN_COMPONENTS,
  BUILTIN_MODIFIERS,
  projectLength,
  quoted,
  renamed,
  type Sentence,
  say,
} from "@kinetic/engine";
import { isRefusal, type Project, type Refusal, validateProject } from "@kinetic/project";
import { BrowserWindow, dialog, type IpcMainInvokeEvent, type WebContents } from "electron";
import type {
  ExportOpened,
  ExportPlace,
  ExportProblem,
  ExportRoom,
  ExportStart,
  ExportState,
} from "../shared/exports.js";
import { isDeviceName } from "../shared/file-name.js";
import type { AppState } from "../shared/state-schema.js";
import type { LoadPayload } from "../worker/protocol.js";
import {
  checkSpace,
  ExportRefusedError,
  estimatedBytes,
  madeHow,
  STALL_MS,
  soundOf,
  soundWrong,
} from "./export-checks.js";
import { CannotWriteError, exportNameFits, removeLeftover } from "./export-partial.js";
import { freeBytes, RESERVE } from "./free-space.js";
import type { createJobs } from "./jobs.js";
import { buildLoadPayload } from "./load-payload.js";
import { MAX_REFUSAL } from "./mcp/budgets.js";
import {
  blocked,
  errorsOf,
  exportRange,
  failureOf,
  NOTHING_TO_EXPORT,
  unchanged,
} from "./mcp/export-file.js";
import { isAbsent, outputRefusal, whyNotWrite } from "./output-guard.js";
import { loadProjectFolder } from "./project-folder.js";
import type { RenderHost } from "./render-host.js";
import { unlessStopped } from "./unless-stopped.js";
import { type ExportSounds, exportSounds } from "./waveform-files.js";

/** The page hears of progress at most this often. */
const SHOW_EVERY_MS = 100;
/** The most names tried beside a taken one. */
const MOST_NAMES = 100;
/** How often the project is read when its files change meanwhile. */
const MOST_READS = 3;

export type ExportRenderer = Pick<RenderHost, "exportMp4" | "renderFrame" | "close">;

/** If canceled during startup the job can end now, but still owns the late host. */
export async function awaitHost<T extends Pick<RenderHost, "close">>(
  starting: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  try {
    return await unlessStopped(starting, signal);
  } catch (error) {
    void starting.then((late) => late.close()).catch(() => {});
    throw error;
  }
}

type Remembered = Pick<AppState, "exporting" | "exportPlaces">;
/** A change of it, or what makes one from the state as it is once earlier changes are saved. */
type Change = Remembered | ((now: Remembered) => Remembered);
type Note = NonNullable<Remembered["exporting"]>[number];
const sameNote = (a: Note, b: Note) => a.out === b.out && a.pid === b.pid && a.saved === b.saved;

export interface AppExportHost {
  handle(channel: string, fn: (e: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void;
  /** Throws unless the call is the app's own page's. */
  requireUi(e: IpcMainInvokeEvent, call: string): void;
  page(): WebContents | undefined;
  jobs: ReturnType<typeof createJobs>;
  /** The folder of the project open as this session, unless it is closing. */
  folderOf(sessionId: unknown): string | undefined;
  /** Once every project write asked for so far has ended; false when that takes too long. */
  writesDone(): Promise<boolean>;
  state: { get(): Remembered; update(change: Change): Promise<unknown> };
  /** A render host for one export. */
  startHost(): Promise<ExportRenderer>;
  /** Keeps the computer from sleeping until the answer is called. */
  keepAwake(): () => void;
  /** Shows a file in the system's file manager. */
  show(file: string): void;
  /** Opens a file in the system's app for it; answers why it couldn't, or "". */
  play(file: string): Promise<string>;
  log(message: string, data: Record<string, unknown>): void;
  /** Tests only: the folder dialog's answer comes from KINETIC_TEST_EXPORT_FOLDER. */
  testHooks?: boolean | undefined;
}

type Refused = { ok: false; exists?: undefined; problem: ExportProblem };
export const problem = (code: string, message: string): Refused => ({
  ok: false,
  problem: { code, message },
});
const RUNNING = problem("export.running", say`An export is running. Only one can run at a time.`);
export const CLOSED = problem("export.closed", say`The project was closed. Nothing was exported.`);
const NO_PLACE = problem("export.noPlace", say`No folder was chosen for this export.`);
export const NOT_SAVED = problem(
  "export.notSaved",
  say`The last changes to the project are still being saved, so the export would lack them. Nothing was exported.`,
);
const CHANGING = problem(
  "export.failed",
  say`The project's files kept changing while they were read. Nothing was exported.`,
);
export const BAD_NAME = problem(
  "export.badName",
  say`The file can't have this name: it is empty, starts with a dot, or holds something that file names can't.`,
);
export const LONG_NAME = problem("export.nameTooLong", say`The file's name is too long.`);
const NO_FOLDER = problem("export.noFolder", say`The folder for the file isn't there.`);
const FOLDER_THERE = problem("export.folderThere", say`A folder has the file's name.`);

/** The file name with `ending` for what the user typed, or null when no file can have it. */
export function outputName(
  typed: string,
  ending: ".mp4" | ".png",
  platform = process.platform,
): string | null {
  const name = typed.trim();
  const has = name.toLowerCase().endsWith(ending);
  const stem = (has ? name.slice(0, -ending.length) : name).trimEnd();
  const odd = platform === "win32" && (/[<>:"|?*]/.test(stem) || isDeviceName(stem));
  // biome-ignore lint/suspicious/noControlCharactersInRegex: these are what a name can't hold
  if (stem === "" || odd || /^\.|[\\/\u0000-\u001f]/.test(stem)) return null;
  return `${stem}${ending}`;
}
export const videoName = (typed: string, platform = process.platform) =>
  outputName(typed, ".mp4", platform);

/** With what is wrong in the project, which a refusal gives apart. */
const told = ({
  code,
  message,
  wrong = [],
}: Refusal & { message: Sentence; wrong?: string[] }): ExportProblem => {
  // the agents' word for it
  const said = renamed(message, { out_file: "the video" });
  let [text, n] = [`${said} ${wrong[0] ?? ""}`.trimEnd(), 1];
  // as long as an agent's refusal, with room for the count
  while (n < wrong.length && text.length + (wrong[n]?.length ?? 0) < MAX_REFUSAL - 50)
    text += `; ${wrong[n++]}`;
  return { code, message: n < wrong.length ? `${text}; and ${wrong.length - n} more` : text };
};
/** `message` without the folder of the file `out`, since agents can read Output. */
function withoutFolder(message: string, out: string): string {
  const folder = dirname(out);
  // as it is, and as a sentence quotes it
  for (const at of [folder, quoted(folder).slice(1, -1)])
    message = message.replaceAll(at.endsWith(sep) ? at : at + sep, "").replaceAll(at, basename(at));
  return message;
}
/** `out`: the path of the file, which is `what`. */
export const problemOf = (error: unknown, out?: string, what = "video"): ExportProblem => {
  if (error instanceof CannotWriteError) {
    const message = out === undefined ? error.message : withoutFolder(error.message, out);
    return { code: error.taken ? "export.nameTaken" : "export.cannotWrite", message };
  }
  const known = failureOf(error);
  if (known?.code === "export.cannotWrite" && !(error instanceof ExportRefusedError)) {
    const { code } = error as NodeJS.ErrnoException;
    return {
      code: known.code,
      message: `The ${what} couldn't be written${code ? ` (${code})` : ""}.`,
    };
  }
  if (known)
    return {
      ...told(known),
      ...(error instanceof ExportRefusedError ? { code: error.inApp } : {}),
    };
  return { code: "export.failed", message: error instanceof Error ? error.message : String(error) };
};

/** What is at `path`, a link itself and not what it leads to; null when nothing is. */
export const at = (path: string) =>
  lstat(path, { bigint: true }).catch((e: unknown) => {
    if (isAbsent(e)) return null;
    throw e;
  });
/** Whether `b` is still the exported file `a`. Not by its changed time: a player notes on the file
    that it was opened. */
export const sameVideo = (a: BigIntStats, b: BigIntStats) =>
  (["dev", "ino", "size", "mtimeNs", "birthtimeNs"] as const).every((k) => a[k] === b[k]);

async function copyOf(project: Awaited<ReturnType<typeof loadProjectFolder>>) {
  const load = await buildLoadPayload(project);
  const sounds = await exportSounds(project, STALL_MS);
  return load && { load, sounds };
}

/** The project in `dir` with everything an export draws, or null while its files keep changing. All
    of it is one version: whatever another program saves during the read shows in a second look. */
async function readProject(dir: string) {
  const look = () => loadProjectFolder(dir, { trackAssets: true, limit: STALL_MS });
  let project = await look();
  for (let n = 0; n < MOST_READS; n++) {
    // a file that is gone for a moment while it is saved fails this: judged after the second look
    const [read] = await Promise.allSettled([copyOf(project)]);
    const now = await look();
    const same =
      String(project.bytes) === String(now.bytes) &&
      project.componentCode === now.componentCode &&
      project.assetStamp?.hash === now.assetStamp?.hash;
    if (same) {
      if (read.status === "rejected") throw read.reason;
      return { project, saved: read.value };
    }
    project = now;
  }
  return null;
}

/** The project in `dir` as an export draws it, one version of it, or why it can't be drawn. */
export async function readToDraw(dir: string) {
  const read = await readProject(dir);
  if (!read) return CHANGING;
  const { project, saved } = read;
  const { project: shape, problems } =
    project.json === null
      ? { project: null, problems: [] }
      : validateProject(project.json, BUILTIN_COMPONENTS, BUILTIN_MODIFIERS);
  const wrong = errorsOf([...project.problems, ...(shape ? [] : problems)]);
  if (!saved || !shape || wrong.length > 0) {
    const why = wrong.length > 0 ? wrong : [say`Its files have errors.`];
    return { ok: false as const, problem: told(blocked(why)) };
  }
  const length = projectLength(shape);
  if (length === 0) return problem(NOTHING_TO_EXPORT.code, NOTHING_TO_EXPORT.message);
  return { ok: true as const, project, saved, shape, length };
}

/** What is at `out` now, or why no export may be written there. */
export async function lookAtPlace(
  out: string,
  project: Awaited<ReturnType<typeof loadProjectFolder>>,
) {
  if (!(await isFolder(dirname(out)))) return NO_FOLDER;
  const no = await outputRefusal(out, project);
  if (no) {
    const other = no.retry ? "export.cannotCheck" : "export.notHere";
    return problem(no.used ? "export.inUse" : other, withoutFolder(no.why, out));
  }
  const there = await at(out);
  return there?.isDirectory() ? FOLDER_THERE : { ok: true as const, there };
}

const isFolder = (path: string) =>
  stat(path).then(
    (s) => s.isDirectory(),
    () => false,
  );

/** The name the project's last export had, else its own. */
const nameFor = (dir: string, places: Remembered["exportPlaces"]) =>
  places?.find((p) => p.project === dir)?.name ?? (basename(dir) || "video");

/** Where the project's last export went, first its own folder, and the name it had. */
export async function placeOf(state: AppExportHost["state"], dir: string): Promise<ExportPlace> {
  const { exportPlaces } = state.get();
  const before = exportPlaces?.find((p) => p.project === dir);
  const folder = before && (await isFolder(before.folder)) ? before.folder : dir;
  return { folder, name: nameFor(dir, exportPlaces) };
}
/** The change of the state that notes where `dir`'s last export went. Without a `name` the one it
    has by then stays. */
export const wentTo =
  (dir: string, folder: string, name?: string): Change =>
  ({ exportPlaces = [] }) => ({
    exportPlaces: [
      { project: dir, folder, name: name ?? nameFor(dir, exportPlaces) },
      ...exportPlaces.filter((p) => p.project !== dir),
    ],
  });

const rangeIn = (range: unknown): { first: number; last: number } | undefined => {
  if (range === undefined) return undefined;
  const { first, last } = (range ?? {}) as { first?: unknown; last?: unknown };
  const frame = (f: unknown): f is number => Number.isSafeInteger(f) && (f as number) >= 0;
  if (!frame(first) || !frame(last)) throw new Error("exports:start: range expects two frames");
  return { first, last };
};

/** Registers the handlers, and removes what an export left that a crash cut off. */
export function registerAppExport(h: AppExportHost): { cleaned: Promise<void> } {
  let last = 0;
  let state: ExportState | null = null;
  let toldAt = 0;
  /** From the moment one is asked for until it has cleaned up. */
  let busy = false;
  let cancel: { id: number; by: AbortController } | undefined;
  /** The folder the page shows, for the project open then. */
  let shown: { sessionId: unknown; folder: string } | undefined;
  const folderFor = (sessionId: unknown) =>
    shown && shown.sessionId === sessionId ? shown.folder : undefined;
  /** The file the user was last asked about replacing, as it was. */
  let asked: { file: string; there: BigIntStats } | undefined;

  /** The video the last export made, as it was then: the only file the page can have opened. */
  let made: { id: number; file: string; there: BigIntStats } | undefined;

  const tell = (next: ExportState) => {
    const step = (s: ExportState | null) => (s?.state === "running" ? s.step : s?.state);
    const same = state?.id === next.id && step(state) === step(next);
    state = next;
    const now = Date.now();
    if (same && now - toldAt < SHOW_EVERY_MS) return;
    toldAt = now;
    h.page()?.send("exports:state", next);
  };
  const remember = (change: Change) =>
    h.state.update(change).catch((e: unknown) => {
      h.log("Could not note the running export", { error: String(e) });
    });
  /** Puts `note` on the list of unfinished files, first, in the place of `was`. */
  const swap = (was: Note, note?: Note) =>
    remember(({ exporting = [] }) => ({
      exporting: [...(note ? [note] : []), ...exporting.filter((n) => !sameNote(n, was))],
    }));
  /** Best effort. What can't be looked for (its drive is away) or removed stays noted, for the next
      start; the state keeps the latest few. */
  const clean = async (note: Note) => {
    const gone = await removeLeftover(note.out, note.pid, note.saved).catch((e: unknown) => {
      h.log("Could not remove an unfinished export", { error: String(e) });
      return false;
    });
    if (gone) await swap(note);
  };
  const left = h.state.get().exporting ?? [];
  // one after another, so that drives that don't answer never hold more than one thread
  const cleaned = left.reduce((before, n) => before.then(() => clean(n)), Promise.resolve());

  h.handle("exports:state", (e) => {
    h.requireUi(e, "exports:state");
    return state;
  });

  h.handle("exports:place", async (e, sessionId): Promise<ExportPlace | null> => {
    h.requireUi(e, "exports:place");
    const dir = h.folderOf(sessionId);
    if (dir === undefined) return null;
    const place = await placeOf(h.state, dir);
    shown = { sessionId, folder: place.folder };
    return place;
  });

  h.handle("exports:chooseFolder", async (e, sessionId, title): Promise<string | null> => {
    h.requireUi(e, "exports:chooseFolder");
    const dir = h.folderOf(sessionId);
    if (dir === undefined) return null;
    const picked = h.testHooks ? process.env.KINETIC_TEST_EXPORT_FOLDER : undefined;
    if (picked !== undefined) {
      if (picked) shown = { sessionId, folder: picked };
      return picked || null;
    }
    const options = {
      ...(typeof title === "string" ? { title } : {}),
      defaultPath: folderFor(sessionId) ?? dir,
      properties: ["openDirectory" as const, "createDirectory" as const],
    };
    const win = BrowserWindow.fromWebContents(e.sender);
    const r = await (win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options));
    const folder = r.filePaths[0];
    // the project it was opened for may be gone
    if (r.canceled || !folder || h.folderOf(sessionId) !== dir) return null;
    shown = { sessionId, folder };
    return folder;
  });

  // only what the dialog warns of: the start checks for itself
  h.handle("exports:room", async (e, sessionId, video): Promise<ExportRoom | null> => {
    h.requireUi(e, "exports:room");
    const { width, height, fps, total, sound } = (video ?? {}) as Record<string, unknown>;
    const size = (n: unknown): n is number => Number.isFinite(n) && (n as number) > 0;
    if (!size(width) || !size(height) || !size(fps) || !size(total))
      throw new Error("exports:room expects a video's size, rate and frames");
    const folder = folderFor(sessionId);
    const free = folder === undefined ? undefined : await freeBytes(folder);
    if (free === undefined) return null;
    const missing = estimatedBytes({ width, height, fps, total }, sound === true) + RESERVE - free;
    return missing > 0 ? { missing, refused: free < RESERVE } : null;
  });

  h.handle("exports:start", async (e, ask): Promise<ExportStart> => {
    h.requireUi(e, "exports:start");
    const { sessionId, name, range, replace } = (ask ?? {}) as Record<string, unknown>;
    if (typeof name !== "string") throw new Error("exports:start expects a name");
    const wanted = rangeIn(range);
    if (busy) return RUNNING;
    busy = true;
    let started = false;
    try {
      const answer = await start(sessionId, name, wanted, replace === true);
      started = answer.ok;
      return answer;
    } catch (error) {
      return { ok: false, problem: problemOf(error) };
    } finally {
      if (!started) busy = false;
    }
  });

  h.handle("exports:cancel", (e, id) => {
    h.requireUi(e, "exports:cancel");
    if (cancel?.id === id) cancel?.by.abort();
  });

  const opens = (channel: string, open: (file: string) => unknown) =>
    h.handle(channel, async (e, id): Promise<ExportOpened> => {
      h.requireUi(e, channel);
      const video = made?.id === id ? made : undefined;
      const now = video && (await at(video.file).catch(() => null));
      if (!video || !now || !sameVideo(video.there, now)) return "gone";
      return (await open(video.file)) ? "noApp" : "ok";
    });
  opens("exports:show", h.show);
  opens("exports:play", h.play);

  /** The checks that need no render host, then the job, which goes on by itself. */
  async function start(
    sessionId: unknown,
    typed: string,
    wanted: { first: number; last: number } | undefined,
    replace: boolean,
  ): Promise<ExportStart> {
    const dir = h.folderOf(sessionId);
    if (dir === undefined) return CLOSED;
    const folder = folderFor(sessionId);
    if (folder === undefined) return NO_PLACE;
    const name = videoName(typed);
    if (name === null) return BAD_NAME;
    if (!exportNameFits(name)) return LONG_NAME;
    if (!(await h.writesDone())) return NOT_SAVED;
    if (h.folderOf(sessionId) !== dir) return CLOSED;

    // from here on the project can change: this copy is what is exported
    const read = await readToDraw(dir);
    if (!read.ok) return read;
    const { project, saved, shape, length } = read;
    const { first, last: end } = wanted ?? { first: 0, last: length - 1 };
    const refused = exportRange({ from_frame: first, to_frame: end }, project.json);
    if (isRefusal(refused)) return problem(refused.code, refused.message);
    const range = { first, last: end };

    const out = join(folder, name);
    const look = await lookAtPlace(out, project);
    if (!look.ok) return look;
    const { there } = look;
    const yes = replace && asked?.file === out && there && unchanged(asked.there, there);
    if (there && !yes) {
      asked = { file: out, there };
      return { ok: false, exists: true, name };
    }
    asked = undefined;
    const { width, height, fps } = shape.settings;
    await checkSpace(
      out,
      { width, height, fps, total: range.last - range.first + 1 },
      soundOf(shape, range) !== undefined,
    );

    const id = ++last;
    const by = new AbortController();
    cancel = { id, by };
    void run({ id, by, project, saved, range, out, replacing: there, shape });
    void remember(wentTo(dir, folder, name.slice(0, -4)));
    return { ok: true, id };
  }

  async function run(o: {
    id: number;
    by: AbortController;
    project: Awaited<ReturnType<typeof loadProjectFolder>>;
    saved: { load: LoadPayload; sounds: ExportSounds };
    range: { first: number; last: number };
    out: string;
    /** The file the user said may be replaced; null when none was there. */
    replacing: BigIntStats | null;
    shape: Project;
  }): Promise<void> {
    const { project, range, out } = o;
    const total = range.last - range.first + 1;
    const about = { id: o.id, project: basename(project.dir) };
    const name = basename(out);
    let savedAs = out;
    let stopped = o.by.signal;
    let note: Note = { out, pid: process.pid };

    /** The first name that is free. A project that is gone has no file left to protect here, as
        nothing is replaced. */
    const beside = async (): Promise<string> => {
      const gone = (await at(project.dir)) === null;
      let refused = say`cannot write the video: every name like it is taken`;
      for (let n = 1; n <= MOST_NAMES; n++) {
        const file = n === 1 ? out : `${out.slice(0, -4)} ${n}.mp4`;
        if ((await at(file)) !== null) continue;
        const why = gone ? null : await whyNotWrite(file, project);
        if (why === null) {
          savedAs = file;
          // a crash right after leaves the unfinished file as a second name of this one
          const was = note;
          note = { ...note, saved: file };
          await swap(was, note);
          return file;
        }
        refused = why;
      }
      throw new CannotWriteError(refused, true);
    };
    const beforeRename = async () => {
      const there = o.replacing && (await at(out));
      const same = o.replacing && there && unchanged(o.replacing, there);
      // shortcut: a change to that file between this look and the rename is lost
      if (same && (await whyNotWrite(out, project)) === null) return "replace" as const;
      return { beside };
    };

    const work = async (ending: AbortSignal, progress: (done: number, total: number) => void) => {
      const signal = AbortSignal.any([ending, o.by.signal]);
      stopped = signal;
      let awake: (() => void) | undefined;
      let host: ExportRenderer | undefined;
      try {
        awake = h.keepAwake();
        // before the file is made: after a crash the next start knows where to look
        await swap(note, note);
        // its clean-up must not meet the file made here
        if (left.some((n) => n.out === out)) await unlessStopped(cleaned, signal);
        signal.throwIfAborted();
        host = await awaitHost(h.startHost(), signal);
        return await host.exportMp4(
          project,
          out,
          (done) => {
            progress(done, total);
            tell({
              ...about,
              name,
              state: "running",
              step: done === total ? "checking" : "drawing",
              done,
              total,
            });
          },
          signal,
          beforeRename,
          undefined,
          range,
          o.saved,
        );
      } finally {
        await host?.close().catch(() => {});
        await clean(note);
        awake?.();
      }
    };

    made = undefined;
    let end: ExportState;
    try {
      tell({ ...about, name, state: "running", step: "starting", done: 0, total });
      const r = await h.jobs.run("export", work);
      const { fps, width, height } = o.shape.settings;
      const there = await at(savedAs).catch(() => null);
      if (there) made = { id: o.id, file: savedAs, there };
      end = {
        ...about,
        name: basename(savedAs),
        ...(savedAs === out ? {} : { asked: name }),
        state: "done",
        frames: total,
        ...{ fps, width, height },
        bytes: r.video?.bytes ?? 0,
        warnings: soundWrong(r),
        notes: madeHow(r),
        failedClips: new Set(r.clipErrors.map((c) => c.clipId)).size,
        unlikeFrames: r.unlikeFrames?.length ?? null,
        sound: r.sound
          ? {
              cut: r.sound.cut,
              broken: r.sound.broken.length,
              silent: r.sound.heard?.silent ?? false,
              wronglySilent: r.sound.heard?.wronglySilent ?? false,
              unlike: r.sound.heard?.unlike.length ?? null,
            }
          : null,
      };
    } catch (error) {
      if (stopped.aborted)
        end = { ...about, name, state: "cancelled", by: o.by.signal.aborted ? "user" : "ending" };
      else {
        h.log("An export failed", { error: String(error) });
        end = { ...about, name, state: "failed", problem: problemOf(error, out) };
      }
    }
    busy = false;
    tell(end);
  }

  return { cleaned };
}
