/** A measurement belongs to the page that asked and ends with its project. */
import type { SoundAnswer } from "../shared/bridge.js";
import { type AppExportHost, awaitHost } from "./app-export.js";
import { STALL_MS } from "./export-checks.js";
import { failureOf } from "./mcp/export-file.js";
import { loadProjectFolder } from "./project-folder.js";
import type { RenderHost } from "./render-host.js";
import { unlessStopped } from "./unless-stopped.js";

export type SoundRenderer = Pick<RenderHost, "measureSound" | "close">;
export type AppSoundHost = Pick<
  AppExportHost,
  "handle" | "requireUi" | "folderOf" | "writesDone" | "jobs"
> & { startHost(): Promise<SoundRenderer> };

/** Don't clone a full report (potentially over a million stretches) into the page. */
const LIST_LIMIT = 1000;
type Reading = Awaited<ReturnType<SoundRenderer["measureSound"]>>;
function forPanel(reading: Reading): SoundAnswer {
  const { check, key } = reading;
  const { sound } = check;
  if (!sound) return reading;
  const first = (list: typeof sound.clipped) => ({
    ...list,
    stretches: list.stretches.slice(0, LIST_LIMIT),
  });
  const { broken } = sound;
  return {
    key,
    ...(broken && broken.length > LIST_LIMIT ? { brokenCount: broken.length } : {}),
    check: {
      ...check,
      sound: {
        ...sound,
        clipped: first(sound.clipped),
        silent: first(sound.silent),
        ...(broken ? { broken: broken.slice(0, LIST_LIMIT) } : {}),
      },
    },
  };
}

export function registerAppSound(h: AppSoundHost) {
  let current: { session: number; run: number; stop: AbortController } | undefined;

  function end() {
    current?.stop.abort();
    current = undefined;
  }

  h.handle("sound:cancel", (e, session, run) => {
    h.requireUi(e, "sound:cancel");
    if (current && current.session === session && current.run === run) end();
  });

  h.handle("sound:measure", async (e, session, run): Promise<SoundAnswer> => {
    h.requireUi(e, "sound:measure");
    if (typeof run !== "number" || !Number.isSafeInteger(run))
      throw new Error("sound:measure expects a run number");
    const dir = h.folderOf(session);
    if (typeof session !== "number" || dir === undefined) return null;
    if (current) return { problem: "busy" };
    const request = { session, run, stop: new AbortController() };
    current = request;
    const active = () => current === request && h.folderOf(session) === dir;
    try {
      const result = await h.jobs.run<SoundAnswer>("sound", async (ending, progress) => {
        const signal = AbortSignal.any([ending, request.stop.signal]);
        const onProgress = (done: number, total: number) => {
          if (signal.aborted || !active()) return;
          progress(done, total);
          e.sender.send("sound:progress", run, done, total);
        };
        try {
          if (signal.aborted) return null;
          if (!(await unlessStopped(h.writesDone(), signal))) return { problem: "unsaved" };
          if (!active()) return null;
          const project = await unlessStopped(loadProjectFolder(dir, { limit: STALL_MS }), signal);
          if (!active()) return null;
          const host = await awaitHost(h.startHost(), signal);
          let reading: Reading;
          try {
            if (signal.aborted || !active()) return null;
            reading = await unlessStopped(
              host.measureSound(project, { signal, onProgress }),
              signal,
            );
          } finally {
            await host.close().catch(() => {});
          }
          return signal.aborted ? null : forPanel(reading);
        } catch (error) {
          if (signal.aborted) return null;
          const details = failureOf(error)?.wrong;
          return details?.length ? { problem: "failed", details } : { problem: "failed" };
        }
      });
      return active() ? result : null;
    } finally {
      if (current === request) current = undefined;
    }
  });

  return { end };
}
