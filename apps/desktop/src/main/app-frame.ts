/**
 * Saving a frame of the open project as a PNG (`frames:*`, #47). `RenderHost.renderFrame` draws it,
 * as for `kinetic render-frame`, in a render host of its own, from the project as it was on disk at
 * the press; the system's save dialog is open meanwhile. The page never names a path. The project,
 * the place and the file are checked and remembered as for a video (app-export.ts).
 */
import type { BigIntStats } from "node:fs";
import { basename, dirname, join } from "node:path";
import { say } from "@kinetic/engine";
import { BrowserWindow, dialog, type IpcMainInvokeEvent } from "electron";
import { fileNameFits, fitFileName } from "../shared/file-name.js";
import type { FrameAnswer } from "../shared/frames.js";
import { soloView } from "../shared/solo.js";
import type { LoadPayload } from "../worker/protocol.js";
import {
  type AppExportHost,
  at,
  BAD_NAME,
  CLOSED,
  LONG_NAME,
  lookAtPlace,
  NOT_SAVED,
  outputName,
  placeOf,
  problem,
  problemOf,
  readToDraw,
  sameVideo,
  wentTo,
} from "./app-export.js";
import {
  placeAtFree,
  REAL_IO,
  renameWithRetry,
  syncFolder,
  TargetChanged,
  tempBeside,
} from "./atomic-file.js";
import { isFull } from "./free-space.js";
import { unchanged } from "./mcp/export-file.js";
import type { LoadedProject } from "./project-folder.js";
import type { RenderHost } from "./render-host.js";

export type FrameHost = Omit<AppExportHost, "page" | "keepAwake" | "play" | "startHost"> & {
  /** A render host for one frame. */
  startHost(): Promise<Pick<RenderHost, "renderFrame" | "close">>;
};

/** A drawn frame and where it goes. */
interface Picture {
  project: LoadedProject;
  out: string;
  png: Uint8Array;
  failedClips: number;
  /** The file that may be replaced, as it was at the yes. */
  yes: BigIntStats | null;
  /** Notes the folder for the next time. */
  remember: ReturnType<typeof wentTo>;
}

const CANCELED = { ok: false, canceled: true } as const;
const BUSY = problem("export.failed", say`Another frame is being saved.`);

