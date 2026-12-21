/**
 * The seam between Kinetic and the program that bundles a project's components (ADR 0019). Kinetic
 * asks for one build of a project's components and gets the code and esbuild's messages back; how
 * the bundler is run and held to the project folder is the implementation's business.
 * Today's one implementation: esbuild-wasm behind the project boundary (esbuild-wasm-guarded.ts).
 */
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { guardedWasmBundler } from "./esbuild-wasm-guarded.js";
import type { Bundler } from "./types.js";

export type { BuildMessage, BuildOutcome, Bundler, ComponentBuild } from "./types.js";
export { BundlerTimeout } from "./types.js";

let chosen: Bundler | undefined;

/**
 * Tests only, never in a packaged app: with KINETIC_TEST_BUNDLE_GATE naming a file, each build
 * writes `<file>.waiting` and waits while the file exists, so a test can act while components build.
 */
function gated(b: Bundler, gate = process.env.KINETIC_TEST_BUNDLE_GATE): Bundler {
  if (!gate || !process.defaultApp) return b;
  return {
    async build(request) {
      await writeFile(`${gate}.waiting`, "");
      while (existsSync(gate)) await new Promise((r) => setTimeout(r, 20));
      return b.build(request);
    },
  };
}

/** The bundler in use. The built app's bundler process file sits beside its main bundle (build.mjs). */
export function bundler(): Bundler {
  chosen ??= gated(
    guardedWasmBundler(join(dirname(fileURLToPath(import.meta.url)), "bundler-worker.cjs")),
  );
  return chosen;
}

/** Use another bundler from now on (the unit tests' worker, built from source). */
export function chooseBundler(b: Bundler): void {
  chosen = b;
}
