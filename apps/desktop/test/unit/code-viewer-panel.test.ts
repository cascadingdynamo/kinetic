/**
 * The Code panel's faces (plan Task 25), rendered from the viewer's state: the empty states, and
 * the header's one layout (the pin's room, the badge, the Pin button) with no Edit control until
 * the Code Editor window arrives (Task 48: no dead control).
 */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodeViewerPanel } from "../../src/ui/panels/code/CodeViewerPanel.js";
import type { ViewerState } from "../../src/ui/panels/code/follow.js";
import { codeViewer } from "../../src/ui/panels/code/viewer.js";

afterEach(() => vi.restoreAllMocks());

const render = (s: ViewerState) => {
  vi.spyOn(codeViewer, "get").mockReturnValue(s);
  return renderToStaticMarkup(h(CodeViewerPanel));
};

describe("the Code panel", () => {
  it("nothing selected: the empty state, no header", () => {
    const html = render({ pinned: null, shows: { kind: "nothing" } });
    expect(html).toContain("No clip selected");
    expect(html).not.toContain("code-viewer-head");
  });

  it("a built-in component, or one with no file: says so", () => {
    expect(render({ pinned: null, shows: { kind: "noCode", builtIn: true } })).toContain(
      "Built-in component",
    );
    expect(render({ pinned: null, shows: { kind: "noCode", builtIn: false } })).toContain(
      "No code file",
    );
  });

  it("a file: the path, the read-only badge, Pin (not pressed), and no Edit", () => {
    const html = render({
      pinned: null,
      shows: { kind: "code", file: "components/lib/ease.ts", text: "x" },
    });
    expect(html).toContain("components/lib/");
    expect(html).toContain("ease.ts");
    expect(html).toContain("Read Only");
    expect(html).toMatch(
      /aria-label="Pin File"[^>]*aria-pressed="false"|aria-pressed="false"[^>]*aria-label="Pin File"/,
    );
    expect(html).not.toMatch(/>Edit</);
    // the path's tooltip anchor gives way in a narrow panel, so Pin stays in view
    expect(html).toContain("k-tip-anchor--shrink");
    // the pin's mark keeps its room unpinned
    expect(html).toContain('class="code-viewer-pin-mark"');
  });

  it("pinned: the button is pressed and the path shows the pin", () => {
    const html = render({
      pinned: "components/Title.ts",
      shows: { kind: "code", file: "components/Title.ts", text: "x" },
    });
    expect(html).toMatch(/aria-pressed="true"/);
    expect(/code-viewer-pin-mark[^>]*>\s*<svg/.test(html)).toBe(true);
  });

  it("a pinned file that is gone: File not found with Unpin, the header kept", () => {
    const html = render({
      pinned: "components/Title.ts",
      shows: { kind: "gone", file: "components/Title.ts" },
    });
    expect(html).toContain("code-viewer-head");
    expect(html).toContain("File not found");
    expect(html).toContain(">Unpin<");
    expect(html).toContain('class="k-badge-caption"></span>');
  });
});
