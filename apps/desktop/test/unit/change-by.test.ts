/**
 * Who made a change (Task 47): an agent by its name (`agent:<name>`), never one "ai". Main
 * accepts only the forms in `CHANGE_BY` from the page.
 */
import { describe, expect, it } from "vitest";
import { agentBy, agentOf, CHANGE_BY, DEFAULT_AGENT } from "../../src/shared/change-by.js";

describe("change-by", () => {
  it("names an agent, kinetic apply's default included", () => {
    expect(agentBy("Claude")).toBe("agent:Claude");
    expect(agentBy(DEFAULT_AGENT)).toBe("agent:kinetic apply");
    expect(agentOf("agent:Claude")).toBe("Claude");
    expect(agentOf("you")).toBeUndefined();
  });

  it("refuses a name that is empty, too long, padded or holds control or path characters", () => {
    for (const bad of ["", " Claude", "Claude ", "x".repeat(65), "a\nb", "a/b", "a\\b"])
      expect(agentBy(bad), JSON.stringify(bad)).toBeNull();
    expect(agentBy("x".repeat(64))).not.toBeNull();
  });

  it("main accepts you, outside, an extension and an agent, and no longer ai", () => {
    for (const ok of ["you", "outside", "extension:acme.x", "agent:Claude", "agent:kinetic apply"])
      expect(CHANGE_BY.test(ok), ok).toBe(true);
    for (const bad of ["ai", "agent:", "agent: x", "someone"])
      expect(CHANGE_BY.test(bad), bad).toBe(false);
  });
});
