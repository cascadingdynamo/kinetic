// Runs before every integration test (vitest `setupFiles`): see test-gate.ts and ../helpers/gpu-exit.ts.
import { afterAll, beforeEach, onTestFinished } from "vitest";
import { failOnGpuExits } from "../helpers/gpu-exit.js";
import { enterTest } from "./test-gate.js";

beforeEach(() => {
  onTestFinished(enterTest());
  // one that skipped itself (`pending`, whatever its hooks did after) or is expected to fail can't
  // show an exit: the next one does
  onTestFinished(({ task }) => {
    if (!(task.result && "pending" in task.result) && !task.fails) failOnGpuExits();
  });
});
// an exit after the last test, up to the quit of an app they share
afterAll(failOnGpuExits);
