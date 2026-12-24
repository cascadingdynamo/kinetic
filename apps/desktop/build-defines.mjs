// Build-time constants for build.mjs, kept apart so tests can check them without running a build.
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * __KINETIC_STRICT_STRINGS__: a strings message with a missing or unusable value throws (true) or
 * prints its placeholder (false). True for dev and test builds, so tests catch it; false for the
 * builds `npm run package` makes (its stager, stage.mjs, sets KINETIC_PACKAGE_BUILD=1).
 */
export function strictStrings(env) {
  return env.KINETIC_PACKAGE_BUILD !== "1";
}

/**
 * process.env.NODE_ENV of the browser bundles (the UI, the render host page and the render
 * worker): "production" for the builds `npm run package` makes (its stager, stage.mjs, sets
 * KINETIC_PACKAGE_BUILD=1), so the packaged UI runs React's production build. "development" for
 * dev and test builds, so React's warnings keep helping the tests. Without a define esbuild picks
 * "development" for an unminified browser bundle (issue #40).
 */
export function browserNodeEnv(env) {
  return env.KINETIC_PACKAGE_BUILD === "1" ? "production" : "development";
}

/**
 * The component bundler's process (src/main/bundler/worker.ts): plain Node code in one file, with
 * esbuild-wasm's browser.js inside, so it needs nothing else from the app's archive. build.mjs puts it
 * beside main.cjs; the unit tests build it the same way (apps/desktop/test/helpers/).
 */
export const BUNDLER_WORKER = {
  entry: "src/main/bundler/worker.ts",
  options: {
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node22",
    sourcemap: "inline",
    logLevel: "warning",
  },
};

/**
 * The sound encoder for computers without one of their own (`@mediabunny/aac-encoder`, FFmpeg's).
 * The app has it only as `file`, a copy of `worker()` beside the page: the page's policy lets it
 * run from there, its licence asks that it can be replaced, and the release check compares it
 * (scripts/package/aac-source.mjs). So `plugin` leaves out the second copy, which the add-on's own
 * code carries as text, and gives the add-on src/host/aac-add-on.ts as its Mediabunny.
 */
export const AAC_ADD_ON = {
  file: "mediabunny-aac-encoder.worker.js",
  worker: () =>
    join(
      dirname(createRequire(import.meta.url).resolve("@mediabunny/aac-encoder")),
      AAC_ADD_ON.file,
    ),
  plugin: {
    name: "aac-add-on",
    setup(b) {
      const own = /[\\/]@mediabunny[\\/]aac-encoder[\\/]/;
      b.onResolve({ filter: /^mediabunny$/ }, ({ importer }) =>
        own.test(importer)
          ? { path: fileURLToPath(new URL("src/host/aac-add-on.ts", import.meta.url)) }
          : undefined,
      );
      b.onLoad({ filter: /[\\/]mediabunny-aac-encoder\.mjs$/ }, async ({ path }) => {
        const code = await readFile(path, "utf8");
        const [start, end] = ["inline_worker_default(`", "`, cache, "];
        const from = code.indexOf(start) + start.length;
        const to = code.lastIndexOf(end);
        if (from < start.length || to < from)
          throw new Error(`build: the encoder's text was not found in ${path}`);
        return { contents: code.slice(0, from) + code.slice(to), loader: "js" };
      });
    },
  },
};

/**
 * Everything about a build that comes from the environment, not from the sources. build.mjs
 * records it in dist/build-mode.json, and bin/stale.mjs rebuilds when it differs from what a
 * build would have now (issue #75: a package build left in dist kept running in dev). A new
 * environment-driven define belongs here too. Not here: the version (KINETIC_VERSION or the
 * latest tag), which a dev run does not rebuild for; `npm run package` sets KINETIC_VERSION only
 * together with KINETIC_PACKAGE_BUILD, so its build is stale for dev anyway.
 */
export function buildMode(env) {
  return { nodeEnv: browserNodeEnv(env), strictStrings: strictStrings(env) };
}
