/**
 * esbuild-wasm, held to the project folder, in a process per project folder (ADR 0019). Its Go
 * runtime reaches the disk only through the process's `globalThis.fs`, the project boundary
 * (project-boundary.ts), and a context has one, so each folder gets its own process. A process stays
 * for the next build, which then skips starting esbuild, and ends when it has been idle a while.
 * A process, not a worker thread, because V8 flags are set per process (V8_FLAGS). It is this
 * executable as Node (Electron's Node mode), so it needs no `node` on PATH, works the same in the
 * app, the CLI and the tests, and loads its file from the app's archive.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { type BuildOutcome, type Bundler, BundlerTimeout, type ComponentBuild } from "./types.js";

/** How long a process waits for another build before it ends (Go's memory never shrinks). */
const IDLE_MS = 60_000;
/** The longest one build may take: large dependency sets build in seconds, so only a runtime that
    hangs or is dying reaches it (it ends the process). */
const BUILD_LIMIT_MS = 120_000;
/** Processes alive at once: past it, the least recently used one ends. */
const MAX_WORKERS = 4;

/** V8 optimizes a function of esbuild.wasm only after it ran about 1000 MB of code (its own default is
    13 MB): an app start skips most of that work, and large projects still get optimized code. Why this
    number: ADR 0019. */
const V8_FLAGS = ["--wasm-tiering-budget=1000000000"];

/** Main's variables without Node's own, which could load code into the process, stop it at a debugger or
    make it write files. Named but undefined: Node adds NODE_V8_COVERAGE again when it is only missing. */
const processEnv = () => ({
  ...Object.fromEntries(
    Object.entries(process.env).map(([k, v]) => [k, /^NODE_/i.test(k) ? undefined : v]),
  ),
  ELECTRON_RUN_AS_NODE: "1",
});

/** Messages from a bundler process. `last`: it ends now, so no build goes to it any more. */
export type FromWorker = (
  | { id: number; outcome: BuildOutcome }
  | { id: number; failure: string }
) & {
  last: boolean;
};

interface Pending {
  resolve(o: BuildOutcome): void;
  reject(e: Error): void;
}

/** `workerFile`: the bundled process code (worker.ts). Main reads esbuild.wasm and sends it. */
export function guardedWasmBundler(
  workerFile: string,
  { buildLimitMs = BUILD_LIMIT_MS, maxWorkers = MAX_WORKERS } = {},
): Bundler {
  let wasm: Promise<Uint8Array<ArrayBuffer>> | undefined;
  const hosts = new Map<string, ReturnType<typeof start>>();
  let ids = 0;

  const start = async (root: string) => {
    wasm ??= readFile(createRequire(import.meta.url).resolve("esbuild-wasm/esbuild.wasm"));
    const bytes = await wasm;
    // not `fork`: Electron's own puts `env` behind a new object, where Node no longer sees a variable
    // named but undefined, and adds NODE_V8_COVERAGE again. As it does, the Mac app starts its helper.
    const { helperExecPath } = process as { helperExecPath?: string };
    const worker: ChildProcess = spawn(
      helperExecPath || process.execPath,
      [...V8_FLAGS, workerFile],
      {
        env: processEnv(),
        serialization: "advanced",
        stdio: ["ignore", "inherit", "inherit", "ipc"],
      },
    );
    const unref = (on: boolean) => {
      // the channel holds main open by itself: an idle process keeps none alive (the CLI, tests)
      for (const h of [worker, worker.channel]) on ? h?.ref() : h?.unref();
    };
    const pending = new Map<number, Pending>();
    let idle: ReturnType<typeof setTimeout> | undefined;
    let ended = false;
    let retired = false;
    const end = (why: Error) => {
      ended = true;
      clearTimeout(idle);
      for (const p of pending.values()) p.reject(why);
      pending.clear();
    };
    const stop = (why: Error) => {
      end(why);
      worker.kill("SIGKILL");
    };
    worker.on("message", (m: FromWorker) => {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if ("outcome" in m) p?.resolve(m.outcome);
      else p?.reject(new Error(m.failure));
      if (m.last) return end(new Error("the bundler stopped"));
      if (pending.size > 0) return;
      if (retired) return stop(new Error("the bundler ended"));
      unref(false);
      idle = setTimeout(() => stop(new Error("the bundler ended")), IDLE_MS);
      idle.unref();
    });
    worker.on("error", (e: Error) => end(e));
    worker.on("exit", () => end(new Error("the bundler stopped")));
    worker.send({ root, platform: process.platform, wasm: bytes });
    return {
      ended: () => ended,
      /** End now if idle, else after its last build. */
      retire() {
        retired = true;
        if (pending.size === 0) stop(new Error("the bundler ended"));
      },
      run(request: ComponentBuild) {
        clearTimeout(idle);
        unref(true);
        const id = ++ids;
        return new Promise<BuildOutcome>((resolve, reject) => {
          const limit = setTimeout(() => stop(new BundlerTimeout()), buildLimitMs);
          const done =
            <A>(f: (a: A) => void) =>
            (a: A) => {
              clearTimeout(limit);
              f(a);
            };
          pending.set(id, { resolve: done(resolve), reject: done(reject) });
          worker.send({ id, request });
        });
      },
    };
  };

  return {
    async build(request) {
      const { root } = request;
      for (;;) {
        let host = hosts.get(root);
        if (host)
          hosts.delete(root); // put last: the map's order is from least recently used
        else host = start(root);
        hosts.set(root, host);
        for (const [old, h] of hosts) {
          if (hosts.size <= maxWorkers) break;
          hosts.delete(old);
          void h.then(
            (x) => x.retire(),
            () => undefined,
          );
        }
        const forget = () => hosts.get(root) === host && hosts.delete(root);
        const one = await host.catch((e: unknown) => {
          forget();
          throw e;
        });
        if (!one.ended()) return one.run(request);
        forget();
      }
    },
  };
}
