/**
 * Contract: `window.show.<panelId>` is a stable command id. Every registered panel has one; running
 * it (`api.runCommand`) opens the panel docked at its default place, shows it and puts the keyboard
 * in it. That is how a status item opens its panel. The dock itself is replaced by a recorder here
 * (the integration tests cover what it does on screen).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { useStore } from "../../src/ui/store.js";
import { text } from "./text.js";

const shown: string[] = [];
vi.mock("../../src/ui/layout/api.js", () => ({
  layout: {
    showPanel: (id: string) => void shown.push(id),
    openPanels: () => [...shown],
    userPresets: () => [],
    onPresetsChange: () => () => {},
  },
}));

const { createKineticApi } = await import("../../src/ui/extension-api/host.js");
const { registerLayoutCommands } = await import("../../src/ui/layout/commands.js");
const { layout } = await import("../../src/ui/layout/api.js");

const offs: (() => void)[] = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
  shown.length = 0;
  useStore.setState({ project: null });
});

describe('api.runCommand("window.show.<panelId>")', () => {
  it("opens a registered panel", async () => {
    // Show {panel} acts on the dock, which is there only with a project open (#174)
    useStore.setState({ project: { load: { project: {} } } as never });
    offs.push(registerLayoutCommands({ savePreset() {}, notify() {} }));
    const api = createKineticApi("ext");
    offs.push(
      api.registerPanel({
        id: "ext.shown",
        title: text(api, "Shown"),
        component: () => null,
        defaultPlacement: "right",
      }),
    );
    await expect(api.runCommand("window.show.ext.shown")).resolves.toBeUndefined();
    expect(layout.openPanels()).toContain("ext.shown");
  });
});

describe('api.runCommand("window.show.<panelId>") with no project open', () => {
  it("does nothing: the dock sits inert behind the start screen (#174)", async () => {
    useStore.setState({ project: null });
    offs.push(registerLayoutCommands({ savePreset() {}, notify() {} }));
    const api = createKineticApi("ext");
    offs.push(
      api.registerPanel({
        id: "ext.later",
        title: text(api, "Later"),
        component: () => null,
        defaultPlacement: "right",
      }),
    );
    await expect(api.runCommand("window.show.ext.later")).resolves.toBeUndefined();
    expect(layout.openPanels()).not.toContain("ext.later");
  });
});
