import { describe, expect, it } from "vitest";
import { registerBuiltInPanels } from "../../src/ui/panels/builtins.js";
import { getPanel, getPanels, registerPanel } from "../../src/ui/panels/registry.js";

describe("panel registry", () => {
  it("the built-in panels appear in the registry with their default places", () => {
    registerBuiltInPanels();
    registerBuiltInPanels(); // safe to call twice
    expect(getPanels().map((p) => [p.id, p.title, p.defaultPlacement])).toEqual([
      ["preview", "Preview", "centre"],
      ["problems", "Problems", "left"],
      ["inspector", "Inspector", "right"],
      ["timeline", "Timeline", "bottom"],
    ]);
  });

  it("refuses a second panel with the same id", () => {
    registerBuiltInPanels();
    const preview = getPanel("preview");
    if (!preview) throw new Error("no preview");
    expect(() => registerPanel(preview)).toThrow(/already registered/);
  });
});