export function registerFrameSave(h: FrameHost): void {
  let last = 0;
  let busy = false;
  /** The picture whose name is taken, until the page has asked. */
  let waiting: Picture | undefined;
  /** The picture saved last, as it was then. */
  let made: { id: number; file: string; there: BigIntStats } | undefined;

  const oneAtATime = async (work: () => Promise<FrameAnswer>): Promise<FrameAnswer> => {
    if (busy) return BUSY;
    busy = true;
    try {
      return await work();
    } catch (error) {
      h.log("A frame couldn't be saved", { error: String(error) });
      return { ok: false, problem: problemOf(error, undefined, "picture") };
    } finally {
      busy = false;
    }
  };

  h.handle("frames:save", (e, ask) => {
    h.requireUi(e, "frames:save");
    const { sessionId, frame, solo, title } = (ask ?? {}) as Record<string, unknown>;
    if (!Number.isSafeInteger(frame) || (frame as number) < 0)
      throw new Error("frames:save expects a frame");
    if (!Array.isArray(solo) || !solo.every((id) => typeof id === "string"))
      throw new Error("frames:save expects the soloed tracks");
    return oneAtATime(() => save(e, sessionId, frame as number, solo, String(title ?? "")));
  });

  h.handle("frames:replace", (e, yes) => {
    h.requireUi(e, "frames:replace");
    const picture = waiting;
    waiting = undefined;
    if (yes !== true || !picture) return CANCELED;
    return oneAtATime(() => write(picture));
  });

  h.handle("frames:show", async (e, id): Promise<"ok" | "gone"> => {
    h.requireUi(e, "frames:show");
    const picture = made?.id === id ? made : undefined;
    const now = picture && (await at(picture.file).catch(() => null));
    if (!picture || !now || !sameVideo(picture.there, now)) return "gone";
    h.show(picture.file);
    return "ok";
  });

  async function save(
    e: IpcMainInvokeEvent,
    sessionId: unknown,
    frame: number,
    solo: string[],
    title: string,
  ): Promise<FrameAnswer> {
    waiting = undefined;
    const dir = h.folderOf(sessionId);
    if (dir === undefined) return CLOSED;
    if (!(await h.writesDone())) return NOT_SAVED;
    if (h.folderOf(sessionId) !== dir) return CLOSED;
    // from here on the project can change or close: this copy is what is drawn
    const read = await readToDraw(dir);
    if (!read.ok) return read;
    const { project, length } = read;
    if (frame >= length)
      return problem("export.failed", say`The project has no frame ${frame} any more.`);
    const shown = soloView(read.saved.load.project, solo) as LoadPayload["project"];
    const load = { ...read.saved.load, project: shown };

    const place = await placeOf(h.state, dir);
    const suggested = await freeFile(place.folder, place.name, frame);
    const cancel = new AbortController();
    const drawing = h.jobs.run("frame", async (ending) => {
      const signal = AbortSignal.any([ending, cancel.signal]);
      const host = await h.startHost();
      try {
        return await host.renderFrame(project, frame, signal, undefined, load);
      } finally {
        await host.close().catch(() => {});
      }
    });
    // told once a place is picked
    drawing.catch(() => {});
    const picked = await pick(e, suggested, title).catch((error: unknown) => {
      cancel.abort();
      throw error;
    });
    if (picked === undefined) {
      cancel.abort();
      return CANCELED;
    }
    const name = outputName(basename(picked), ".png");
    const out = name === null ? undefined : join(dirname(picked), name);
    // the system has asked about the file it names, and only about that one
    const yes = out === picked ? await at(out).catch(() => null) : null;
    if (name === null || out === undefined || !fileNameFits(name)) {
      cancel.abort();
      return name === null ? BAD_NAME : LONG_NAME;
    }
    const { png, clipErrors } = await drawing;
    const failedClips = new Set(clipErrors.map((c) => c.clipId)).size;
    const remember = wentTo(dir, { ...place, folder: dirname(out) });
    return write({ project, out, png, failedClips, yes, remember });
  }

  async function pick(e: IpcMainInvokeEvent, suggested: string, title: string) {
    const picked = h.testHooks ? process.env.KINETIC_TEST_FRAME_FILE : undefined;
    if (picked !== undefined) return picked || undefined;
    const options = {
      title,
      defaultPath: suggested,
      filters: [{ name: "PNG", extensions: ["png"] }],
      // Linux asks before replacing a file only when told to (Windows and macOS always do)
      properties: ["showOverwriteConfirmation" as const, "createDirectory" as const],
    };
    const win = BrowserWindow.fromWebContents(e.sender);
    const r = await (win ? dialog.showSaveDialog(win, options) : dialog.showSaveDialog(options));
    return r.canceled || !r.filePath ? undefined : r.filePath;
  }

  /** Puts the picture in its place, whole or not at all. */
  async function write(picture: Picture): Promise<FrameAnswer> {
    const { out, project, yes } = picture;
    const name = basename(out);
    const ask = async (): Promise<FrameAnswer> => {
      waiting = { ...picture, yes: await at(out) };
      return { ok: false, exists: true, name };
    };
    const tmp = tempBeside(out, true);
    try {
      const look = await lookAtPlace(out, project);
      if (!look.ok) return look;
      const { there } = look;
      if (there && !(yes && unchanged(yes, there))) return await ask();
      const still = async () => {
        const now = await at(out);
        return there && now && unchanged(there, now) ? ("same" as const) : ("changed" as const);
      };
      await REAL_IO.writeNew(tmp, picture.png);
      if (there) {
        if ((await still()) === "changed") return await ask();
        await renameWithRetry(REAL_IO, tmp, out, still);
      } else if ((await placeAtFree(REAL_IO, tmp, out)) === "taken") return await ask();
      await syncFolder(dirname(out));
    } catch (error) {
      if (error instanceof TargetChanged) return await ask();
      h.log("A frame couldn't be written", { error: String(error) });
      if (isFull(error)) return problem("export.noSpace", say`The drive has no room left.`);
      return { ok: false, problem: problemOf(error, out, "picture") };
    } finally {
      await REAL_IO.rm(tmp).catch(() => {});
    }
    const id = ++last;
    const there = await at(out).catch(() => null);
    made = there ? { id, file: out, there } : undefined;
    await h.state.update(picture.remember).catch((error: unknown) => {
      h.log("Could not note where a frame went", { error: String(error) });
    });
    return { ok: true, id, name, failedClips: picture.failedClips };
  }
}

/** `<name> frame 12.png` in `folder`, or `<name> frame 12 2.png` and so on while that is taken. */
async function freeFile(folder: string, name: string, frame: number): Promise<string> {
  for (let n = 1; ; n++) {
    const file = join(folder, fitFileName(name, ` frame ${frame}${n > 1 ? ` ${n}` : ""}.png`));
    // what can't be looked at is found out when it is written
    if (n >= 100 || (await at(file).catch(() => null)) === null) return file;
  }
}
