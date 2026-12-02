/** The "sandbox off" plumbing: the preload's argument and the command the badge runs. */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SANDBOX_GUIDE_URL,
  SANDBOX_OFF_ARG,
  sandboxOffFromArgv,
} from "../../src/shared/sandbox.js";
import { registerDefaultCommands } from "../../src/ui/commands/defaults.js";
import { availableCommands, runCommand } from "../../src/ui/commands/registry.js";

afterEach(() => vi.unstubAllGlobals());

describe("sandboxOffFromArgv", () => {
  it("reads --kinetic-sandbox-off, off by default", () => {
    expect(SANDBOX_OFF_ARG).toBe("--kinetic-sandbox-off");
    expect(sandboxOffFromArgv(["a", "--kinetic-sandbox-off"])).toBe(true);
    expect(sandboxOffFromArgv(["a", "--kinetic-version=1"])).toBe(false);
  });

  it("the guide is the packaging guide's Ubuntu-based section", () => {
    expect(SANDBOX_GUIDE_URL).toBe(
      "https://github.com/cascadingdynamo/kinetic/blob/main/docs/guide/packaging.md#ubuntu-based",
    );
  });
});

describe("help.sandboxGuide", () => {
  function withBridge(sandboxDisabled: boolean) {
    const opened = vi.fn(async () => {});
    vi.stubGlobal("window", {
      kinetic: { app: { sandboxDisabled }, help: { openSandboxGuide: opened } },
    });
    return opened;
  }

  it("opens the guide when the sandbox is off", async () => {
    const opened = withBridge(true);
    const off = registerDefaultCommands();
    try {
      expect(availableCommands().map((c) => c.id)).toContain("help.sandboxGuide");
      await runCommand("help.sandboxGuide");
      expect(opened).toHaveBeenCalledTimes(1);
    } finally {
      off();
    }
  });

  it("is hidden, and does nothing, while the sandbox is on", async () => {
    const opened = withBridge(false);
    const off = registerDefaultCommands();
    try {
      expect(availableCommands().map((c) => c.id)).not.toContain("help.sandboxGuide");
      await runCommand("help.sandboxGuide");
      expect(opened).not.toHaveBeenCalled();
    } finally {
      off();
    }
  });
});
