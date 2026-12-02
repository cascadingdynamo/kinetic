/** Contract: api.app.sandboxDisabled, and the sandbox status item built on it (Decision B). */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { activateExtensions, createKineticApi } from "../../src/ui/extension-api/host.js";
import { BUILT_IN_EXTENSIONS } from "../../src/ui/extensions/index.js";
import { sandboxStatus } from "../../src/ui/extensions/sandbox-status/index.js";
import { statusItems } from "../../src/ui/shell/status-items.js";

const LABEL = "Sandbox off. Install the .deb for full protection.";
const deps = (sandboxDisabled: boolean) => ({ copyText: async () => {}, sandboxDisabled });

let off: (() => void) | undefined;
afterEach(() => {
  off?.();
  off = undefined;
});

/** Activates the extension and renders its one status item. */
function render(sandboxDisabled: boolean): string {
  const r = activateExtensions([sandboxStatus], deps(sandboxDisabled));
  off = r.deactivate;
  const [item] = statusItems("right");
  if (!item) throw new Error("no status item");
  return renderToStaticMarkup(h(item.component, { api: item.api }));
}

describe("api.app.sandboxDisabled", () => {
  it("reports whether the app started with the sandbox off", () => {
    expect(createKineticApi("x", deps(true)).app.sandboxDisabled).toBe(true);
    expect(createKineticApi("x", deps(false)).app.sandboxDisabled).toBe(false);
  });

  it("is false without a bridge (no window.kinetic)", () => {
    expect(createKineticApi("x", { copyText: async () => {} }).app.sandboxDisabled).toBe(false);
  });
});

describe("sandboxStatus extension", () => {
  it("registers one right-side status item, first on its side", () => {
    const r = activateExtensions(BUILT_IN_EXTENSIONS, deps(false));
    off = r.deactivate;
    // Leftmost on the right: the side grows leftward, so its appearing moves nothing.
    expect(statusItems("right").map((i) => i.id)).toEqual([
      "sandboxStatus.status",
      "checkCount.status",
    ]);
  });

  it("renders nothing while the sandbox is on", () => {
    expect(render(false)).toBe("");
  });

  it("shows a warning badge, its words as tooltip and accessible label", () => {
    const html = render(true);
    expect(html).toContain('data-badge="sandbox"');
    expect(html).toContain("k-badge--warn");
    expect(html).toContain(`aria-label="${LABEL}"`);
    expect(html).toContain("<button");
    // The words are not on screen: only the label (and no visible text node).
    expect(html.replace(/<[^>]+>/g, "")).toBe("");
  });
});
