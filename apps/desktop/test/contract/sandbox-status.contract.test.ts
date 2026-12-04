/** Contract: api.app.sandboxDisabled, and the sandbox status item built on it (Decision B). */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { activateExtensions, createKineticApi } from "../../src/ui/extension-api/host.js";
import { BUILT_IN_EXTENSIONS } from "../../src/ui/extensions/index.js";
import { sandboxStatus } from "../../src/ui/extensions/sandbox-status/index.js";
import { AlertIcon, ErrorIcon } from "../../src/ui/look/icons.js";
import { statusItems } from "../../src/ui/shell/status-items.js";

const LABEL = "Sandbox off; install the .deb for full protection";
/** The owner-approved glyph (option F): a shield outline with an exclamation mark, no slash. */
const SHIELD = "M8 1.75 13 3.5v3.75c0 3-2.1 5.4-5 6.75-2.9-1.35-5-3.75-5-6.75V3.5z";
const STEM = "M8 5v3.5";
const DOT = "M8 10.75v.01";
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

describe("sandbox-status extension", () => {
  it("registers one right-side status item, first on its side", () => {
    const r = activateExtensions(BUILT_IN_EXTENSIONS, deps(false));
    off = r.deactivate;
    // Leftmost on the right: the side grows leftward, so its appearing moves nothing.
    expect(statusItems("right").map((i) => i.id)).toEqual([
      "sandbox-status.status",
      "check-count.status",
      "read-only-status.status",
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
    // The words are not on screen: only the label, and the tooltip's hidden copy that describes
    // the button for a screen reader (no visible text node).
    expect(html).toContain(`<span id="`);
    const visible = html.replace(
      /<span id="[^"]*" class="k-visually-hidden" aria-hidden="true">[^<]*<\/span>/g,
      "",
    );
    expect(visible.replace(/<[^>]+>/g, "")).toBe("");
  });

  it("draws a shield with an exclamation mark", () => {
    const html = render(true);
    expect(html).toContain(`d="${SHIELD}"`);
    expect(html).toContain(`d="${STEM}"`);
    expect(html).toContain(`d="${DOT}"`);
  });

  it("is neither the warning triangle nor the error octagon", () => {
    // Compared with the live icons, so a redrawn AlertIcon or ErrorIcon is still tested.
    const paths = (markup: string): string[] =>
      [...markup.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1] ?? "");
    const badge = paths(render(true));
    for (const other of [AlertIcon, ErrorIcon]) {
      const [outline, ...marks] = paths(renderToStaticMarkup(h(other, {})));
      if (!outline) throw new Error(`${other.name} draws no path`);
      expect(badge).not.toEqual([outline, ...marks]);
      // The outline is what tells them apart (ErrorIcon shares the stem and dot).
      expect(badge).not.toContain(outline);
    }
  });
});
