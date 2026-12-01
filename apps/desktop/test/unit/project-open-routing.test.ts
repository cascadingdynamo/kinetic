import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearOutput, listOutput, unseenErrors } from "../../src/ui/output/log.js";
import { openExampleProject, openProjectFolder } from "../../src/ui/project.js";
import { useStore } from "../../src/ui/store.js";

const sent: unknown[] = [];
function bridge(open: () => Promise<unknown>) {
  vi.stubGlobal("window", {
    kinetic: {
      project: { open, openExample: open },
      settings: { get: async () => ({ recent: [] }) },
      diagnostics: { send: (m: unknown) => sent.push(m) },
    },
  });
}
beforeEach(() => {
  clearOutput();
  sent.length = 0;
  useStore.setState({ toasts: [] });
});
afterEach(() => vi.unstubAllGlobals());

describe("a failed open takes the right route", () => {
  it("a project failure is one Output line, a diagnostics entry and no toast", async () => {
    bridge(async () => ({ ok: false, message: "No project.json in this folder", project: true }));
    expect(await openProjectFolder("/x")).toBe(false);
    expect(listOutput().map((e) => [e.source, e.text])).toEqual([
      ["Open project", "“Open project” didn't work: No project.json in this folder"],
    ]);
    expect(unseenErrors()).toBe(1);
    expect(useStore.getState().toasts).toHaveLength(0);
    expect(sent).toHaveLength(1);
  });

  it("an unexpected failure goes to diagnostics and the internal-problem toast, not Output", async () => {
    bridge(async () => ({ ok: false, message: "x is undefined" }));
    expect(await openProjectFolder("/x")).toBe(false);
    expect(listOutput()).toHaveLength(0);
    expect(useStore.getState().toasts.map((t) => t.text)).toEqual([
      "Kinetic hit an internal problem",
    ]);
    expect(sent).toHaveLength(1);
  });

  it("a bridge that rejects is an app issue too (example project)", async () => {
    bridge(async () => {
      throw new Error("Error invoking remote method 'project:openExample': Error: boom");
    });
    expect(await openExampleProject()).toBe(false);
    expect(listOutput()).toHaveLength(0);
    expect(useStore.getState().toasts).toHaveLength(1);
  });
});
