// Runs before every integration test (vitest `setupFiles`): see test-gate.ts.
import { beforeEach, onTestFinished } from "vitest";
import { enterTest } from "./test-gate.js";

beforeEach(() => {
  onTestFinished(enterTest());
});
