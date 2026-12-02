/* biome-ignore-all lint/correctness/noChildrenProp: createElement needs `children` as a prop for components that require it */
/** Kit controls with behaviour worth pinning: the TextField combobox mode and the "row" IconButton. */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { IconButton } from "../../src/ui/look/kit/IconButton.js";
import { InlineNumber, readEntry, reservedDigits } from "../../src/ui/look/kit/InlineNumber.js";
import { Slider } from "../../src/ui/look/kit/Slider.js";
import { TextField } from "../../src/ui/look/kit/TextField.js";

const field = (combobox?: { controls: string; expanded: boolean; activeDescendant?: string }) =>
  renderToStaticMarkup(
    h(TextField, {
      label: "Search",
      value: "",
      onChange: () => {},
      ...(combobox ? { combobox } : {}),
    }),
  );

describe("TextField combobox", () => {
  it("is a plain text field without the prop", () => {
    const html = field();
    expect(html).not.toContain("role=");
    expect(html).not.toContain("aria-expanded");
    expect(html).not.toContain("aria-controls");
  });

  it("names the list it drives, and the highlighted result", () => {
    const html = field({ controls: "list-1", expanded: true, activeDescendant: "list-1-2" });
    expect(html).toContain('role="combobox"');
    expect(html).toContain('aria-autocomplete="list"');
    expect(html).toContain('aria-controls="list-1"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-activedescendant="list-1-2"');
  });

  it("says collapsed, with no highlighted result, when the list is empty", () => {
    const html = field({ controls: "list-1", expanded: false });
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("aria-activedescendant");
  });
});

describe("IconButton size", () => {
  const cls = (size?: "sm" | "md" | "lg" | "row") =>
    /class="(k-iconbtn[^"]*)"/.exec(
      renderToStaticMarkup(h(IconButton, { icon: "x", label: "L", ...(size ? { size } : {}) })),
    )?.[1];
  it("row is its own class, sm and md are unchanged", () => {
    expect(cls("row")).toBe("k-iconbtn k-iconbtn--row");
    expect(cls("sm")).toBe("k-iconbtn k-iconbtn--sm");
    expect(cls()).toBe("k-iconbtn");
  });
});

describe("IconButton text", () => {
  const html = renderToStaticMarkup(h(IconButton, { text: "100%", label: "Zoom" }));
  it("shows the text and puts it in the accessible name (WCAG 2.5.3 Label in Name)", () => {
    expect(html).toContain('aria-label="Zoom: 100%"');
    expect(html).toMatch(/>100%<\/button>/);
    expect(/class="(k-iconbtn[^"]*)"/.exec(html)?.[1]).toBe("k-iconbtn k-iconbtn--text");
  });
});

describe("Slider name", () => {
  const slider = (name?: string) =>
    renderToStaticMarkup(
      h(Slider, {
        label: "Size",
        min: 1,
        max: 3,
        step: 1,
        value: 2,
        valueText: (v: number) => `${v}`,
        onChange: () => {},
        onCommit: () => {},
        ...(name ? { name } : {}),
      }),
    );
  it("a longer accessible name keeps the visible label in it (WCAG 2.5.3)", () => {
    expect(slider("Interface size")).toContain('aria-label="Interface size"');
    expect(slider()).not.toContain("aria-label");
  });
});

describe("InlineNumber at rest", () => {
  const html = renderToStaticMarkup(
    h(InlineNumber, {
      value: 124,
      min: 0,
      max: 1439,
      onCommit: () => {},
      valueLabel: "Frame 124",
      label: "Go to Frame",
      hint: "Double-click to edit",
      shortcut: "G",
      error: { what: "Not a frame.", fix: "Type 0–1439." },
    }),
  );
  it("shows only the number: no field until it is opened", () => {
    expect(html).not.toContain("<input");
    expect(html).toMatch(/>124<\/button>/);
    expect(html).not.toContain("Not a frame");
  });
  it("is a named button in the Tab order (Enter, Space or a click from a screen reader opens it)", () => {
    expect(html).toContain('<button type="button"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('aria-label="Frame 124"');
  });
  it("reserves room for the widest value, so its neighbours never move", () => {
    expect(html).toContain("--k-inline-num-ch:4");
    expect(reservedDigits(0, 1439, 7)).toBe(4);
    expect(reservedDigits(0, 99, 7)).toBe(2);
    expect(reservedDigits(-100, 99, 7)).toBe(4);
    expect(reservedDigits(-Infinity, Infinity, 12345)).toBe(5);
    expect(reservedDigits(0, 0, 0)).toBe(1);
  });
  it("clamps what a custom parse reads, as it clamps a plain number", () => {
    const loose = (t: string) => (t === "?" ? undefined : Number(t));
    expect(readEntry("500", 0, 100, loose)).toBe(100);
    expect(readEntry("-5", 0, 100, loose)).toBe(0);
    expect(readEntry("42", 0, 100, loose)).toBe(42);
    expect(readEntry("?", 0, 100, loose)).toBeUndefined();
    expect(readEntry("500", 0, 100)).toBe(100);
  });
});
