/**
 * The status bar's update badge (#27): the right side grows leftward, so an item that comes and
 * goes moves everything left of it. The update badge keeps its slot even with nothing to show,
 * and sits right of every item that comes and goes (the restart badge during a run, the sandbox
 * shield between runs, the solo slot when a project opens), so nothing moves it or is moved by it.
 */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { KineticApi } from "../../src/ui/extension-api/index.js";
import { sandboxStatus } from "../../src/ui/extensions/sandbox-status/index.js";
import { registerRestartStatus } from "../../src/ui/settings/restart-status.js";
import { registerSoloStatus } from "../../src/ui/solo-status.js";
import { registerUpdateStatus } from "../../src/ui/updates/update-status.js";

type Item = { id: string; side: string; order: number; component: () => unknown };

function registered(register: (api: KineticApi) => unknown): Item {
  let item: Item | undefined;
  const registerStatusItem = (i: Item) => {
    item = i;
    return () => {};
  };
  register({ registerStatusItem } as unknown as KineticApi);
  if (!item) throw new Error("nothing registered");
  return item;
}

it("sits right of every item that comes and goes and keeps an empty slot meanwhile", () => {
  const update = registered(registerUpdateStatus);
  const comeAndGo = [
    registered(registerRestartStatus),
    registered((api) => sandboxStatus.activate(api)),
    registered(registerSoloStatus),
  ];
  for (const item of comeAndGo) {
    expect(item.side).toBe(update.side);
    expect(update.order).toBeGreaterThan(item.order);
  }
  const html = renderToStaticMarkup(h(update.component as () => null));
  expect(html).toContain("data-badge-slot");
  expect(html).not.toContain("<button");
});
