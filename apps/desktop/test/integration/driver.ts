/**
 * Test-only Electron main entry (bundled to dist/test-driver.cjs by `node build.mjs --driver`).
 * Drives a real RenderHost and answers JSON commands from the test over Node IPC.
 */
import "./no-dock.js";
import { execFile } from "node:child_process";
import { statSync } from "node:fs";
import { promisify } from "node:util";
import type { ClipError } from "@kinetic/engine";
import { app, BrowserWindow } from "electron";
import { loadProjectFolder } from "../../src/main/project-folder.js";
import { RenderHost } from "../../src/main/render-host.js";
import { startApp } from "../../src/main/start.js";
import type { DrawCost, HostReply } from "../../src/worker/protocol.js";
import { REPLY_CHANNEL } from "../../src/worker/protocol.js";
import {
  appPids,
  endWithTestRun,
  reportDriverStart,
  tellGpuExits,
} from "../helpers/driver-start.js";

type Cmd =
  | { id: number; cmd: "test-video"; page: string }
  | { id: number; cmd: "render"; dir: string; frame: number }
  | { id: number; cmd: "render-stopped"; dir: string; frame: number; afterMs: number }
  | { id: number; cmd: "check"; dir: string; first: number; last: number; abortAt?: number }
  | {
      id: number;
      cmd: "export";
      withoutSoundEncoder?: boolean;
      /** The computer's own sound encoder can't end fewer than 2,048 samples, as Chromium's on Windows. */
      windowsSoundEncoder?: boolean;
      /** The body of a function of (left, right, second), run in the page: changes each second of sound, in place,
          after it was mixed and before it is encoded. */
      alterSound?: string;
      dir: string;
      out: string;
      abortAt?: number;
      /** Looks at the memory in use several times a second. "left": also at what is left (`left`)
          once the page's own garbage is collected. That lowers all looks after it, so only from
          nine tenths of the frames on. The garbage of main and of the workers still counts. */
      measure?: boolean | "left";
      compare?: number[];
      range?: { first: number; last: number };
    }
  | {
      id: number;
      cmd: "measure-sound";
      dir: string;
      /** Stops it at the first progress. */
      abort?: boolean;
      /** Looks at the page's memory all the time. */
      memory?: boolean;
    }
  | { id: number; cmd: "during-export"; dir: string; out: string; script: string }
  | { id: number; cmd: "crash-during-render"; dir: string; frame: number }
  | { id: number; cmd: "hang-host-then-render"; dir: string; frame: number }
  | {
      id: number;
      cmd: "render-with-own-host";
      dir: string;
      frame: number;
      stallTimeoutMs?: number;
      loadTimeoutMs?: number;
    }
  | { id: number; cmd: "hold-cold-host-then-render"; dir: string; frame: number; holdMs: number }
  | { id: number; cmd: "component-table"; dir: string }
  | { id: number; cmd: "quit" };

/**
 * The memory the main and the page process (or only those of `types`) use now, in bytes. On Linux and Windows that is
 * Electron's `workingSetSize` (VmRSS and WorkingSetSize). On macOS that also counts pages given
 * back long ago, so there it is the footprint, Activity Monitor's "Memory". Electron tells a
 * process only its own (`process.getProcessMemoryInfo`), and a page only in its preload. The one
 * that ships has no use for that, so macOS's own tool is asked.
 */
async function memoryInUse(types = ["Browser", "Tab"]): Promise<number> {
  const used = app.getAppMetrics().filter((m) => types.includes(m.type));
  if (process.platform !== "darwin")
    return used.reduce((b, m) => b + m.memory.workingSetSize * 1024, 0);
  const { stdout } = await promisify(execFile)("/usr/bin/footprint", [
    ...used.flatMap((m) => ["-p", String(m.pid)]),
    ...["--noCategories", "-f", "bytes"],
  ]);
  const each = [...stdout.matchAll(/phys_footprint: (\d+) B/g)].map((m) => Number(m[1]));
  if (each.length !== used.length) throw new Error(`footprint said: ${stdout}`);
  return each.reduce((a, b) => a + b, 0);
}

const send = (m: unknown) => process.send?.(m);
endWithTestRun();
reportDriverStart(send);
tellGpuExits(send);

function errInfo(e: unknown) {
  return e instanceof Error
    ? { name: e.name, message: e.message }
    : { name: "unknown", message: String(e) };
}

