/**
 * esbuild-wasm, held to the project folder, in a worker thread per project folder (ADR 0019). Its Go
 * runtime reaches the disk only through the worker's `globalThis.fs`, the project boundary
 * (project-boundary.ts), and a context has one, so each folder gets its own worker. A worker stays
 * for the next build, which then skips starting esbuild, and ends when it has been idle a while.
 * esbuild-wasm's own Node API starts `node` from PATH, which a packaged app lacks: hence a worker.
 */
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { Worker } from "node:worker_threads";
import { type BuildOutcome, type Bundler, BundlerTimeout, type ComponentBuild } from "./types.js";

/** How long a worker waits for another build before it ends (Go's memory never shrinks). */
const IDLE_MS = 60_000;
/** The longest one build may take: large dependency sets build in seconds, so only a runtime that
    hangs or is dying reaches it (it ends the worker). */
const BUILD_LIMIT_MS = 120_000;
/** Workers alive at once, each 55 to 95 MB: past it, the least recently used one ends. */
const MAX_WORKERS = 4;

/** Messages from a worker. `last`: it ends now, so no build goes to it any more. */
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

/** `workerFile`: the bundled worker (worker.ts). Main reads it and esbuild.wasm, so the worker
    never reads from the app's archive. */
export function guardedWasmBundler(
  workerFile: string,
  { buildLimitMs = BUILD_LIMIT_MS, maxWorkers = MAX_WORKERS } = {},
): Bundler {
  let code: Promise<string> | undefined;
  let wasm: Promise<WebAssembly.Module> | undefined;
  const hosts = new Map<string, ReturnType<typeof start>>();
  let ids = 0;

  const start = async (root: string) => {
    code ??= readFile(workerFile, "utf8");
    wasm ??= readFile(createRequire(import.meta.url).resolve("esbuild-wasm/esbuild.wasm")).then(
      (bytes) => WebAssembly.compile(bytes),
    );
    const worker = new Worker(await code, { eval: true });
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
      void worker.terminate();
    };
    worker.on("message", (m: FromWorker) => {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if ("outcome" in m) p?.resolve(m.outcome);
      else p?.reject(new Error(m.failure));
      if (m.last) return end(new Error("the bundler stopped"));
      if (pending.size > 0) return;
      if (retired) return stop(new Error("the bundler ended"));
      // an idle worker keeps no process alive (the CLI, tests)
      worker.unref();
      idle = setTimeout(() => stop(new Error("the bundler ended")), IDLE_MS);
      idle.unref();
    });
    worker.on("error", (e: Error) => end(e));
    worker.on("exit", () => end(new Error("the bundler stopped")));
    worker.postMessage({ root, platform: process.platform, wasm: await wasm });
    return {
      ended: () => ended,
      /** End now if idle, else after its last build. */
      retire() {
        retired = true;
        if (pending.size === 0) stop(new Error("the bundler ended"));
      },
      run(request: ComponentBuild) {
        clearTimeout(idle);
        worker.ref();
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
          worker.postMessage({ id, request });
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
