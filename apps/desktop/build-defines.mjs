// Build-time constants for build.mjs, kept apart so tests can check them without running a build.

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
