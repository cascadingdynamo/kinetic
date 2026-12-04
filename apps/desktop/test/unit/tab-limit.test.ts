/** tabInto's limit comes from the page (test/integration/tab-limit.ts), and its failure says so. */
import { describe, expect, it } from "vitest";
import { tabFailure, tabLimit } from "../integration/tab-limit.js";

describe("tabInto's limit", () => {
  it("is one full cycle of the page's tabbable elements, and one more", () => {
    expect(tabLimit(0)).toBe(1);
    expect(tabLimit(75)).toBe(76);
  });
  it("the failure names the target, the presses made and the count they were derived from", () => {
    const msg = tabFailure(".k-dock .x", 76, 75);
    expect(msg).toContain(".k-dock .x");
    expect(msg).toContain("76 presses");
    expect(msg).toContain("75 tabbable");
  });
});
