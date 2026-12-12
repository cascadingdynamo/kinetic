import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearOutput, listOutput, unseenErrors } from "../../src/ui/output/log.js";
import {
  chooseAndOpenProject,
  clearStartFailure,
  failOpenRequest,
  getStartFailure,
  openProjectFolder,
  removeRecent,
} from "../../src/ui/project.js";
import { useStore } from "../../src/ui/store.js";
import { acrossIpc } from "../helpers/across-ipc.js";

const sent: unknown[] = [];
function bridge(open: () => Promise<unknown>) {
  vi.stubGlobal("window", {
    kinetic: {
      project: { open },
      settings: { get: async () => ({ recent: [] }) },
      diagnostics: { send: (m: unknown) => sent.push(m) },
    },
  });
}
beforeEach(() => {
  clearOutput();
  sent.length = 0;
  useStore.setState({ toasts: [] });
  clearStartFailure();
});
afterEach(() => vi.unstubAllGlobals());

describe("recent action failures", () => {
  it("reports picker and shortcut failures inside recovery, otherwise once by toast", async () => {
    const refuse = async () => {
      throw new Error("not available");
    };
    vi.stubGlobal("window", { kinetic: { project: { openDialog: refuse, removeRecent: refuse } } });
    const report = vi.fn();
    await chooseAndOpenProject("/p", report);
    expect(await removeRecent("/p", report)).toBe(false);
    expect(report.mock.calls).toEqual([
      ["Couldn't show the folder picker"],
      ["Couldn't remove the project from the recent list"],
    ]);
    expect(useStore.getState().toasts).toHaveLength(0);
    await removeRecent("/p");
    expect(useStore.getState().toasts).toHaveLength(1);
  });
});

describe("a failed open takes the right route", () => {
  it("a project failure is one Output line, a diagnostics entry and no toast", async () => {
    bridge(async () => ({ ok: false, message: "No project.json in this folder", project: true }));
    expect(await openProjectFolder("/x")).toBe(false);
    expect(listOutput().map((e) => [e.source, e.text])).toEqual([
      ["Open Project…", "No project.json in this folder"],
    ]);
    expect(unseenErrors()).toBe(1);
    expect(useStore.getState().toasts).toHaveLength(0);
    expect(sent).toHaveLength(1);
  });

  it("an unexpected failure goes to diagnostics and the internal-error toast, not Output", async () => {
    bridge(async () => ({ ok: false, message: "x is undefined" }));
    expect(await openProjectFolder("/x")).toBe(false);
    expect(listOutput()).toHaveLength(0);
    expect(useStore.getState().toasts.map((t) => t.text)).toEqual([
      "Internal error. Choose “Show Diagnostics Folder” for the details.",
    ]);
    expect(sent).toHaveLength(1);
  });

  it("a bridge that rejects is an app issue too", async () => {
    bridge(async () => {
      throw acrossIpc(new Error("boom"), "project:open");
    });
    expect(await openProjectFolder("/x")).toBe(false);
    expect(listOutput()).toHaveLength(0);
    expect(useStore.getState().toasts).toHaveLength(1);
  });
});

describe("one route for every way of opening", () => {
  it("with no project open, a project failure shows on the start screen where the user acted, and in Output", async () => {
    bridge(async () => ({
      ok: false,
      message: "This folder doesn't exist",
      project: true,
      dir: "/p/gone",
      cause: "missing",
    }));
    useStore.setState({ project: null });
    expect(await openProjectFolder("/p/gone", "recent")).toBe(false);
    // the window's words (E16): the folder's name and what to do; Output keeps main's English
    expect(getStartFailure()).toEqual({
      text: { what: "Couldn't open gone.", fix: "Check that the folder still exists." },
      slot: "recent",
      dir: "/p/gone",
    });
    expect(listOutput().map((e) => e.text)).toEqual(["This folder doesn't exist"]);
    expect(listOutput()).toHaveLength(1);
    expect(listOutput()[0]?.detail).toBe("This folder doesn't exist\n/p/gone");
    expect(unseenErrors()).toBe(1);
    expect(useStore.getState().toasts).toHaveLength(0);
  });

  it.each([true, false])(
    "an older open (ok: %s) cannot replace the latest recovery state",
    async (slowOk) => {
      const slow = Promise.withResolvers<unknown>();
      const started = Promise.withResolvers<void>();
      const missing = { ok: false, project: true, message: "Folder missing", cause: "missing" };
      let first = true;
      bridge(async () => {
        if (first) {
          first = false;
          started.resolve();
          return slow.promise;
        }
        return slowOk ? missing : { ok: true };
      });
      useStore.setState({ project: null });
      const stale = openProjectFolder("/old", "recent");
      await started.promise;
      await openProjectFolder("/new", "recent");
      slow.resolve(slowOk ? { ok: true } : missing);
      await stale;
      expect(getStartFailure()?.dir).toBe(slowOk ? "/new" : undefined);
      expect(unseenErrors()).toBe(slowOk ? 1 : 0);
    },
  );

  it("a request from main (command line, second instance, last project) takes the same route", () => {
    useStore.setState({ project: null });
    failOpenRequest({
      message: "No project.json in this folder",
      project: true,
      dir: "/p/demo",
      cause: "noProjectJson",
    });
    expect(getStartFailure()).toEqual({
      text: { what: "Couldn't open demo.", fix: "Pick a folder with a project.json file." },
      slot: "actions",
    });
    expect(listOutput().map((e) => e.source)).toEqual(["Open Project…"]);
    expect(useStore.getState().toasts).toHaveLength(0);
  });

  it("with a project open, a request's project failure goes to Output only", () => {
    useStore.setState({ project: { name: "p" } as never });
    failOpenRequest({ message: "This folder doesn't exist", project: true });
    expect(getStartFailure()).toBeNull();
    expect(listOutput()).toHaveLength(1);
    useStore.setState({ project: null });
  });

  it("an application issue from a request is the internal-error toast, not Output, not the start screen", () => {
    useStore.setState({ project: null });
    failOpenRequest({ message: "x is undefined" });
    expect(getStartFailure()).toBeNull();
    expect(listOutput()).toHaveLength(0);
    expect(useStore.getState().toasts.map((t) => t.text)).toEqual([
      "Internal error. Choose “Show Diagnostics Folder” for the details.",
    ]);
  });

  it("the next open clears the start-screen failure", async () => {
    useStore.setState({ project: null });
    bridge(async () => ({ ok: false, message: "nope", project: true }));
    await openProjectFolder("/a");
    expect(getStartFailure()?.slot).toBe("actions");
    bridge(async () => ({ ok: true }));
    await openProjectFolder("/b");
    expect(getStartFailure()).toBeNull();
  });
});
