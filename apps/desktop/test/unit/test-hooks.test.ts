import { describe, expect, it } from "vitest";
import { testHooksFromArgv } from "../../src/shared/test-hooks-arg.js";
import { exposeForTests } from "../../src/ui/test-hooks.js";

describe("exposeForTests", () => {
  it("exposes nothing when testHooks is off", () => {
    const w: Record<string, unknown> = { kinetic: { app: { testHooks: false } } };
    exposeForTests("__kineticLayout", 1, w);
    expect("__kineticLayout" in w).toBe(false);
  });
  it("exposes nothing when there is no bridge", () => {
    const w: Record<string, unknown> = {};
    exposeForTests("__kineticPreview", 1, w);
    expect("__kineticPreview" in w).toBe(false);
  });
  it("exposes the handle when testHooks is on", () => {
    const w: Record<string, unknown> = { kinetic: { app: { testHooks: true } } };
    exposeForTests("__kineticTest", 7, w);
    expect(w.__kineticTest).toBe(7);
  });
});

describe("testHooksFromArgv", () => {
  it("reads --kinetic-test-hooks, off by default", () => {
    expect(testHooksFromArgv(["a", "--kinetic-test-hooks"])).toBe(true);
    expect(testHooksFromArgv(["a", "--kinetic-version=1"])).toBe(false);
  });
});
