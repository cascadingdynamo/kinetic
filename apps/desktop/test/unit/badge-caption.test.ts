/**
 * A state badge with a short name after its icon (the Code viewer's "Read only", plan Task 25):
 * the name sits in a box of one fixed width whatever it says, kept when it says nothing, so the
 * badge never changes width with its state. The words stay the group's (tooltip, accessible
 * name): the badge itself is hidden from assistive tech, as every badge is.
 */

import { readFileSync } from "node:fs";
import { type ComponentProps, createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { t } from "../../src/shared/strings/index.js";
import { LockIcon } from "../../src/ui/look/icons.js";
import { Badge } from "../../src/ui/look/kit/Badge.js";
import { BadgeGroup } from "../../src/ui/look/kit/BadgeGroup.js";

const KIT_CSS = readFileSync(new URL("../../src/ui/look/kit.css", import.meta.url), "utf8");
const TOKENS = readFileSync(new URL("../../src/ui/look/tokens.css", import.meta.url), "utf8");

describe("a badge's caption", () => {
  it("shows its words after the icon, hidden from assistive tech with the badge", () => {
    const html = renderToStaticMarkup(
      h(Badge, {
        name: "read-only",
        tone: "dim",
        icon: h(LockIcon),
        caption: t("code.viewer.readOnly"),
      }),
    );
    expect(html).toMatch(/aria-hidden="true"/);
    expect(html).toContain('<span class="k-badge-caption">Read Only</span>');
  });

  it("keeps its box when it says nothing, and has none without a caption", () => {
    const empty = renderToStaticMarkup(
      h(Badge, { name: "x", tone: "warn", icon: h(LockIcon), caption: "" }),
    );
    expect(empty).toContain('<span class="k-badge-caption"></span>');
    const none = renderToStaticMarkup(h(Badge, { name: "x", tone: "warn", icon: h(LockIcon) }));
    expect(none).not.toContain("k-badge-caption");
  });

  it("is one fixed width (a token), cut with an ellipsis", () => {
    const rule = /\.k-badge-caption\s*\{([^}]*)\}/.exec(KIT_CSS)?.[1] ?? "";
    expect(rule).toMatch(/width:\s*var\(--k-badge-caption-w\)/);
    expect(rule).toMatch(/text-overflow:\s*ellipsis/);
    expect(TOKENS).toMatch(/--k-badge-caption-w:/);
  });

  it('sits in a slot as wide as the badge (slots="caption")', () => {
    const html = renderToStaticMarkup(
      h(BadgeGroup, {
        place: "inline",
        announce: false,
        slots: "caption",
        label: t("code.viewer.readOnlyTip"),
        badges: [h(Badge, { key: "r", name: "r", tone: "dim", icon: h(LockIcon), caption: "" })],
      }),
    );
    expect(html).toContain("k-badge-slot--caption");
  });
});

describe("a Tooltip that may shrink (a cut path beside a badge)", () => {
  it("lets its anchor take a flex row's free room and shrink below its words", async () => {
    const { Tooltip } = await import("../../src/ui/look/kit/Tooltip.js");
    // children go in as createElement's third argument; its typing wants them in the props too
    const props = { title: t("code.viewer.readOnlyTip"), shrink: true } as ComponentProps<
      typeof Tooltip
    >;
    const html = renderToStaticMarkup(h(Tooltip, props, h("span")));
    expect(html).toContain('class="k-tip-anchor k-tip-anchor--shrink"');
    expect(KIT_CSS).toMatch(/\.k-tip-anchor--shrink \{\s*flex: 1;\s*min-width: 0;/);
  });
});
