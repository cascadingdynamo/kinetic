/** Contract: api.registerCommand and api.runCommand. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { getCommands } from "../../src/ui/commands/registry.js";
import { createKineticApi } from "../../src/ui/extension-api/host.js";
import type { ApiCommand, KineticApi, Unregister } from "../../src/ui/extension-api/index.js";
import { text } from "./text.js";

const offs: Unregister[] = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
});

const command = (api: KineticApi, over: Partial<ApiCommand> = {}): ApiCommand => ({
  id: "ext.go",
  title: text(api, "Go"),
  category: "View",
  run: () => {},
  ...over,
});

describe("api.registerCommand", () => {
  it("registers, runs, and unregisters", async () => {
    const api = createKineticApi("ext");
    const run = vi.fn();
    const off = api.registerCommand(command(api, { run, shortcut: "Ctrl+Alt+F9" }));
    offs.push(off);
    expect(getCommands().find((c) => c.id === "ext.go")).toMatchObject({
      title: "Go",
      category: "View",
      shortcut: "Ctrl+Alt+F9",
    });
    await api.runCommand("ext.go");
    expect(run).toHaveBeenCalledOnce();
    off();
    expect(getCommands().find((c) => c.id === "ext.go")).toBeUndefined();
  });

  it("refuses an id outside the owner prefix", () => {
    const api = createKineticApi("ext");
    expect(() => api.registerCommand(command(api, { id: "other.go" }))).toThrow(
      /must start with "ext\."/,
    );
    expect(getCommands().find((c) => c.id === "other.go")).toBeUndefined();
  });
});

describe("api.runCommand", () => {
  it("runs a registered command by id", async () => {
    // Any command, not only the caller's own: commands are shared.
    const run = vi.fn();
    const other = createKineticApi("other");
    offs.push(other.registerCommand(command(other, { id: "other.go", run })));
    await createKineticApi("ext").runCommand("other.go");
    expect(run).toHaveBeenCalledOnce();
  });

  it("rejects for an unknown id", async () => {
    await expect(createKineticApi("ext").runCommand("nobody.here")).rejects.toThrow(
      /No command "nobody\.here"/,
    );
  });
});
