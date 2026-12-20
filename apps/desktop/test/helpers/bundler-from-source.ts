// Each unit test file bundles with the worker built from source (bundler-worker-build.mjs).
import { inject } from "vitest";
import { guardedWasmBundler } from "../../src/main/bundler/esbuild-wasm-guarded.js";
import { chooseBundler } from "../../src/main/bundler/index.js";

declare module "vitest" {
  export interface ProvidedContext {
    bundlerWorker: string;
  }
}

chooseBundler(guardedWasmBundler(inject("bundlerWorker")));
