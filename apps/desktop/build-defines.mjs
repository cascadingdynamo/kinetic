// Build-time constants for build.mjs, kept apart so tests can check them without running a build.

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
