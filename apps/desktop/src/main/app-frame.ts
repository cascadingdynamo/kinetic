/**
 * Saving a frame of the open project as a PNG, or copying it (`frames:*`, #47).
 * `RenderHost.renderFrame` draws it, as for `kinetic render-frame`, in a render host of its own,
 * from the project as it was on disk at the press; the system's save dialog is open meanwhile. The
 * page never names a path. The project, the place and the file are checked and remembered as for a
 * video (app-export.ts).
 */
import type { BigIntStats } from "node:fs";
import { basename, dirname, join } from "node:path";
import { say } from "@kinetic/engine";
import { BrowserWindow, ClipboardItem, clipboard, dialog, type IpcMainInvokeEvent } from "electron";
import { fileNameFits, fitFileName } from "../shared/file-name.js";
import type { FrameAnswer, FrameCopied } from "../shared/frames.js";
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
const BUSY = problem("export.failed", say`Another frame is being saved or copied.`);

export function registerFrameSave(
  h: FrameHost,
  platform: NodeJS.Platform = process.platform,
): void {
  let last = 0;
  let busy = false;
  /** The picture whose name is taken, until the page has asked. */
  let waiting: Picture | undefined;
  /** The picture saved last, as it was then. */
  let made: { id: number; file: string; there: BigIntStats } | undefined;

  const oneAtATime = async <T extends FrameAnswer | FrameCopied>(work: () => Promise<T>) => {
    if (busy) return BUSY;
    busy = true;
    try {
      return await work();
    } catch (error) {
      h.log("A frame couldn't be saved or copied", { error: String(error) });
      return { ok: false as const, problem: problemOf(error, undefined, "picture") };
    } finally {
      busy = false;
    }
  };

  h.handle("frames:save", (e, ask) => {
    h.requireUi(e, "frames:save");
    const asked = askOf(ask);
    return oneAtATime(() => save(e, asked, String((ask as { title?: unknown }).title ?? "")));
  });

  h.handle("frames:copy", (e, ask) => {
    h.requireUi(e, "frames:copy");
    const asked = askOf(ask);
    return oneAtATime(() => copy(asked));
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

  /** The project as it is at the press, which is what is drawn: from then on it can change or
      close. */
  async function take({ sessionId, frame, solo }: ReturnType<typeof askOf>) {
    const dir = h.folderOf(sessionId);
    if (dir === undefined) return CLOSED;
    if (!(await h.writesDone())) return NOT_SAVED;
    if (h.folderOf(sessionId) !== dir) return CLOSED;
    const read = await readToDraw(dir);
    if (!read.ok) return read;
    const { project, length } = read;
    if (frame >= length)
      return problem("export.failed", say`The project has no frame ${frame} any more.`);
    const shown = soloView(read.saved.load.project, solo) as LoadPayload["project"];
    return { ok: true as const, dir, project, load: { ...read.saved.load, project: shown } };
  }
  type Taken = Extract<Awaited<ReturnType<typeof take>>, { ok: true }>;

  const draw = ({ project, load }: Taken, frame: number, canceled?: AbortSignal) =>
    h.jobs.run("frame", async (ending) => {
      const signal = canceled ? AbortSignal.any([ending, canceled]) : ending;
      const host = await h.startHost();
      try {
        const { png, clipErrors } = await host.renderFrame(project, frame, signal, undefined, load);
        return { png, failedClips: new Set(clipErrors.map((c) => c.clipId)).size };
      } finally {
        await host.close().catch(() => {});
      }
    });

  async function copy(asked: ReturnType<typeof askOf>): Promise<FrameCopied> {
    const taken = await take(asked);
    if (!taken.ok) return taken;
    const { png, failedClips } = await draw(taken, asked.frame);
    // It replaces what was copied meanwhile too: only reading the clipboard would tell, and what is
    // in it is the person's. Rejects when the system doesn't take the picture.
    const picture = new Blob([new Uint8Array(png)], { type: "image/png" });
    await clipboard.write([new ClipboardItem({ "image/png": picture })]);
    return { ok: true, failedClips };
  }

  async function save(
    e: IpcMainInvokeEvent,
    asked: ReturnType<typeof askOf>,
    title: string,
  ): Promise<FrameAnswer> {
    waiting = undefined;
    const taken = await take(asked);
    if (!taken.ok) return taken;
    const { dir, project } = taken;
    const place = await placeOf(h.state, dir);
    const suggested = await freeFile(place.folder, place.name, asked.frame);
    const cancel = new AbortController();
    const drawing = draw(taken, asked.frame, cancel.signal);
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
    const typed = basename(picked);
    const valid = outputName(typed, ".png");
    // "A.PNG" stays as it is: it is the file the system asked about
    const name = valid?.toLowerCase() === typed.toLowerCase() ? typed : valid;
    const out = name === null ? undefined : join(dirname(picked), name);
    // Windows and macOS have asked about the file they name, and only about that one. Linux may add
    // the ".png" after its question, so its answer is never a yes.
    const yes = platform !== "linux" && out === picked ? await at(out).catch(() => null) : null;
    if (name === null || out === undefined || !fileNameFits(name)) {
      cancel.abort();
      return name === null ? BAD_NAME : LONG_NAME;
    }
    const { png, failedClips } = await drawing;
    const remember = wentTo(dir, dirname(out));
    return write({ project, out, png, failedClips, yes, remember });
  }

  async function pick(e: IpcMainInvokeEvent, suggested: string, title: string) {
    const picked = h.testHooks ? process.env.KINETIC_TEST_FRAME_FILE : undefined;
    if (picked !== undefined) return picked || undefined;
    const options = {
      title,
      defaultPath: suggested,
      filters: [{ name: "PNG", extensions: ["png"] }],
      // no `showOverwriteConfirmation`: only Linux has it, and there Kinetic asks (`save`)
      properties: ["createDirectory" as const],
    };
    const win = BrowserWindow.fromWebContents(e.sender);
    const r = await (win ? dialog.showSaveDialog(win, options) : dialog.showSaveDialog(options));
    return r.canceled || !r.filePath ? undefined : r.filePath;
  }

  /** As a job, so that the app's ending waits for a write that has begun, and none begins after. */
  const write = (picture: Picture) =>
    h.jobs.run("frame", async (ending) => {
      ending.throwIfAborted();
      return putInPlace(picture);
    });

  /** Puts the picture in its place, whole or not at all. */
  async function putInPlace(picture: Picture): Promise<FrameAnswer> {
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
      // the project may need that file by now
      const again = await lookAtPlace(out, project);
      if (!again.ok) return again;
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

/** What the page asks for. */
function askOf(ask: unknown) {
  const { sessionId, frame, solo } = (ask ?? {}) as Record<string, unknown>;
  if (!Number.isSafeInteger(frame) || (frame as number) < 0)
    throw new Error("a frame to save or copy is a whole number");
  if (!Array.isArray(solo) || !solo.every((id) => typeof id === "string"))
    throw new Error("a frame to save or copy needs the soloed tracks");
  return { sessionId, frame: frame as number, solo: solo as string[] };
}

/** `<name> frame 12.png` in `folder`, or `<name> frame 12 2.png` and so on while that is taken. */
async function freeFile(folder: string, name: string, frame: number): Promise<string> {
  for (let n = 1; ; n++) {
    const file = join(folder, fitFileName(name, ` frame ${frame}${n > 1 ? ` ${n}` : ""}.png`));
    // what can't be looked at is found out when it is written
    if (n >= 100 || (await at(file).catch(() => null)) === null) return file;
  }
}
