/**
 * The unit tests' bundler worker: built from source once per run, as build.mjs builds the app's
 * (BUNDLER_WORKER), into node_modules/.cache, and handed to each test file by bundler-from-source.ts.
 */
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { BUNDLER_WORKER } from "../../build-defines.mjs";

const desktop = fileURLToPath(new URL("../..", import.meta.url));

export default async function setup(project) {
  const cache = join(desktop, "../../node_modules/.cache/kinetic");
  mkdirSync(cache, { recursive: true });
  const outfile = join(cache, `bundler-worker-${process.pid}.cjs`);
  await build({
    ...BUNDLER_WORKER.options,
    entryPoints: [join(desktop, BUNDLER_WORKER.entry)],
    outfile,
  });
  project.provide("bundlerWorker", outfile);
  return () => rmSync(outfile, { force: true });
}
