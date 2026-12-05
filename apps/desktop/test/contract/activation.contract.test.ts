/** Contract: activating the installed extensions (activateExtensions). */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listChecks } from "../../src/ui/checks/registry.js";
import { registerDefaultCommands } from "../../src/ui/commands/defaults.js";
import { getCommands, matchShortcut } from "../../src/ui/commands/registry.js";
import { type ActivationResult, activateExtensions } from "../../src/ui/extension-api/host.js";
import type { ExtensionModule, KineticApi } from "../../src/ui/extension-api/index.js";
import { getPanel } from "../../src/ui/panels/registry.js";
import { statusItems } from "../../src/ui/shell/status-items.js";
import { useStore } from "../../src/ui/store.js";
import { text } from "./text.js";

const initial = useStore.getState();
beforeEach(() => useStore.setState(initial, true));
const results: ActivationResult[] = [];
afterEach(() => {
  for (const r of results.splice(0)) r.deactivate();
});
/** activateExtensions, deactivated again after the test. */
function activate(list: ExtensionModule[]): ActivationResult {
  const r = activateExtensions(list, { copyText });
  results.push(r);
  return r;
}

const View = (_: { api: KineticApi }) => null;
const copyText = async () => {};

/** Registers one of everything under its own id. */
function everything(api: KineticApi, id: string) {
  api.registerPanel({
    id: `${id}.panel`,
    title: text(api, "Panel"),
    component: View,
    defaultPlacement: "right",
  });
  api.registerCommand({
    id: `${id}.cmd`,
    title: text(api, "Command"),
    category: "View",
    run: () => {},
  });
  api.registerCheckSource({
    id: `${id}.src`,
    get: () => [{ severity: "warning", message: id }],
    subscribe: () => () => {},
  });
  api.registerStatusItem({ id: `${id}.status`, side: "left", order: 0, component: View });
}

const has = (id: string) => ({
  panel: getPanel(`${id}.panel`) !== undefined,
  command: getCommands().some((c) => c.id === `${id}.cmd`),
  checks: listChecks().some((p) => p.sourceId === `${id}.src`),
  status: statusItems("left").some((i) => i.id === `${id}.status`),
});
const all = { panel: true, command: true, checks: true, status: true };
const none = { panel: false, command: false, checks: false, status: false };

describe("api.activate", () => {
  it("an extension's command carries the extension's name as its source (the palette shows it)", () => {
    const named: ExtensionModule = {
      id: "named",
      title: "Check Count",
      activate: (api) => everything(api, "named"),
    };
    activate([named]);
    expect(getCommands().find((c) => c.id === "named.cmd")?.source).toBe("Check Count");
  });

  it("an extension that throws while activating is skipped with a warn toast, its registrations undone, and the next one starts", () => {
    const broken: ExtensionModule = {
      id: "broken",
      title: "Broken",
      activate(api) {
        everything(api, "broken");
        throw new Error("no luck");
      },
    };
    const fine: ExtensionModule = {
      id: "fine",
      title: "Fine",
      activate: (api) => everything(api, "fine"),
    };
    const result = activate([broken, fine]);
    expect(result.active).toEqual(["fine"]);
    expect(result.failed).toEqual([{ id: "broken", reason: "no luck" }]);
    expect(has("broken")).toEqual(none);
    expect(has("fine")).toEqual(all);
    expect(useStore.getState().toasts).toMatchObject([
      { text: "“Broken” didn't start; Output says why", tone: "warn" },
    ]);
  });

  it("deactivate() removes everything active extensions registered", () => {
    const owners: string[] = [];
    const ext = (id: string): ExtensionModule => ({
      id,
      title: id,
      activate(api) {
        owners.push(api.owner);
        everything(api, id);
      },
    });
    const result = activate([ext("one"), ext("two")]);
    expect(owners).toEqual(["one", "two"]);
    expect([has("one"), has("two")]).toEqual([all, all]);
    result.deactivate();
    expect([has("one"), has("two")]).toEqual([none, none]);
    // Their ids are free again.
    const again = activate([ext("one")]);
    expect(again.active).toEqual(["one"]);
  });

  it("an async activate that rejects is undone, gets the warn toast and is dropped from active", async () => {
    const late: ExtensionModule = {
      id: "late",
      title: "Late",
      async activate(api) {
        everything(api, "late");
        await Promise.resolve();
        throw new Error("too late");
      },
    };
    const fine: ExtensionModule = {
      id: "fine",
      title: "Fine",
      activate: (api) => everything(api, "fine"),
    };
    const result = activate([late, fine]);
    await new Promise((r) => setTimeout(r, 0));
    expect(result.active).toEqual(["fine"]);
    expect(result.failed).toEqual([{ id: "late", reason: "too late" }]);
    expect(has("late")).toEqual(none);
    expect(has("fine")).toEqual(all);
    expect(useStore.getState().toasts).toMatchObject([
      { text: "“Late” didn't start; Output says why", tone: "warn" },
    ]);
  });

  it("an extension that binds Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y is refused; Undo and Redo keep their keys", () => {
    // main.tsx registers the default commands before any extension starts
    const offDefaults = registerDefaultCommands();
    try {
      const greedy = (shortcut: string): ExtensionModule => ({
        id: `greedy${shortcut.length}`,
        title: "Greedy",
        activate(api) {
          api.registerCommand({
            id: `greedy${shortcut.length}.undo`,
            title: text(api, "Mine"),
            category: "View",
            shortcut,
            run: () => {},
          });
        },
      });
      const r = activate([greedy("Ctrl+Z"), greedy("Ctrl+Shift+Z"), greedy("Ctrl+Y")]);
      expect(r.failed.map((f) => f.reason)).toEqual([
        expect.stringMatching(/reserved/),
        expect.stringMatching(/reserved/),
        expect.stringMatching(/reserved/),
      ]);
      const ctrl = (key: string, shiftKey = false) =>
        ({ key, ctrlKey: true, shiftKey, altKey: false, metaKey: false }) as KeyboardEvent;
      // `when` is false with nothing to undo, so look the commands up by id
      expect(getCommands().find((c) => c.id === "app.undo")?.shortcut).toBe("Ctrl+Z");
      expect(getCommands().find((c) => c.id === "app.redo")?.altShortcuts).toEqual(["Ctrl+Y"]);
      expect(matchShortcut(ctrl("z"))).toBeUndefined();
    } finally {
      offDefaults();
    }
  });
});

