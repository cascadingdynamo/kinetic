/* biome-ignore-all lint/correctness/noChildrenProp: createElement needs `children` as a prop for components that require it */
/**
 * Icon sizes: an explicit `size` always wins; a kit component that fixes its icon's size
 * (IconButton lg, Badge, StatusItem, EmptyState) provides it; IconButton sm and md do not.
 */

import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { userText } from "../../src/shared/strings/index.js";
import { AlertIcon, IconSizeProvider } from "../../src/ui/look/icons.js";
import { Badge } from "../../src/ui/look/kit/Badge.js";
import { EmptyState } from "../../src/ui/look/kit/EmptyState.js";
import { IconButton } from "../../src/ui/look/kit/IconButton.js";
import { StatusItem } from "../../src/ui/look/kit/StatusItem.js";

const cls = (html: string): string => /class="(k-icon(?: [^"]*)?)"/.exec(html)?.[1] ?? "none";
const icon = (size?: "sm" | "md" | "lg") => h(AlertIcon, size ? { size } : {});

describe("icon size context", () => {
  it("a lone icon is md; a prop sets it", () => {
    expect(cls(renderToStaticMarkup(icon()))).toBe("k-icon");
    expect(cls(renderToStaticMarkup(icon("sm")))).toBe("k-icon k-icon--sm");
  });
  it("an explicit size wins over the context", () => {
    const html = (size?: "sm" | "md" | "lg") =>
      renderToStaticMarkup(h(IconSizeProvider, { size: "lg", children: icon(size) }));
    expect(cls(html())).toBe("k-icon k-icon--lg");
    expect(cls(html("sm"))).toBe("k-icon k-icon--sm");
    expect(cls(html("md"))).toBe("k-icon");
  });
  it("IconButton lg gives its icon lg; sm and md leave it md", () => {
    const html = (size: "sm" | "md" | "lg") =>
      renderToStaticMarkup(h(IconButton, { icon: icon(), label: userText("x"), size }));
    expect(cls(html("lg"))).toBe("k-icon k-icon--lg");
    expect(cls(html("sm"))).toBe("k-icon");
    expect(cls(html("md"))).toBe("k-icon");
  });
  it("Badge and StatusItem give sm, EmptyState lg, and a prop still wins", () => {
    expect(cls(renderToStaticMarkup(h(Badge, { tone: "bad", icon: icon(), name: "x" })))).toBe(
      "k-icon k-icon--sm",
    );
    expect(cls(renderToStaticMarkup(h(Badge, { tone: "bad", icon: icon("lg"), name: "x" })))).toBe(
      "k-icon k-icon--lg",
    );
    expect(cls(renderToStaticMarkup(h(StatusItem, { icon: icon(), children: "1" })))).toBe(
      "k-icon k-icon--sm",
    );
    expect(cls(renderToStaticMarkup(h(EmptyState, { icon: icon(), title: userText("t") })))).toBe(
      "k-icon k-icon--lg",
    );
  });
});
