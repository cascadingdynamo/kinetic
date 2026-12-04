/** ColorField: the markup a screen reader meets; typing, the picker and alpha in jsdom-free form. */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { userText } from "../../src/shared/strings/index.js";
import { ColorField } from "../../src/ui/look/kit/ColorField.js";

const render = (value: string) =>
  renderToStaticMarkup(h(ColorField, { name: userText("Fill"), value, onChange: () => {} }));

describe("ColorField markup", () => {
  it("is a named group with a named swatch, hex box and alpha field", () => {
    const html = render("#ff6a4d");
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Fill"');
    expect(html).toContain('aria-label="Pick Colour"');
    expect(html).toContain('aria-label="Hex Colour"');
    expect(html).toContain("Alpha");
  });
  it("shows the code as kept and alpha 100% for an opaque colour", () => {
    const html = render("#FF6A4D");
    expect(html).toContain('value="#ff6a4d"');
    expect(html).toContain('value="100"');
  });
  it("shows #rrggbbaa and the alpha as a percent for a see-through colour", () => {
    const html = render("#2a6df480");
    expect(html).toContain('value="#2a6df480"');
    expect(html).toContain('value="50"');
    expect(html).toContain('type="color"');
    expect(html).toContain('value="#2a6df4"');
  });
  it("holds the error line's room with no error, and marks nothing invalid", () => {
    const html = render("#ff6a4d");
    expect(html).toContain("k-colorfield-error");
    expect(html).not.toContain("aria-invalid");
  });
});
