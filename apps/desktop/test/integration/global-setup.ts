/** Builds the desktop bundles once, before the integration test files start in parallel. */
import { buildOnce } from "./electron-harness.js";

export default function setup(): void {
  buildOnce();
  // Test files run in their own processes; this tells their buildOnce() the bundles are fresh.
  process.env.VIDEO_APP_TEST_BUILT = "1";
}
