import { describe, expect, it } from "vitest";
import { getCommands } from "../../src/ui/commands/registry.js";
import { registerLayoutCommands } from "../../src/ui/layout/commands.js";
import { registerPanel } from "../../src/ui/panels/registry.js";

describe("layout commands follow the panel registry", () => {
  it("a panel registered after the layout commands gets a Show command; unregistering removes it", () => {
    const offCmds = registerLayoutCommands({ savePreset() {}, notify() {} });
    const off = registerPanel({
      id: "t.late",
      title: "Late",
      component: () => null,
      defaultPlacement: "right",
    });
    expect(getCommands().find((c) => c.id === "window.show.t.late")?.title).toBe("Show Late");
    off();
    expect(getCommands().some((c) => c.id === "window.show.t.late")).toBe(false);
    offCmds();
  });
});
