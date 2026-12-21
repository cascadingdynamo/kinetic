/**
 * The Code panel's faces (plan Task 25), rendered from the viewer's state: the empty states, and
 * the header's one layout (the pin's room, the badge, the Pin button) with no Edit control until
 * the Code Editor window arrives (Task 48: no dead control).
 */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodeViewerPanel } from "../../src/ui/panels/code/CodeViewerPanel.js";
import type { UnreadableWhy, ViewerState } from "../../src/ui/panels/code/follow.js";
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
    // the caption says the badge's words, as its tooltip and accessible name do
    expect(html).toContain('<span class="k-badge-caption">Read only</span>');
    expect(html).toMatch(
      /aria-label="Pin Code File"[^>]*aria-pressed="false"|aria-pressed="false"[^>]*aria-label="Pin Code File"/,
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

  it("a pinned file that is gone: File not found with Unpin, the header kept (said once)", () => {
    const html = render({
      pinned: "components/Title.ts",
      shows: { kind: "gone", file: "components/Title.ts" },
    });
    expect(html).toContain("code-viewer-head");
    expect(html.split("File not found")).toHaveLength(2);
    expect(html).toContain(">Unpin<");
    // the header keeps its read-only badge; the struck-through name marks the file gone
    expect(html).toContain('<span class="k-badge-caption">Read only</span>');
    expect(html).toContain("data-gone");
  });

  it("a file it can't show says why in plain words, naming the file; nothing when the cause is unknown (re-review R1)", () => {
    const why = (w: UnreadableWhy) =>
      render({
        pinned: null,
        shows: { kind: "unreadable", file: "components/Title.ts", why: w },
      })
        .replaceAll("&#x27;", "'")
        .replaceAll("&quot;", '"');
    const hints: Record<UnreadableWhy, string | null> = {
      tooLarge: "The file is over 1 MB.",
      notText: "The file holds binary data, not text.",
      noAccess: "The file's permissions don't let Kinetic read it.",
      busy: "Another program has the file locked.",
      disk: "Reading the file failed with a disk error.",
      outside: "The file is a link to a file outside components/.",
      folder: "“Title.ts” is a folder, not a file.",
      noFolder: "The components/ folder is a link to a missing folder.",
      asar: "Its path goes through a name ending in “.asar”. Rename that.",
      unknown: null,
    };
    for (const [w, hint] of Object.entries(hints) as [UnreadableWhy, string | null][]) {
      const html = why(w);
      expect(html, w).toContain("Can't show this file");
      if (hint === null) expect(html, w).not.toContain("k-empty-body");
      else expect(html, w).toContain(`<p class="k-empty-body">${hint}</p>`);
      // a cause that may pass (or an unknown one) offers to read the file again
      expect(html.includes(">Try Again<"), w).toBe(["busy", "disk", "unknown"].includes(w));
    }
  });

  it("while the next file is on its way, the shown file's header stays (I2: no blank)", () => {
    // the viewer keeps the shown body until the answer comes: only from nothing is it "loading"
    const html = render({ pinned: null, shows: { kind: "loading" } });
    expect(html).not.toContain("No clip selected");
  });
});
