// Runs before every integration test (vitest `setupFiles`): see test-gate.ts and ../helpers/gpu-exit.ts.
import { afterAll, beforeEach, onTestFinished } from "vitest";
import { failOnGpuExits } from "../helpers/gpu-exit.js";
import { enterTest } from "./test-gate.js";

beforeEach(() => {
  onTestFinished(enterTest());
  onTestFinished(failOnGpuExits);
});
// an exit after the last test, up to the quit of an app they share
afterAll(failOnGpuExits);
