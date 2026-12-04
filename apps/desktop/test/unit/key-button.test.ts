/** KeyButton: the names a screen reader hears, and the arrows disabled at the ends. */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { KeyButton, type KeyButtonProps } from "../../src/ui/look/kit/KeyButton.js";

const no = () => {};
const render = (p: Partial<KeyButtonProps>) =>
  renderToStaticMarkup(
    h(KeyButton, {
      state: "off",
      easing: "linear",
      onToggle: no,
      onPrev: no,
      onNext: no,
      hasPrev: true,
      hasNext: true,
      ...p,
    }),
  );

describe("KeyButton names", () => {
  it("names the action for each state", () => {
    expect(render({ state: "off" })).toContain('aria-label="Add Keyframe"');
    expect(render({ state: "between" })).toContain('aria-label="Add Keyframe, Between Keyframes"');
  });
  it("names the easing on a keyframe", () => {
    for (const [easing, word] of [
      ["linear", "Linear"],
      ["eased", "Eased"],
      ["hold", "Hold"],
      ["custom", "Custom"],
    ] as const)
      expect(render({ state: "on-key", easing })).toContain(
        `aria-label="Remove Keyframe, ${word}"`,
      );
  });
  it("names the arrows", () => {
    const html = render({});
    expect(html).toContain('aria-label="Previous Keyframe"');
    expect(html).toContain('aria-label="Next Keyframe"');
  });
});

describe("KeyButton arrows", () => {
  const disabled = (html: string, name: string) =>
    new RegExp(`<button[^>]*aria-label="${name}"[^>]*disabled`).test(html) ||
    new RegExp(`<button[^>]*disabled[^>]*aria-label="${name}"`).test(html);
  it("are enabled with keyframes on both sides", () => {
    const html = render({});
    expect(disabled(html, "Previous Keyframe")).toBe(false);
    expect(disabled(html, "Next Keyframe")).toBe(false);
  });
  it("are disabled at the ends", () => {
    expect(disabled(render({ hasPrev: false }), "Previous Keyframe")).toBe(true);
    expect(disabled(render({ hasNext: false }), "Next Keyframe")).toBe(true);
  });
  it("the diamond stays enabled at both ends", () => {
    expect(disabled(render({ hasPrev: false, hasNext: false }), "Add Keyframe")).toBe(false);
  });
});
