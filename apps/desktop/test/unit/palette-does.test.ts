/**
 * What Enter does, in words (#132, Task 8): the line under the command palette's list. Every
 * built-in command that can appear in the palette says it (`does`), or is an on/off command the
 * defaults cover ("Turns Loop Playback off"), or belongs to a family a provider words itself
 * (a setting, a panel, a layout, a recent project). A new command fails here until it has words.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { FACT_PROFILES } from "../../src/shared/machine-facts.js";
import { registerDefaultCommands } from "../../src/ui/commands/defaults.js";
import { commandName, getCommands } from "../../src/ui/commands/registry.js";
import { registerLayoutCommands } from "../../src/ui/layout/commands.js";
import { claimedElsewhere, listEntries } from "../../src/ui/palette/entries.js";
import { registerPanel } from "../../src/ui/panels/registry.js";
import { refreshRecent } from "../../src/ui/project.js";
import { COMMAND_AREAS } from "../../src/ui/shell/command-areas.js";
import { useStore } from "../../src/ui/store.js";

const offs: (() => void)[] = [];
afterEach(() => {
  for (const off of offs.splice(0).reverse()) off();
  useStore.setState({ project: null });
  vi.unstubAllGlobals();
});

/** Every built-in command and provider, as the shell registers them, with a project open. */
async function registerAll(): Promise<void> {
  vi.stubGlobal("window", {
    kinetic: {
      app: { facts: FACT_PROFILES["ubuntu-based"] },
      window: { isFullScreen: async () => false },
      state: { get: async () => ({ recent: ["/home/u/Videos/Launch Teaser"] }) },
    },
  });
  await refreshRecent();
  offs.push(registerDefaultCommands());
  for (const area of COMMAND_AREAS) offs.push(area());
  offs.push(registerLayoutCommands({ savePreset() {}, notify() {} }));
  offs.push(
    registerPanel({ id: "t.p", title: "P", component: () => null, defaultPlacement: "right" }),
  );
  useStore.setState({ project: { load: { project: {} } } as never });
}

describe("what Enter does, in words (#132)", () => {
  it("every built-in command in the palette has words of its own, an on/off state, or a provider", async () => {
    await registerAll();
    const bare = getCommands()
      .filter((c) => c.palette !== false)
      .filter((c) => c.does === undefined && c.checked === undefined)
      .filter((c) => !claimedElsewhere(c.id, "commands"))
      .map((c) => c.id);
    expect(bare, "commands whose Enter line would read 'Runs …': give them `does`").toEqual([]);
  });

  it("no line says restart, and none is the bare 'Runs …'", async () => {
    // "Nothing in the palette ever shows a restart badge or restart wording."
    await registerAll();
    for (const e of listEntries()) {
      expect(e.does(), e.id).not.toMatch(/restart/i);
      expect(e.does(), e.id).not.toMatch(/^Runs /);
    }
    for (const c of getCommands()) if (c.does) expect(c.does, c.id).not.toMatch(/restart/i);
  });

  it("a line is a sentence in sentence case, with no full stop, under 120 characters", async () => {
    await registerAll();
    for (const e of listEntries()) {
      const line = String(e.does());
      expect(line.length, e.id).toBeLessThan(120);
      expect(line, e.id).not.toMatch(/[.!]$/);
      expect(line, e.id).toMatch(/^[A-Z]/);
    }
  });

  it("a command that leaves the palette says so (opens), and one that asks in it does not", async () => {
    await registerAll();
    const all = getCommands();
    const asks = all.filter((c) => c.asks !== undefined).map((c) => c.id);
    // a title ending in "…" opens something, unless it asks for its value in the palette
    const dotted = all
      .filter((c) => commandName(c).endsWith("…") && c.asks === undefined)
      .filter((c) => c.palette !== false)
      .map((c) => c.id);
    for (const id of dotted) expect(all.find((c) => c.id === id)?.opens, id).toBe(true);
    for (const id of [
      "file.new",
      "file.open",
      "file.revealFolder",
      "app.shortcuts",
      "app.settings",
      "app.settings.export",
      "app.settings.import",
      "layout.savePreset",
      "layout.movePanel",
      "view.safeZones.edit",
      "view.safeZones.showFolder",
    ])
      expect(all.find((c) => c.id === id)?.opens, id).toBe(true);
    for (const id of asks) expect(all.find((c) => c.id === id)?.opens, id).not.toBe(true);
  });

  it("an on/off command without words of its own says what Enter turns", async () => {
    await registerAll();
    const e = listEntries().find((x) => x.commandId === "layout.toggleFocus");
    expect(e?.does()).toMatch(/^Turns Focus Mode (on|off)$/);
  });
});
