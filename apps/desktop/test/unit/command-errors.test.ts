import { describe, expect, it, vi } from "vitest";
import { ipcMessage, isProjectError, ProjectError } from "../../src/shared/project-error.js";
import { commandErrorText, installCommandErrorReporter } from "../../src/ui/command-errors.js";
import { registerCommand, runCommand } from "../../src/ui/commands/registry.js";
import { clearOutput, listOutput, unseenErrors } from "../../src/ui/output/log.js";
import { useStore } from "../../src/ui/store.js";

describe("commandErrorText", () => {
  it("is the reason alone (Output's source column already names the command)", () => {
    expect(
      commandErrorText(
        new Error("Error invoking remote method 'project:open': Error: Folder is gone"),
      ),
    ).toBe("Folder is gone");
  });

  it("a failing command's message is one line and at most 200 characters", () => {
    const t = commandErrorText(new Error(`${"a".repeat(500)}\nstack`));
    expect(t.includes("\n")).toBe(false);
    expect(t.length).toBeLessThanOrEqual(200);
    expect(t.endsWith("\u2026")).toBe(true);
  });
});

describe("installCommandErrorReporter", () => {
  async function fail(id: string, title: string, error: unknown) {
    const off = installCommandErrorReporter();
    const offCmd = registerCommand({
      id,
      title,
      category: "View",
      run: () => {
        throw error;
      },
    });
    await runCommand(id);
    offCmd();
    off();
  }

  it("a failed command adds an error entry to Output with the full detail and no toast", async () => {
    clearOutput();
    useStore.setState({ toasts: [] });
    await fail("t.fail", "Fail on purpose", new ProjectError("on purpose\nsecond line"));
    const list = listOutput();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      level: "error",
      source: "Fail on purpose",
      text: "on purpose",
    });
    expect(list[0]?.detail).toContain("on purpose\nsecond line");
    expect(useStore.getState().toasts).toHaveLength(0);
    expect(unseenErrors()).toBe(1);
    clearOutput();
  });

  it("an unexpected error in a command goes to diagnostics and the internal-error toast, not to Output", async () => {
    clearOutput();
    useStore.setState({ toasts: [] });
    const sent: unknown[] = [];
    vi.stubGlobal("window", {
      kinetic: { diagnostics: { send: (m: unknown) => sent.push(m) } },
    });
    try {
      await fail("t.bug", "Buggy", new TypeError("x is undefined"));
      await fail("t.bug2", "Buggy", new TypeError("x is undefined"));
    } finally {
      vi.unstubAllGlobals();
    }
    expect(listOutput()).toHaveLength(0);
    const toasts = useStore.getState().toasts;
    expect(toasts).toHaveLength(1);
    expect(toasts[0]?.text).toBe(
      "Internal error. Choose “Show Diagnostics Folder” for the details.",
    );
    expect(toasts[0]?.actions?.map((a) => a.label)).toContain("Show Diagnostics Folder");
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({
      type: "log",
      payload: {
        level: "error",
        proc: "ui",
        msg: "command failed",
        // The owner (the id's first part) says whose command it was: Kinetic's or an extension's.
        data: { command: "t.bug", owner: "t" },
      },
    });
    useStore.setState({ toasts: [] });
  });
});

describe("ProjectError across IPC", () => {
  it("a ProjectError from the main process is recognised after crossing IPC", () => {
    const sent = new ProjectError("Folder is gone");
    const arrived = new Error(
      `Error invoking remote method 'project:open': Error: ${sent.message}`,
    );
    expect(arrived instanceof ProjectError).toBe(false);
    expect(isProjectError(arrived)).toBe(true);
    expect(ipcMessage(arrived)).toBe("Folder is gone");
    expect(isProjectError(new Error("Error invoking remote method 'x': Error: boom"))).toBe(false);
    expect(isProjectError("nope")).toBe(false);
  });
});
