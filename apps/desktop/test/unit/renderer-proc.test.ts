import { describe, expect, it } from "vitest";
import { rendererProc } from "../../src/diagnostics/capture.js";

describe("rendererProc", () => {
  it("the UI window's page is ui", () => {
    expect(rendererProc("kinetic-ui://app/index.html")).toBe("ui");
  });
  it("anything else (the render host) is host", () => {
    expect(rendererProc("kinetic-host://app/host.html")).toBe("host");
    expect(rendererProc("")).toBe("host");
  });
});
