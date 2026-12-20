/**
 * The status bar's update badge (#27) beside the restart badge: both come and go on the right
 * side, which grows leftward. The restart badge sits first; the update badge keeps its slot even
 * with nothing to show, so neither one's coming moves the other or anything else.
 */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { KineticApi } from "../../src/ui/extension-api/index.js";
import { registerRestartStatus } from "../../src/ui/settings/restart-status.js";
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

it("sits after the restart badge and keeps an empty slot while there is no release", () => {
  const update = registered(registerUpdateStatus);
  const restart = registered(registerRestartStatus);
  expect(update.side).toBe(restart.side);
  expect(update.order).toBeGreaterThan(restart.order);
  const html = renderToStaticMarkup(h(update.component as () => null));
  expect(html).toContain("data-badge-slot");
  expect(html).not.toContain("<button");
});
