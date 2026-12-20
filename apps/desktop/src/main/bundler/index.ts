/**
 * The seam between Kinetic and the program that bundles a project's components (ADR 0019). Kinetic
 * asks for one build of a project's components and gets the code and esbuild's messages back; how
 * the bundler is run and held to the project folder is the implementation's business.
 * Today's one implementation: esbuild-wasm behind the project boundary (esbuild-wasm-guarded.ts).
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { guardedWasmBundler } from "./esbuild-wasm-guarded.js";
import type { Bundler } from "./types.js";

export type { BuildMessage, BuildOutcome, Bundler, ComponentBuild } from "./types.js";
export { BundlerTimeout } from "./types.js";

let chosen: Bundler | undefined;

/** The bundler in use. The built app's worker sits beside its main bundle (build.mjs). */
export function bundler(): Bundler {
  chosen ??= guardedWasmBundler(
    join(dirname(fileURLToPath(import.meta.url)), "bundler-worker.cjs"),
  );
  return chosen;
}

/** Use another bundler from now on (the unit tests' worker, built from source). */
export function chooseBundler(b: Bundler): void {
  chosen = b;
}