// The CLI's own start-up path (identity, diagnostics, crash capture), so tests cover what ships.
const diagnostics = startApp({ appVersion: "0.0.0-test" });
/** What the last export's encoder check noted: its answer alone doesn't show that it got one. */
let encoderCheck: unknown;
const { log } = diagnostics;
diagnostics.log = (level, msg, data) => {
  if (msg === "export encoder check") encoderCheck = data;
  log.call(diagnostics, level, msg, data);
};

// RenderHost owns its hidden window; closing it must not quit the driver.
app.on("window-all-closed", () => {});

app.whenReady().then(async () => {
  const host = await RenderHost.start({ diagnostics });

  const handle = async (c: Cmd): Promise<unknown> => {
    switch (c.cmd) {
      case "test-video": {
        const w = new BrowserWindow({
          show: false,
          webPreferences: { backgroundThrottling: false },
        });
        try {
          await w.loadURL(c.page);
          return await w.webContents.executeJavaScript("window.result");
        } finally {
          w.destroy();
        }
      }
      case "component-table": {
        // the table main runs operations with, as published by the last load of the project
        const published: string[] = [];
        const off = host.onComponentTable((dir) => published.push(dir));
        try {
          await host.renderFrame(await loadProjectFolder(c.dir), 0);
        } finally {
          off();
        }
        const table = host.componentTable(c.dir);
        return {
          published: published.length,
          table: table
            ? Object.fromEntries(
                [...table].map(([name, { props }]) => [
                  name,
                  Object.fromEntries(Object.entries(props).map(([k, d]) => [k, d.kind])),
                ]),
              )
            : null,
        };
      }
      case "render": {
        const started = Date.now();
        const r = await host.renderFrame(await loadProjectFolder(c.dir), c.frame);
        return {
          png: Buffer.from(r.png).toString("base64"),
          problems: r.problems,
          clipErrors: r.clipErrors,
          bounds: r.bounds,
          ms: Date.now() - started,
        };
      }
      case "render-stopped": {
        const p = await loadProjectFolder(c.dir);
        // from where the stop's own time counts: building the components takes a second on a slow machine
        const started = Date.now();
        try {
          await host.renderFrame(p, c.frame, AbortSignal.timeout(c.afterMs));
          return { ok: true };
        } catch (e) {
          const { stopped } = e as { stopped?: string[] };
          return { ok: false, ms: Date.now() - started, error: errInfo(e), stopped };
        }
      }
      case "check": {
        const frames: [number, ClipError[]][] = [];
        const costs: [number, DrawCost][] = [];
        const ac = new AbortController();
        try {
          await host.checkFrames(
            await loadProjectFolder(c.dir),
            { first: c.first, last: c.last, until: Number.POSITIVE_INFINITY },
            (frame, clipErrors, cost) => {
              frames.push([frame, clipErrors]);
              if (cost) costs.push([frame, cost]);
              if (frame === c.abortAt) ac.abort();
            },
            ac.signal,
          );
          return { ok: true, frames, costs };
        } catch (e) {
          return { ok: false, frames, error: errInfo(e) };
        }
      }
      case "export": {
        encoderCheck = undefined;
        const progress: [number, number][] = [];
        const page = BrowserWindow.getAllWindows()[0]?.webContents;
        if (c.measure === "left") page?.debugger.attach();
        const memory = async (collect: boolean) => {
          if (collect) await page?.debugger.sendCommand("HeapProfiler.collectGarbage");
          return memoryInUse();
        };
        const initial = c.measure ? await memory(c.measure === "left") : 0;
        let peak = initial;
        let left = 0;
        /** How many looks came before the first collection. */
        let looks = 0;
        const samples: number[] = [];
        const sample = async () => {
          const [done, total] = progress.at(-1) ?? [0, 1];
          const collect = c.measure === "left" && done >= 0.9 * total;
          const current = await memory(collect);
          peak = Math.max(current, peak);
          if (collect) left = Math.max(current, left);
          else looks++;
          const i = Math.floor(progress.length / 150);
          samples[i] = Math.max(samples[i] ?? 0, current - initial);
        };
        // on a timer: reading the sound back tells no progress, and is measured too
        let sampling: Promise<void> | undefined;
        const timer = setInterval(() => {
          if (c.measure && !sampling) {
            sampling = sample().then(() => {
              sampling = undefined;
            });
            // one that fails stays, and is thrown where the export's end waits for it
            sampling.catch(() => {});
          }
        }, 50);
        let firstWrite = 0;
        const ac = new AbortController();
        // as where the computer has no encoder for sound
        const inPage = (script: string) =>
          BrowserWindow.getAllWindows()[0]?.webContents.executeJavaScript(`${script};0`);
        if (c.withoutSoundEncoder)
          await inPage("window.ownEncoder = AudioEncoder; window.AudioEncoder = undefined");
        if (c.windowsSoundEncoder)
          await inPage(`window.ownEncoder = AudioEncoder;
            window.AudioEncoder = class extends AudioEncoder {
              given = 0;
              encode(data) { this.given += data.numberOfFrames; super.encode(data); }
              flush() {
                if (this.given >= 2048) return super.flush();
                return Promise.reject(new DOMException("Flushing error.", "EncodingError"));
              }
            }`);
        // `soundSource` puts both sides of a second into one array: nothing else does that
        if (c.alterSound)
          // in a block: a page's script can't declare the same names a second time
          await inPage(`{ window.ownSet = Float32Array.prototype.set;
            let second = 0;
            const alter = (left, right, second) => { ${c.alterSound} };
            Float32Array.prototype.set = function (from, at = 0) {
              window.ownSet.call(this, from, at);
              if (at > 20000 && at === from.length && this.length === 2 * at)
                alter(this.subarray(0, at), this.subarray(at), second++);
            } }`);
        try {
          const r = await host.exportMp4(
            await loadProjectFolder(c.dir),
            c.out,
            (done, total) => {
              progress.push([done, total]);
              if (c.measure) {
                if (!firstWrite && statSync(`${c.out}.partial`).size > 1024 * 1024)
                  firstWrite = done;
              }
              if (c.abortAt !== undefined && done === c.abortAt) ac.abort();
            },
            ac.signal,
            undefined,
            c.compare,
            c.range,
          );
          await sampling;
          if (c.measure) await sample();
          return {
            ok: true,
            progress,
            encoderCheck,
            ...r,
            ...(r.comparison ? { comparison: Buffer.from(r.comparison).toString("base64") } : {}),
            ...(c.measure ? { peak, initial, left, looks, samples, firstWrite } : {}),
          };
        } catch (e) {
          return { ok: false, progress, error: errInfo(e) };
        } finally {
          clearInterval(timer);
          if (c.measure === "left") page?.debugger.detach();
          if (c.withoutSoundEncoder || c.windowsSoundEncoder)
            await inPage("window.AudioEncoder = window.ownEncoder");
          if (c.alterSound) await inPage("Float32Array.prototype.set = window.ownSet");
        }
      }
      case "measure-sound": {
        const progress: [number, number][] = [];
        const ac = new AbortController();
        const page = () => memoryInUse(["Tab"]);
        const initial = c.memory ? await page() : 0;
        let peak = initial;
        const started = Date.now();
        const measuring = host
          .measureSound(await loadProjectFolder(c.dir), {
            signal: ac.signal,
            onProgress: (done, total) => {
              progress.push([done, total]);
              if (c.abort) ac.abort();
            },
          })
          .then(
            ({ check }) => ({ check, ms: Date.now() - started }),
            (e: unknown) => ({
              error: errInfo(e),
              problems: (e as { problems?: unknown }).problems,
              ms: Date.now() - started,
            }),
          );
        let over = !c.memory;
        void measuring.then(() => {
          over = true;
        });
        while (!over) peak = Math.max(peak, await page());
        return { ...(await measuring), progress, initial, peak };
      }
      case "during-export": {
        // `script` runs in the export's own page and sets `window.result`, a promise, which takes
        // the job from `hostApi.onJob`. The export is canceled once it settles.
        const [w] = BrowserWindow.getAllWindows();
        if (!w) throw new Error("the render window is gone");
        await w.webContents.executeJavaScript(`${c.script};0`);
        const ac = new AbortController();
        const exporting = host
          .exportMp4(await loadProjectFolder(c.dir), c.out, () => {}, ac.signal)
          .then(
            () => ({ message: "the export finished first" }),
            (e: unknown) => errInfo(e),
          );
        const early = exporting.then((e) => {
          throw new Error(e.message);
        });
        early.catch(() => {});
        try {
          const result = w.webContents.executeJavaScript("window.result");
          return await Promise.race([result, early]);
        } finally {
          ac.abort();
          await exporting;
        }
      }
      case "crash-during-render": {
        // The host's "loaded" reply: the worker has the project, and the host's next step is
        // the draw that freezes. Killing the host after it is killing it during the render.
        const windows = BrowserWindow.getAllWindows();
        let onReply: (_e: unknown, msg: HostReply) => void = () => {};
        let timer: ReturnType<typeof setTimeout> | undefined;
        const loaded = new Promise<void>((resolve, reject) => {
          onReply = (_e, msg) => {
            if (msg.type === "loaded") resolve();
          };
          for (const w of windows) w.webContents.ipc.on(REPLY_CHANNEL, onReply);
          // the bound: fails the command (a timer that rejects, not a sleep)
          timer = setTimeout(
            () => reject(new Error("crash-during-render: the host never loaded the job")),
            30_000,
          );
        }).finally(() => {
          clearTimeout(timer);
          for (const w of windows) w.webContents.ipc.off(REPLY_CHANNEL, onReply);
        });
        const pending = host.renderFrame(await loadProjectFolder(c.dir), c.frame);
        const settled = pending.then(
          () => ({ ok: true }),
          (e: unknown) => ({ ok: false, error: errInfo(e) }),
        );
        await loaded;
        // SIGKILL, not forcefullyCrashRenderer(): on SteamOS a crashing renderer is held by the
        // system core-dump hook for over a minute before Electron sees it gone.
        for (const w of BrowserWindow.getAllWindows()) {
          process.kill(w.webContents.getOSProcessId(), "SIGKILL");
        }
        return await settled;
      }
      case "hang-host-then-render": {
        // Freeze the host page's own main thread: its heartbeat stops, the worker is irrelevant.
        for (const w of BrowserWindow.getAllWindows()) {
          w.webContents.executeJavaScript("for (;;) {}").catch(() => {});
        }
        const started = Date.now();
        try {
          await host.renderFrame(await loadProjectFolder(c.dir), c.frame);
          return { ok: true, ms: Date.now() - started };
        } catch (e) {
          return { ok: false, ms: Date.now() - started, error: errInfo(e) };
        }
      }
      case "render-with-own-host": {
        const own = await RenderHost.start({
          diagnostics,
          ...(c.stallTimeoutMs ? { stallTimeoutMs: c.stallTimeoutMs } : {}),
        });
        const started = Date.now();
        try {
          const limits = c.loadTimeoutMs ? { loadTimeoutMs: c.loadTimeoutMs } : {};
          const loaded = await loadProjectFolder(c.dir);
          const { problems } = await own.renderFrame(loaded, c.frame, undefined, limits);
          return { ok: true, ms: Date.now() - started, problems };
        } catch (e) {
          return { ok: false, ms: Date.now() - started, error: errInfo(e) };
        } finally {
          await own.close();
        }
      }
      case "hold-cold-host-then-render": {
        // A fresh (cold) host whose page main thread is held, as Chromium holds it while a cold
        // GPU process starts, for longer than the warm heartbeat limit.
        const before = new Set(BrowserWindow.getAllWindows());
        const own = await RenderHost.start({ diagnostics });
        try {
          for (const w of BrowserWindow.getAllWindows().filter((w) => !before.has(w))) {
            w.webContents
              .executeJavaScript(
                `{ const t = Date.now(); while (Date.now() - t < ${c.holdMs}) {} }`,
              )
              .catch(() => {});
          }
          await own.renderFrame(await loadProjectFolder(c.dir), c.frame);
          return { ok: true };
        } catch (e) {
          return { ok: false, error: errInfo(e) };
        } finally {
          await own.close();
        }
      }
      case "quit":
        await host.close();
        await diagnostics.flush();
        setTimeout(() => app.exit(0), 50);
        // every process of the app: the harness waits for them all (`tearDown`)
        return { ok: true, pids: appPids() };
    }
  };

  process.on("message", (m: Cmd) => {
    // each reply carries the app's processes now: the harness waits for them all when it ends
    // the app, however it ends (`tearDown`)
    handle(m).then(
      (result) => send({ id: m.id, result, pids: appPids() }),
      (e: unknown) => send({ id: m.id, error: errInfo(e), pids: appPids() }),
    );
  });
  send({ ready: true, pids: appPids() });
});
