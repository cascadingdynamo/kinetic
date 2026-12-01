/** Contract: activating the installed extensions (activateExtensions). */
import { beforeEach, describe, expect, it } from "vitest";
import { getCommands } from "../../src/ui/commands/registry.js";
import { activateExtensions } from "../../src/ui/extension-api/host.js";
import type { ExtensionModule, KineticApi } from "../../src/ui/extension-api/index.js";
import { getPanel } from "../../src/ui/panels/registry.js";
import { listProblems } from "../../src/ui/problems/registry.js";
import { statusItems } from "../../src/ui/shell/status-items.js";
import { useStore } from "../../src/ui/store.js";

const initial = useStore.getState();
beforeEach(() => useStore.setState(initial, true));

const View = (_: { api: KineticApi }) => null;
const copyText = async () => {};

/** Registers one of everything under its own id. */
function everything(api: KineticApi, id: string) {
  api.registerPanel({ id: `${id}.panel`, title: id, component: View, defaultPlacement: "right" });
  api.registerCommand({ id: `${id}.cmd`, title: id, category: "View", run: () => {} });
  api.registerProblemSource({
    id: `${id}.src`,
    get: () => [{ severity: "warning", message: id }],
    subscribe: () => () => {},
  });
  api.registerStatusItem({ id: `${id}.status`, side: "left", order: 0, component: View });
}

const has = (id: string) => ({
  panel: getPanel(`${id}.panel`) !== undefined,
  command: getCommands().some((c) => c.id === `${id}.cmd`),
  problems: listProblems().some((p) => p.sourceId === `${id}.src`),
  status: statusItems("left").some((i) => i.id === `${id}.status`),
});
const all = { panel: true, command: true, problems: true, status: true };
const none = { panel: false, command: false, problems: false, status: false };

describe("api.activate", () => {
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
    const result = activateExtensions([broken, fine], { copyText });
    expect(result.active).toEqual(["fine"]);
    expect(result.failed).toEqual([{ id: "broken", reason: "no luck" }]);
    expect(has("broken")).toEqual(none);
    expect(has("fine")).toEqual(all);
    expect(useStore.getState().toasts).toMatchObject([
      { text: "“Broken” didn't start: no luck", tone: "warn" },
    ]);
    result.deactivate();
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
    const result = activateExtensions([ext("one"), ext("two")], { copyText });
    expect(owners).toEqual(["one", "two"]);
    expect([has("one"), has("two")]).toEqual([all, all]);
    result.deactivate();
    expect([has("one"), has("two")]).toEqual([none, none]);
    // Their ids are free again.
    const again = activateExtensions([ext("one")], { copyText });
    expect(again.active).toEqual(["one"]);
    again.deactivate();
  });
});
