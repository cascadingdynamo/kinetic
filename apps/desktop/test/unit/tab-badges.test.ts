/**
 * The kit's tab badge, `BadgeGroup place="tab"` (what a plugin panel's `tabBadge` draws): one
 * fixed slot in the tab. Its words are the tooltip and the tab's name, never on screen; it is not
 * a button and does not announce. No built-in panel has one (the owner's call, 2026-12-02: the
 * status bar is the one always-visible place for the Live Checks and Output counts).
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { userText } from "../../src/shared/strings/index.js";
import { Badge } from "../../src/ui/look/kit/Badge.js";
import { BadgeGroup } from "../../src/ui/look/kit/BadgeGroup.js";
import { registerBuiltInPanels } from "../../src/ui/panels/builtins.js";
import { getPanel } from "../../src/ui/panels/registry.js";

const tab = (label: string, count: number | null, onClick?: () => void) =>
  renderToStaticMarkup(
    createElement(BadgeGroup, {
      place: "tab",
      label: label === "" ? "" : userText(label),
      ...(onClick ? { onClick } : {}),
      badges: [
        count === null
          ? null
          : createElement(Badge, { name: "error", tone: "bad", icon: null, count }),
      ],
    }),
  );

describe('BadgeGroup place="tab"', () => {
  it("is one slot, sized for a tab, with no live region and no button", () => {
    for (const html of [tab("", null), tab("2 errors", 2)]) {
      expect(html).toMatch(/k-badge-group--tab/);
      expect(html.match(/data-badge-slot/g)).toHaveLength(1);
      expect(html).not.toMatch(/aria-live|role="status"|<button/);
    }
  });

  it("shows 99+ past 99", () => {
    expect(tab("120 errors", 120)).toMatch(/>99\+</);
  });

  it("is never a button, and never a live region, even when given onClick", () => {
    const html = tab("2 errors", null, () => {});
    expect(html).not.toMatch(/<button|aria-live|role="status"/);
    // the words are the container's name (the tab's), not hidden text inside it
    expect(html).not.toMatch(/2 errors/);
  });
});

describe("built-in panels", () => {
  it("have no tab badge: the status bar shows the Live Checks and Output counts", () => {
    registerBuiltInPanels();
    for (const id of ["preview", "checks", "inspector", "timeline", "output"]) {
      expect(getPanel(id)?.tabBadge, id).toBeUndefined();
    }
  });
});