describe("after an extension is undone (I3)", () => {
  it("what it registers or subscribes later is removed at once, and register calls and settings.set throw", async () => {
    let kept: KineticApi | undefined;
    let subscribed = 0;
    let unsubscribed = 0;
    const ext: ExtensionModule = {
      id: "after",
      title: "After",
      activate(api) {
        kept = api;
      },
    };
    const r = activate([ext]);
    r.deactivate();
    if (!kept) throw new Error("not activated");
    const api = kept;
    expect(() => everything(api, "after")).toThrow(/stopped/);
    expect(has("after")).toEqual(none);
    expect(() =>
      api.registerCheckSource({
        id: "after.src2",
        get: () => [],
        subscribe: () => {
          subscribed++;
          return () => unsubscribed++;
        },
      }),
    ).toThrow(/stopped/);
    expect(listChecks().some((p) => p.sourceId === "after.src2")).toBe(false);
    await expect(api.settings.set("after.x.y", 1)).rejects.toThrow(/stopped/);
    // a subscription asked for after the stop is gone at once
    const off = api.project.subscribe(() => {});
    expect(typeof off).toBe("function");
    off();
    expect(subscribed).toBe(unsubscribed);
  });

  it("an async activate that fails, then keeps registering, leaves nothing behind", async () => {
    let release!: () => void;
    const gate = new Promise<void>((res) => {
      release = res;
    });
    const late: ExtensionModule = {
      id: "later",
      title: "Later",
      async activate(api) {
        const p = Promise.reject(new Error("boom"));
        p.catch(() => {});
        setTimeout(() => {
          try {
            everything(api, "later");
          } catch {
            // refused: it has stopped
          }
          release();
        }, 0);
        return p;
      },
    };
    activate([late]);
    await gate;
    expect(has("later")).toEqual(none);
  });
});

describe("built-in extension ids (review minor)", () => {
  it("are always reserved: another module can't take one, even while the built-in isn't running", () => {
    const fake: ExtensionModule = { id: "check-count", title: "Fake", activate: () => {} };
    const r = activate([fake]);
    expect(r.active).toEqual([]);
    expect(r.failed.map((f) => f.id)).toEqual(["check-count"]);
  });
});

describe("after an extension is undone: the rest of its API (M7)", () => {
  it("a settings change still in flight isn't delivered, and toast and runCommand throw", async () => {
    let kept: KineticApi | undefined;
    const r = activate([
      {
        id: "gone",
        title: "Gone",
        activate: (api) => {
          kept = api;
        },
      },
    ]);
    if (!kept) throw new Error("not activated");
    const api = kept;
    const seen: unknown[] = [];
    api.settings.subscribe("kinetic.appearance.uiScale", () => seen.push(1));
    const hello = text(api, "Hello");
    const { setValue } = await import("../../src/ui/settings/registry.js");
    const p = setValue("kinetic.appearance.uiScale", 1.25).catch(() => {});
    r.deactivate();
    await p;
    await Promise.resolve();
    expect(seen).toEqual([]);
    expect(() => api.toast(hello, "info")).toThrow(/stopped/);
    expect(() => api.runCommand("app.undo")).toThrow(/stopped/);
  });
});
