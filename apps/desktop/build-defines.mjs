// Build-time constants for build.mjs, kept apart so tests can check them without running a build.

/**
 * __KINETIC_STRICT_STRINGS__: a strings message with a missing or unusable value throws (true) or
 * prints its placeholder (false). True for dev and test builds, so tests catch it; false for the
 * builds `npm run package` makes (its stager, stage.mjs, sets KINETIC_PACKAGE_BUILD=1).
 */
export function strictStrings(env) {
  return env.KINETIC_PACKAGE_BUILD !== "1";
}
