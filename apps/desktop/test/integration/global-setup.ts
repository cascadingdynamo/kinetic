/**
 * Builds the desktop bundles once, before the integration test files start in parallel, and
 * holds dist for the run: a claim makes any other build of this dist refuse until the run ends,
 * and a fingerprint taken after the build fails the run if dist changes anyway (issue #26).
 */
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
// a failed teardown is noted for the integration runner, so no retry hides it
import { failTeardown } from "../../../../scripts/test/run-notes.mjs";
// @ts-expect-error plain .mjs script
import * as distUse from "../../bin/dist-use.mjs";
import { assertTestDisplay } from "./display-guard.js";
import { buildOnce } from "./electron-harness.js";

const { claimDist, releaseDist, distFingerprint } = distUse as {
  claimDist: (desktopDir: string, token: string) => void;
  releaseDist: (desktopDir: string) => void;
  distFingerprint: (desktopDir: string) => string;
};

const desktopDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export default function setup(): () => void {
  // Before anything else: never a test window on the real screen (issue #154).
  assertTestDisplay();
  // The claim comes first, with this run's token, so the build below is let in and any other is not.
  const token = randomBytes(8).toString("hex");
  process.env.KINETIC_DIST_TOKEN = token;
  claimDist(desktopDir, token);
  try {
    buildOnce();
  } catch (e) {
    releaseDist(desktopDir);
    throw e;
  } finally {
    // Only that build is let in: the tests' own children (the CLI, a stale check) must not be.
    delete process.env.KINETIC_DIST_TOKEN;
  }
  // Test files run in their own processes; this tells their buildOnce() the bundles are fresh.
  process.env.KINETIC_TEST_BUILT = "1";
  const before = distFingerprint(desktopDir);
  // A failed launch compares against it to say so in its message (distChangedNote).
  process.env.KINETIC_DIST_FINGERPRINT = before;
  return () => {
    const after = distFingerprint(desktopDir);
    releaseDist(desktopDir);
    if (after !== before) {
      failTeardown(
        "apps/desktop/dist changed during the run: something rebuilt it while the tests " +
          "launched the app, so launch failures in this run may come from that, not the app " +
          "(see docs/guide/parallel-work.md, Heavy jobs take turns).",
      );
    }
  };
}
