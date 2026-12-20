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
import type { BuildOutcome, Bundler, ComponentBuild } from "./types.js";

/** How long a worker waits for another build before it ends (Go's memory never shrinks). */
const IDLE_MS = 60_000;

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
export function guardedWasmBundler(workerFile: string): Bundler {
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
    const end = (why: Error) => {
      ended = true;
      for (const p of pending.values()) p.reject(why);
      pending.clear();
    };
    worker.on("message", (m: FromWorker) => {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if ("outcome" in m) p?.resolve(m.outcome);
      else p?.reject(new Error(m.failure));
      if (m.last) return end(new Error("the bundler stopped"));
      if (pending.size > 0) return;
      // an idle worker keeps no process alive (the CLI, tests)
      worker.unref();
      idle = setTimeout(() => {
        end(new Error("the bundler ended"));
        void worker.terminate();
      }, IDLE_MS);
      idle.unref();
    });
    worker.on("error", (e: Error) => end(e));
    worker.on("exit", () => end(new Error("the bundler stopped")));
    worker.postMessage({ root, platform: process.platform, wasm: await wasm });
    return {
      ended: () => ended,
      run(request: ComponentBuild) {
        clearTimeout(idle);
        worker.ref();
        const id = ++ids;
        return new Promise<BuildOutcome>((resolve, reject) => {
          pending.set(id, { resolve, reject });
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
        if (!host) {
          host = start(root);
          hosts.set(root, host);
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
