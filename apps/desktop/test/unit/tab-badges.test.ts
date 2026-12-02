/**
 * Tab badges (Live Checks and Output): one fixed slot in the tab, holding the most severe count
 * (Live Checks: errors, else warnings; Output: the unseen errors), or nothing. The words are the
 * tooltip and the tab's name, never on screen; the badge is not a button and does not announce
 * (the status bar's count already speaks). Checked on the faces (pure) and their server markup.
 */
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BadgeGroup } from "../../src/ui/look/kit/BadgeGroup.js";
import { OutputTabFace } from "../../src/ui/output/tab-badge.js";
import { ChecksTabFace } from "../../src/ui/panels/Checks.js";

type Face = ReactElement<{
  place: string;
  label: string;
  badges: (ReactElement<{ name: string; tone: string; count?: number }> | null)[];
}>;
const checks = (errors: number, warnings: number) =>
  ChecksTabFace({ errors, warnings }) as unknown as Face;
const output = (n: number) => OutputTabFace({ n }) as unknown as Face;
const only = (f: Face) => {
  expect(f.props.badges).toHaveLength(1);
  return f.props.badges[0] ?? null;
};

describe("Live Checks tab badge", () => {
  it("0 errors and 0 warnings: one empty slot, and no words", () => {
    const f = checks(0, 0);
    expect(f.type).toBe(BadgeGroup);
    expect(f.props.place).toBe("tab");
    expect(only(f)).toBeNull();
    expect(f.props.label).toBe("");
  });

  it("3 warnings: the warning badge, 3", () => {
    const b = only(checks(0, 3));
    expect(b?.props).toMatchObject({ name: "warning", tone: "warn", count: 3 });
    expect(checks(0, 3).props.label).toBe("3 warnings");
  });

  it("2 errors and 3 warnings: the error badge, 2; the words say both counts", () => {
    const f = checks(2, 3);
    expect(only(f)?.props).toMatchObject({ name: "error", tone: "bad", count: 2 });
    expect(f.props.label).toBe("2 errors, 3 warnings");
    expect(checks(1, 1).props.label).toBe("1 error, 1 warning");
    expect(checks(1, 0).props.label).toBe("1 error");
  });

  it("120 shows as 99+", () => {
    expect(renderToStaticMarkup(checks(120, 0))).toMatch(/>99\+</);
  });

  it("is one slot, sized for a tab, with no live region and no button", () => {
    for (const html of [checks(0, 0), checks(2, 3)].map((f) => renderToStaticMarkup(f))) {
      expect(html).toMatch(/k-badge-group--tab/);
      expect(html.match(/data-badge-slot/g)).toHaveLength(1);
      expect(html).not.toMatch(/aria-live|role="status"|<button/);
    }
  });
});

describe("Output tab badge", () => {
  it("no unseen errors: one empty slot, and no words", () => {
    const f = output(0);
    expect(f.props.place).toBe("tab");
    expect(only(f)).toBeNull();
    expect(f.props.label).toBe("");
  });

  it("5 unseen errors: the error badge, 5, and the words", () => {
    const f = output(5);
    expect(only(f)?.props).toMatchObject({ name: "output", tone: "bad", count: 5 });
    expect(f.props.label).toBe("5 new errors");
    expect(output(1).props.label).toBe("1 new error");
  });

  it("has no live region and no button", () => {
    const html = renderToStaticMarkup(output(5));
    expect(html).not.toMatch(/aria-live|role="status"|<button/);
  });
});

describe('BadgeGroup place="tab"', () => {
  it("is never a button, and never a live region, even when given onClick", () => {
    const html = renderToStaticMarkup(
      createElement(BadgeGroup, {
        place: "tab",
        label: "2 errors",
        onClick: () => {},
        badges: [null],
      }),
    );
    expect(html).toMatch(/k-badge-group--tab/);
    expect(html).not.toMatch(/<button|aria-live|role="status"/);
    // the words are the container's name (the tab's), not hidden text inside it
    expect(html).not.toMatch(/2 errors/);
  });
});
